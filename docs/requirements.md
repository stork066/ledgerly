# Ledgerly requirements

Caden Storkamp, IDSC 4590 capstone (AI workflow automation, retail sector). These are the requirements I set before building Ledgerly and the bar I held it to.

## Context

- Our team already had a working n8n agent that reviews expense submissions: policy checks, anomaly and fraud flags, and a verdict. It started from a form. Ledgerly replaces the form as the front door; n8n stays the AI review engine.
- Hard deadline: a live demo on Dec 14, 2026 in front of judges, including an AWS solutions architect. It has to look and behave like real enterprise software, and it must not break live.
- Budget: a $500 Azure credit, so steady-state cost stays under about $75/month. There is no Microsoft 365 tenant and Microsoft single sign-on does not work for this subscription, so sign-in is email and password built into the API.

## Definition of done: the demo script

A judge can complete this end to end on the live Azure site with no errors:

1. An employee signs in with email and password (the address is verified with an emailed code at sign-up) and lands on a dashboard of their expense reports and statuses.
2. They create a report, add line items and upload a receipt photo or PDF. Merchant, date, total and tax fill in from the receipt by OCR, and they can edit them.
3. They submit. The report goes to the n8n agent; the page shows "AI review in progress" and then the AI verdict: risk score, policy violations and plain-language reasons per line item.
4. Routing: low-risk reports under the auto-approve threshold go straight through. Everything else goes to the submitter's manager. Reports over the Finance threshold need a second approval from Finance.
5. The manager signs in, sees an approval queue with the AI flags next to the receipt image, and approves, rejects, or returns with a required comment.
6. Finance sees approved reports, marks them reimbursed and exports to CSV.
7. Every report has a full audit trail (who, what, when, AI verdict, comments).
8. An admin can edit policy rules (category limits, thresholds) and assign roles and managers.

## Scope

**Must have (Dec 14)**

- Email and password sign-in: email verified with an emailed 6-digit code, Argon2id password hashes, revocable server-side sessions, password reset by email. Roles (Employee, Manager, Finance, Admin) stored in the database and assigned by an Admin. Role-based UI and, more importantly, server-side authorization on every endpoint.
- Expense reports with line items, categories, currency, business purpose and statuses: Draft, Submitted, AI Review, Pending Manager, Pending Finance, Returned, Rejected, Approved, Reimbursed.
- Receipt upload straight to private Azure Blob Storage with short-lived upload links. Images and PDF only, 10 MB max, viewed through short-lived read links. No public blobs.
- Receipt OCR with Azure AI Document Intelligence (prebuilt receipt model, free tier).
- The n8n integration below, including sensible behavior when n8n is slow or down.
- Approval workflow where nobody approves their own report, with comments and an audit log.
- Email notifications on submit, approve and return (Azure Communication Services).
- A polished, responsive UI: empty states, loading skeletons, toasts, form validation, accessible components.
- A seed script with demo data across all roles, including suspicious expenses the AI should flag.

**Should have (if time):** policy admin UI, CSV export, search and filter on lists.

**Out of scope:** real payments, currency conversion, a native mobile app, delegation, multi-tenant SaaS.

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS and shadcn/ui, TanStack Query, React Router, React Hook Form with Zod. Hosted on Azure Static Web Apps.
- Backend: Node.js, TypeScript, Express, Prisma, with Zod schemas shared with the frontend. Containerized on Azure Container Apps (one replica always on during demo week), image in Azure Container Registry.
- Database: Azure Database for PostgreSQL Flexible Server (Burstable B1ms).
- Storage: Azure Blob Storage, private container, user-delegation links.
- Secrets: Azure Key Vault and a managed identity for the API. No secrets in code or committed files.
- Observability: Application Insights with correlation IDs.
- Infrastructure as code: Bicep for every resource, one resource group.
- CI/CD: GitHub Actions with OIDC to Azure (no stored cloud passwords).

## n8n integration contract

- On submit, the API posts the report to the n8n webhook: report, submitter and manager, line items with OCR fields, and a short-lived read link per receipt. The request is signed with HMAC-SHA256 using a shared secret from Key Vault.
- n8n calls back to `POST /api/webhooks/ai-review` with a risk score (0 to 100), a verdict (approve, review, reject_recommended) and per-line flags. The API verifies the signature, validates the body, is idempotent per report and attempt, and then runs the routing rules.
- **Routing lives in the API, not in n8n**, so the AI recommends and people decide. Thresholds come from the policy table.
- If there is no callback within 60 seconds or n8n errors, the report is marked "AI review unavailable" and goes to the manager with a visible banner. A submission is never blocked on the AI.
- Receipt text and user input are untrusted. They can never change routing, roles or thresholds, and everything n8n returns is clamped and validated.

## Data model

User, Session, EmailCode, ExpenseReport, LineItem, Receipt (blob path, OCR result, confidence), AIReview (score, verdict, flags), Approval (step, approver, decision, comment), PolicyRule and PolicySettings, and an append-only AuditEvent. Money is stored in integer cents.

## Security and quality bar

- OWASP Top 10: server-side authorization on every route with object-level checks, Helmet and a strict Content-Security-Policy, CORS locked to the web origin, rate limiting, request size limits, parameterized queries, no personal data in logs.
- Never reveal whether an email address has an account; rate-limit and lock out password guessing; store only hashes of passwords, email codes and session tokens.
- Tests: unit tests for routing and policy logic, API integration tests for authorization, and one Playwright end-to-end test of the demo script.
- ESLint, Prettier and strict TypeScript.

## Deliverables

1. Architecture diagram and a design doc with key decisions and a monthly cost estimate: `docs/design.md`.
2. A monorepo: `apps/web`, `apps/api`, `packages/shared`, `infra`, `.github/workflows`.
3. A seed script and demo accounts.
4. A deployment runbook and a 3-minute demo script with talking points on security, AI guardrails and scalability: `docs/runbook.md`, `docs/demo-script.md`.
5. A pre-demo checklist: `docs/pre-demo-checklist.md`.

## Milestones

| Milestone | Days      | Scope                                                       |
| --------- | --------- | ----------------------------------------------------------- |
| M1        | Dec 6     | Repo, sign-in, database, deploy skeleton to Azure           |
| M2        | Dec 7-8   | Reports, line items, receipts, OCR                          |
| M3        | Dec 9-10  | n8n integration, routing, approvals, audit trail            |
| M4        | Dec 11-12 | Admin, seed data, tests, demo hardening; two days of buffer |
