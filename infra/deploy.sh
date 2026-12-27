#!/usr/bin/env bash
# Creates or updates the public demo in Azure. Made for the Cloud Shell of the Azure portal, which is already signed in.
# Elsewhere it needs Linux or WSL, with the Azure CLI and jq; Git Bash on Windows does not work.
# Running it again is safe: it keeps the data, the images in use, the domains, the proxy secret and the date of the budget.
#
#   ALERT_EMAIL=you@example.com GITHUB_REPOSITORY=owner/name infra/deploy.sh
#
# Optional: PROXY_SECRET, the value that Vercel has with that name (without it, the app keeps the one it has),
# LOCATION (eastus2), RESOURCE_GROUP (stockpilot-demo), IMAGE_TAG (latest) and, when the repository is
# private, GITHUB_SUBJECT with the text that the "Deploy" job of the CI workflow prints. Use the same LOCATION every time.
set -euo pipefail

: "${ALERT_EMAIL:?Set ALERT_EMAIL to the address that receives the alerts.}"
: "${GITHUB_REPOSITORY:?Set GITHUB_REPOSITORY to owner/name.}"
LOCATION="${LOCATION:-eastus2}"
RESOURCE_GROUP="${RESOURCE_GROUP:-stockpilot-demo}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
NAME=stockpilot
export AZURE_EXTENSION_USE_DYNAMIC_INSTALL=yes_without_prompt
cd "$(dirname "$0")"

# Repositories created or renamed after July 15, 2026 have the ids in the subject of their tokens:
# https://docs.github.com/actions/reference/security/oidc#immutable-subject-claims
github_subject() {
  local answer
  if ! answer=$(curl -fsS "https://api.github.com/repos/$GITHUB_REPOSITORY"); then
    echo "GitHub does not show $GITHUB_REPOSITORY. If it is private, set GITHUB_SUBJECT (see docs/deploy.md)." >&2
    return 1
  fi
  jq -r 'if .created_at > "2026-07-15" then "repo:\(.owner.login)@\(.owner.id)/\(.name)@\(.id):ref:refs/heads/main"
         else "repo:\(.full_name):ref:refs/heads/main" end' <<<"$answer"
}
GITHUB_SUBJECT="${GITHUB_SUBJECT:-$(github_subject)}"

echo "Subscription: $(az account show --query name --output tsv)"
echo "GitHub may deploy with the subject: $GITHUB_SUBJECT"

echo 'Registering the services (the first time takes a few minutes)...'
for provider in Microsoft.App Microsoft.Sql Microsoft.ManagedIdentity Microsoft.Insights Microsoft.Consumption; do
  az provider register --namespace "$provider" --wait
done

az group create --name "$RESOURCE_GROUP" --location "$LOCATION" --output none

# What exists wins, so that running this again does not go back to an older version.
registry="ghcr.io/$(tr '[:upper:]' '[:lower:]' <<<"$GITHUB_REPOSITORY")"
# The template replaces the whole app, so the domains it has must go back in, or it would lose them. That is why a
# failure to read an app that exists stops everything here.
app='{}'
found=$(az containerapp list --resource-group "$RESOURCE_GROUP" --query "[?name=='$NAME'].name" --output tsv)
if [ -n "$found" ]; then
  app=$(az containerapp show --resource-group "$RESOURCE_GROUP" --name "$NAME" --output json)
fi
app_image=$(jq -r '.properties.template.containers[0].image // empty' <<<"$app")
custom_domains=$(jq -c '[.properties.configuration.ingress.customDomains // [] | .[]
  | {name, bindingType, certificateId} | with_entries(select(.value != null))]' <<<"$app")
echo "Domains of your own to keep: $(jq -r 'if . == [] then "none" else map(.name) | join(", ") end' <<<"$custom_domains")"
# So does the secret that it shares with the host of the web app. A new value comes in the variable.
proxy_secret="${PROXY_SECRET:-}"
if [ -z "$proxy_secret" ] && jq -e '.properties.configuration.secrets // [] | any(.name == "proxy-secret")' <<<"$app" >/dev/null; then
  proxy_secret=$(az containerapp secret show --resource-group "$RESOURCE_GROUP" --name "$NAME" --secret-name proxy-secret \
    --query value --output tsv)
  [ -n "$proxy_secret" ] || { echo 'The proxy secret of the app cannot be read.' >&2; exit 1; }
fi
echo "Secret shared with the host of the web app: $([ -n "$proxy_secret" ] && echo yes || echo no)"
# In a file that only this user reads: the arguments of a command are visible to the whole machine.
parameters=$(mktemp)
trap 'rm -f "$parameters"' EXIT
SECRET="$proxy_secret" jq -n '{proxySecret: {value: env.SECRET}}' >"$parameters"
tools_image=$(az containerapp job show --resource-group "$RESOURCE_GROUP" --name "$NAME-tools" \
  --query 'properties.template.containers[0].image' --output tsv 2>/dev/null || true)
budget_start=$(az consumption budget show --resource-group "$RESOURCE_GROUP" --budget-name "$NAME-budget" \
  --query timePeriod.startDate --output tsv 2>/dev/null || true)

echo 'Creating or updating the resources...'
outputs=$(az deployment group create --resource-group "$RESOURCE_GROUP" --name "$NAME" --template-file main.bicep \
  --parameters "@$parameters" \
  --parameters \
    name="$NAME" \
    appImage="${app_image:-$registry/app:$IMAGE_TAG}" \
    toolsImage="${tools_image:-$registry/tools:$IMAGE_TAG}" \
    customDomains="$custom_domains" \
    githubSubject="$GITHUB_SUBJECT" \
    alertEmail="$ALERT_EMAIL" \
    budgetStart="${budget_start:-$(date -u +%Y-%m-01T00:00:00Z)}" \
  --query properties.outputs --output json)
output() { jq -r ".$1.value" <<<"$outputs"; }

RESOURCE_GROUP="$RESOURCE_GROUP" JOB="$(output jobName)" ./run-tools.sh
./check-demo.sh "$(output url)"

cat <<TEXT

The demo is at $(output url)
$(jq -r '.[] | "and at https://\(.name)"' <<<"$custom_domains")
$([ -z "${PROXY_SECRET:-}" ] || echo "If you changed PROXY_SECRET, restart the app to use it: see docs/deploy.md.")

To deploy from GitHub, create these secrets in the repository
(Settings > Secrets and variables > Actions > Secrets). They open nothing by themselves;
as secrets, GitHub hides them in the logs of the workflow, which are public in a public repository:

  AZURE_CLIENT_ID        $(output githubClientId)
  AZURE_TENANT_ID        $(output tenantId)
  AZURE_SUBSCRIPTION_ID  $(output subscriptionId)
TEXT

if [ "$RESOURCE_GROUP" != stockpilot-demo ]; then
  echo
  echo "And, in the Variables tab, AZURE_RESOURCE_GROUP with the value $RESOURCE_GROUP"
fi
