# Ledgerly runbook

How to ship, seed, check, roll back and wind down the live site. Resource names are in `docs/handoff.md` section 8.

## Ship (one time, in this order)

1. **Merge the pull requests** (M3, then M4). Each merge to `main` runs CI, then the Deploy workflow, which pushes the API image, rolls the Container App (migrations run on start) and publishes the web app. Watch it with `gh run list` / `gh run watch <id> --exit-status`.
2. **Apply the infrastructure**: `./scripts/deploy.sh prod` (needs `az login`). This creates the n8n Container App and gives the API its n8n settings. It is safe to re-run.
3. **Set up n8n right away** (the first visitor becomes its owner): follow `docs/n8n-integration.md`.
4. **Seed the demo data in production**:

   ```bash
   az containerapp exec -g rg-ledgerly-prod -n ca-ledgerly-api-prod --command "node dist/seed.js"
   ```

   It prints the five demo accounts and a generated password, **shown once**. Save it in your password manager. Run the command again at any time to get a new password; reports are only created the first time.

   **After every rehearsal** the two reports the demo acts on (Northwind dinner, Acme review) are used up. Add fresh copies (this also prints a new password):

   ```bash
   az containerapp exec -g rg-ledgerly-prod -n ca-ledgerly-api-prod --command "node dist/seed.js --refresh-demo"
   ```

5. **Run the demo script against the live site**:

   ```bash
   E2E_WEB_URL=https://orange-grass-0183c8110.6.azurestaticapps.net \
   E2E_PASSWORD='<demo password>' E2E_EXPECT_AI=1 E2E_EXPECT_OCR=1 npm run e2e
   ```

   Each run leaves one reimbursed "Chicago follow-up …" report behind, which is harmless.

## Health

- `GET <api>/readyz`: `{"status":"ready","version":"<git sha>-<run>"}` means the API and database are up.
- `GET <api>/healthz`: the process is up (does not touch the database).
- n8n: `GET <n8n>/healthz`.
- Errors carry a reference (correlation ID). Find the request in Application Insights:
  `AppRequests | where Properties["correlation.id"] == "<id>"` (query command in `docs/handoff.md` section 8).

## When something breaks

| Symptom                             | Likely cause and fix                                                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Report says "AI review unavailable" | n8n down, workflow inactive, Gemini error or quota. The report is safely with the manager. Open n8n → Executions. Reactivate the workflow if needed. |
| Receipt upload fails                | Check `STORAGE_BLOB_ENDPOINT` on the Container App and the blob CORS rule (`deploy.sh` sets both).                                                   |
| No auto-fill from a receipt         | Document Intelligence F0 allows 500 pages a month and 20 calls a minute. The receipt is still saved; type the values.                                |
| "Too many requests"                 | 100 sign-in calls per 15 minutes per IP. Wait, or sign in from another network.                                                                      |
| Emails missing                      | Check Junk. Azure-managed email domains have low send limits. Demo accounts (`@ledgerly.example`) never get email by design.                         |
| Site down after a deploy            | Roll back (below).                                                                                                                                   |

## Roll back

- **API**: list images with `az acr repository show-tags -n crledgerlykdfkz7xwoayz6 --repository ledgerly-api --orderby time_desc -o table`, then `az containerapp update -g rg-ledgerly-prod -n ca-ledgerly-api-prod --image crledgerlykdfkz7xwoayz6.azurecr.io/ledgerly-api:<previous tag>`. Migrations only add columns, so an older image runs against the newer schema.
- **Web**: re-run the Deploy workflow for an older commit (`gh workflow run deploy.yml --ref <sha>`), or revert the commit on `main`.
- **Code**: `git revert <sha>` on a branch, then a pull request. Never force-push `main`.

## Cost

Expected about $45-50 a month (table in `docs/design.md`). Check Cost Management for `rg-ledgerly-prod` a day after the n8n deploy, and again before the demo. Budget ceiling: $75.

## After the demo

To cut most of the cost without losing anything: set `apiMinReplicas = 0` in `infra/main.prod.bicepparam` and re-run `deploy.sh`, and scale n8n to zero (`az containerapp update -g rg-ledgerly-prod -n ca-ledgerly-n8n-prod --min-replicas 0`). Deleting the resource group removes everything permanently; do that only on purpose.
