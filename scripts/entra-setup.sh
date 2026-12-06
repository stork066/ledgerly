#!/usr/bin/env bash
# Creates (or updates) the two Entra ID app registrations Ledgerly needs. Safe to re-run.
#
#   ./scripts/entra-setup.sh [web-origin ...]
#
# Each web origin (for example https://my-app.azurestaticapps.net) is registered as a sign-in
# redirect URI in addition to http://localhost:5173. Requires `az login` as a tenant admin.
set -euo pipefail

API_NAME="Ledgerly API"
SPA_NAME="Ledgerly Web"
GRAPH="https://graph.microsoft.com/v1.0"
MS_GRAPH_APP_ID="00000003-0000-0000-c000-000000000000"

# Fixed IDs keep this script idempotent. They only need to be unique within the app registration.
SCOPE_ID="285d291d-6056-4664-b410-56894f326f8c"
ROLE_EMPLOYEE_ID="3e26c76c-ac68-40de-901c-b33c4c0296f2"
ROLE_MANAGER_ID="cf370b5a-8019-400b-82b1-e0c4e3e0b542"
ROLE_FINANCE_ID="1ef81d11-0a97-412c-9c47-b9428e8eff4f"
ROLE_ADMIN_ID="33b3e113-e445-484b-996c-04b295a01f0a"

TENANT_ID=$(az account show --query tenantId -o tsv)

ensure_app() { # display name -> appId
  local app_id
  app_id=$(az ad app list --filter "displayName eq '$1'" --query '[0].appId' -o tsv)
  if [[ -z "$app_id" ]]; then
    app_id=$(az ad app create --display-name "$1" --sign-in-audience AzureADMyOrg --query appId -o tsv)
  fi
  echo "$app_id"
}

ensure_sp() { # appId -> service principal object id
  az ad sp show --id "$1" --query id -o tsv 2>/dev/null || az ad sp create --id "$1" --query id -o tsv
}

patch_app() { # application object id, JSON body
  az rest --method PATCH --uri "$GRAPH/applications/$1" \
    --headers 'Content-Type=application/json' --body "$2" --output none
}

echo "Tenant: $TENANT_ID"

# --- 1. App registrations (single tenant) -------------------------------------------------------
API_APP_ID=$(ensure_app "$API_NAME")
SPA_APP_ID=$(ensure_app "$SPA_NAME")
API_OBJECT_ID=$(az ad app show --id "$API_APP_ID" --query id -o tsv)
SPA_OBJECT_ID=$(az ad app show --id "$SPA_APP_ID" --query id -o tsv)

# --- 2. API: v2 tokens, the access_as_user scope, and the four app roles ------------------------
SCOPE_JSON=$(cat <<JSON
{
  "id": "$SCOPE_ID",
  "value": "access_as_user",
  "type": "User",
  "isEnabled": true,
  "adminConsentDisplayName": "Access Ledgerly as the signed-in user",
  "adminConsentDescription": "Allows the Ledgerly web app to call the Ledgerly API on behalf of the signed-in user.",
  "userConsentDisplayName": "Access Ledgerly on your behalf",
  "userConsentDescription": "Allows the Ledgerly web app to call the Ledgerly API on your behalf."
}
JSON
)

role_json() { # id, value, description
  echo "{\"id\":\"$1\",\"value\":\"$2\",\"displayName\":\"$2\",\"description\":\"$3\",\"allowedMemberTypes\":[\"User\"],\"isEnabled\":true}"
}

patch_app "$API_OBJECT_ID" "$(cat <<JSON
{
  "identifierUris": ["api://$API_APP_ID"],
  "api": { "requestedAccessTokenVersion": 2, "oauth2PermissionScopes": [$SCOPE_JSON] },
  "appRoles": [
    $(role_json "$ROLE_EMPLOYEE_ID" Employee "Create and submit own expense reports"),
    $(role_json "$ROLE_MANAGER_ID" Manager "Approve, reject or return reports of direct reports"),
    $(role_json "$ROLE_FINANCE_ID" Finance "Final approval, reimbursement and export"),
    $(role_json "$ROLE_ADMIN_ID" Admin "Manage policy rules, roles and managers")
  ],
  "optionalClaims": { "accessToken": [{ "name": "email", "essential": false }] }
}
JSON
)"

# Pre-authorize the SPA so users never see a consent prompt for the API scope. This is a second
# PATCH because the scope must exist before it can be referenced.
patch_app "$API_OBJECT_ID" "$(cat <<JSON
{
  "api": {
    "requestedAccessTokenVersion": 2,
    "oauth2PermissionScopes": [$SCOPE_JSON],
    "preAuthorizedApplications": [{ "appId": "$SPA_APP_ID", "delegatedPermissionIds": ["$SCOPE_ID"] }]
  }
}
JSON
)"

# --- 3. SPA: redirect URIs (auth code flow + PKCE) and requested permissions --------------------
REDIRECT_URIS="\"http://localhost:5173/redirect.html\""
for origin in "$@"; do
  REDIRECT_URIS+=", \"${origin%/}/redirect.html\""
done

patch_app "$SPA_OBJECT_ID" "$(cat <<JSON
{
  "spa": { "redirectUris": [$REDIRECT_URIS] },
  "requiredResourceAccess": [
    { "resourceAppId": "$API_APP_ID", "resourceAccess": [{ "id": "$SCOPE_ID", "type": "Scope" }] },
    {
      "resourceAppId": "$MS_GRAPH_APP_ID",
      "resourceAccess": [
        { "id": "37f7f235-527c-4136-accd-4a02d197296e", "type": "Scope" },
        { "id": "14dad69e-099b-42c9-810b-d002981feec1", "type": "Scope" },
        { "id": "7427e0e9-2fba-42fe-b0c0-848c9e6a8182", "type": "Scope" }
      ]
    }
  ]
}
JSON
)"

# --- 4. Service principals (the "Enterprise applications" side) ---------------------------------
API_SP_ID=$(ensure_sp "$API_APP_ID")
ensure_sp "$SPA_APP_ID" >/dev/null

# Only users who have been assigned an app role can get a token for the API.
az ad sp update --id "$API_SP_ID" --set appRoleAssignmentRequired=true

# Tenant-wide admin consent for openid/profile/offline_access so sign-in shows no consent screen.
# A brand-new service principal can take a few seconds to replicate, hence the retry.
for attempt in 1 2 3 4 5 6; do
  if az ad app permission admin-consent --id "$SPA_APP_ID" 2>/dev/null; then break; fi
  if [[ "$attempt" == 6 ]]; then echo "Admin consent failed; re-run this script." >&2; exit 1; fi
  sleep 10
done

cat <<EOF

Entra setup complete.

  Tenant ID        $TENANT_ID
  API client ID    $API_APP_ID
  SPA client ID    $SPA_APP_ID
  API scope        api://$API_APP_ID/access_as_user

apps/api/.env
  ENTRA_TENANT_ID=$TENANT_ID
  ENTRA_API_CLIENT_ID=$API_APP_ID

apps/web/.env.local
  VITE_ENTRA_TENANT_ID=$TENANT_ID
  VITE_ENTRA_SPA_CLIENT_ID=$SPA_APP_ID
  VITE_ENTRA_API_SCOPE=api://$API_APP_ID/access_as_user

Next: give users a role with ./scripts/entra-assign-role.sh <user> <Role> [Role ...]
EOF
