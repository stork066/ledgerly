#!/usr/bin/env bash
# Provisions the infrastructure, builds and pushes the API image, and publishes the web app.
#
#   ./scripts/deploy.sh [prod|dev]
#
# Requires: `az login` with Owner on the subscription, Docker running, Node 22+. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_NAME="${1:-prod}"
# Central US: the only US Static Web Apps region where this subscription may create PostgreSQL.
LOCATION="${LOCATION:-centralus}"
RG="rg-ledgerly-$ENV_NAME"
DEPLOYMENT="ledgerly-$ENV_NAME"
PARAMS="infra/main.$ENV_NAME.bicepparam"
CONTAINER_APP="ca-ledgerly-api-$ENV_NAME"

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

# Keep the image that is currently running (CI may have shipped a newer one). Empty on first run,
# which makes the template skip the Container App until an image exists.
API_IMAGE=$(az resource show -g "$RG" -n "$CONTAINER_APP" --resource-type Microsoft.App/containerApps \
  --query 'properties.template.containers[0].image' -o tsv 2>/dev/null || true)
export API_IMAGE

echo "==> Infrastructure"
deploy_infra

echo "==> API image"
TAG="$(git rev-parse --short HEAD)-$(date +%Y%m%d%H%M%S)"
API_IMAGE="$(output registryLoginServer)/ledgerly-api:$TAG"
az acr login -n "$(output registryName)"
docker build --platform linux/amd64 -f apps/api/Dockerfile --build-arg "GIT_SHA=$TAG" -t "$API_IMAGE" --push .

echo "==> API (Container App) -> $API_IMAGE"
deploy_infra

echo "==> Web app"
API_URL=$(output apiUrl)
WEB_URL=$(output webUrl)
VITE_ENTRA_TENANT_ID=$(output entraTenantId)
VITE_ENTRA_SPA_CLIENT_ID=$(output entraSpaClientId)
VITE_ENTRA_API_SCOPE="api://$(output entraApiClientId)/access_as_user"
VITE_API_BASE_URL="$API_URL"
export VITE_ENTRA_TENANT_ID VITE_ENTRA_SPA_CLIENT_ID VITE_ENTRA_API_SCOPE VITE_API_BASE_URL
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
