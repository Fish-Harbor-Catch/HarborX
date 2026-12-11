#!/usr/bin/env bash
# Operator only. No all-stage shortcut; every Azure write requires confirmation.
set +x
set -euo pipefail
umask 077
fail() { echo "$*" >&2; exit 1; }
: "${AZURE_SUBSCRIPTION_ID:?Set the confirmed Students subscription ID}"
: "${PG_SERVER:?Choose the dedicated PostgreSQL server name}"
export AZURE_RESOURCE_GROUP=${AZURE_RESOURCE_GROUP:-rg-harborx-staging}
export AZURE_LOCATION=${AZURE_LOCATION:-eastasia}
export CONTAINER_APP=${CONTAINER_APP:-ca-harborx-staging}
export MIGRATION_JOB=${MIGRATION_JOB:-job-harborx-migrate}
export PG_DATABASE=${PG_DATABASE:-harborx}
export PG_ADMIN=${PG_ADMIN:-harborxadmin}
export GITHUB_REPOSITORY=${GITHUB_REPOSITORY:-Fish-Harbor-Catch/HarborX}
export GHCR_IMAGE=${GHCR_IMAGE:-ghcr.io/fish-harbor-catch/harborx}
CONTAINER_ENV=${CONTAINER_ENV:-cae-harborx-staging}
REPO=$GITHUB_REPOSITORY
[[ "$AZURE_RESOURCE_GROUP" == rg-harborx-staging && "$AZURE_LOCATION" == eastasia ]] || fail 'Only HarborX staging in East Asia is authorized.'
for name in "$AZURE_SUBSCRIPTION_ID" "$PG_SERVER" "$CONTAINER_APP" "$MIGRATION_JOB" "$CONTAINER_ENV" "$PG_DATABASE" "$PG_ADMIN"; do
  [[ "$name" =~ ^[a-zA-Z0-9][a-zA-Z0-9-]*$ ]] || fail 'Resource identifiers must be names, not paths.'
done
for tool in az jq python3; do command -v "$tool" >/dev/null || fail "Missing $tool"; done
REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SCRIPT_DIR="$REPO_ROOT/.github/scripts"
source "$SCRIPT_DIR/staging-azure.sh"
source "$SCRIPT_DIR/publish-staging-image.sh"
contract() { python3 "$SCRIPT_DIR/staging_contract.py" "$@"; }
az() { command az "$@" --subscription "$AZURE_SUBSCRIPTION_ID" --only-show-errors; }
graph() {
  local expected_tenant active_tenant
  expected_tenant=$(az account show --query tenantId -o tsv)
  active_tenant=$(command az account show --query tenantId -o tsv --only-show-errors)
  [[ -n "$expected_tenant" && "$expected_tenant" == "$active_tenant" ]] || fail 'Active Graph tenant must match the approved subscription tenant.'
  command az ad "$@" --only-show-errors
}
azapp() { az containerapp "$@" -g "$AZURE_RESOURCE_GROUP" -n "$CONTAINER_APP"; }
azjob() { az containerapp job "$@" -g "$AZURE_RESOURCE_GROUP" -n "$MIGRATION_JOB"; }
ROOT="/subscriptions/$AZURE_SUBSCRIPTION_ID/resourceGroups/$AZURE_RESOURCE_GROUP"
ENVIRONMENT_ID="$ROOT/providers/Microsoft.App/managedEnvironments/$CONTAINER_ENV"
CA="$ROOT/providers/Microsoft.App/containerApps/$CONTAINER_APP"
MJ="$ROOT/providers/Microsoft.App/jobs/$MIGRATION_JOB"
PG="$ROOT/providers/Microsoft.DBforPostgreSQL/flexibleServers/$PG_SERVER"
export ENVIRONMENT_ID
RUNNER_TEMP=$(mktemp -d)
export RUNNER_TEMP
trap 'cleanup_registry; rm -rf "$RUNNER_TEMP"' EXIT
exists() {
  az resource list -g "$AZURE_RESOURCE_GROUP" -o json > "$RUNNER_TEMP/resources.json" || fail 'Cannot inventory HarborX resources.'
  jq -e --arg id "$1" 'any(.[]; (.id|ascii_downcase)==($id|ascii_downcase))' "$RUNNER_TEMP/resources.json" >/dev/null
}
owned() {
  az resource show --ids "$1" -o json | jq -e '(.location|ascii_downcase|gsub(" ";""))=="eastasia" and .tags.project=="HarborX" and .tags.purpose=="staging-bootstrap"' >/dev/null || fail "Ownership/region mismatch: $1"
}
environment_ready() {
  az resource show --ids "$ENVIRONMENT_ID" --api-version 2026-07-01 -o json | jq -e '
    .properties.provisioningState=="Succeeded" and
    .properties.environmentMode=="WorkloadProfiles" and
    ((.properties.vnetConfiguration // {}).infrastructureSubnetId // "")=="" and
    ((.properties.appLogsConfiguration // {}).logAnalyticsConfiguration // null)==null and
    ((.properties.appLogsConfiguration // {}).destination // "none")=="none" and
    (.properties.workloadProfiles|length)>0 and all(.properties.workloadProfiles[]; .workloadProfileType=="Consumption")' >/dev/null || fail 'Require a ready WorkloadProfiles environment with Consumption only, no custom VNet and no paid logging; Express cannot run Jobs.'
}
confirm() {
  [[ "${PREFLIGHT_APPROVED:-}" == "$AZURE_SUBSCRIPTION_ID/$AZURE_RESOURCE_GROUP/eastasia" && "${PG_FREE_ALLOWANCE_CONFIRMED:-}" == true ]] || fail 'Review preflight, six-month database free allowance and costs first.'
  for provider in Microsoft.App Microsoft.DBforPostgreSQL; do
    [[ "$(az provider show -n "$provider" --query registrationState -o tsv)" == Registered ]] || fail "Provider $provider is not registered; no registration will be attempted."
  done
  echo "Stage $1: $AZURE_SUBSCRIPTION_ID / $AZURE_RESOURCE_GROUP / eastasia"
  echo 'Target $0–5/month is usage-dependent, not a spending cap. No public image approval is implied.'
  read -r -p "Type CREATE $AZURE_RESOURCE_GROUP to authorize this stage: " answer
  [[ "$answer" == "CREATE $AZURE_RESOURCE_GROUP" ]] || fail 'Not confirmed.'
}
state() {
  : "${BOOTSTRAP_STATE_DIR:?Use a private directory outside the repository; see guide}"
  python3 - "$BOOTSTRAP_STATE_DIR" "$REPO_ROOT" <<'PY'
import os, pathlib, sys
p=pathlib.Path(sys.argv[1]).resolve(); root=pathlib.Path(sys.argv[2]).resolve()
s=p.stat()
if not p.is_dir() or root==p or root in p.parents or s.st_mode & 0o077 or s.st_uid!=os.getuid():
    sys.exit('Bootstrap state directory must be owner-only and outside the repository.')
PY
}
put() { az rest --method put --url "https://management.azure.com$1?api-version=$2" --body "@$3" -o none; }
pg_host() {
  export PG_HOST
  PG_HOST=$(az postgres flexible-server show -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" --query fullyQualifiedDomainName -o tsv)
  [[ "$PG_HOST" == "$PG_SERVER.postgres.database.azure.com" ]] || fail 'Unexpected database hostname.'
}
image_input() {
  state
  [[ -f "$BOOTSTRAP_STATE_DIR/published.json" ]] || fail 'Adopt the reviewed bootstrap workflow image with the image stage first.'
  BOOTSTRAP_IMAGE=$(jq -er .image "$BOOTSTRAP_STATE_DIR/published.json")
  export BOOTSTRAP_IMAGE
}
snapshot() {
  mkdir -p "$RUNNER_TEMP/network"
  azapp show > "$RUNNER_TEMP/network/app.json"
  azjob show > "$RUNNER_TEMP/network/job.json"
  az postgres flexible-server show -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" -o json > "$RUNNER_TEMP/network/pg.json"
  az postgres flexible-server firewall-rule list -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" -o json > "$RUNNER_TEMP/network/firewall.json"
  az resource show --ids "$ENVIRONMENT_ID" -o json > "$RUNNER_TEMP/network/environment.json"
}
receipt_ok() {
  local receipt="$BOOTSTRAP_STATE_DIR/migration.json"
  [[ -f "$receipt" ]] || return 1
  [[ "$(jq -r .image "$receipt")" == "$BOOTSTRAP_IMAGE" ]] || return 1
  local execution
  execution=$(jq -er .execution "$receipt")
  azjob execution show --job-execution-name "$execution" -o json > "$RUNNER_TEMP/receipt-execution.json" || fail 'Cannot verify recorded migration execution.'
  jq -e --arg image "$BOOTSTRAP_IMAGE" '
    .properties.status=="Succeeded" and .properties.template.containers[0].image==$image and
    .properties.template.containers[0].command==["node","backend/scripts/migrate.js"]' "$RUNNER_TEMP/receipt-execution.json" >/dev/null || fail 'Recorded migration execution mismatch; inspect before retry.'
}
assign() {
  local principal=$1 role=$2 scope=$3
  az role assignment list --scope "$scope" --all -o json > "$RUNNER_TEMP/roles.json"
  if ! jq -e --arg p "$principal" --arg r "$role" --arg s "$scope" 'any(.[]; .principalId==$p and .roleDefinitionName==$r and (.scope|ascii_downcase)==($s|ascii_downcase))' "$RUNNER_TEMP/roles.json" >/dev/null; then
    az role assignment create --assignee-object-id "$principal" --assignee-principal-type ServicePrincipal --role "$role" --scope "$scope" -o none
  fi
}
case "${1:-}" in
preflight)
  az account show --query '{id:id,name:name,state:state,tenantId:tenantId}' -o json
  az group show -n "$AZURE_RESOURCE_GROUP" --query '{id:id,location:location}' -o json
  az resource list -g "$AZURE_RESOURCE_GROUP" --query '[].{name:name,type:type,tags:tags}' -o json
  for provider in Microsoft.App Microsoft.DBforPostgreSQL; do
    az provider show -n "$provider" --query '{namespace:namespace,state:registrationState,types:resourceTypes[].{type:resourceType,locations:locations}}' -o json
  done
  az rest --method get --url "https://management.azure.com/subscriptions/$AZURE_SUBSCRIPTION_ID/providers/Microsoft.Authorization/policyAssignments?api-version=2023-04-01&\$filter=atScope()" -o json
  az rest --method get --url "https://management.azure.com$ROOT/providers/Microsoft.Authorization/permissions?api-version=2022-04-01" -o json
  az rest --method get --url "https://management.azure.com$ROOT/providers/Microsoft.Authorization/denyAssignments?api-version=2022-04-01&\$filter=atScope()" -o json
  az postgres flexible-server list-skus -l eastasia -o json
  az rest --method get --url "https://management.azure.com/subscriptions/$AZURE_SUBSCRIPTION_ID/providers/Microsoft.DBforPostgreSQL/locations/eastasia/resourceType/flexibleServers/usages?api-version=2025-08-01" -o json
  az rest --method get --url "https://management.azure.com/subscriptions/$AZURE_SUBSCRIPTION_ID/providers/Microsoft.App/locations/eastasia/usages?api-version=2024-03-01" -o json
  echo 'STOP: verify remaining shared credit, all six months of PostgreSQL free eligibility, capacity and cost. No approval or provider changes performed.'
  ;;
environment)
  confirm environment
  if exists "$ENVIRONMENT_ID"; then owned "$ENVIRONMENT_ID"; else
    jq -n '{location:"eastasia",tags:{project:"HarborX",purpose:"staging-bootstrap"},properties:{environmentMode:"WorkloadProfiles",workloadProfiles:[{name:"Consumption",workloadProfileType:"Consumption"}],appLogsConfiguration:{destination:null},zoneRedundant:false,publicNetworkAccess:"Enabled"}}' > "$RUNNER_TEMP/environment-create.json"
    put "$ENVIRONMENT_ID" 2026-07-01 "$RUNNER_TEMP/environment-create.json"
    az resource wait --ids "$ENVIRONMENT_ID" --api-version 2026-07-01 --created --timeout 1200 --interval 10
  fi
  environment_ready
  ;;
postgres)
  confirm postgres
  if exists "$PG"; then owned "$PG"; else
    : "${PG_PASSWORD_FILE:?Private administrator password file outside repository}"
    contract private "$PG_PASSWORD_FILE"
    jq -n --rawfile password "$PG_PASSWORD_FILE" --arg admin "$PG_ADMIN" '{location:"eastasia",tags:{project:"HarborX",purpose:"staging-bootstrap"},sku:{name:"Standard_B1ms",tier:"Burstable"},properties:{version:"17",administratorLogin:$admin,administratorLoginPassword:($password|rtrimstr("\n")),storage:{storageSizeGB:32,autoGrow:"Disabled"},backup:{backupRetentionDays:7,geoRedundantBackup:"Disabled"},highAvailability:{mode:"Disabled"},network:{publicNetworkAccess:"Enabled"}}}' > "$RUNNER_TEMP/pg-create.json"
    put "$PG" 2024-08-01 "$RUNNER_TEMP/pg-create.json"
  fi
  az postgres flexible-server wait -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" --custom "state=='Ready'" --timeout 1800
  az postgres flexible-server show -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" -o json | jq -e '
    .version=="17" and .sku.name=="Standard_B1ms" and .storage.storageSizeGb==32 and
    .network.publicNetworkAccess=="Enabled" and (.network.delegatedSubnetResourceId // "")==""' >/dev/null || fail 'PostgreSQL drift; stop.'
  az postgres flexible-server db list -g "$AZURE_RESOURCE_GROUP" -s "$PG_SERVER" -o json > "$RUNNER_TEMP/dbs.json"
  if ! jq -e --arg db "$PG_DATABASE" 'any(.[]; .name==$db)' "$RUNNER_TEMP/dbs.json" >/dev/null; then
    az postgres flexible-server db create -g "$AZURE_RESOURCE_GROUP" -s "$PG_SERVER" --name "$PG_DATABASE" -o none
  fi
  pg_host; echo "$PG_HOST"
  ;;
setup-access|close-setup-access)
  confirm "$1"; owned "$PG"
  : "${PG_SETUP_IP:?Explicit workstation public IPv4 only}"
  contract ipv4 "$PG_SETUP_IP" >/dev/null
  if [[ "$1" == setup-access ]]; then
    az postgres flexible-server firewall-rule create -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" --name harborx-setup --start-ip-address "$PG_SETUP_IP" --end-ip-address "$PG_SETUP_IP" -o none
    echo 'Use interactive psql/password prompts to create the staging login; close-setup-access immediately afterward.'
  else
    az postgres flexible-server firewall-rule show -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" --name harborx-setup -o json | jq -e --arg ip "$PG_SETUP_IP" '.startIpAddress==$ip and .endIpAddress==$ip' >/dev/null || fail 'Setup rule mismatch; stop.'
    az postgres flexible-server firewall-rule delete -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" --name harborx-setup --yes -o none
  fi
  ;;
discover)
  confirm discover; owned "$ENVIRONMENT_ID"; environment_ready
  export BOOTSTRAP_IMAGE="$GHCR_IMAGE@sha256:$(printf '%064d' 0)" PG_HOST=discovery.invalid
  for kind in app job; do
    if [[ "$kind" == app ]]; then id=$CA; else id=$MJ; fi
    if exists "$id"; then owned "$id"; else
      contract render "$kind" discovery "$RUNNER_TEMP/$kind.json"
      put "$id" 2024-03-01 "$RUNNER_TEMP/$kind.json"
    fi
  done
  azapp show > "$RUNNER_TEMP/app.json"; azjob show > "$RUNNER_TEMP/job.json"
  contract ips "$RUNNER_TEMP/app.json" "$RUNNER_TEMP/job.json"
  ;;
firewall)
  confirm firewall; owned "$PG"; owned "$CA"; owned "$MJ"; snapshot
  ips=$(contract ips "$RUNNER_TEMP/network/app.json" "$RUNNER_TEMP/network/job.json")
  # Deliberate splitting: contract outputs only validated individual IPv4 addresses.
  contract firewall-subset "$RUNNER_TEMP/network/firewall.json" $ips
  for ip in $ips; do
    if ! jq -e --arg ip "$ip" 'any(.[]; .startIpAddress==$ip and .endIpAddress==$ip)' "$RUNNER_TEMP/network/firewall.json" >/dev/null; then
      az postgres flexible-server firewall-rule create -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" --name "harborx-${ip//./-}" --start-ip-address "$ip" --end-ip-address "$ip" -o none
    fi
  done
  check_network
  ;;
image)
  state
  : "${RELEASE_SHA:?Reviewed CI-passing sprint-2-dev SHA}"
  : "${CI_RUN_ID:?Successful push CI run ID}"
  : "${PUBLISH_RUN_ID:?Successful bootstrap image workflow run ID}"
  for key in PUBLIC_IMAGE_APPROVED_SHA PUBLIC_IMAGE_REVIEWED_SHA PUBLIC_IMAGE_REVIEW_REFERENCE; do
    value=$(gh api "repos/$GITHUB_REPOSITORY/environments/staging/variables/$key" --jq .value)
    export "$key=$value"
  done
  source "$SCRIPT_DIR/staging-release.sh"
  fresh; publication_guard
  [[ -z "$(git status --porcelain --untracked-files=all)" ]] || fail 'Use a clean reviewed release worktree.'
  default=$(gh api "repos/$GITHUB_REPOSITORY" --jq .default_branch)
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$PUBLISH_RUN_ID" | jq -e --arg repo "$GITHUB_REPOSITORY" --arg branch "$default" '
    .path==".github/workflows/azure-staging-bootstrap-image.yml" and .event=="workflow_dispatch" and
    .head_repository.full_name==$repo and .head_branch==$branch and .status=="completed" and .conclusion=="success"' >/dev/null
  gh run download "$PUBLISH_RUN_ID" --repo "$GITHUB_REPOSITORY" --name harborx-bootstrap-image --dir "$RUNNER_TEMP/published"
  jq -e --arg sha "$RELEASE_SHA" --arg prefix "$GHCR_IMAGE@sha256:" '.sha==$sha and (.image|startswith($prefix)) and (.image|ltrimstr($prefix)|test("^[0-9a-f]{64}$"))' "$RUNNER_TEMP/published/image.json" >/dev/null || fail 'Publication receipt mismatch.'
  image=$(jq -er .image "$RUNNER_TEMP/published/image.json")
  anon_config=$(mktemp -d "$RUNNER_TEMP/anonymous.XXXXXX")
  DOCKER_CONFIG="$anon_config" docker manifest inspect "$image" >/dev/null || fail 'Anonymous image pull failed; stop.'
  cp "$RUNNER_TEMP/published/image.json" "$BOOTSTRAP_STATE_DIR/published.json"
  echo "Adopted reviewed public digest: $image"
  ;;
runtime)
  confirm runtime; image_input; pg_host; check_network
  for kind in job app; do
    if [[ "$kind" == job ]]; then id=$MJ; else id=$CA; fi
    owned "$id"
    phase=$(az resource show --ids "$id" --query tags.bootstrapPhase -o tsv)
    if [[ "$phase" == runtime ]]; then echo "Preserved existing $kind runtime."; continue; fi
    [[ "$phase" == discovery ]] || fail 'Unknown resource phase; stop.'
    if [[ "$kind" == app ]]; then receipt_ok || fail 'Run migrate successfully before installing the app.'; fi
    contract render "$kind" runtime "$RUNNER_TEMP/$kind-runtime.json"
    put "$id" 2024-03-01 "$RUNNER_TEMP/$kind-runtime.json"
    if [[ "$kind" == job ]]; then echo 'Job installed. Run migrate, then runtime again.'; exit 0; fi
  done
  ;;
migrate)
  confirm migrate; image_input; check_network
  job_file="$RUNNER_TEMP/network/job.json"
  jq -e --arg image "$BOOTSTRAP_IMAGE" '.tags.bootstrapPhase=="runtime" and .properties.template.containers[0].image==$image' "$job_file" >/dev/null || fail 'Job image/phase mismatch.'
  verify_database_tls "$BOOTSTRAP_IMAGE"
  check_network
  if ! receipt_ok; then
    jq '.properties.template' "$job_file" > "$RUNNER_TEMP/migration-template.json"
    execution=$(run_job_template "$RUNNER_TEMP/migration-template.json")
    jq -n --arg image "$BOOTSTRAP_IMAGE" --arg execution "$execution" '{image:$image,execution:$execution}' > "$BOOTSTRAP_STATE_DIR/migration.json"
    receipt_ok || fail 'Migration execution template could not be verified.'
  fi
  ;;
baseline)
  confirm baseline; image_input; check_network
  azapp show > "$RUNNER_TEMP/app.json"
  jq -e --arg image "$BOOTSTRAP_IMAGE" '.properties.template.containers[0].image==$image' "$RUNNER_TEMP/app.json" >/dev/null || fail 'Bootstrap only; use CD for subsequent releases.'
  host=$(jq -er '.properties.configuration.ingress.fqdn | select(length>0)' "$RUNNER_TEMP/app.json")
  if ! jq -e --arg origin "https://$host" 'any(.properties.template.containers[0].env[]; .name=="CLIENT_ORIGIN" and .value==$origin)' "$RUNNER_TEMP/app.json" >/dev/null; then
    azapp update --set-env-vars "CLIENT_ORIGIN=https://$host" -o none
  fi
  revision=$(azapp show --query properties.latestReadyRevisionName -o tsv)
  [[ -n "$revision" && "$revision" != null ]] || fail 'No ready revision; retry after provisioning completes.'
  azapp revision show --revision "$revision" > "$RUNNER_TEMP/revision.json"
  jq -e '.properties.healthState=="Healthy"' "$RUNNER_TEMP/revision.json" >/dev/null || fail 'Unhealthy baseline.'
  revision_host=$(jq -er .properties.fqdn "$RUNNER_TEMP/revision.json")
  for h in "$revision_host" "$host"; do
    curl --fail --silent --show-error --max-time 120 "https://$h/api/health/ready" | jq -e '.status=="ok"' >/dev/null
    curl --fail --silent --show-error --max-time 120 "https://$h/api/health" | jq -e '.status=="ok" and .database=="postgresql" and .demo==false' >/dev/null
  done
  azapp ingress traffic set --revision-weight "$revision=100" -o none
  curl --fail --silent --show-error --max-time 120 "https://$host/api/health/ready" | jq -e '.status=="ok"' >/dev/null
  curl --fail --silent --show-error --max-time 120 "https://$host/api/health" | jq -e '.status=="ok" and .database=="postgresql" and .demo==false' >/dev/null
  echo "Healthy named baseline: $revision. Verify secure cookies, ingress peers and rate limits."
  ;;
oidc)
  confirm oidc
  : "${AZURE_CLIENT_ID:?Create dedicated Entra app/SP once as documented; reuse client ID on reruns}"
  [[ -n "${AZURE_FEDERATED_SUBJECT:-}" ]] || fail 'Set the exact reviewed GitHub staging OIDC subject.'
  python3 - "$REPO" "$AZURE_FEDERATED_SUBJECT" <<'PY'
import re, sys
owner, repo = sys.argv[1].split('/')
subject = sys.argv[2]
legacy = 'repo:' + owner + '/' + repo + ':environment:staging'
immutable = r'repo:' + re.escape(owner) + r'@[0-9]+/' + re.escape(repo) + r'@[0-9]+:environment:staging'
if subject != legacy and not re.fullmatch(immutable, subject):
    sys.exit('Federation subject must target this repository and staging environment.')
PY
  principal=$(graph sp show --id "$AZURE_CLIENT_ID" --query id -o tsv)
  graph app federated-credential list --id "$AZURE_CLIENT_ID" -o json > "$RUNNER_TEMP/federation.json"
  jq -n --arg subject "$AZURE_FEDERATED_SUBJECT" '{name:"harborx-staging",issuer:"https://token.actions.githubusercontent.com",subject:$subject,audiences:["api://AzureADTokenExchange"]}' > "$RUNNER_TEMP/federation-desired.json"
  if jq -e 'any(.[]; .name=="harborx-staging")' "$RUNNER_TEMP/federation.json" >/dev/null; then
    jq -e --slurpfile d "$RUNNER_TEMP/federation-desired.json" 'any(.[]; .name==$d[0].name and .issuer==$d[0].issuer and .subject==$d[0].subject and .audiences==$d[0].audiences)' "$RUNNER_TEMP/federation.json" >/dev/null || fail 'Federation drift.'
  else
    graph app federated-credential create --id "$AZURE_CLIENT_ID" --parameters "@$RUNNER_TEMP/federation-desired.json" -o none
  fi
  for spec in app job environment database; do
    case "$spec" in
      app) scope=$CA; actions='["Microsoft.App/containerApps/read","Microsoft.App/containerApps/write","Microsoft.App/containerApps/revisions/read"]';;
      job) scope=$MJ; actions='["Microsoft.App/jobs/read","Microsoft.App/jobs/start/action","Microsoft.App/jobs/executions/read"]';;
      environment) scope=$ENVIRONMENT_ID; actions='["Microsoft.App/managedEnvironments/read"]';;
      database) scope=$PG; actions='["Microsoft.DBforPostgreSQL/flexibleServers/read","Microsoft.DBforPostgreSQL/flexibleServers/firewallRules/read"]';;
    esac
    owned "$scope"
    role="HarborX-$AZURE_RESOURCE_GROUP-$spec-CD"
    az role definition list --name "$role" -o json > "$RUNNER_TEMP/definition.json"
    jq -n --arg name "$role" --arg root "$ROOT" --argjson actions "$actions" '{Name:$name,IsCustom:true,Description:"HarborX staging CD only",Actions:$actions,NotActions:[],DataActions:[],NotDataActions:[],AssignableScopes:[$root]}' > "$RUNNER_TEMP/role.json"
    if jq -e 'length>0' "$RUNNER_TEMP/definition.json" >/dev/null; then
      jq -e --argjson actions "$actions" --arg root "$ROOT" 'length==1 and .[0].assignableScopes==[$root] and (.[0].permissions|length)==1 and .[0].permissions[0].actions==$actions and (.[0].permissions[0].dataActions|length)==0 and (.[0].permissions[0].notActions|length)==0' "$RUNNER_TEMP/definition.json" >/dev/null || fail 'Role drift; inspect manually.'
    else
      az role definition create --role-definition "@$RUNNER_TEMP/role.json" -o none
    fi
    assign "$principal" "$role" "$scope"
  done
  ;;
github)
  command -v gh >/dev/null || fail 'Install/authenticate gh first.'
  : "${AZURE_CLIENT_ID:?Set dedicated OIDC client ID}"
  default=$(gh api "repos/$REPO" --jq .default_branch)
  echo "Configure staging environment to allow ONLY default branch: $default; protect sprint-2-dev; review approvals and disable bypass."
  echo 'This stage sets environment variables only; create/review protection rules first.'
  gh api "repos/$REPO/environments/staging" >/dev/null
  read -r -p "Type CONFIGURE $REPO to set staging variables: " answer
  [[ "$answer" == "CONFIGURE $REPO" ]] || fail 'Not confirmed.'
  tenant=$(az account show --query tenantId -o tsv)
  for pair in "AZURE_CLIENT_ID=$AZURE_CLIENT_ID" "AZURE_TENANT_ID=$tenant" "AZURE_SUBSCRIPTION_ID=$AZURE_SUBSCRIPTION_ID" "AZURE_RESOURCE_GROUP=$AZURE_RESOURCE_GROUP" "AZURE_LOCATION=eastasia" "GHCR_IMAGE=$GHCR_IMAGE" "PG_SERVER=$PG_SERVER" "PG_DATABASE=$PG_DATABASE" "CONTAINER_APP=$CONTAINER_APP" "MIGRATION_JOB=$MIGRATION_JOB"; do
    gh variable set "${pair%%=*}" --body "${pair#*=}" --env staging --repo "$REPO"
  done
  ;;
*) fail 'Usage: bootstrap-azure-staging.sh {preflight|environment|postgres|setup-access|close-setup-access|discover|firewall|image|runtime|migrate|baseline|oidc|github}';;
esac
