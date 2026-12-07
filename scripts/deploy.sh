#!/usr/bin/env bash
# Provisions the infrastructure, builds the API image in Azure, and publishes the web app.
#
#   ./scripts/deploy.sh [prod|dev]
#
# Requires: `az login` with Owner on the subscription and Node 22+. Docker is not needed.
# Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_NAME="${1:-prod}"
# Central US: the only US Static Web Apps region where this subscription may create PostgreSQL.
LOCATION="${LOCATION:-centralus}"
RG="rg-ledgerly-$ENV_NAME"
DEPLOYMENT="ledgerly-$ENV_NAME"
PARAMS="infra/main.$ENV_NAME.bicepparam"

output() {
  az deployment group show -g "$RG" -n "$DEPLOYMENT" --query "properties.outputs.$1.value" -o tsv
}

deploy_infra() {
  az deployment group create -g "$RG" -n "$DEPLOYMENT" -p "$PARAMS" --output none
}

echo "==> Resource group $RG ($LOCATION)"
az group create -n "$RG" -l "$LOCATION" --output none

# The Postgres admin password is generated once and afterwards always read back from Key Vault,
# so it never exists in a file, in git, or in shell history.
KV_NAME=$(az keyvault list -g "$RG" --query '[0].name' -o tsv)
if [[ -n "$KV_NAME" ]]; then
  PG_ADMIN_PASSWORD=$(az keyvault secret show --vault-name "$KV_NAME" -n pg-admin-password --query value -o tsv)
else
  PG_ADMIN_PASSWORD="Lg1$(openssl rand -hex 20)"
fi
export PG_ADMIN_PASSWORD
DEPLOYER_OBJECT_ID=$(az ad signed-in-user show --query id -o tsv)
export DEPLOYER_OBJECT_ID

# Whoever signs up with this address becomes the first Admin. Defaults to the person deploying.
BOOTSTRAP_ADMIN_EMAIL="${BOOTSTRAP_ADMIN_EMAIL:-$(az account show --query user.name -o tsv)}"
export BOOTSTRAP_ADMIN_EMAIL

# First run only: create everything except the Container App, which needs an image to exist.
REGISTRY=$(az acr list -g "$RG" --query '[0].name' -o tsv)
if [[ -z "$REGISTRY" ]]; then
  echo "==> Infrastructure (first run)"
  export API_IMAGE=''
  deploy_infra
  REGISTRY=$(output registryName)
fi

# Built by Azure Container Registry from the uploaded source, so no local Docker is involved.
echo "==> API image (built in Azure)"
TAG="$(git rev-parse --short HEAD)-$(date +%Y%m%d%H%M%S)"
az acr build -r "$REGISTRY" -t "ledgerly-api:$TAG" -f apps/api/Dockerfile \
  --build-arg "GIT_SHA=$TAG" --platform linux/amd64 .
API_IMAGE="$(az acr show -n "$REGISTRY" --query loginServer -o tsv)/ledgerly-api:$TAG"
export API_IMAGE

echo "==> Infrastructure and API (Container App) -> $API_IMAGE"
deploy_infra

echo "==> Web app"
API_URL=$(output apiUrl)
WEB_URL=$(output webUrl)
export VITE_API_BASE_URL="$API_URL"
VITE_RECEIPTS_ORIGIN=$(output storageBlobOrigin)
export VITE_RECEIPTS_ORIGIN
npm run build -w @ledgerly/shared
npm run build -w @ledgerly/web

SWA_CLI_DEPLOYMENT_TOKEN=$(az staticwebapp secrets list -g "$RG" -n "$(output staticWebAppName)" \
  --query properties.apiKey -o tsv)
export SWA_CLI_DEPLOYMENT_TOKEN
npx --yes @azure/static-web-apps-cli@2 deploy apps/web/dist --env production

echo "==> Smoke test"
curl -fsS --retry 10 --retry-delay 5 --retry-all-errors "$API_URL/readyz"
echo
echo
echo "Web: $WEB_URL"
echo "API: $API_URL"
echo "First admin: sign up at the web URL as $BOOTSTRAP_ADMIN_EMAIL"
