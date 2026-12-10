#!/usr/bin/env python3
"""Fail-closed staging contracts. No network access; no secret values in errors."""
import copy
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import sys
from urllib.parse import unquote, parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[2]

def require(condition, message):
    if not condition:
        raise ValueError(message)

def load(path):
    return json.loads(Path(path).read_text())

def private(path):
    p = Path(path).resolve()
    s = p.stat()
    require(p.is_file() and not s.st_mode & 0o077 and s.st_uid == os.getuid()
            and ROOT not in p.parents, 'Use an owner-only secret file outside the repository.')
    return p

def ipv4(value):
    address = ipaddress.ip_address(value)
    require(address.version == 4 and address.is_global, 'Expected an individual public IPv4 address.')
    return str(address)

def addresses(app, job):
    sets = []
    for resource in (app, job):
        values = resource['properties'].get('outboundIpAddresses')
        require(isinstance(values, list) and values, 'Outbound IP discovery missing for app or job; stop.')
        sets.append({ipv4(value) for value in values})
    return sorted(set.union(*sets))

def rules_check(rules, expected, complete=True):
    actual = []
    for rule in rules:
        p = rule.get('properties', rule)
        start, end = ipv4(p['startIpAddress']), ipv4(p['endIpAddress'])
        require(start == end and start in expected, 'Broad or unexpected database firewall access; stop.')
        actual.append(start)
    if complete:
        require(set(actual) == set(expected), 'Database firewall does not match app/job egress; stop.')

def network(directory, complete=True):
    d = Path(directory)
    app, job, pg, env = [load(d / (n + '.json')) for n in ('app', 'job', 'pg', 'environment')]
    expected = addresses(app, job)
    p = pg.get('properties', pg)
    require(str(p['version']) == '17' and p['network']['publicNetworkAccess'] == 'Enabled', 'Expected public-endpoint PostgreSQL 17 with firewall restrictions.')
    require(all(resource['location'].lower().replace(' ', '') == 'eastasia' for resource in (pg, app, job, env)), 'All resources must be in East Asia.')
    ep = env['properties']
    require(ep.get('environmentMode') == 'WorkloadProfiles', 'Require WorkloadProfiles environment mode; Express does not support Jobs.')
    require(not (ep.get('vnetConfiguration') or {}).get('infrastructureSubnetId'), 'Custom VNet is forbidden for this bootstrap.')
    profiles = ep.get('workloadProfiles', [])
    require(profiles and all(p['workloadProfileType'] == 'Consumption' for p in profiles), 'Only the Consumption workload profile is permitted.')
    require(app['properties'].get('environmentId', app['properties'].get('managedEnvironmentId')) == env['id'] == job['properties']['environmentId'], 'App and job must share the reviewed environment.')
    rules_check(load(d / 'firewall.json'), expected, complete)
    return expected

def render(kind, mode, output):
    e = os.environ
    body = load(ROOT / 'deploy/azure' / (kind + '.json'))
    values = {k:e[v] for k,v in {'LOCATION':'AZURE_LOCATION','ENVIRONMENT_ID':'ENVIRONMENT_ID','IMAGE':'BOOTSTRAP_IMAGE','DATABASE':'PG_DATABASE','PG_HOST':'PG_HOST','APP':'CONTAINER_APP'}.items()}
    values.update(CLIENT_ORIGIN=e.get('CLIENT_ORIGIN', 'https://bootstrap.invalid'), TRUST_PROXY_CIDRS=e.get('TRUST_PROXY_CIDRS', ''))
    require(values['LOCATION'] == 'eastasia', 'Only East Asia is approved.')
    require(re.fullmatch(r'ghcr\.io/[a-z0-9._-]+/[a-z0-9._/-]+@sha256:[0-9a-f]{64}', values['IMAGE']), 'Require an immutable GHCR digest.')
    def substitute(value):
        if isinstance(value, dict): return {k:substitute(v) for k,v in value.items()}
        if isinstance(value, list): return [substitute(v) for v in value]
        if isinstance(value, str):
            for key, replacement in values.items(): value=value.replace('$'+key, replacement)
        return value
    body=substitute(body)
    p=body['properties']; container=p['template']['containers'][0]
    if mode == 'discovery':
        body['tags']['bootstrapPhase']='discovery'
        p['configuration'].pop('ingress', None)
        p['template'].pop('revisionSuffix', None)
        container.pop('probes', None)
        container['image']='docker.io/library/node:22-alpine'
        container['command']=['node','-e','setInterval(()=>{},60000)' if kind=='app' else 'process.exit(0)']
        container['env']=[]
    else:
        secrets=load(private(e['RUNTIME_SECRETS_FILE']))
        for key in ('databaseUrl','migrationDatabaseUrl'):
            u=urlparse(secrets[key]); query=parse_qs(u.query, keep_blank_values=True)
            require(u.scheme in ('postgres','postgresql') and u.hostname==values['PG_HOST'] and unquote(u.path)=='/'+values['DATABASE'] and u.username and u.password, 'Database URL must target the dedicated staging database.')
            require(unquote(u.username) != e.get('PG_ADMIN','harborxadmin'), 'Runtime must not use the database administrator.')
            require(all(k=='sslmode' and v==['verify-full'] for k,v in query.items()), 'Use verify-full TLS; unsupported URL options rejected.')
        require(secrets['databaseUrl']==secrets['migrationDatabaseUrl'], 'Bootstrap uses one dedicated DDL-capable staging login for app and job; URLs must match.')
        require(len(secrets['jwtSecret'])>=32, 'JWT secret too short.')
        p['configuration']['secrets']=[{'name':'database-url','value':secrets['databaseUrl']}]
        if kind=='app': p['configuration']['secrets'].append({'name':'jwt-secret','value':secrets['jwtSecret']})
    target=Path(output)
    with open(target, 'w', opener=lambda p,f:os.open(p,f,0o600)) as f: json.dump(body,f,indent=2)
    target.chmod(0o600)

def probe(job_path, image, output):
    job=load(job_path)
    template=copy.deepcopy(job['properties']['template'])
    template['containers'][0].update(image=image, command=['node','--input-type=module','-e',(ROOT/'deploy/azure/verify-tls.mjs').read_text()], args=[])
    Path(output).write_text(json.dumps(template))

def main():
    command,*args=sys.argv[1:]
    if command=='network': network(args[0])
    elif command=='ips':
        print('\n'.join(addresses(load(args[0]),load(args[1]))))
    elif command=='firewall-subset': rules_check(load(args[0]),args[1:],False)
    elif command=='ipv4': print(ipv4(args[0]))
    elif command=='private': private(args[0])
    elif command=='render': render(*args)
    elif command=='probe': probe(*args)
    else: raise ValueError('Unknown staging contract command.')

if __name__=='__main__':
    try: main()
    except Exception as error:
        # Parsing/URL errors can carry input values; expose only our fixed messages.
        print(str(error) if type(error) is ValueError and str(error).endswith(('.', 'stop.')) else 'Staging contract validation failed; inspect private inputs locally.', file=sys.stderr)
        sys.exit(1)
