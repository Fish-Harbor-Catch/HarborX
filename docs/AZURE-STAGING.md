# Azure staging prerequisites

Target branch: `sprint-2-dev`. Resource group: `rg-harborx-staging`.
Region: Southeast Asia (`southeastasia`). This guide does not provision resources
or define CD. Terraform remains Sprint 3 work. Keep the other project's resources,
identities, network settings and subscription-level automation untouched.

## Container and environment

Use the root production Dockerfile: Express serves both the React SPA and `/api`
from one HTTPS origin. The backend-only image does not include the frontend.
Azure HTTP ingress targets container port **5000**, with insecure HTTP disabled;
TLS terminates at Azure ingress. No Caddy container or Vite server is required.
Start on the Consumption profile with zero minimum and one maximum replica;
measure memory before choosing a larger allocation. Cold starts are expected.
Rate-limit counters remain per-process and reset on restart; reassess a shared
store before increasing replicas. Existing JWT cookie authentication is unchanged.

| Variable | Azure staging value / purpose |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | `5000`, matching ingress and probes |
| `DATABASE_URL` | Secret reference; staging PostgreSQL URL with server FQDN, database and URL-encoded credentials |
| `DATABASE_SSL_MODE` | `verify-full` |
| `DATABASE_SSL_CA_FILE` | Optional mounted PEM CA bundle path, only when the default Node trust store is insufficient |
| `TRUST_PROXY_CIDRS` | Comma-separated explicit IPs/CIDRs for the immediate, verified ingress peers; see below |
| `JWT_SECRET` | Stable random secret, at least 32 characters; secret reference shared across revisions |
| `CLIENT_ORIGIN` | Exact public HTTPS origin, without trailing slash; comma-separated only when needed |
| `COOKIE_SECURE` | `true` |
| `DEMO_SEED` | `false` |
| `COMMISSION_RATE` | Existing business setting, normally `5` |
| `PAYMENT_DUE_HOURS` | Existing business setting, normally `48` |

Do not supply `ADMIN_PASSWORD` during normal runtime. Bootstrap an administrator
separately using the existing command and remove temporary credentials afterward.
Never put secrets into Docker build arguments, image layers, frontend Vite
variables or version-controlled environment files. Docker contexts exclude env
files, credential directories, npm credentials, private keys and Terraform state.
Mount any required CA bundle at runtime; PEM files are excluded from builds.

## Bounded ingress trust and client limits

`TRUST_PROXY_CIDRS` is empty by default, so direct local requests use the socket
address. Values accept explicit IPv4/IPv6 addresses or CIDRs; boolean values,
numeric hop counts, shorthand names and `/0` ranges are rejected at startup.
Even an allowlisted peer is trusted **only at hop zero**: the rightmost forwarded
client IP is used, and earlier header entries cannot choose a rate-limit identity.
Both API and authentication limits retain the library's IPv6 subnet grouping.

Before enabling this setting in Azure, verify the ingress peer address as seen by
the application socket and configure only the actual ingress-owned addresses or
subnet. Do not assume a public ingress IP is the socket peer, or trust every
private network by default. Keep direct container access unavailable to untrusted
clients. An allowlisted machine able to connect directly can assert forwarded
headers; the network boundary remains essential. Validate the addresses again if
Azure networking changes. Additional CDN/proxy chains need a separate review.

For an isolated local reverse-proxy test, `127.0.0.1/32,::1/128` can be used; this
is not a universal Azure configuration. Verify separate real clients receive
separate rate-limit quotas, and that changing a spoofed leftmost X-Forwarded-For
entry does not reset a client's quota. Azure guarantees only its appended,
rightmost entry: [Azure ingress headers](https://learn.microsoft.com/en-us/azure/container-apps/ingress-overview#http-headers).
See also [Express proxy trust](https://expressjs.com/en/guide/behind-proxies/).

## PostgreSQL TLS and data

Local PostgreSQL without TLS continues to work with no SSL variables. PGlite does
not use PostgreSQL network/TLS configuration. For Azure, explicitly set
`DATABASE_SSL_MODE=verify-full`: certificate chain and hostname verification stay
enabled, with TLS 1.2 or later. Use the database server FQDN that matches its
certificate. Never use `NODE_TLS_REJECT_UNAUTHORIZED=0`.

`sslmode=verify-full` in DATABASE_URL is also supported, as is an optional
`sslrootcert=/mounted/ca.pem`; matching environment and URL settings are accepted.
Conflicting settings, duplicate TLS URL options, modes such as `no-verify`,
`prefer`, `require` or `verify-ca`, and other SSL URL overrides are rejected.
`PGSSLMODE` is a fallback only when neither application configuration nor the URL
sets a mode; it is subject to the same validation. These restrictions prevent pg's
URL parser from replacing verification settings. A configured CA file must exist
and be readable; supplying one while TLS is disabled is rejected. Without a custom
CA, Node's normal trusted roots are used. Connection acquisition is bounded to
five seconds. [node-postgres TLS details](https://node-postgres.com/features/ssl).

Use a separate staging PostgreSQL 17 database to match Docker and CI. Prefer
Flexible Server private networking, a dedicated delegated database subnet, and
private DNS linked to the Container Apps VNet. Give the staging migration role
ownership/DDL access only to staging application objects, CREATE on its public
schema, and TEMP on its database. No CREATEDB is needed by the application.

Startup still runs existing transactional migrations before opening the HTTP
listener; repeated execution checks history and makes no schema changes. No
migrations have been applied to any existing database as part of these changes.
A future release workflow should run the migration command inside the private
network before switching traffic; migrations must remain compatible with the old
revision. Application rollback does not undo a migration. See [database guide](DATABASE.md).

## Health probes

All endpoints are public and send `Cache-Control: no-store`. GET and HEAD probes
bypass API rate limits, even after a client has exhausted its API quota.

| Endpoint | Success | Failure / dependency | Intended use |
| --- | --- | --- | --- |
| `/api/health/live` | 200, `status=ok` | No database query | Liveness |
| `/api/health/ready` | 200, `status=ok` | 503, `status=unavailable`, if SELECT 1 fails or takes over two seconds | Readiness |
| `/api/health` | Existing detailed health payload | Existing database-dependent behavior retained | Diagnostics / compatibility |

Readiness shares an in-flight query to prevent stalled probes from filling the
connection pool. Timeouts bound the HTTP response; they do not cancel the SQL
query. Failure responses do not disclose connection errors or credentials.
Docker HEALTHCHECK now uses readiness. Azure needs explicit platform probes;
Docker's HEALTHCHECK alone does not configure them.

Suggested initial Azure HTTP probe settings, all targeting port 5000:

| Probe | Path | Interval | Timeout | Failure threshold |
| --- | --- | --- | --- | --- |
| Startup | `/api/health/live` | 5 seconds | 3 seconds | 60 |
| Liveness | `/api/health/live` | 10 seconds | 3 seconds | 3 |
| Readiness | `/api/health/ready` | 10 seconds | 3 seconds | 3 |

Startup allowance is five minutes because migrations run before listening.
Adjust to measured startup/migration duration. Database outages remove readiness
without making database-independent liveness fail. [Azure probe documentation](https://learn.microsoft.com/en-us/azure/container-apps/health-probes).

## Manual Azure checks before deployment

1. Confirm remaining student credits, free-service eligibility, Southeast Asia
   quotas and the dedicated resource group. Keep the $10 budget scoped to HarborX;
   alerts do not impose a spending cap. Subscription benefits may already be used
   by the other project.
2. Configure the Container Apps environment/network, PostgreSQL server/database,
   private DNS, image registry and staging secret references manually. Verify
   actual TLS trust, private connectivity and ingress peer addresses in Azure.
3. Set the variables and probes above. Verify HTTPS, secure login cookies, a SPA
   deep link, database readiness, quota separation and forwarded-header spoof
   resistance. Confirm the legacy health payload reports PostgreSQL and demo=false.
4. Prepare a dedicated GitHub OIDC identity and `staging` environment restricted to
   `sprint-2-dev`, with permissions scoped to HarborX resources. Do not grant
   subscription-wide deployment permissions. CD implementation is deferred.

## Relevant local verification

`npm run test -w backend` includes proxy and actual rate-limit behavior, probe
success/failure/timeouts, migration/startup/authentication regressions, TLS config,
and real pg TLS handshakes against a disposable local fixture. The TLS fixture
requires `openssl` on PATH and validates trusted CA success, untrusted certificate
rejection and hostname mismatch rejection; it never connects to a database.
Tests disable dotenv loading and use disposable embedded databases or test doubles.
