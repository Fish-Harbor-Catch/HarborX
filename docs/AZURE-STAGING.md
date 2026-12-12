# Azure staging deployment and operator runbook

Initial deployment and automatic CD are complete. See the [live release and rollback evidence](AZURE-STAGING-EVALUATION.md), [architecture/maintenance/cost record](AZURE-STAGING-OPERATIONS.md), and [four-person evaluation guide](SPRINT2-DEMO-VIVA.md). The bootstrap commands below are retained for authorized setup/recovery, not routine demonstrations or restarts.

See [custom domain/renewal operations](AZURE-CUSTOM-DOMAIN.md) and
[SEO/Google verification](SEO-GOOGLE-INDEXING.md). Preserve both runtime origins;
do not rerun initial baseline/bootstrap stages for normal SEO releases.

Target branch: `sprint-2-dev`. Resource group: `rg-harborx-staging`.
Region: East Asia (`eastasia`, configurable with `AZURE_LOCATION`). The workflow uses existing resources;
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
| `PAYMENT_DUE_HOURS` | Legacy manifest placeholder; not read by the current application. The initial payment deadline is two hours in `backend/src/app.js` and migration 009; changing this variable does not change that rule. |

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

Use a separate staging PostgreSQL 17 database to match Docker and CI. Use its public endpoint with individual app/job outbound-IP firewall rules.
The low-cost staging environment uses the default managed network, without a
custom VNet, private DNS, private endpoint, NAT gateway or dedicated profile. Give the staging migration role
ownership/DDL access only to staging application objects, CREATE on its public
schema, and TEMP on its database. No CREATEDB is needed by the application.

Startup still runs existing transactional migrations before opening the HTTP
listener; repeated execution checks history and makes no schema changes when all
checksums match. Staging migrations have succeeded; the exact job execution and
compatibility verification are recorded in the [evaluation evidence](AZURE-STAGING-EVALUATION.md).
The staging workflow runs the migration command in a Container Apps Job in
the same Consumption environment before switching traffic; migrations must remain compatible with the old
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

## Implemented low-cost staging bootstrap

Use the reviewed release of `scripts/bootstrap-azure-staging.sh`; it is never called
by normal CD. Initial resources, database setup and deployment already exist. Do
not rerun setup merely to restart the application; use the [maintenance procedure](AZURE-STAGING-OPERATIONS.md#safe-maintenance-stop-start-and-restart). All commands below require authorized operator review.
Terraform remains Sprint 3.
EduCloud must remain deallocated; EduCloud-RG and NetworkWatcherRG are never targeted.

The deployment has one default-network **WorkloadProfiles** environment with only the
**Consumption** profile in **East Asia**,
one app and one Manual migration job, each at **0.25 vCPU / 0.5 GiB**. App revisions
scale **0–1 each**. HTTPS is supplied by Azure; no paid custom networking or log
workspace is requested. Images are public **GHCR** packages; there is no ACR,
registry credential, pull identity or ManagedIdentity provider dependency.
App/job ARM manifests are checked in at `deploy/azure/app.json` and `job.json`.
They contain placeholders and secret references, never live credentials.

The target is $0–5/month, not a cap: PostgreSQL B1ms/32 GiB/32 GiB backups must have
an unused free allowance lasting the entire six months. Confirm this in the
subscription Free services/Education balance first. Without it, PostgreSQL alone
was approximately $25.68/month at the historical preflight's East Asia retail rates;
that is not a current quote or an approved paid fallback. Stop if allowances are unavailable.
The historical 30 aggregate replica-hour estimate was $0.81/month ($4.86/six months)
before unused Container Apps grants; actual usage and current meters govern billing.
See the [read-only cost checkpoint](AZURE-STAGING-OPERATIONS.md#cost-and-remaining-credit-checkpoint). App/job execution,
rollback revisions, requests, transfer and excess backups share the budget.
Continuous traffic can exceed it. Keep the existing HarborX RG-scoped $10 budget;
alerts do not stop spending. Do not change shared subscription spending settings.

### 1. Operator inputs and read-only preflight

Run from the reviewed repository root. Requires Azure CLI 2.94.0+, jq, Python 3,
Bash, curl, Docker and authenticated `gh`; psql is used only for initial role setup.
Do not source unreviewed env files or enable shell tracing/CLI debug logging.

```bash
export AZURE_SUBSCRIPTION_ID=a55037a6-8ec2-46d6-94a1-9424885e5e28
export AZURE_RESOURCE_GROUP=rg-harborx-staging AZURE_LOCATION=eastasia
export PG_SERVER=pg-harborx-staging PG_DATABASE=harborx PG_ADMIN=harborxadmin
export CONTAINER_ENV=cae-harborx-staging CONTAINER_APP=ca-harborx-staging
export MIGRATION_JOB=job-harborx-migrate
export GITHUB_REPOSITORY=Fish-Harbor-Catch/HarborX
export GHCR_IMAGE=ghcr.io/fish-harbor-catch/harborx
export BOOTSTRAP_STATE_DIR=$(mktemp -d /tmp/harborx-bootstrap.XXXXXX)
bash scripts/bootstrap-azure-staging.sh preflight
```

Preflight reads inherited subscription policy, RG effective permissions/deny
assignments, resource inventory, provider registration, regional SKUs and quotas.
It does not register providers or select a different subscription. Both required
providers, Microsoft.App and Microsoft.DBforPostgreSQL, must be Registered. Check
one available environment slot and B1ms/17 capacity. Consumption core quota must
be checked after environment creation with `az containerapp env list-usages`;
allow at least app + candidate + job plus rollout headroom. No quota changes are
made automatically. An RG metadata location of Southeast Asia does not select
resource locations; all resource creates specify East Asia explicitly.

After **separate explicit cost/allowance approval**, the operator may set:

```bash
export PREFLIGHT_APPROVED="$AZURE_SUBSCRIPTION_ID/$AZURE_RESOURCE_GROUP/eastasia"
export PG_FREE_ALLOWANCE_CONFIRMED=true
```

These are not set by the script. Every Azure write stage additionally requires
literally typing `CREATE rg-harborx-staging`. There is no `all` command.

### 2. Environment, restricted database and egress discovery

Prepare an owner-only administrator password file outside the repository using
a password manager. The script reads it into a temporary mode-600 ARM request;
no password appears in shell arguments, stdout or version control. Unlike the
CLI's ambiguous `--public-access None`, the ARM request explicitly enables the
public endpoint and creates **zero** firewall rules.

```bash
export PG_PASSWORD_FILE='<absolute mode-600 administrator password file>'
bash scripts/bootstrap-azure-staging.sh environment
bash scripts/bootstrap-azure-staging.sh postgres
az containerapp env list-usages --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_ENV"
bash scripts/bootstrap-azure-staging.sh discover
```

The environment stage uses ARM API `2026-07-01` to explicitly set
`environmentMode=WorkloadProfiles`; a Consumption profile alone does not establish
the environment mode. Express environments cannot run the Manual migration job.
Creation, discovery and CD reject Express. Azure CLI display names such as
`East Asia` are normalized while other regions remain rejected.

If an existing HarborX environment is Express, stop before discovery. The bootstrap
never converts or deletes it automatically. After explicit approval, verify that
it has the HarborX ownership tags and **no apps or jobs**, then replace only the
empty environment at the same name. Its generated default domain may change;
the PostgreSQL server and database must be preserved. The proposed correction, requiring that approval, is:

```bash
# Only after separate approval and verification that this exact environment is empty.
az containerapp env delete --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_ENV" --yes
bash scripts/bootstrap-azure-staging.sh environment
# Verify mode/profile, then repeat the quota check or separately approved capacity test.
```

`discover` installs harmless app/job placeholders (public Node 22 image) with no
secrets, database connection or public app ingress. The app has min=0; the Manual
job is not executed. Both resources must report nonempty public IPv4 egress lists.
If provisioning is still running, wait and retry `discover`. Missing discovery
is a hard blocker: never substitute a whole Azure range, an observed single IP
for an incomplete platform list, or "allow all Azure services".

Create the dedicated database login from your own workstation with a temporary,
explicit individual IPv4 rule. No Azure VM/executor is required. Never use EduCloud.
Set the IP yourself after verifying your current public IPv4, then:

```bash
export PG_SETUP_IP='<your individual public IPv4 address>'
bash scripts/bootstrap-azure-staging.sh setup-access
export PG_HOST=$(az postgres flexible-server show --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" --query fullyQualifiedDomainName -o tsv)
psql "host=$PG_HOST dbname=$PG_DATABASE user=$PG_ADMIN sslmode=verify-full" \
  -W -v ON_ERROR_STOP=1 -v db="$PG_DATABASE"
```

In that interactive session (passwords are entered only at prompts):

```sql
SELECT 'CREATE ROLE harborx_stage LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'harborx_stage')
\gexec
ALTER DATABASE :"db" OWNER TO harborx_stage;
GRANT USAGE, CREATE ON SCHEMA public TO harborx_stage;
GRANT TEMP ON DATABASE :"db" TO harborx_stage;
\password harborx_stage
\q
```

The login must belong exclusively to this new staging database. App startup still
runs migrations, so app/job initially share this DDL-capable staging login. The
runtime renderer rejects administrator credentials, differing app/job URLs, another
host/database and unsupported TLS URL overrides. PostgreSQL admin rotation is not
part of normal reruns.

```bash
bash scripts/bootstrap-azure-staging.sh close-setup-access
bash scripts/bootstrap-azure-staging.sh firewall
```

`firewall` accepts only the union of both discovered IPv4 lists as equal start/end
addresses. An extra, ranged, private, all-Azure, missing or otherwise broad rule
fails validation. It never silently deletes unexpected rules. Initial missing
individual rules are created and then re-read; the final set must match exactly.
Egress addresses are shared infrastructure and can change. Address drift fails CD
closed; an operator must review/reconcile stale HarborX rules and rerun `firewall`.
CD receives **read-only** database/firewall permissions, never firewall write.
TLS and credentials remain essential: an IP allowlist is not a private network.

### 3. Public image review, team approval and initial image

**Do not publish before the team has explicitly approved public distribution.**
Review the exact release SHA, root Dockerfile, `.dockerignore`, the entire build
context and final image content/layers for credentials, connection strings, real
customer/demo data, private teammate code/assets and distribution permissions.
No automated test certifies the absence of sensitive content. Record the reviewer,
team approver, SHA and review evidence in an accessible review ticket/PR.

Create/review the GitHub `staging` environment first. Require the team's reviewers
and disable bypass where the repository plan supports it. Restrict deployments to
**only the actual default branch**, normally main: workflow_run runs from that
branch even though the deployed source is sprint-2-dev. If required reviewers are
unavailable, retain a documented explicit team sign-off before an authorized
maintainer sets the exact-SHA approval variables. Protect sprint-2-dev with PR
reviews and required CI. Do not change repository visibility.

The reviewed CD workflow and separate `azure-staging-bootstrap-image.yml` must be
merged into the default branch through normal review. The scripts/manifests must
also be present in the CI-passing sprint-2-dev release. Committing or pushing feature/azure-cd alone does not activate either listener;
the reviewed default-branch workflows and CI-passing release source are both required.

After that review/merge, use a clean worktree at the current successful **push CI**
SHA, set `RELEASE_SHA` and `CI_RUN_ID`, and only after the actual review/approval set:

```bash
export RELEASE_SHA='<reviewed current sprint-2-dev SHA>'
export CI_RUN_ID='<successful push CI run ID>'
# These commands RECORD completed review/approval; they do not replace it.
gh variable set GHCR_IMAGE --repo "$GITHUB_REPOSITORY" --env staging --body "$GHCR_IMAGE"
gh variable set PUBLIC_IMAGE_REVIEWED_SHA --repo "$GITHUB_REPOSITORY" --env staging --body "$RELEASE_SHA"
gh variable set PUBLIC_IMAGE_REVIEW_REFERENCE --repo "$GITHUB_REPOSITORY" --env staging --body '<review ticket/PR with reviewer and team sign-off>'
gh variable set PUBLIC_IMAGE_APPROVED_SHA --repo "$GITHUB_REPOSITORY" --env staging --body "$RELEASE_SHA"
DEFAULT_BRANCH=$(gh api "repos/$GITHUB_REPOSITORY" --jq .default_branch)
gh workflow run azure-staging-bootstrap-image.yml --repo "$GITHUB_REPOSITORY" \
  --ref "$DEFAULT_BRANCH" -f release_sha="$RELEASE_SHA" -f ci_run_id="$CI_RUN_ID"
```

Only Actions publishes: the helper uses the job's `GITHUB_TOKEN` through password
stdin, isolated Docker auth storage and an immutable digest parsed from that push.
No PAT, Azure client secret or registry password is needed. Both approval SHA
variables must equal the release SHA and a review reference must exist before
building and again before pushing. A newer source tip fails the freshness check.
All subsequent public releases require new exact-SHA review/approval as well.

A first GHCR package is private by default. If the workflow fails its anonymous
pull check, an authorized team member must review and explicitly change **that
package** to Public in GitHub Packages Settings, then rerun the same reviewed
workflow. The workflow never changes package/repository visibility automatically.
No public pull means no migration/deployment. Restrict package write access to the
repository/team; never put secrets into image layers.

After a successful publishing run, copy its run ID (not the CI run ID):

```bash
export PUBLISH_RUN_ID='<successful Azure staging bootstrap image run ID>'
bash scripts/bootstrap-azure-staging.sh image
```

`image` validates the publisher workflow path, event, default branch, repository
and successful result; downloads only its JSON receipt as untrusted data; requires
the exact reviewed SHA and GHCR digest namespace; and tests anonymous pulling.
No CI/PR artifact or executable from the receipt is consumed. It writes a private
local receipt in BOOTSTRAP_STATE_DIR; it does not publish or provision anything.

### 4. Runtime, TLS probe, migrations and healthy baseline

Prepare an owner-only JSON file **outside the repository** with keys
`databaseUrl`, `migrationDatabaseUrl`, `jwtSecret`. Both URLs must be identical,
use the dedicated role, URL-encoded credentials, actual PostgreSQL FQDN and harborx
database. JWT must be stable and at least 32 random characters. Do not print it.
Provide only verified immediate ingress peer CIDRs in TRUST_PROXY_CIDRS; leave it
empty until verified rather than trusting an entire private network. Verify client
rate-limit separation and secure-cookie behavior before evaluation acceptance.

```bash
export RUNTIME_SECRETS_FILE='<absolute mode-600 runtime JSON file>'
export TRUST_PROXY_CIDRS='<verified immediate ingress peers, or empty until verified>'
bash scripts/bootstrap-azure-staging.sh runtime  # Installs job only, then stops.
bash scripts/bootstrap-azure-staging.sh migrate  # TLS verification job, then migrations.
bash scripts/bootstrap-azure-staging.sh runtime  # Installs app only after verified migration receipt.
bash scripts/bootstrap-azure-staging.sh baseline
```

The versioned manifests are rendered to private temporary ARM request files and
removed on exit. Reruns preserve installed runtime resources/secrets; bootstrap
never overwrites later CD releases. The migration receipt is rechecked against
Azure execution status, image digest and migration command. Unknown/running jobs
block retries. A timeout does not stop a job: inspect/stop it before retrying.

Before migrations, an execution-specific job override imports the application's
existing TLS configuration, connects using verify-full, checks the actual socket
is encrypted and certificate-authorized, verifies the exact host/database and
PostgreSQL 17, and prints only a fixed success/failure message. Failure blocks
migrations/app installation. Normal CD performs the same probe before migrations.
This requires the Node trust store to trust Azure's chain; unsupported CA/TLS
requirements are a blocker, not permission to disable verification.

The baseline stage sets CLIENT_ORIGIN to the actual HTTPS FQDN, verifies the ready
revision's health and the public URL, then pins traffic to a named healthy revision.
If readiness is still provisioning, wait and retry. Verify login/secure cookies,
SPA deep links and rate limits manually. Do not call the normal deployment script
to create an empty baseline: CD intentionally rejects it.

### 5. OIDC and GitHub staging configuration

Use a dedicated Entra application/SP for HarborX. Create only once after operator
approval; record its client ID and reuse it on retries. No client secret/default
Contributor role is created:

```bash
# One time only; skip if this dedicated HarborX identity already exists.
export AZURE_CLIENT_ID=$(az ad app create --display-name harborx-staging-cd \
  --sign-in-audience AzureADMyOrg --query appId -o tsv)
az ad sp create --id "$AZURE_CLIENT_ID" --query id -o tsv
# Read the actual GitHub OIDC configuration; review the full subject before use.
gh api "repos/$GITHUB_REPOSITORY/actions/oidc/customization/sub"
export AZURE_FEDERATED_SUBJECT='repo:Fish-Harbor-Catch@353226842/HarborX@1447953972:environment:staging'
bash scripts/bootstrap-azure-staging.sh oidc
bash scripts/bootstrap-azure-staging.sh github
```

The OIDC stage checks that the active Microsoft Graph tenant matches the approved
subscription tenant before calling tenant-scoped `az ad` commands, which do not
accept `--subscription`. It does not change the active account or directory.

The OIDC stage checks/creates issuer `https://token.actions.githubusercontent.com`,
the explicitly reviewed `AZURE_FEDERATED_SUBJECT` for this repository's staging
environment. GitHub's immutable subject includes the owner/repository IDs, so do
not assume the older name-only format. The stage rejects a missing or foreign
subject and stops on existing federation drift; it does not silently replace it.
The approved HarborX subject is
`repo:Fish-Harbor-Catch@353226842/HarborX@1447953972:environment:staging`.
The federation uses
audience `api://AzureADTokenExchange`. Four custom roles have this RG as their
assignable scope and are assigned only at the individual resource IDs:

| Resource | Management actions |
| --- | --- |
| App | Microsoft.App/containerApps/read, write; containerApps/revisions/read |
| Job | Microsoft.App/jobs/read, jobs/start/action, jobs/executions/read |
| Environment | Microsoft.App/managedEnvironments/read |
| PostgreSQL | Microsoft.DBforPostgreSQL/flexibleServers/read, flexibleServers/firewallRules/read |

No subscription/RG Contributor, role-assignment, database/firewall-write,
secret-list/read or registry permissions are granted to CD. Bootstrap operator
needs RG resource creation, custom role/assignment management and Entra app/SP
rights. Propagation must complete before first OIDC deployment.

`github` confirms before setting nonsecret staging variables: AZURE_CLIENT_ID,
AZURE_TENANT_ID, AZURE_SUBSCRIPTION_ID, AZURE_RESOURCE_GROUP, AZURE_LOCATION,
GHCR_IMAGE, PG_SERVER, PG_DATABASE, CONTAINER_APP, MIGRATION_JOB. It never sets the
three public-image approval/review variables, bypasses protections or changes
repository/package visibility. No runtime secrets belong in GitHub.

Normal CD retains contents:read, actions:read, id-token:write and adds packages:write
only to the deployment job. The bootstrap publisher has no Azure id-token access.
Both use one concurrency group; neither cancels a running migration/release. A
successful new sprint-2-dev push CI triggers CD only once the workflow is on the
default branch, the exact SHA is reviewed/approved, and the healthy baseline exists.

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

## Focused local verification

No Azure, database, registry or Docker daemon is contacted by the fixture tests.

```bash
bash -n scripts/bootstrap-azure-staging.sh .github/scripts/deploy-staging.sh \
  .github/scripts/publish-staging-image.sh .github/scripts/staging-azure.sh \
  .github/scripts/staging-release.sh
python3 .github/scripts/test_bootstrap_azure_staging.py -v
python3 .github/scripts/test_deploy_staging.py -v
node --check deploy/azure/verify-tls.mjs
actionlint .github/workflows/azure-staging.yml .github/workflows/azure-staging-bootstrap-image.yml
```

Live OIDC, GitHub environment protection availability, public pull permissions,
egress/firewall discovery, free entitlement, actual TLS connectivity, image memory
usage and health remain operator acceptance checks. Local validation never grants
spending or public distribution approval.

References: [Container Apps networking](https://learn.microsoft.com/azure/container-apps/networking),
[Consumption billing](https://learn.microsoft.com/azure/container-apps/billing),
[GHCR billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages),
[Azure student allowances](https://azure.microsoft.com/free/students/).
