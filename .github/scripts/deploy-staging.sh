#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
AZURE_LOCATION=${AZURE_LOCATION:-eastasia}
[[ "$AZURE_LOCATION" == eastasia && "$AZURE_RESOURCE_GROUP" == rg-harborx-staging ]]
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$SCRIPT_DIR/publish-staging-image.sh"
source "$SCRIPT_DIR/staging-azure.sh"
trap cleanup_registry EXIT

for key in RELEASE_SHA CI_RUN_ID GITHUB_REPOSITORY GITHUB_RUN_ID GITHUB_RUN_ATTEMPT \
  RUNNER_TEMP GITHUB_STEP_SUMMARY AZURE_SUBSCRIPTION_ID AZURE_RESOURCE_GROUP GHCR_IMAGE PG_SERVER PG_DATABASE CONTAINER_APP MIGRATION_JOB GITHUB_ACTOR; do
  test -n "${!key:-}" || { echo "Missing $key" >&2; exit 1; }
done
[[ "$RELEASE_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git rev-parse HEAD)" = "$RELEASE_SHA"

source "$SCRIPT_DIR/staging-release.sh"

azapp() { az containerapp "$@" --name "$CONTAINER_APP" --resource-group "$AZURE_RESOURCE_GROUP" --only-show-errors; }
azjob() { az containerapp job "$@" --name "$MIGRATION_JOB" --resource-group "$AZURE_RESOURCE_GROUP" --only-show-errors; }
health() {
  curl --fail --silent --show-error --connect-timeout 5 --max-time 15 "https://$1/api/health/ready" |
    jq -e '.status == "ok"' > /dev/null &&
  curl --fail --silent --show-error --connect-timeout 5 --max-time 15 "https://$1/api/health" |
    jq -e '.status == "ok" and .database == "postgresql" and .demo == false' > /dev/null
}
wait_health() {
  local host="$1"
  for ((i=0; i<30; i++)); do
    if health "$host"; then return 0; fi
    sleep 10
  done
  echo "Health verification failed: $host" >&2; return 1
}

fresh
publication_guard
app_file="$RUNNER_TEMP/staging-app.json"
job_file="$RUNNER_TEMP/staging-job.json"
azapp show > "$app_file"
azjob show > "$job_file"
# Fail closed: no implicit latest traffic rule, split traffic, sidecars or
# unconfigured TLS. Bootstrap owns infrastructure and all runtime settings.
jq -e --arg location "$AZURE_LOCATION" '(.location|ascii_downcase|gsub(" ";"")) == $location and
  .properties.workloadProfileName == "Consumption" and
  ((.properties.configuration.registries // []) | length) == 0 and
  .properties.configuration.activeRevisionsMode == "Multiple" and
  .properties.configuration.ingress.allowInsecure == false and
  .properties.configuration.ingress.targetPort == 5000 and
  (.properties.configuration.ingress.traffic | map(select(.weight > 0)) | length) == 1 and
  all(.properties.configuration.ingress.traffic[];
    (.weight == 0 or .weight == 100) and (.latestRevision // false) == false and
    (.label // "") == "" and (.revisionName | length) > 0)' "$app_file" > /dev/null
previous=$(jq -r '.properties.configuration.ingress.traffic[] | select(.weight == 100) | .revisionName' "$app_file")
public_host=$(jq -r '.properties.configuration.ingress.fqdn' "$app_file")
azapp revision show --revision "$previous" > "$RUNNER_TEMP/previous.json"
jq -e '.properties.active == true and .properties.healthState == "Healthy"' "$RUNNER_TEMP/previous.json" > /dev/null
previous_host=$(jq -r '.properties.fqdn' "$RUNNER_TEMP/previous.json")
wait_health "$previous_host"
jq -e '.properties.template.containers[0].probes |
  any(.[]; .type == "Readiness" and .httpGet.path == "/api/health/ready" and .httpGet.port == 5000) and
  any(.[]; .type == "Liveness" and .httpGet.path == "/api/health/live" and .httpGet.port == 5000)' "$RUNNER_TEMP/previous.json" > /dev/null

# Copy from the serving revision, not an unpromoted latest template.
for file in "$RUNNER_TEMP/previous.json" "$job_file"; do
  jq -e '
    .properties.template |
    (.containers | length) == 1 and
    .containers[0].resources.cpu == 0.25 and .containers[0].resources.memory == "0.5Gi" and ((.initContainers // []) | length) == 0 and
    (.containers[0].env | from_entries |
      .NODE_ENV == "production" and .DEMO_SEED == "false" and
      .DATABASE_SSL_MODE == "verify-full") and
    any(.containers[0].env[]; .name == "DATABASE_URL" and (.secretRef | length) > 0)
  ' "$file" > /dev/null
done
jq -e --arg location "$AZURE_LOCATION" '(.location|ascii_downcase|gsub(" ";"")) == $location and
  .properties.workloadProfileName == "Consumption" and
  ((.properties.configuration.registries // []) | length) == 0 and
  .properties.configuration.triggerType == "Manual" and
  .properties.configuration.replicaTimeout <= 600 and
  .properties.configuration.replicaRetryLimit == 0 and
  .properties.configuration.manualTriggerConfig.parallelism == 1 and
  .properties.configuration.manualTriggerConfig.replicaCompletionCount == 1' "$job_file" > /dev/null
test "$(jq -r '.properties.environmentId' "$job_file")" = "$(jq -r '.properties.environmentId // .properties.managedEnvironmentId' "$app_file")"

jq -e '.properties.template.scale.minReplicas == 0 and .properties.template.scale.maxReplicas == 1' "$RUNNER_TEMP/previous.json" >/dev/null
check_network
publish_image
printf 'Image: `%s`\nPrevious revision: `%s`\n' "$image" "$previous" >> "$GITHUB_STEP_SUMMARY"

fresh
# An execution-specific override leaves the bootstrapped Job definition intact.
# JSON is valid YAML; retain runtime env, secret refs, resources and volumes.
template="$RUNNER_TEMP/migration-template.json"
jq --arg image "$image" '.properties.template |
  .containers[0].image = $image |
  .containers[0].command = ["node", "backend/scripts/migrate.js"] |
  .containers[0].args = []' "$job_file" > "$template"
check_network
verify_database_tls "$image"
fresh
execution=$(run_job_template "$template")
printf 'Migration execution: `%s`\n' "$execution" >> "$GITHUB_STEP_SUMMARY"

fresh
suffix="s${RELEASE_SHA:0:12}-r${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
candidate="$CONTAINER_APP--$suffix"
rollback() {
  local code=$?
  trap - EXIT
  if ((code != 0)); then
    echo "Release failed; restoring $previous." >&2
    if azapp ingress traffic set --revision-weight "$previous=100" -o none && wait_health "$previous_host"; then
      printf 'Rollback: traffic restored to `%s`. Database migrations were not reversed.\n' "$previous" >> "$GITHUB_STEP_SUMMARY"
    else
      echo 'ROLLBACK FAILED: operator intervention required.' >&2
    fi
  fi
  cleanup_registry
  exit "$code"
}
trap rollback EXIT
# Patch only the versioned template. Some CLI revision-copy versions take the
# containers from the latest template even when --from-revision is specified.
app_id=$(jq -r '.id' "$app_file")
jq --arg image "$image" --arg suffix "$suffix" --arg appName "$CONTAINER_APP" --arg location "$AZURE_LOCATION" --slurpfile app "$app_file" '
  ($app[0].properties.configuration.secrets // [] | map(.name)) as $secrets |
  {location: $location, properties: {template: .properties.template}} |
  # Revision APIs may prefix secret refs with the app name. Resolve against
  # existing secret names, preserving already-valid refs and rejecting unknowns.
  walk(if type == "object" and has("secretRef") then
    .secretRef as $ref |
    if ($secrets | index($ref)) != null then .
    elif ($ref | startswith($appName + "-")) and
      ($secrets | index($ref | ltrimstr($appName + "-"))) != null
    then .secretRef = ($ref | ltrimstr($appName + "-"))
    else error("Unknown revision secret reference") end
  else . end) |
  # CLI readback can include newer scale fields rejected by API 2024-03-01.
  .properties.template.scale |= with_entries(
    select(.key == "minReplicas" or .key == "maxReplicas" or .key == "rules")) |
  .properties.template.containers[0].image = $image |
  .properties.template.revisionSuffix = $suffix' "$RUNNER_TEMP/previous.json" > "$RUNNER_TEMP/candidate-patch.json"
az rest --method patch --uri "https://management.azure.com$app_id?api-version=2024-03-01" \
  --body "@$RUNNER_TEMP/candidate-patch.json" --only-show-errors -o none
# Explicit pinned traffic keeps the candidate at zero while checking it directly.
candidate_host=''
for ((i=0; i<60; i++)); do
  if azapp revision show --revision "$candidate" > "$RUNNER_TEMP/candidate.json" &&
    jq -e --arg image "$image" '.properties.healthState == "Healthy" and
    .properties.template.containers[0].image == $image and
    (.properties.fqdn | length) > 0' "$RUNNER_TEMP/candidate.json" > /dev/null; then
    candidate_host=$(jq -r '.properties.fqdn' "$RUNNER_TEMP/candidate.json")
    break
  fi
  sleep 10
done
test -n "$candidate_host"
wait_health "$candidate_host"
fresh
check_network
azapp ingress traffic set --revision-weight "$candidate=100" -o none
azapp show | jq -e --arg candidate "$candidate" '
  [.properties.configuration.ingress.traffic[] | select(.weight > 0)] |
  length == 1 and .[0].revisionName == $candidate and .[0].weight == 100' > /dev/null
wait_health "$public_host"
printf 'Promoted revision: `%s`\nRollback target: `%s`\n' "$candidate" "$previous" >> "$GITHUB_STEP_SUMMARY"
# Keep the previous revision active for manual rollback. No schema rollback.
trap - EXIT
cleanup_registry
