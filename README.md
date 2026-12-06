# Ledgerly

An AI-assisted expense management portal. Employees submit expense reports with receipts, an n8n AI agent reviews them for policy violations and fraud signals, and managers and finance approve through a role-based workflow on Azure.

Built for the IDSC 4590 capstone showcase, Dec 14 2026.

- Design, architecture diagram and cost estimate: [docs/design.md](docs/design.md)
- Entra ID setup: [docs/entra-setup.md](docs/entra-setup.md)
- Full build specification: [docs/requirements.md](docs/requirements.md)

## Repo layout

```
apps/web         React + Vite + Tailwind + shadcn/ui single-page app (Azure Static Web Apps)
apps/api         Node + Express + Prisma API (Azure Container Apps)
packages/shared  Zod schemas and types used by both
infra            Bicep for every Azure resource
scripts          Entra setup, role assignment, deploy
docs             Design docs and the n8n workflow export
.github          CI/CD workflows and the build specification
```

## Local setup

Requires Node 24 (`.nvmrc`), Docker, and the Azure CLI.

```bash
npm install
cp apps/api/.env.example apps/api/.env          # then fill in the Entra IDs
cp apps/web/.env.example apps/web/.env.local    # then fill in the Entra IDs
npm run db:up        # Postgres 17 + Azurite in Docker
npm run db:migrate   # apply Prisma migrations
npm run dev          # API on :8080, web on :5173
```

| Command                                 | What it does                                          |
| --------------------------------------- | ----------------------------------------------------- |
| `npm run dev`                           | Shared package in watch mode, API and web dev servers |
| `npm test`                              | Vitest (API authentication and authorization tests)   |
| `npm run lint` / `npm run format:check` | ESLint / Prettier                                     |
| `npm run typecheck`                     | Strict TypeScript across all workspaces               |
| `npm run build`                         | Production builds                                     |

## Environment variables

API (`apps/api/.env` locally, Container App settings in Azure):

| Variable                                | Purpose                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `DATABASE_URL`                          | Postgres connection string. In Azure it is a Key Vault reference, never a plain setting. |
| `ENTRA_TENANT_ID`                       | Tenant whose tokens are accepted                                                         |
| `ENTRA_API_CLIENT_ID`                   | Expected token audience ("Ledgerly API" app registration)                                |
| `WEB_ORIGINS`                           | Comma-separated origins allowed by CORS                                                  |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Enables telemetry when set                                                               |
| `PORT`, `LOG_LEVEL`, `NODE_ENV`         | Standard runtime settings                                                                |

Web (`apps/web/.env.local` locally, build-time values in CI). None of these are secrets:

| Variable                   | Purpose                                                   |
| -------------------------- | --------------------------------------------------------- |
| `VITE_ENTRA_TENANT_ID`     | Sign-in authority                                         |
| `VITE_ENTRA_SPA_CLIENT_ID` | "Ledgerly Web" app registration                           |
| `VITE_ENTRA_API_SCOPE`     | `api://<api-client-id>/access_as_user`                    |
| `VITE_API_BASE_URL`        | API origin; also written into the Content-Security-Policy |

## Deploying

First time, in order:

1. `./scripts/entra-setup.sh` (see [docs/entra-setup.md](docs/entra-setup.md)), then put the printed IDs in `infra/main.prod.bicepparam`.
2. `./scripts/deploy.sh prod` provisions all Azure resources, builds and pushes the API image, and publishes the web app. It prints the web and API URLs.
3. `./scripts/entra-setup.sh <web-url>` again, to register the live redirect URI.
4. `./scripts/entra-assign-role.sh me Employee Admin`.

`deploy.sh` is safe to re-run and is also how infrastructure changes are applied.

### CI/CD

- `.github/workflows/ci.yml`: format, lint, typecheck, test, web build, API image build on every push and pull request.
- `.github/workflows/deploy.yml`: after CI passes on `main`, signs in to Azure with OIDC (no stored credential), pushes the API image, rolls the Container App (migrations run when the new revision starts), and publishes the web app.

The deploy workflow needs three repository **variables** (Settings -> Secrets and variables -> Actions -> Variables):

| Variable                | Value                                             |
| ----------------------- | ------------------------------------------------- |
| `AZURE_CLIENT_ID`       | `githubIdentityClientId` output of the deployment |
| `AZURE_TENANT_ID`       | Tenant that owns the subscription                 |
| `AZURE_SUBSCRIPTION_ID` | Subscription ID                                   |

### Health checks and rollback

- `GET <api-url>/healthz` (process up) and `GET <api-url>/readyz` (database reachable). Both return the running image tag.
- Roll back the API: `az containerapp update -g rg-ledgerly-prod -n ca-ledgerly-api-prod --image <previous-image>`.
