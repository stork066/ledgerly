# Ledgerly

An AI-assisted expense management portal. Employees submit expense reports with receipts, an n8n AI agent reviews them for policy violations and fraud signals, and managers and finance approve through a role-based workflow on Azure.

Built for the IDSC 4590 capstone showcase, Dec 14 2026.

- Design, architecture diagram and cost estimate: [docs/design.md](docs/design.md)
- Full build specification: [docs/requirements.md](docs/requirements.md)

## Repo layout

```
apps/web         React + Vite + Tailwind + shadcn/ui single-page app (Azure Static Web Apps)
apps/api         Node + Express + Prisma API (Azure Container Apps)
packages/shared  Zod schemas and types used by both
infra            Bicep for every Azure resource
scripts          Deploy script
docs             Design docs and the n8n workflow export
.github          CI/CD workflows and the build specification
```

## Local setup

Requires Node 24 (`.nvmrc`), Docker, and the Azure CLI.

```bash
npm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
npm run db:up        # Postgres 17 + Azurite in Docker
npm run db:migrate   # apply Prisma migrations
npm run dev          # API on :8080, web on :5173
```

Locally no email is sent: the verification code is printed in the API log. To become Admin locally, set `BOOTSTRAP_ADMIN_EMAIL` in `apps/api/.env` to the address you sign up with.

| Command                                 | What it does                                                    |
| --------------------------------------- | --------------------------------------------------------------- |
| `npm run dev`                           | Shared package in watch mode, API and web dev servers           |
| `npm test`                              | Vitest against a real Postgres (`ledgerly_test`); needs `db:up` |
| `npm run lint` / `npm run format:check` | ESLint / Prettier                                               |
| `npm run typecheck`                     | Strict TypeScript across all workspaces                         |
| `npm run build`                         | Production builds                                               |

## Sign-in

Email and password, with the email address verified by a 6-digit emailed code.

- **Sign-up** is two steps: enter an email and receive a code; then enter the code with a name and password. The account is created only at step two, so nobody can pre-register someone else's address.
- **Passwords** are hashed with Argon2id (12 characters minimum). Five wrong passwords pause sign-in for that account for 15 minutes.
- **Codes** expire after 15 minutes, work once, allow five guesses, and are sent at most once a minute per address.
- **Sessions** are opaque random bearer tokens valid for 12 hours, revoked on sign-out and on password reset. The database stores only hashes of passwords, codes and session tokens.
- **Roles** live in the database and are read on every request. New accounts are `Employee`; the address in `BOOTSTRAP_ADMIN_EMAIL` becomes the first Admin.
- Responses never reveal whether an email address has an account.

## Environment variables

API (`apps/api/.env` locally, Container App settings in Azure):

| Variable                                | Purpose                                                                                  |
| --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `DATABASE_URL`                          | Postgres connection string. In Azure it is a Key Vault reference, never a plain setting. |
| `ACS_ENDPOINT`, `EMAIL_SENDER_ADDRESS`  | Azure Communication Services email. Empty locally (codes go to the API log).             |
| `BOOTSTRAP_ADMIN_EMAIL`                 | Whoever signs up with this address becomes the first Admin                               |
| `WEB_ORIGINS`                           | Comma-separated origins allowed by CORS                                                  |
| `APPLICATIONINSIGHTS_CONNECTION_STRING` | Enables telemetry when set                                                               |
| `PORT`, `LOG_LEVEL`, `NODE_ENV`         | Standard runtime settings                                                                |

Web (`apps/web/.env.local` locally, a build-time value in CI). Not a secret:

| Variable            | Purpose                                                   |
| ------------------- | --------------------------------------------------------- |
| `VITE_API_BASE_URL` | API origin; also written into the Content-Security-Policy |

## Deploying

`./scripts/deploy.sh prod` provisions all Azure resources, builds and pushes the API image, and publishes the web app. It prints the web and API URLs. Then sign up on the web URL with the email of the account you deployed with (or the address in `BOOTSTRAP_ADMIN_EMAIL`) to become the first Admin.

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
