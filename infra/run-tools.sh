#!/usr/bin/env bash
# Runs the job that fills an empty database or applies the pending migrations, and waits for it to end.
#   RESOURCE_GROUP=stockpilot-demo infra/run-tools.sh
#   RESOURCE_GROUP=stockpilot-demo infra/run-tools.sh --reload    deletes everything and loads the demo data again
set -euo pipefail

: "${RESOURCE_GROUP:?Set RESOURCE_GROUP.}"
JOB="${JOB:-stockpilot-tools}"
export AZURE_EXTENSION_USE_DYNAMIC_INSTALL=yes_without_prompt

case "${1:-}" in
  '')
    execution=$(az containerapp job start --resource-group "$RESOURCE_GROUP" --name "$JOB" --query name --output tsv)
    ;;
  --reload)
    # The same container with one option changed, for this run only. The command line would take "--existing" for an
    # option of its own, so this calls the operation behind it:
    # https://learn.microsoft.com/rest/api/resource-manager/containerapps/jobs/start
    job=$(az containerapp job show --resource-group "$RESOURCE_GROUP" --name "$JOB" --output json)
    body=$(jq -c '{containers: [.properties.template.containers[0]
      | {name, image, env, resources: {cpu: .resources.cpu, memory: .resources.memory},
         args: (.args | map(if . == "--keep-data" then "--replace-data" else . end))}]}' <<<"$job")
    execution=$(az rest --method post --url "$(jq -r .id <<<"$job")/start?api-version=2024-03-01" --body "$body" \
      --query name --output tsv)
    ;;
  *)
    echo 'The only option is --reload.' >&2
    exit 2
    ;;
esac
echo "Preparing the database ($execution)..."

for _ in $(seq 1 180); do
  status=$(az containerapp job execution show --resource-group "$RESOURCE_GROUP" --name "$JOB" \
    --job-execution-name "$execution" --query properties.status --output tsv)
  case "$status" in
    Succeeded)
      echo 'The database is ready.'
      exit 0
      ;;
    Failed | Stopped | Degraded)
      echo "The job ended as $status. Its output, while Azure keeps it:" >&2
      echo "  az containerapp job logs show -g $RESOURCE_GROUP -n $JOB --container tools --execution $execution" >&2
      exit 1
      ;;
  esac
  sleep 10
done
echo 'The job is still running after 30 minutes.' >&2
exit 1
