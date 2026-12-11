#!/usr/bin/env python3
"""Offline contracts and bootstrap gates; all cloud commands are mocked."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[2]
SCRIPT=ROOT/'scripts/bootstrap-azure-staging.sh'
spec=importlib.util.spec_from_file_location('staging_contract',ROOT/'.github/scripts/staging_contract.py')
c=importlib.util.module_from_spec(spec); spec.loader.exec_module(c)
ENV='/subscriptions/sub/resourceGroups/rg-harborx-staging/providers/Microsoft.App/managedEnvironments/cae-harborx-staging'
IMAGE='ghcr.io/fish-harbor-catch/harborx@sha256:'+'b'*64

def fixture():
    return {
        'app':{'location':'eastasia','properties':{'environmentId':ENV,'outboundIpAddresses':['8.8.8.8']}},
        'job':{'location':'eastasia','properties':{'environmentId':ENV,'outboundIpAddresses':['1.1.1.1']}},
        'pg':{'location':'eastasia','version':'17','fullyQualifiedDomainName':'pg.postgres.database.azure.com','network':{'publicNetworkAccess':'Enabled'}},
        'environment':{'id':ENV,'location':'eastasia','properties':{'environmentMode':'WorkloadProfiles','provisioningState':'Succeeded','workloadProfiles':[{'workloadProfileType':'Consumption'}]}},
        'firewall':[{'startIpAddress':ip,'endIpAddress':ip} for ip in ('8.8.8.8','1.1.1.1')],
    }

MOCK=r'''#!/usr/bin/env python3
import json, os, pathlib, sys
args=sys.argv[1:]; root=pathlib.Path(os.environ['STATE']); mode=os.environ['MODE']
with (root/'calls').open('a') as f:f.write(json.dumps(args)+'\n')
def emit(value):print(json.dumps(value))
tool=pathlib.Path(sys.argv[0]).name
if tool=='git':
    if args[:2]==['rev-parse','HEAD']:print('a'*40)
    sys.exit(0)
if tool=='docker':sys.exit(1 if mode=='private-image' else 0)
if tool=='gh':
    if args[:2]==['run','download']:
        directory=pathlib.Path(args[args.index('--dir')+1]);directory.mkdir()
        value={'sha':'c'*40 if mode=='bad-receipt' else 'a'*40,'image':'ghcr.io/fish-harbor-catch/harborx@sha256:'+'b'*64}
        (directory/'image.json').write_text(json.dumps(value))
    elif 'variables/' in args[1]:print('review-123' if args[1].endswith('REFERENCE') else 'a'*40)
    elif 'git/ref/' in args[1]:print('a'*40)
    elif 'actions/runs/' in args[1]:
        publisher=args[1].endswith('/98')
        emit({'path':'.github/workflows/azure-staging-bootstrap-image.yml' if publisher else '.github/workflows/ci.yml','event':'workflow_dispatch' if publisher else 'push','head_branch':('feature/unsafe' if mode=='bad-publisher' else 'main') if publisher else 'sprint-2-dev','head_sha':'a'*40,'head_repository':{'full_name':'Fish-Harbor-Catch/HarborX'},'status':'completed','conclusion':'success'})
    else:print('main')
    sys.exit(0)
if args[:2]==['provider','show']:print('NotRegistered' if mode=='unregistered' else 'Registered')
elif args[:2]==['account','show']:
    print('other-tenant' if mode=='wrong-tenant' and '--subscription' not in args else 'approved-tenant')
elif args[:3]==['ad','sp','show']:
    assert '--subscription' not in args
    print('principal')
elif args[:3]==['role','assignment','list']:
    assert '--scope' in args and '--all' not in args
    emit([])
elif args[:4]==['ad','app','federated-credential','list']:
    assert '--subscription' not in args
    emit([])
elif args[:4]==['ad','app','federated-credential','create']:
    assert '--subscription' not in args
    (root/'federation-desired.json').write_text(pathlib.Path(args[args.index('--parameters')+1][1:]).read_text())
    emit({})
elif args[:2]==['resource','list']:
    if mode=='inventory-error':sys.exit(7)
    emit([{'id':'/subscriptions/sub/resourceGroups/rg-harborx-staging/providers/Microsoft.App/managedEnvironments/cae-harborx-staging'}] if mode=='existing-express' else [])
elif args[:2]==['resource','show']:
    if '--query' in args:print('runtime' if mode=='app-blocked' and '/jobs/' in args[args.index('--ids')+1] else 'discovery')
    else:
        value=json.loads((root/'environment.json').read_text())
        value['tags']={'project':'HarborX','purpose':'staging-bootstrap'}; emit(value)
elif args[:2]==['containerapp','show']:emit(json.loads((root/'app.json').read_text()))
elif args[:3]==['containerapp','job','show']:emit(json.loads((root/'job.json').read_text()))
elif args[:3]==['postgres','flexible-server','show']:
    if '--query' in args:print('pg.postgres.database.azure.com')
    else:emit(json.loads((root/'pg.json').read_text()))
elif args[:4]==['postgres','flexible-server','firewall-rule','list']:emit(json.loads((root/'firewall.json').read_text()))
elif args[0]=='rest' and 'put' in args:
    body=pathlib.Path(args[args.index('--body')+1][1:]).read_text();(root/'body.json').write_text(body)
else:emit({})
'''

class ContractTests(unittest.TestCase):
    def test_both_outbound_sets_required_and_only_global_ipv4(self):
        f=fixture()
        self.assertEqual(c.addresses(f['app'],f['job']),['1.1.1.1','8.8.8.8'])
        for bad in ([],['0.0.0.0'],['10.1.0.1'],['::1'],['8.8.8.8/32']):
            f['job']['properties']['outboundIpAddresses']=bad
            with self.assertRaises(Exception):c.addresses(f['app'],f['job'])

    def test_database_firewall_exact_match_no_broad_or_extra_rules(self):
        expected=['8.8.8.8','1.1.1.1']
        c.rules_check(fixture()['firewall'],expected)
        for rules in ([],[{'startIpAddress':'0.0.0.0','endIpAddress':'0.0.0.0'}],
                      [{'startIpAddress':'8.8.8.8','endIpAddress':'8.8.8.9'}],
                      fixture()['firewall']+[{'startIpAddress':'9.9.9.9','endIpAddress':'9.9.9.9'}]):
            with self.assertRaises(Exception):c.rules_check(rules,expected)

    def test_network_rejects_custom_vnet_paid_profiles_wrong_database_or_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            def check(f):
                for key,value in f.items():Path(directory,key+'.json').write_text(json.dumps(value))
                return c.network(directory)
            self.assertEqual(check(fixture()),['1.1.1.1','8.8.8.8'])
            display_names=fixture()
            for key in ('pg','app','job','environment'):
                display_names[key]['location']='East Asia'
            self.assertEqual(check(display_names),['1.1.1.1','8.8.8.8'])
            mutations=[('environment',lambda x:x['properties'].update(vnetConfiguration={'infrastructureSubnetId':'/vnet'})),
                       ('environment',lambda x:x['properties']['workloadProfiles'].append({'workloadProfileType':'D4'})),
                       ('environment',lambda x:x['properties'].update(environmentMode='Express')),
                       ('pg',lambda x:x.update(version='16')),
                       ('pg',lambda x:x.update(location='Southeast Asia')),
                       ('job',lambda x:x['properties'].update(environmentId='/other'))]
            for key,mutate in mutations:
                f=fixture();mutate(f[key])
                with self.assertRaises(Exception):check(f)

    def render(self, kind='app', mode='runtime', change=None):
        with tempfile.TemporaryDirectory() as directory:
            secret=Path(directory,'secret.json')
            value={'databaseUrl':'postgresql://staging:fake-password@pg.postgres.database.azure.com/harborx','migrationDatabaseUrl':'postgresql://staging:fake-password@pg.postgres.database.azure.com/harborx','jwtSecret':'a'*40}
            if change:change(value)
            secret.write_text(json.dumps(value));secret.chmod(0o600)
            env={'AZURE_LOCATION':'eastasia','ENVIRONMENT_ID':ENV,'BOOTSTRAP_IMAGE':IMAGE,'PG_DATABASE':'harborx','PG_HOST':'pg.postgres.database.azure.com','CONTAINER_APP':'app','RUNTIME_SECRETS_FILE':str(secret),'PG_ADMIN':'harborxadmin'}
            with patch.dict(os.environ,env):c.render(kind,mode,str(Path(directory,'output.json')))
            return json.loads(Path(directory,'output.json').read_text())

    def test_runtime_manifests_preserve_probes_secret_refs_and_low_cost_settings(self):
        app=self.render();job=self.render('job')
        self.assertEqual(app['properties']['template']['scale'],{'minReplicas':0,'maxReplicas':1})
        self.assertEqual(len(app['properties']['template']['containers'][0]['probes']),3)
        self.assertFalse(app['properties']['configuration']['ingress']['allowInsecure'])
        for body in (app,job):
            self.assertNotIn('identity',body)
            self.assertNotIn('registries',body['properties']['configuration'])
            self.assertEqual(body['properties']['workloadProfileName'],'Consumption')
            self.assertEqual(body['properties']['template']['containers'][0]['resources'],{'cpu':.25,'memory':'0.5Gi'})
        self.assertEqual(job['properties']['template']['containers'][0]['command'],['node','backend/scripts/migrate.js'])
        self.assertEqual(job['properties']['configuration']['replicaRetryLimit'],0)

    def test_discovery_has_no_secrets_ingress_or_database_connection(self):
        for kind in ('app','job'):
            body=self.render(kind,'discovery')
            self.assertNotIn('secrets',body['properties']['configuration'])
            self.assertNotIn('ingress',body['properties']['configuration'])
            self.assertEqual(body['properties']['template']['containers'][0]['env'],[])

    def test_tls_probe_requires_authorized_encrypted_socket_expected_database_and_pg17(self):
        source=(ROOT/'deploy/azure/verify-tls.mjs').read_text()
        source=source.replace("import pg from 'pg';", "")
        source=source.replace("import { postgresPoolConfig } from '/app/backend/src/deployment-config.js';", "const postgresPoolConfig=()=>({});")
        env={**os.environ,'DATABASE_SSL_MODE':'verify-full','DATABASE_URL':'postgresql://staging:fake-password@pg.postgres.database.azure.com/harborx','HARBORX_PG_HOST':'pg.postgres.database.azure.com','HARBORX_DATABASE':'harborx'}
        for encrypted,authorized,db,version,success in [(True,True,'harborx',170004,True),(False,True,'harborx',170004,False),(True,False,'harborx',170004,False),(True,True,'other',170004,False),(True,True,'harborx',160004,False)]:
            prelude='const state='+json.dumps({'encrypted':encrypted,'authorized':authorized,'db':db,'version':version})+'; const pg={Client:class {constructor(){this.connection={stream:state}} async connect(){} async query(){return {rows:[state]}} async end(){}}};'
            result=subprocess.run(['node','--input-type=module','-e',prelude+source],env=env,capture_output=True,text=True,timeout=5)
            self.assertEqual(result.returncode==0,success,result.stderr)
            self.assertNotIn('fake-password',result.stdout+result.stderr)

    def test_public_image_approval_and_review_are_independently_required(self):
        env={**os.environ,'RELEASE_SHA':'a'*40,'GHCR_IMAGE':'ghcr.io/fish-harbor-catch/harborx','GITHUB_REPOSITORY':'Fish-Harbor-Catch/HarborX','PUBLIC_IMAGE_APPROVED_SHA':'a'*40,'PUBLIC_IMAGE_REVIEWED_SHA':'a'*40,'PUBLIC_IMAGE_REVIEW_REFERENCE':'review-123'}
        helper=ROOT/'.github/scripts/publish-staging-image.sh'
        for missing in (None,'PUBLIC_IMAGE_APPROVED_SHA','PUBLIC_IMAGE_REVIEWED_SHA','PUBLIC_IMAGE_REVIEW_REFERENCE'):
            current=env.copy()
            if missing:current[missing]=''
            result=subprocess.run(['bash','-c','source "$1"; publication_guard','test',str(helper)],env=current,capture_output=True,text=True,timeout=5)
            self.assertEqual(result.returncode==0,missing is None,result.stderr)

    def test_runtime_rejects_wrong_database_admin_and_tls_override(self):
        for transform in (lambda x:x.update(databaseUrl=x['databaseUrl'].replace('/harborx','/other')),
                          lambda x:x.update(databaseUrl=x['databaseUrl']+'?sslmode=require'),
                          lambda x:x.update(databaseUrl=x['databaseUrl'].replace('staging:','harborxadmin:'))):
            with self.assertRaises(Exception):self.render(change=transform)

class BootstrapTests(unittest.TestCase):
    def run_stage(self,stage,mode='normal',approved=True,confirmation='no\n'):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory)
            for tool in ('az','gh','git','docker'):
                executable=root/tool;executable.write_text(MOCK);executable.chmod(0o755)
            f=fixture()
            if mode=='existing-express':f['environment']['properties']['environmentMode']='Express'
            if mode=='missing-ips':f['job']['properties']['outboundIpAddresses']=[]
            if mode=='broad-firewall':f['firewall']=[{'startIpAddress':'0.0.0.0','endIpAddress':'0.0.0.0'}]
            for key,value in f.items():(root/(key+'.json')).write_text(json.dumps(value))
            (root/'published.json').write_text(json.dumps({'image':IMAGE,'sha':'a'*40}))
            secret=root/'secret.json';secret.write_text(json.dumps({'databaseUrl':'postgresql://staging:fake-password@pg.postgres.database.azure.com/harborx','migrationDatabaseUrl':'postgresql://staging:fake-password@pg.postgres.database.azure.com/harborx','jwtSecret':'a'*40}));secret.chmod(0o600)
            env={**os.environ,'PATH':directory+os.pathsep+os.environ['PATH'],'AZURE_SUBSCRIPTION_ID':'sub','AZURE_CLIENT_ID':'client','AZURE_FEDERATED_SUBJECT':('repo:Fish-Harbor-Catch@123/HarborX@456:environment:staging' if mode=='immutable-oidc' else 'repo:other/repo:environment:staging' if mode=='foreign-oidc' else '' if mode=='missing-oidc' else 'repo:Fish-Harbor-Catch/HarborX:environment:staging'),'AZURE_RESOURCE_GROUP':'rg-harborx-staging','AZURE_LOCATION':'eastasia','PG_SERVER':'pg','PG_DATABASE':'harborx','MODE':mode,'STATE':directory,'PREFLIGHT_APPROVED':'sub/rg-harborx-staging/eastasia' if approved else '', 'PG_FREE_ALLOWANCE_CONFIRMED':'true','BOOTSTRAP_STATE_DIR':directory,'RUNTIME_SECRETS_FILE':str(secret),'RELEASE_SHA':'a'*40,'CI_RUN_ID':'42','PUBLISH_RUN_ID':'98','GITHUB_REPOSITORY':'Fish-Harbor-Catch/HarborX'}
            result=subprocess.run(['bash',str(SCRIPT),stage],input=confirmation,capture_output=True,text=True,env=env,timeout=15)
            calls=[json.loads(x) for x in (root/'calls').read_text().splitlines()] if (root/'calls').exists() else []
            result.federation=json.loads((root/'federation-desired.json').read_text()) if (root/'federation-desired.json').exists() else None
            result.payload=json.loads((root/'body.json').read_text()) if (root/'body.json').exists() else None
            return result,calls

    def test_environment_pins_mode_and_refuses_existing_express(self):
        result,calls=self.run_stage('environment',confirmation='CREATE rg-harborx-staging\n')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(result.payload['properties']['environmentMode'],'WorkloadProfiles')
        self.assertEqual(result.payload['properties']['workloadProfiles'],[{'name':'Consumption','workloadProfileType':'Consumption'}])
        self.assertEqual(result.payload['properties']['appLogsConfiguration'],{'destination':None})
        self.assertNotIn('vnetConfiguration',result.payload['properties'])
        for stage in ('environment','discover'):
            result,calls=self.run_stage(stage,mode='existing-express',confirmation='CREATE rg-harborx-staging\n')
            self.assertNotEqual(result.returncode,0)
            self.assertFalse(any('create' in x or 'put' in x or 'delete' in x for x in calls))

    def test_oidc_graph_is_tenant_scoped_and_rejects_wrong_active_directory(self):
        result,calls=self.run_stage('oidc',confirmation='CREATE rg-harborx-staging\n')
        self.assertEqual(result.returncode,0,result.stderr)
        graph_calls=[x for x in calls if x[0]=='ad']
        self.assertTrue(graph_calls)
        self.assertTrue(all('--subscription' not in x for x in graph_calls))
        scoped_queries=[x for x in calls if x[:3]==['role','assignment','list']]
        self.assertEqual(len(scoped_queries),4)
        self.assertTrue(all('--scope' in x and '--all' not in x for x in scoped_queries))
        result,calls=self.run_stage('oidc',mode='wrong-tenant',confirmation='CREATE rg-harborx-staging\n')
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(any(x[0]=='ad' or 'create' in x or 'put' in x for x in calls))

    def test_oidc_uses_reviewed_immutable_subject_and_rejects_missing_or_foreign_subject(self):
        result,calls=self.run_stage('oidc',mode='immutable-oidc',confirmation='CREATE rg-harborx-staging\n')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(result.federation['subject'],'repo:Fish-Harbor-Catch@123/HarborX@456:environment:staging')
        for mode in ('missing-oidc','foreign-oidc'):
            result,calls=self.run_stage('oidc',mode=mode,confirmation='CREATE rg-harborx-staging\n')
            self.assertNotEqual(result.returncode,0)
            self.assertFalse(any(call[0]=='ad' or 'create' in call for call in calls))

    def test_no_approval_no_cloud_calls(self):
        result,calls=self.run_stage('environment',approved=False)
        self.assertNotEqual(result.returncode,0);self.assertEqual(calls,[])

    def test_no_confirmation_only_provider_reads(self):
        result,calls=self.run_stage('environment')
        self.assertNotEqual(result.returncode,0)
        self.assertTrue(all(x[:2]==['provider','show'] for x in calls))

    def test_unregistered_provider_and_failed_inventory_never_create(self):
        for mode in ('unregistered','inventory-error'):
            result,calls=self.run_stage('environment',mode,confirmation='CREATE rg-harborx-staging\n')
            self.assertNotEqual(result.returncode,0)
            self.assertFalse(any('create' in x or 'put' in x for x in calls))

    def test_firewall_failure_makes_no_writes(self):
        for mode in ('missing-ips','broad-firewall'):
            result,calls=self.run_stage('firewall',mode,confirmation='CREATE rg-harborx-staging\n')
            self.assertNotEqual(result.returncode,0)
            self.assertFalse(any('create' in x or 'put' in x or 'delete' in x for x in calls))

    def test_runtime_installs_job_before_app_and_keeps_secret_out_of_arguments(self):
        result,calls=self.run_stage('runtime',confirmation='CREATE rg-harborx-staging\n')
        self.assertEqual(result.returncode,0,result.stderr)
        self.assertEqual(result.payload['properties']['configuration']['triggerType'],'Manual')
        self.assertEqual(len([x for x in calls if 'put' in x]),1)
        self.assertNotIn('fake-password',json.dumps(calls)+result.stdout+result.stderr)

    def test_app_requires_verified_migration_receipt(self):
        result,calls=self.run_stage('runtime','app-blocked',confirmation='CREATE rg-harborx-staging\n')
        self.assertNotEqual(result.returncode,0)
        self.assertFalse(any('put' in x for x in calls))

    def test_image_adoption_checks_trusted_publisher_receipt_and_anonymous_pull(self):
        for mode,success in [('normal',True),('bad-publisher',False),('bad-receipt',False),('private-image',False)]:
            result,calls=self.run_stage('image',mode)
            self.assertEqual(result.returncode==0,success,result.stderr)
            self.assertFalse(any('put' in call or 'create' in call or 'push' in call for call in calls))

    def test_preflight_is_read_only_and_does_not_require_obsolete_providers(self):
        result,calls=self.run_stage('preflight')
        self.assertEqual(result.returncode,0,result.stderr)
        for call in calls:
            self.assertFalse(any(x in call for x in ('create','update','delete','register','set')))
            self.assertFalse(any('ContainerRegistry' in x or 'ManagedIdentity' in x or 'Microsoft.Network' in x for x in call))
            if call[0]=='rest':self.assertEqual(call[call.index('--method')+1],'get')

if __name__=='__main__':unittest.main()
