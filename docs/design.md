# Ledgerly design

Ledgerly is an expense management portal: employees submit expense reports with receipts, an n8n AI agent reviews them, and managers and finance approve through a role-based workflow. The AI recommends; the API routes; humans decide.

## Architecture

```mermaid
flowchart LR
  user([Employee / Manager / Finance / Admin])

  subgraph azure[Azure resource group rg-ledgerly-prod, Central US]
    swa[Static Web Apps<br/>React SPA]
    api[Container Apps<br/>Node 24 + Express API]
    pg[(PostgreSQL Flexible Server<br/>B1ms)]
    blob[(Blob Storage<br/>private receipts container)]
    di[Document Intelligence<br/>prebuilt-receipt]
    acs[Communication Services<br/>Email]
    kv[Key Vault]
    acr[Container Registry]
    appi[Application Insights<br/>+ Log Analytics]
    mi{{Managed identity<br/>id-ledgerly-api}}
    n8n[Container Apps<br/>n8n review agent<br/>rule check + LLM reasons]
  end

  gemini[Google Gemini API]
  gh[GitHub Actions<br/>OIDC, no stored secrets]

  user -->|1. HTTPS| swa
  swa -->|2. email + password, then Bearer session token| api
  api -->|3. verification / reset code| acs
  acs -.->|email| user
  api -->|users, hashed sessions, reports| pg
  api -->|user-delegation SAS| blob
  user -.->|upload/view receipt with short-lived SAS| blob
  api --> di
  api -->|HMAC-signed webhook| n8n
  n8n -->|HMAC-signed callback| api
  n8n -->|own database| pg
  n8n --> gemini
  api --- mi
  mi -.->|RBAC| kv & blob & di & acr & acs
  api --> appi
  gh -->|push image| acr
  gh -->|new revision| api
  gh -->|publish| swa
```

## Key decisions

| Decision                                                                                                      | Why                                                                                                                     | Tradeoff                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Email + password sign-in with an emailed verification code, built into the API                                | Works with any email address and depends on no external identity provider or directory setup.                           | We own password storage and account recovery.                                                                                 |
| Email is verified before the account exists (code first, then name and password)                              | Nobody can pre-register another person's address with a password of their choosing.                                     | Sign-up is two screens instead of one.                                                                                        |
| Argon2id password hashes; opaque 12-hour session tokens stored only as SHA-256 hashes                         | A database leak yields no usable passwords or sessions. Sessions can be revoked instantly (sign-out, password reset).   | One indexed session lookup per request.                                                                                       |
| Roles live in the database and are read on every request                                                      | The server never trusts the UI, and a role change applies immediately.                                                  | The first Admin is bootstrapped from configuration (`BOOTSTRAP_ADMIN_EMAIL`).                                                 |
| SPA calls the API directly (CORS locked to the web origin)                                                    | Static Web Apps Free cannot proxy to a backend; Standard costs more.                                                    | CSP and CORS must each name the other origin exactly (generated at build/deploy time).                                        |
| One user-assigned managed identity for the API                                                                | No secret in code, env files or CI. Key Vault, Blob, Document Intelligence and the registry all authorize through RBAC. | Local development uses Azurite and a local Postgres instead of the cloud identity.                                            |
| Postgres password stored only in Key Vault; Container Apps resolves it through the identity                   | Simple and compatible with Prisma migrations.                                                                           | Passwordless (managed identity) Postgres auth is the enterprise upgrade.                                                      |
| Postgres public endpoint with "allow Azure services" firewall rule, TLS required                              | Avoids VNet and private DNS cost and complexity for a single-environment demo.                                          | A private endpoint inside a VNet is the enterprise upgrade.                                                                   |
| Migrations run when the API container starts (`prisma migrate deploy`)                                        | CI needs no database network access; Prisma's advisory lock makes concurrent starts safe.                               | A failing migration blocks the new revision (the old one keeps serving).                                                      |
| Routing rules live in the API, thresholds in the policy table                                                 | The AI output is treated as untrusted input: validated, clamped, never able to change roles or thresholds.              | n8n cannot route on its own; it only recommends.                                                                              |
| n8n runs in Azure next to the API (same Container Apps environment, own database on the same Postgres server) | The demo cannot depend on a laptop; webhooks need a public HTTPS URL. No new database bill.                             | One replica only (scaling n8n needs queue mode); it connects with the Postgres admin login (a dedicated role is the upgrade). |
| Audit table is append-only by database trigger                                                                | Tamper evidence does not depend on application code.                                                                    | Corrections are new events, never edits.                                                                                      |
| Storage account has shared keys disabled                                                                      | Every SAS must be a short-lived user-delegation SAS issued through the API identity.                                    | Tools that need account keys will not work.                                                                                   |
| Money in integer cents                                                                                        | No floating point rounding.                                                                                             | Formatting happens at the edge.                                                                                               |

### Deviations from the original stack

- **Email + password instead of Microsoft single sign-on**: Microsoft SSO does not work for this Azure subscription, so it was removed and is permanently out of scope.
- **Node 24 LTS instead of Node 20**: Node 20 reached end of life in April 2026 and the current test runner requires Node 22 or newer.
- **Central US instead of the cheapest region (East US 2)**: this subscription is not allowed to create PostgreSQL Flexible Server in East US 2, West US 2, East US or South Central US. Central US is the only US region that offers both Static Web Apps and PostgreSQL here. It costs about $1.60 per month more.
- **TypeScript 6.0 and Prisma 7.10 pinned**: the `latest` tags currently point at TypeScript 7 (not yet supported by typescript-eslint) and a Prisma 8 release candidate.

## Estimated monthly cost (Central US, steady state)

| Resource                             | SKU                                                | Estimate                        |
| ------------------------------------ | -------------------------------------------------- | ------------------------------- |
| PostgreSQL Flexible Server           | Burstable B1ms ($0.01921/h) + 32 GB storage        | ~$18                            |
| Container Apps (API)                 | 0.5 vCPU / 1 GiB, 1 replica always on, mostly idle | ~$10                            |
| Container Apps (n8n)                 | 0.5 vCPU / 1 GiB, 1 replica always on, mostly idle | ~$10-15                         |
| Container Registry                   | Basic ($0.1666/day)                                | ~$5                             |
| Static Web Apps                      | Free                                               | $0                              |
| Blob Storage                         | Standard LRS, well under 1 GB                      | <$1                             |
| Key Vault                            | Standard, a handful of operations                  | <$1                             |
| Application Insights + Log Analytics | Under the 5 GB free allowance, capped at 1 GB/day  | $0                              |
| Document Intelligence                | F0 (500 pages/month)                               | $0                              |
| Communication Services Email         | Azure-managed domain, a few hundred emails         | <$1                             |
| **Total**                            |                                                    | **~$45-50/month** (budget: $75) |

Compute and registry rates come from the Azure Retail Prices API on 2026-12-06; the remaining rows are estimates. Container Apps bills an always-on replica at a low idle rate when it has no traffic; if n8n never counted as idle it would cost up to about $39, which would still keep the total under $75. Check real cost a day after deploying (Cost Management). Setting `apiMinReplicas = 0` and removing the n8n app after the demo removes most of the Container Apps cost.

## n8n integration plan (Milestone 3)

n8n runs in Azure as `ca-ledgerly-n8n-prod` (n8n 2.48.8, the version the workflow was built on), not on a laptop. The current workflow (`docs/n8n-workflow.json`) is: Form trigger -> LLM extraction (Gemini) -> deterministic **Rule Check** code node -> LLM **Write Recommendation** -> Gmail reply. The portal already holds structured data, so the plan keeps the valuable parts and bypasses the rest:

1. Add a **Webhook** trigger plus a code node that verifies the HMAC-SHA256 signature.
2. Add a mapping code node that turns the portal payload into the `expenses` array **Rule Check** already expects. This skips the LLM extraction step, which removes one prompt-injection surface.
3. Keep **Rule Check** and **Write Recommendation** as they are, except that limits come from the portal's policy payload with the current constants as fallback.
4. Add a code node that converts rule issues into `flags[{lineItemId, code, severity, reason}]`, a 0-100 `riskScore` and a `verdict`, then an **HTTP Request** node that POSTs the signed callback to `/api/webhooks/ai-review`.
5. The form and Gmail path stays untouched as a fallback.

Rule Check reads the category-specific line item details added in Milestone 2 (city, engagement code, meal type, nights, attendees, client name, pre-approval, travel class, miles). The exact node-by-node changes are in `docs/n8n-integration.md`, and the ready-to-import workflow is `docs/n8n-workflow-ledgerly.json`.

Routing (in the API, `apps/api/src/workflow/routing.ts`): a report is approved by policy, straight to Finance, only when the AI says approve, the risk score is at or below the policy maximum, no flag is medium or high, and the total is under the auto-approve threshold. Everything else goes to the manager. Manager approvals over the finance threshold also need Finance. No callback within 60 seconds, or a failed webhook call, sends the report to the manager marked "AI review unavailable".

## Scaling to a real enterprise

- Replace the direct n8n webhook with Service Bus (retries, dead-lettering, back-pressure).
- Multi-factor authentication (authenticator app or passkeys) on top of passwords.
- Private endpoints and VNet integration for Postgres, Storage and Key Vault; passwordless Postgres.
- Zone-redundant Postgres with a read replica; multi-region with Front Door in front of the SPA and API.
