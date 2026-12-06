#!/usr/bin/env bash
# Assigns Ledgerly app roles to a user (the free Entra tier has no group-based assignment).
#
#   ./scripts/entra-assign-role.sh <user> <Role> [Role ...]
#
# <user> is "me", a user principal name, or a user object ID. Roles: Employee Manager Finance Admin.
# The user must sign out and back in to receive a token with the new roles.
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <me|upn|object-id> <Role> [Role ...]" >&2
  exit 1
fi

GRAPH="https://graph.microsoft.com/v1.0"
USER_REF="$1"
shift

if [[ "$USER_REF" == "me" ]]; then
  USER_ID=$(az ad signed-in-user show --query id -o tsv)
else
  USER_ID=$(az ad user show --id "$USER_REF" --query id -o tsv)
fi

API_APP_ID=$(az ad app list --filter "displayName eq 'Ledgerly API'" --query '[0].appId' -o tsv)
API_SP_ID=$(az ad sp show --id "$API_APP_ID" --query id -o tsv)
EXISTING=$(az rest --method GET --uri "$GRAPH/servicePrincipals/$API_SP_ID/appRoleAssignedTo" \
  --query "value[?principalId=='$USER_ID'].appRoleId" -o tsv)

for role in "$@"; do
  ROLE_ID=$(az ad app show --id "$API_APP_ID" --query "appRoles[?value=='$role'].id | [0]" -o tsv)
  if [[ -z "$ROLE_ID" ]]; then
    echo "Unknown role: $role" >&2
    exit 1
  fi
  if grep -q "$ROLE_ID" <<<"$EXISTING"; then
    echo "$role: already assigned"
    continue
  fi
  az rest --method POST --uri "$GRAPH/servicePrincipals/$API_SP_ID/appRoleAssignedTo" \
    --headers 'Content-Type=application/json' --output none \
    --body "{\"principalId\":\"$USER_ID\",\"resourceId\":\"$API_SP_ID\",\"appRoleId\":\"$ROLE_ID\"}"
  echo "$role: assigned"
done
