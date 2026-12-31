#!/usr/bin/env bash
# Creates or updates the public demo in Azure. Made for the Cloud Shell of the Azure portal, which is already signed in.
# Elsewhere it needs Linux or WSL, with the Azure CLI and jq; Git Bash on Windows does not work.
# Running it again is safe: it keeps the data, the images in use, the domains, the secrets and the date of the budget.
#
#   ALERT_EMAIL=you@example.com GITHUB_REPOSITORY=owner/name infra/deploy.sh
#
# The first time it also needs INTEGRITY_KEY, the private key that signs the seals of the history. The script does not
# create one: docs/deploy.md says how, without leaving it in the history of the terminal. Later the app keeps the one it
# has. To change it on purpose, add ROTATE_INTEGRITY_KEY=yes.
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

# Prints the public key of a private one, or fails when it is not what the API reads: P-256 in PKCS#8, base64, one line.
# The key goes through pipes and never as an argument, which the whole machine could see.
public_key() {
  local start public
  start=$(printf %s "$1" | base64 -d 2>/dev/null | od -An -v -tx1 | tr -d ' \n')
  case "$start" in
    30??0201003013* | 3081??0201003013*) ;;
    *) return 1 ;;
  esac
  public=$(printf %s "$1" | base64 -d | openssl pkey -inform DER -pubout -outform DER 2>/dev/null | base64 -w0)
  # What the public keys of this curve start with.
  case "$public" in
    MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE*) printf %s "$public" ;;
    *) return 1 ;;
  esac
}
missing_key() {
  cat >&2 <<'TEXT'
Nothing was deployed: the key that signs the seals of the history is missing.
If the demo had one, use that same one: with another, its history would look as if someone had rewritten it.
Put it in INTEGRITY_KEY as docs/deploy.md says ("The key of the seals") and run this again.
TEXT
  exit 1
}
integrity_key="${INTEGRITY_KEY:-}"
unset INTEGRITY_KEY
if [ -n "$integrity_key" ] && ! public_key "$integrity_key" >/dev/null; then
  echo 'Nothing was deployed: INTEGRITY_KEY is not a P-256 private key in PKCS#8, base64 and on one line (see docs/deploy.md).' >&2
  exit 1
fi
group_exists=$(az group exists --name "$RESOURCE_GROUP" --output tsv)
# Known at once, before the minutes that the services take.
if [ -z "$integrity_key" ] && [ "$group_exists" != true ]; then missing_key; fi

echo "Subscription: $(az account show --query name --output tsv)"
echo "GitHub may deploy with the subject: $GITHUB_SUBJECT"

echo 'Registering the services (the first time takes a few minutes)...'
for provider in Microsoft.App Microsoft.Sql Microsoft.ManagedIdentity Microsoft.Insights Microsoft.Consumption; do
  az provider register --namespace "$provider" --wait
done

# What exists wins, so that running this again does not go back to an older version.
registry="ghcr.io/$(tr '[:upper:]' '[:lower:]' <<<"$GITHUB_REPOSITORY")"
# The template replaces the whole app, so the domains it has must go back in, or it would lose them. That is why a
# failure to read an app that exists stops everything here.
app='{}'
found=
if [ "$group_exists" = true ]; then
  found=$(az containerapp list --resource-group "$RESOURCE_GROUP" --query "[?name=='$NAME'].name" --output tsv)
fi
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
# And the key of the seals, with the public keys of before. Losing it, or changing it without noticing, would leave the
# history without seals or looking as if someone had rewritten it.
trusted_keys=$(jq -c '[.properties.template.containers[0].env // [] | .[]
  | select(.name | startswith("Integrity__TrustedPublicKeys__"))]
  | sort_by(.name | ltrimstr("Integrity__TrustedPublicKeys__") | tonumber) | map(.value)' <<<"$app")
current_key=
if jq -e '.properties.configuration.secrets // [] | any(.name == "integrity-key")' <<<"$app" >/dev/null; then
  current_key=$(az containerapp secret show --resource-group "$RESOURCE_GROUP" --name "$NAME" --secret-name integrity-key \
    --query value --output tsv)
  [ -n "$current_key" ] || { echo 'Nothing was deployed: the key of the seals that the app has cannot be read.' >&2; exit 1; }
fi
if [ -z "$integrity_key" ]; then
  [ -n "$current_key" ] || missing_key
  integrity_key="$current_key"
  echo 'Key of the seals: the one that the app has'
elif [ -z "$current_key" ]; then
  echo 'Key of the seals: the one in INTEGRITY_KEY; the app had none'
else
  current_public=$(public_key "$current_key") || { echo 'Nothing was deployed: the key of the seals that the app has is not valid.' >&2; exit 1; }
  if [ "$current_public" = "$(public_key "$integrity_key")" ]; then
    echo 'Key of the seals: the same that the app has'
  elif [ "${ROTATE_INTEGRITY_KEY:-}" = yes ]; then
    trusted_keys=$(jq -c --arg old "$current_public" 'if index($old) then . else . + [$old] end' <<<"$trusted_keys")
    echo 'Key of the seals: a new one; what the previous one signed is still verified'
  else
    echo 'Nothing was deployed: INTEGRITY_KEY is not the key that the app has. Leave it out to keep that one.' >&2
    echo 'To change it on purpose, add ROTATE_INTEGRITY_KEY=yes.' >&2
    exit 1
  fi
fi

az group create --name "$RESOURCE_GROUP" --location "$LOCATION" --output none

# In a file that only this user reads: the arguments of a command are visible to the whole machine.
parameters=$(mktemp)
trap 'rm -f "$parameters"' EXIT
SECRET="$proxy_secret" KEY="$integrity_key" jq -n '{proxySecret: {value: env.SECRET}, integrityKey: {value: env.KEY}}' >"$parameters"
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
    integrityTrustedKeys="$trusted_keys" \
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
