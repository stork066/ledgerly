# Entra ID setup

Ledgerly signs users in with Microsoft Entra ID. Two app registrations are needed, both single-tenant. `scripts/entra-setup.sh` creates them; this page explains what it does so you can defend it or repeat it in the portal.

## Which tenant

The app registrations must live in a tenant where you can register applications and create users. The tenant does **not** have to be the one that owns the Azure subscription: `ENTRA_TENANT_ID` is plain configuration in the API, the web app and Bicep.

> Current status: the subscription "AISF Hackathon Winners_Caden_Storkamp" sits in a directory owned by someone else (`ryanmendenhalloutlook.onmicrosoft.com`). The account `stork066@outlook.com` is a guest there with Owner on the subscription but no directory permissions, so it cannot register applications or create users. Pick one:
>
> 1. **Create your own free tenant** (Entra admin center -> Manage tenants -> Create -> Workforce). You become Global Administrator. Then `az login --tenant <new-tenant-id> --allow-no-subscriptions` and run the script.
> 2. **Ask the directory owner** to assign your guest account the _Application Administrator_ and _User Administrator_ roles (or to run the two scripts for you).

## What the script does

Run as a tenant administrator:

```bash
az login --tenant <identity-tenant-id> --allow-no-subscriptions
./scripts/entra-setup.sh https://<your-static-web-app-host>
```

1. **App registration "Ledgerly API"** (single tenant)
   - Application ID URI `api://<api-client-id>`.
   - Access token version 2, so the issuer is `https://login.microsoftonline.com/<tenant>/v2.0` and the audience is the client ID.
   - One delegated scope, `access_as_user`.
   - Four app roles assignable to users: `Employee`, `Manager`, `Finance`, `Admin`.
   - Optional claim `email` on access tokens.
2. **App registration "Ledgerly Web"** (single tenant, SPA platform)
   - Redirect URIs `http://localhost:5173/redirect.html` and `https://<web-host>/redirect.html` (authorization code flow with PKCE; no client secret exists).
   - Requests `access_as_user` on the API plus `openid`, `profile`, `offline_access`.
3. The API **pre-authorizes** the web app for its scope, and tenant-wide **admin consent** is granted for the OpenID scopes, so users never see a consent screen.
4. **Enterprise application** for the API has _Assignment required_ turned on: a user with no Ledgerly role cannot get a token at all.

Copy the IDs it prints into `apps/api/.env`, `apps/web/.env.local` and `infra/main.prod.bicepparam`, then re-run `./scripts/deploy.sh`.

## Assigning roles

The free Entra tier has no group-based app role assignment, so roles are assigned per user:

```bash
./scripts/entra-assign-role.sh me Employee Admin
./scripts/entra-assign-role.sh dana@<tenant>.onmicrosoft.com Employee
```

Users must sign out and back in to pick up a role change.

## How the API validates a token

Every `/api` request (`apps/api/src/auth/tokenVerifier.ts`):

1. RS256 signature against the tenant's published keys (JWKS, cached and rotated automatically).
2. Issuer equals this tenant; audience equals the API client ID; token not expired.
3. `scp` contains `access_as_user` (app-only tokens are rejected).
4. `roles` filtered to the four known values; no role means 403.

## Demo accounts and MFA

New tenants have **security defaults** on, which makes every account register the Microsoft Authenticator app at first sign-in. For demo accounts (created in Milestone 4):

- Sign in to each demo account once before the demo and complete MFA registration on a phone you will have with you. Do not leave first sign-in for the judges.
- Keep security defaults **on**. Turning them off to avoid prompts is the wrong tradeoff and a bad answer in front of a cloud architect.
- If judges should drive, hand them a device that is already signed in rather than sharing passwords.
