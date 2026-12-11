#!/usr/bin/env bash
# Shared read-only networking checks and execution-specific TLS probe.
check_network() {
  local directory="$RUNNER_TEMP/network"
  mkdir -p "$directory"
  azapp show > "$directory/app.json"
  azjob show > "$directory/job.json"
  az postgres flexible-server show -g "$AZURE_RESOURCE_GROUP" -n "$PG_SERVER" --only-show-errors -o json > "$directory/pg.json"
  az postgres flexible-server firewall-rule list -g "$AZURE_RESOURCE_GROUP" --server-name "$PG_SERVER" --only-show-errors -o json > "$directory/firewall.json"
  local environment_id
  environment_id=$(jq -r '.properties.environmentId // .properties.managedEnvironmentId' "$directory/app.json")
  [[ "$environment_id" == "/subscriptions/$AZURE_SUBSCRIPTION_ID/resourceGroups/$AZURE_RESOURCE_GROUP/providers/Microsoft.App/managedEnvironments/"* ]] || {
    echo 'Environment must belong to HarborX staging.' >&2; return 1;
  }
  az resource show --ids "$environment_id" --only-show-errors -o json > "$directory/environment.json"
  python3 "$SCRIPT_DIR/staging_contract.py" network "$directory"
}
run_job_template() {
  local template=$1 executions="$RUNNER_TEMP/executions.json" execution status=Running
  azjob execution list > "$executions" || return 1
  jq -e 'all(.[]; .properties.status=="Succeeded" or .properties.status=="Failed" or .properties.status=="Stopped")' "$executions" >/dev/null || {
    echo 'Outstanding/unknown job execution; inspect/stop it before retry.' >&2; return 1;
  }
  execution=$(azjob start --yaml "$template" --query name -o tsv) || return 1
  [[ -n "$execution" && "$execution" != null ]] || return 1
  for ((i=0; i<72; i++)); do
    status=$(azjob execution show --job-execution-name "$execution" --query properties.status -o tsv) || return 1
    case "$status" in
      Succeeded) printf '%s\n' "$execution"; return 0;;
      Failed|Stopped|Degraded) echo "Job execution $execution $status; traffic unchanged." >&2; return 1;;
    esac
    sleep 10
  done
  echo "Job execution $execution timed out; inspect/stop before retry." >&2
  return 1
}
verify_database_tls() {
  local probe="$RUNNER_TEMP/tls-probe.json" host
  host=$(jq -er '.fullyQualifiedDomainName // .properties.fullyQualifiedDomainName' "$RUNNER_TEMP/network/pg.json")
  jq -e --arg host "$host" --arg db "$PG_DATABASE" '.properties.template.containers[0].env | from_entries | .HARBORX_PG_HOST==$host and .HARBORX_DATABASE==$db and .DATABASE_SSL_MODE=="verify-full"' "$job_file" >/dev/null || {
    echo 'Job must target the reviewed PostgreSQL host/database with verify-full TLS.' >&2; return 1;
  }
  python3 "$SCRIPT_DIR/staging_contract.py" probe "$job_file" "$1" "$probe"
  run_job_template "$probe" >/dev/null
}
