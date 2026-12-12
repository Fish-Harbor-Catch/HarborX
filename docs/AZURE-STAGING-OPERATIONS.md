# Sprint 2 staging architecture and operations

Recorded 12 December 2026 (Asia/Colombo). This is a university staging service, not a production availability commitment. Initial setup is complete. **Do not rerun infrastructure bootstrap to demonstrate, stop or restart it.** Terraform is reserved for Sprint 3.

Live application: <https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io>

[Deployment identifiers, CI/CD and rollback evidence](AZURE-STAGING-EVALUATION.md) · [Detailed configuration/bootstrap runbook](AZURE-STAGING.md) · [Four-person demo/viva](SPRINT2-DEMO-VIVA.md)

## Architecture

```mermaid
flowchart TD
  Browser[Browser] -->|HTTPS| Ingress[Azure managed HTTPS ingress]
  Ingress --> App[Consumption app: React static files and Express API]
  App -->|PostgreSQL TLS: chain and hostname verified| DB[(Persistent Azure PostgreSQL 17)]
  Git[Push to sprint-2-dev] --> CI[CI tests and builds]
  CI --> Gates[Exact-SHA publication review and protected staging approval]
  Gates --> CD[Trusted default-branch CD workflow]
  CD -->|GITHUB_TOKEN| GHCR[Public GHCR image by immutable digest]
  CD -->|Short-lived OIDC| Azure[Resource-scoped Azure management access]
  GHCR --> Job[Manual Consumption migration job]
  GHCR --> Candidate[Candidate revision: health checks before promotion]
  Job -->|Verified TLS and individual outbound IP allowlist| DB
  Candidate --> App
```

| Component | Deployed configuration |
| --- | --- |
| Resource group/region | `rg-harborx-staging`, `eastasia`; all operator commands explicitly scope HarborX. |
| Environment | `cae-harborx-staging`, WorkloadProfiles mode, Consumption-only, default managed networking. No custom VNet, NAT, private DNS, dedicated compute or paid Log Analytics workspace. |
| Application | `ca-harborx-staging`; root Dockerfile packages React and Express into one origin. Port 5000; HTTPS-only managed ingress; multiple-revision mode. Each revision scales 0–1 at 0.25 vCPU / 0.5 GiB. The retained rollback revision can also consume compute while active. |
| Migration job | `job-harborx-migrate`, Manual trigger, 0.25 vCPU / 0.5 GiB, one parallel execution/one completion, retry limit 0, timeout 600 seconds. No public ingress. |
| Database | `pg-harborx-staging`, database `harborx`, PostgreSQL 17, Burstable `Standard_B1ms`, 32 GiB; seven-day backups. HA, geo-redundant backups and storage autogrow disabled. Data is outside ephemeral application containers. |
| Registry | Public `ghcr.io/fish-harbor-catch/harborx`; deployment uses `@sha256:…`, not a mutable tag. No ACR, registry password or pull managed identity. Repository visibility was not changed. |

Manifests: [`deploy/azure/app.json`](../deploy/azure/app.json), [`job.json`](../deploy/azure/job.json). Scripts: [`bootstrap-azure-staging.sh`](../scripts/bootstrap-azure-staging.sh) for initial operator setup and [`.github/scripts/deploy-staging.sh`](../.github/scripts/deploy-staging.sh) for normal CD. Manifests contain placeholders/secret references, not live passwords.

## CI/CD and release gates

1. A pull request to `sprint-2-dev` or `main`, or a push to either branch, runs [`ci.yml`](../.github/workflows/ci.yml): frontend/backend tests, isolated PostgreSQL 17 integration tests, frontend production build and both Docker builds. Test databases are disposable; never point integration tests at staging.
2. Successful **push** CI on `sprint-2-dev` triggers [`azure-staging.yml`](../.github/workflows/azure-staging.yml) through `workflow_run`. Its listener must exist on `main`; PR CI and fork events cannot deploy. The trusted default-branch workflow validates repository, branch, CI result and release freshness before executing reviewed release code. [`listener-ci.yml` on main](https://github.com/Fish-Harbor-Catch/HarborX/blob/main/.github/workflows/listener-ci.yml) checks the listener contract. The separate bootstrap publisher is for initial image publication only; do not trigger it for routine releases.
3. Public publication requires a sensitive-content review and genuine team approval for the exact SHA, recorded through `PUBLIC_IMAGE_REVIEWED_SHA`, `PUBLIC_IMAGE_APPROVED_SHA` and `PUBLIC_IMAGE_REVIEW_REFERENCE`. A new SHA requires a fresh review/approval. The public image can be downloaded by anyone, so source, build context and image content must remain free of credentials/private data. The review checksum and actual approval link for this release are in the evidence record.
4. The protected `staging` environment permits the trusted default-branch workflow. Required reviewers are `kpavith-dev` and `Sanjith-ux`; self-review is prevented and administrator bypass disabled. One eligible independent reviewer approval is required, separately from publication approval. No branch protection is bypassed.
5. The job receives temporary `GITHUB_TOKEN` package-write access and a short-lived Azure OIDC token. It builds Linux/amd64, publishes, verifies anonymous access and captures the immutable digest. Both migration executions and the application use that digest.
6. CD requires an existing healthy, named 100%-traffic baseline. It checks PostgreSQL version, exact app/job outbound-IP union against approved firewall rules and verified TLS. It runs a TLS probe, then `node backend/scripts/migrate.js` in the Manual job. Migrations are versioned/checksummed and must remain compatible with the serving revision. Startup also checks/runs migrations before opening HTTP.
7. The candidate copies the baseline's runtime settings, secrets and probes. The pinned Azure API `2024-03-01` receives only supported scale fields (`minReplicas`, `maxReplicas`, `rules`). The candidate initially receives no main-site traffic; Azure Healthy status and its revision HTTPS/database probes must pass before named 100% promotion and public HTTPS checks.
8. Freshness checks run before publication, migrations, candidate creation and promotion. One shared concurrency group serializes bootstrap/CD and never cancels a running migration or traffic switch. Do not start duplicate releases or manually move traffic during CD.
9. On failure the handler restores the previous named healthy revision and verifies it. **Application rollback does not reverse database migrations.** Destructive migrations require a separately reviewed compatibility/restore plan. The actual observed failure and corrected successful release are preserved in [evaluation evidence](AZURE-STAGING-EVALUATION.md); no additional live rollback drill is needed for the demonstration.

Documentation-only merges are not excluded by workflow path filters. Merging this handoff into `sprint-2-dev` runs push CI and, on success, queues protected CD for the new SHA. Do not merge or approve that deployment without explicit coordination. Existing publication approval does not cover the new documentation commit; leaving the release gates unapproved preserves the running application. Creating the documentation PR runs PR CI only, which cannot deploy.

## Identity and database security

OIDC application/service principal: `harborx-staging-cd`, single tenant, no client secret. Issuer `https://token.actions.githubusercontent.com`; audience `api://AzureADTokenExchange`; approved repository-ID subject:

```text
repo:Fish-Harbor-Catch@353226842/HarborX@1447953972:environment:staging
```

Four custom roles have HarborX RG assignable scope but assignments **only on these individual resources**:

| Resource | Allowed management actions |
| --- | --- |
| `ca-harborx-staging` | `Microsoft.App/containerApps/read`, `Microsoft.App/containerApps/write`, `Microsoft.App/containerApps/revisions/read` |
| `job-harborx-migrate` | `Microsoft.App/jobs/read`, `Microsoft.App/jobs/start/action`, `Microsoft.App/jobs/executions/read` |
| `cae-harborx-staging` | `Microsoft.App/managedEnvironments/read` |
| `pg-harborx-staging` | `Microsoft.DBforPostgreSQL/flexibleServers/read`, `Microsoft.DBforPostgreSQL/flexibleServers/firewallRules/read` |

No Contributor, role-assignment, firewall-write, secret-list or database DataActions are granted. The bootstrap operator's broader permissions are not inherited by CD.

Database access uses 161 individually approved outbound IPv4 addresses, each an exact single-address firewall rule. No broad Azure-services rule, unrestricted range or developer-network exception is enabled. These addresses may be shared Azure infrastructure: this is a restricted public endpoint, not a private network boundary. Discovery must match the approved set; changed egress requires fresh review/approval, never automatic widening. TLS uses `DATABASE_SSL_MODE=verify-full`, certificate chain and hostname validation, and TLS 1.2 or later. Server secure transport remains enforced.

`harborx_stage` owns only the staging database/application objects and has the DDL permissions required by migrations; it has no superuser, CREATEDB, CREATEROLE, replication or BYPASSRLS privileges. App and migration job currently share that role. `DATABASE_URL` and `JWT_SECRET` are runtime secret references, never frontend variables, image layers or committed files. Temporary setup credentials/job were cleaned up; remaining operator credentials stay outside Git in owner-only files. Never log them or run CLI debug/shell tracing during secret operations.

`DEMO_SEED=false`, secure HttpOnly SameSite=Lax cookies, origin checks and server-side authorization remain enabled. `TRUST_PROXY_CIDRS` stays empty until actual immediate Azure ingress peers are established. Do not trust arbitrary forwarded headers to make a demo pass; separate-client rate-limit behavior still needs verification. See [security limitations](SECURITY.md).

## Cost and remaining-credit checkpoint

Read-only check: **2026-12-11 23:43 UTC / 12 December 05:13 Asia/Colombo**. Scope is HarborX's RG, not shared subscription projects.

| Evidence | Result and interpretation |
| --- | --- |
| Cost Management, month-to-date `ActualCost` / `PreTaxCost`, grouped by service | Azure Database for PostgreSQL: **USD 0.00**; returned total **USD 0.00**. Other services had no returned rows; this is not proof they can never incur charges. An initial HTTP 429 was followed by one successful bounded retry. |
| Existing HarborX budget | **USD 10/month**; current-spend snapshot **USD 0.00**. Enabled actual-cost alerts at 50%, 80%, 100%. Alerts notify; they do not cap or stop spending. |
| Remaining credit | The documented Consumption credits API, on the billing profile explicitly associated with this subscription, returned **USD 92.44 estimated balance**, with USD 100.00 current balance and USD −7.56 pending eligible charges. Expired credit and pending adjustments were USD 0.00. This is shared subscription credit, not a HarborX-only allocation or a database allowance meter. Personal billing identifiers/raw responses are excluded from Git. |

The credit API response was verified on the same date; its `estimatedBalance` field is distinct from `currentBalance`. Credit expiry/free-service usage was not re-established by this endpoint. Confirm those offer details in Education Hub/Azure Sponsorships before assuming future eligibility.

The target remains **USD 0–5/month**, or **USD 0–30 over six months**, conditional on valid free allowances and low usage; this is a planning range, not a guaranteed bill or spending approval. The observed USD 0.00 is an early billing snapshot and may lag usage. Previously confirmed PostgreSQL free compute (750 B1ms hours/month), 32 GB storage and applicable backup allowance must continue to cover the project; recorded entitlement expiry is 4 December 2027. Check the portal's actual offer meters/remaining allowance rather than assuming educational credit and database free entitlement are interchangeable.

Consumption scale-to-zero, small per-revision limits, short Manual job executions, no paid networking/logging workspace and GHCR reduce baseline cost. Cold starts are accepted. Retained active revisions, requests, aggregate app/job execution, transfer, backup excess and database storage can still consume grants/credits. No paid fallback is authorized. Review costs weekly and after demos; coordinate a maintenance stop if allowances or target are at risk. Do not change subscription-wide spending settings or other projects.

Sources: [Cost Management query](https://learn.microsoft.com/en-us/rest/api/cost-management/query/usage?view=rest-cost-management-2025-03-01), [credit balance API](https://learn.microsoft.com/en-us/rest/api/consumption/credits/get?view=rest-consumption-2024-08-01), [student offer and balance guidance](https://learn.microsoft.com/en-us/azure/education-hub/azure-dev-tools-teaching/program-faq).

## Safe maintenance: stop, start and restart

**Commands below are operator instructions only; they were not executed to prepare these docs.** Coordinate downtime, an authorized operator and no concurrent release. Do not delete/recreate infrastructure or reset secrets. Minimum replicas zero is idle scaling, not a maintenance stop: requests can wake the app.

Set explicit scope and save a private snapshot:

```bash
export AZURE_SUBSCRIPTION_ID=a55037a6-8ec2-46d6-94a1-9424885e5e28
export AZURE_RESOURCE_GROUP=rg-harborx-staging
export CONTAINER_APP=ca-harborx-staging
export PG_SERVER=pg-harborx-staging
export GITHUB_REPOSITORY=Fish-Harbor-Catch/HarborX
umask 077
export MAINTENANCE_DIR=$(mktemp -d /tmp/harborx-maintenance.XXXXXX)
```

Before stopping, coordinate a release freeze. An authorized repository operator can disable new automatic CD temporarily; disabling does not cancel an existing run:

```bash
gh workflow disable azure-staging.yml --repo "$GITHUB_REPOSITORY"
gh run list --repo "$GITHUB_REPOSITORY" --workflow azure-staging.yml --limit 10
az containerapp job execution list --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n job-harborx-migrate \
  --query '[].{name:name,status:properties.status}' -o table
```

**Stop here until no deployment or migration is running or waiting for approval.** Also check the bootstrap publisher; do not enable/start it. Resolve pending releases through normal review, never interrupt an active migration blindly. Capture the current named 100% serving revision and all active revisions before changing anything:

```bash
az containerapp show --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" \
  --query properties.configuration.ingress.traffic -o json > "$MAINTENANCE_DIR/traffic.json"
az containerapp revision list --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" \
  --query '[?properties.active].name' -o json > "$MAINTENANCE_DIR/active-revisions.json"
jq -er 'if length == 1 and .[0].weight == 100 and
  .[0].latestRevision != true and (.[0].revisionName | type == "string")
  then .[0].revisionName else error("Expected one named 100% revision; stop") end' \
  "$MAINTENANCE_DIR/traffic.json" > "$MAINTENANCE_DIR/serving-revision"
```

Run the following **only after the snapshot commands succeed and the serving name is verified in the active list**. Deactivate every captured active revision, including the idle rollback revision:

```bash
while IFS= read -r revision; do
  az containerapp revision deactivate --subscription "$AZURE_SUBSCRIPTION_ID" \
    -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" --revision "$revision" || break
done < <(jq -r '.[]' "$MAINTENANCE_DIR/active-revisions.json")
az containerapp revision list --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" \
  --query '[?properties.active].name' -o json
```

The final active list must be empty; otherwise stopping is incomplete. The website is deliberately unavailable during maintenance. The database remains persistent and running. An optional separately coordinated PostgreSQL compute stop is possible only after all app revisions are inactive and no jobs run:

```bash
az postgres flexible-server stop --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER"
```

PostgreSQL automatically starts after seven days stopped; storage/backups remain allocated and can still consume allowance or incur charges. This is not indefinite free storage. Do not add a scheduler or change database/firewall settings merely to keep it stopped. [PostgreSQL stop behavior](https://learn.microsoft.com/en-us/azure/postgresql/configure-maintain/how-to-stop-server).

To resume, inspect PostgreSQL state. If stopped, start it and wait for `Ready`; if already `Ready`, skip start. Use the saved serving revision, not `latest` or a newly built image:

```bash
az postgres flexible-server show --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" --query state -o tsv
# Only when stopped:
az postgres flexible-server start --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER"
# Check again and wait until Ready before continuing.
```

```bash
serving=$(cat "$MAINTENANCE_DIR/serving-revision")
az containerapp revision activate --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" --revision "$serving"
az containerapp ingress traffic set --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" --revision-weight "$serving=100"
az containerapp revision show --subscription "$AZURE_SUBSCRIPTION_ID" \
  -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" --revision "$serving" \
  --query '{health:properties.healthState,active:properties.active}' -o json
curl --fail --show-error --silent \
  https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health/ready
curl --fail --show-error --silent \
  https://ca-harborx-staging.blacktree-ef40f473.eastasia.azurecontainerapps.io/api/health
```

Wait for Healthy and successful probes; verify browser login and the traffic readback. Reactivate the captured rollback revision only if it remains compatible, keeping the serving revision at 100%, then read traffic back again. If anything fails, leave CD disabled and diagnose without recreating resources or changing TLS. Once healthy and after reviewing any newer pending releases, restore automatic CD:

```bash
gh workflow enable azure-staging.yml --repo "$GITHUB_REPOSITORY"
```

A restart without a release is also available with `az containerapp revision restart --subscription "$AZURE_SUBSCRIPTION_ID" -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP" --revision "$serving"`; coordinate the same maintenance safeguards and expect brief downtime with maximum one replica. Never restart a healthy application merely for evaluation. [Revision lifecycle](https://learn.microsoft.com/en-us/azure/container-apps/revisions).

## Limits and Sprint 3 priorities

- Cold starts and one replica per revision limit capacity; PostgreSQL is single-server/no HA. Backup restore has not been drilled. Plan a separately approved, isolated restore test without touching staging data.
- Public database access relies on shared-platform IPs plus authentication/TLS. Egress drift must fail closed. Split runtime and migration DB roles only after refactoring startup DDL requirements; do not remove required permissions casually.
- Establish actual ingress socket peers, verify separate-client rate limits and review process-local counters before scaling. No independent penetration, accessibility or load assessment is claimed.
- Exact-release review found zero production dependency advisories, but four moderate development/build dependency entries remain. Remediate these and review pinned GitHub Action runtime updates; the prior Node deprecation warning was not the scale API failure.
- Live authentication and authorization were checked; no real payment was made and no complete live financial settlement/backup-restore claim is made. Use isolated fixtures for financial demonstration. Confirm correction-reason privacy policy with the team.
- Preserve sanitized review receipts/checksums and Actions evidence in an approved durable archive before retention expires. Never archive passwords, tokens, private billing responses or session cookies in Git.
- In Sprint 3, introduce Terraform by importing and protecting existing resources/database, with secure state and review; no Terraform implementation/apply is part of Sprint 2. Review logging/monitoring, grant expiry and capacity against the same budget before adding services.
