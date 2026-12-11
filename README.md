# Ledgerly

Ledgerly is an expense management portal I designed and built for my IDSC 4590 capstone (live demo Dec 14, 2026). Employees submit expense reports with receipts, an AI review step checks each report against the expense policy and looks for fraud signals, and managers and Finance approve through a role-based workflow. It runs on Azure.

**Live site:** https://orange-grass-0183c8110.6.azurestaticapps.net

## Why I built it

Our team already had an n8n agent that reviewed expenses, but it started from a simple form. I wanted to see what it takes to put that agent behind real enterprise software: sign-in, roles, receipts, approvals, an audit trail, and an AI that recommends while people decide. Ledgerly replaces the form as the front door and keeps n8n as the review engine.

## How it works

1. An employee creates a report, adds line items and uploads receipts. Azure Document Intelligence reads each receipt and fills in the merchant, date, total and tax.
2. On submit, the API sends the report to n8n with an HMAC signature. n8n runs the policy rules as plain code, has Gemini read every receipt and compare it with the claim, and has Gemini write the explanation.
3. n8n calls back with a risk score and flags. **The routing decision is made in the API, not by the AI**: only small, clean reports are auto-approved; everything else goes to the employee's manager, and large reports also need Finance.
4. Managers approve, reject or return with a comment. Finance marks reports reimbursed and exports CSV. Every step lands in an append-only audit trail.

Things I cared about:

- **The AI can't approve anything on its own.** Receipt text and user input are treated as untrusted. Hard rules in code (first class, alcohol, receipts that don't match the claim to the cent, reused receipts, injected instructions) always send a report to a person, whatever the model says.
- **Security.** Server-side authorization on every endpoint, only hashes of passwords, codes and session tokens in the database, private receipt storage with short-lived links, and no secrets in code (the API uses its managed identity).
- **It can't break live.** If n8n is slow or down, the report still goes to the manager with an "AI review unavailable" banner.

I red-teamed it with my class and fixed what we found; the before and after evidence is in [docs/red-team/RETEST.md](docs/red-team/RETEST.md).

## Documentation

- [docs/requirements.md](docs/requirements.md): the requirements and demo script I built against
- [docs/design.md](docs/design.md): architecture diagram, key decisions and the monthly cost estimate
- [docs/ai-governance.md](docs/ai-governance.md): AI control matrix mapping each risk to NIST AI RMF, ISO/IEC 42001 and the safeguard I built
- [docs/n8n-integration.md](docs/n8n-integration.md): the n8n workflow, node by node
- [docs/runbook.md](docs/runbook.md): deploying, seeding, health checks, rollback
- [docs/demo-script.md](docs/demo-script.md) and [docs/pre-demo-checklist.md](docs/pre-demo-checklist.md)

## Repo layout

```
apps/web         React + Vite + Tailwind + shadcn/ui single-page app (Azure Static Web Apps)
apps/api         Node + Express + Prisma API (Azure Container Apps)
packages/shared  Zod schemas and types used by both
infra            Bicep for every Azure resource
scripts          Deploy script
docs             Design docs and the n8n workflow export
.github          CI/CD workflows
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

| Variable                                      | Purpose                                                                                                        |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                | Postgres connection string. In Azure it is a Key Vault reference, never a plain setting.                       |
| `ACS_ENDPOINT`, `EMAIL_SENDER_ADDRESS`        | Azure Communication Services email. Empty locally (codes go to the API log).                                   |
| `BOOTSTRAP_ADMIN_EMAIL`                       | Whoever signs up with this address becomes the first Admin                                                     |
| `WEB_ORIGINS`                                 | Comma-separated origins allowed by CORS                                                                        |
| `APPLICATIONINSIGHTS_CONNECTION_STRING`       | Enables telemetry when set                                                                                     |
| `STORAGE_BLOB_ENDPOINT`, `RECEIPTS_CONTAINER` | Receipt Blob Storage (managed identity). Unset locally: Azurite                                                |
| `DOCUMENT_INTELLIGENCE_ENDPOINT`              | Receipt OCR. Unset: receipts save without auto-fill                                                            |
| `AI_REVIEW_WEBHOOK_URL`, `AI_WEBHOOK_SECRET`  | n8n review webhook and the shared HMAC secret. Unset: submissions go to the manager as "AI review unavailable" |
| `AI_REVIEW_TIMEOUT_MS`                        | How long to wait for the n8n callback (default 60000)                                                          |
| `PORT`, `LOG_LEVEL`, `NODE_ENV`               | Standard runtime settings                                                                                      |

Web (`apps/web/.env.local` locally, a build-time value in CI). Not a secret:

| Variable            | Purpose                                                   |
| ------------------- | --------------------------------------------------------- |
| `VITE_API_BASE_URL` | API origin; also written into the Content-Security-Policy |

## Demo data and the end-to-end test

```bash
SEED_PASSWORD='choose-a-12+-char-password' npm run seed   # 5 demo accounts, 6 submitted reports
E2E_PASSWORD='the same password' npm run e2e               # the demo script in a real browser
```

The seed creates Avery Chen (Admin, Manager), Jordan Patel (Manager), Dana Brooks and Sam Rivera (Employees) and Riley Morgan (Finance), all `@ledgerly.example`. It submits the six reports from our team's AI test log through the real workflow, so n8n reviews each one (without n8n configured they show "AI review unavailable"). Re-running only resets the password; `--reset` deletes the demo accounts' reports and submits fresh ones. Without `SEED_PASSWORD` it generates one and prints it once. Seeding production and running the test against the live site: `docs/runbook.md`.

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

## License

Ledgerly is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You are welcome to read it, learn from it and use it for personal, educational or other noncommercial purposes. **Any commercial use, including selling it, hosting it as a paid service or building it into a commercial product, needs my written permission.** To ask, reach me through my GitHub profile, [stork066](https://github.com/stork066).

Copyright (c) 2026 Caden Storkamp. The libraries Ledgerly depends on keep their own licenses.
