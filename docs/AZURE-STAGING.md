# Azure staging prerequisites

Target branch: `sprint-2-dev`. Resource group: `rg-harborx-staging`.
Region: Southeast Asia (`southeastasia`). The workflow uses existing resources;
it does not provision them. Terraform remains Sprint 3 work. Keep the other project's resources,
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
The staging workflow runs the migration command in a Container Apps Job inside
the private network before switching traffic; migrations must remain compatible with the old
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
   subscription-wide deployment permissions. Complete the CD bootstrap below.

## Staging CD bootstrap (operator actions; not run by this change)

`.github/workflows/azure-staging.yml` listens for successful `CI` completions.
It accepts only same-repository **push** CI from `.github/workflows/ci.yml` on
`sprint-2-dev`, checks out that run's `head_sha`, and builds the root Dockerfile.
PR CI, failed CI, main-branch CI and manual CD dispatch cannot deploy. Protect
`sprint-2-dev` against direct pushes/force pushes and require reviewed PRs and CI
so its push builds represent post-merge commits. Protect workflow/script changes
with code review. No CI artifacts, PR code or caches are consumed by CD.

1. **Resource bootstrap:** in `rg-harborx-staging`, `southeastasia`, create a
   dedicated ACR (admin account disabled), Container Apps environment with private
   PostgreSQL 17 connectivity/DNS, one Container App and one **Manual** Container
   Apps Job in that same environment. Choose names; the workflow creates none.
   The GitHub-hosted Ubuntu runner must reach ACR and Azure management APIs and
   the app's HTTPS revision URLs. PostgreSQL remains private; the job reaches it
   through the environment. An internal-only app/ACR requires an appropriately
   networked runner and a reviewed `runs-on` change before enabling CD.
2. **Pull identities and secrets:** assign the app and job managed identities
   `AcrPull` on this dedicated registry (registry RBAC mode), and configure their
   registry identity/server settings. Enable ACR ARM audience authentication for
   managed identity pulls. Prefer Key Vault references with secret-read access
   limited to the required secrets. Store the app database URL and stable JWT
   secret in the app; store the migration database URL in the job. No passwords,
   Azure client secret, registry password or database secrets belong in GitHub.
   Configure the table above on the app. The job needs `NODE_ENV=production`,
   `DEMO_SEED=false`, `DATABASE_SSL_MODE=verify-full`, `DATABASE_URL` as a
   `secretRef`, and the same CA mount if required. Its database URL must target
   the **same staging database** as the app, with the migration privileges
   described above. The workflow cannot compare secret values; verify this
   manually. Startup still checks/applies migrations, so the current app role
   also requires the existing migration permissions; removing startup DDL is
   outside this change. Never point either URL at another project's database.
3. **Job settings:** use one container, no init containers, command
   `["node", "backend/scripts/migrate.js"]`, timeout **600 seconds**, retry limit
   **0**, parallelism **1**, completion count **1**. Configure resources, registry
   identity, secrets and optional volumes up front. CD supplies the exact release
   digest and migration command as an execution-specific full template override;
   it polls that execution's status and requires `Succeeded` before creating an
   app revision. Failed/unknown/timed-out executions fail closed. Before retrying
   a timeout, inspect/stop the old execution; GitHub timeout/cancellation does not
   terminate an Azure job. Existing SQL advisory locking also serializes runners.
4. **Healthy application baseline:** manually bootstrap one known-good unified
   HarborX image after its push CI passes. Use HTTPS ingress, port 5000, one
   container, no init containers, and explicit Startup/Liveness/Readiness probes
   from the table above. Set revision mode **Multiple**, max replicas **1** per
   revision and retain at least two revisions. Budget for both revisions during
   verification/rollback. Pin **100%** traffic to the healthy revision's explicit
   name (no `latestRevision` rule, labels or traffic splits). Verify that revision's
   HTTPS `/api/health/ready` returns `status=ok` and `/api/health` returns
   `status=ok`, `database=postgresql`, `demo=false`. CD refuses to bootstrap an
   empty/unhealthy app. Validate secure cookies, proxy CIDRs and TLS manually.
5. **OIDC:** create a dedicated Entra application/service principal with a
   federated credential: issuer `https://token.actions.githubusercontent.com`,
   subject `repo:Fish-Harbor-Catch/HarborX:environment:staging` (use the actual
   owner/repo if different), audience `api://AzureADTokenExchange`. No client
   secret. Assign the permissions below at the named resource scopes only.
6. **GitHub:** create the `staging` environment and set the variables below.
   Require deployment approval if desired and disable protection-rule bypass.
   `workflow_run` executes from the repository **default branch**: put the
   reviewed CD workflow on that branch before activation, and allow **only that
   default branch** in the environment's deployment branch rules. This is
   normally `main`, even though the deployed SHA is from `sprint-2-dev`. Allowing
   only `sprint-2-dev` here blocks workflow_run. The workflow's API guards enforce
   the deployment source. Keep the script on `sprint-2-dev` with the release code.
   Merging only to `sprint-2-dev` does not activate this listener when another
   branch is the default. Do not change the default branch to work around this.
7. **Enable and observe:** after all setup and review, merge the implementation
   through the normal process, then let a new `sprint-2-dev` push finish CI.
   Review the CD summary for digest, migration execution, previous and promoted
   revisions. Confirm traffic and health in Azure. No deployment is performed
   merely by editing these local files.

### GitHub staging environment variables

| Variable | Value |
| --- | --- |
| `AZURE_CLIENT_ID` | Dedicated federated Entra application's client ID |
| `AZURE_TENANT_ID` | Tenant ID |
| `AZURE_SUBSCRIPTION_ID` | Subscription containing HarborX staging |
| `AZURE_RESOURCE_GROUP` | `rg-harborx-staging` (default) |
| `ACR_NAME` | Registry resource name, without `.azurecr.io` |
| `ACR_REPOSITORY` | `harborx` (default), repository within that registry |
| `CONTAINER_APP` | Existing staging app resource name |
| `MIGRATION_JOB` | Existing staging Manual job resource name |

GitHub supplies the short-lived `GITHUB_TOKEN`; its permissions are `contents:
read`, `actions: read`, `id-token: write` in the deployment job only. No GitHub
secrets are required. Azure runtime secrets are `DATABASE_URL`, `JWT_SECRET`,
and optional CA material as described above; references/configuration survive
template patches and job template overrides.

### Azure deployment identity permissions

Use custom roles (no wildcard actions or secret-list actions), assigned to the
specific existing resources. Define each custom role with this resource group
as its assignable scope, then assign at the resource ID below. The bootstrap
operator creates roles/assignments; CD cannot grant permissions.

| Assignment scope | Allowed management-plane actions |
| --- | --- |
| Container App resource ID | `Microsoft.App/containerApps/read`, `Microsoft.App/containerApps/write`, `Microsoft.App/containerApps/revisions/read` |
| Container Apps Job resource ID | `Microsoft.App/jobs/read`, `Microsoft.App/jobs/start/action`, `Microsoft.App/jobs/executions/read` |
| ACR resource ID | `Microsoft.ContainerRegistry/registries/read` plus built-in `AcrPush` in registry RBAC mode |

No subscription/RG Contributor, resource creation/deletion, role assignment,
database management, Key Vault secret reads, or job secret-list rights are
needed by CD. App write necessarily permits changing its configuration; isolate
this app/identity from other projects. ACR must be dedicated if using `AcrPush`,
which covers the registry. For an existing ABAC-enabled registry, use Repository
Writer for CD and Repository Reader for pull identities, conditioned to
`ACR_REPOSITORY`, instead of legacy AcrPush/AcrPull. Verify role propagation before
the first release. See [ACR permissions](https://learn.microsoft.com/en-us/azure/container-registry/container-registry-rbac-abac-repository-permissions).

### Release ordering and rollback

One concurrency group serializes staging runs; running releases are never
automatically canceled. GitHub may replace pending runs and does not guarantee
queue order. Freshness checks compare the CI SHA to the current branch tip and
re-query successful CI before build/push, migrations, candidate creation and
promotion. A newer branch tip makes an older release fail closed even if the
newer commit has not passed CI. A branch update immediately after the final
check cannot be atomically locked with Azure traffic switching; the next release
remains serialized. Do not run parallel manual deployments or move traffic
outside this workflow during a release.

The SHA tag is for discovery; both migration and app run `repository@sha256:…`.
The candidate copies the serving revision's runtime configuration and probes,
receives no main ingress traffic, and must report Azure `Healthy` plus successful
HTTPS readiness and PostgreSQL health checks on its own revision FQDN. Only then
does CD pin traffic to it and check the public URL. On failure after candidate
creation, an EXIT trap restores the previous healthy revision and checks it.
The previous revision stays active. Rollback errors fail loudly in the run logs.
Runner loss, force cancellation or a job timeout can prevent the trap; use the
recorded previous revision and these commands from an authorized operator shell:

```bash
# Set APP and PREVIOUS from the CD summary; names must be reviewed before running.
az containerapp revision activate -g rg-harborx-staging -n "$APP" --revision "$PREVIOUS"
az containerapp ingress traffic set -g rg-harborx-staging -n "$APP" --revision-weight "$PREVIOUS=100"
az containerapp revision show -g rg-harborx-staging -n "$APP" --revision "$PREVIOUS" --query properties.fqdn -o tsv
# Check both health URLs on that FQDN and the normal app URL.
```

Rollback changes application traffic only and never reverses SQL. Review every
migration for compatibility with the serving/rollback revision before merging;
use expand/contract changes. An incompatible migration requires a separate
maintenance plan. Remove failed candidates and old unused revisions manually
after inspection; never remove the serving or rollback target during a release.

References: [GitHub workflow_run](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_run),
[Container Apps Jobs and execution overrides](https://learn.microsoft.com/en-us/azure/container-apps/jobs?tabs=azure-cli),
[template PATCH API](https://learn.microsoft.com/en-us/rest/api/resource-manager/containerapps/container-apps/update?view=rest-resource-manager-containerapps-2024-03-01),
[explicit traffic weights](https://learn.microsoft.com/en-us/cli/azure/containerapp/ingress/traffic?view=azure-cli-latest).

## Relevant local verification

Validate CD without contacting Azure or a database:

```bash
actionlint .github/workflows/azure-staging.yml .github/workflows/ci.yml
bash -n .github/scripts/deploy-staging.sh
python3 .github/scripts/test_deploy_staging.py -v
cd backend
node --import ./tests/helpers/test-env.js --test tests/deployment.test.js tests/postgres-tls.test.js tests/migrations.test.js
```

The offline CD tests replace Azure, GitHub, Docker, curl and sleep commands with
fixtures. They check digest use, preserved configuration/secret references,
migration-before-revision ordering, stale/failed/PR CI rejection, migration
failure/timeout, unsafe baselines and rollback before/after promotion. Live OIDC,
RBAC, registry pulls, private networking and Azure health/traffic behavior remain
bootstrap acceptance checks and have not been exercised by local validation.

`npm run test -w backend` includes proxy and actual rate-limit behavior, probe
success/failure/timeouts, migration/startup/authentication regressions, TLS config,
and real pg TLS handshakes against a disposable local fixture. The TLS fixture
requires `openssl` on PATH and validates trusted CA success, untrusted certificate
rejection and hostname mismatch rejection; it never connects to a database.
Tests disable dotenv loading and use disposable embedded databases or test doubles.
