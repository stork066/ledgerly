# Ledgerly runbook

How I ship, seed, check, roll back and wind down the live site.

## Azure resources

Everything is in resource group `rg-ledgerly-prod`, region **Central US** (this subscription cannot create PostgreSQL Flexible Server in East US, East US 2, West US 2 or South Central US). Confirm names with `az resource list -g rg-ledgerly-prod -o table`.

| Resource              | Name                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| Container App (API)   | `ca-ledgerly-api-prod` in environment `cae-ledgerly-prod`                                  |
| Container App (n8n)   | `ca-ledgerly-n8n-prod`, database `n8n` on the same Postgres server                         |
| Static Web App        | `swa-ledgerly-prod`                                                                        |
| Container Registry    | `crledgerlykdfkz7xwoayz6`                                                                  |
| PostgreSQL Flexible   | `psql-ledgerly-prod-kdfkz7xwoayz6` (B1ms, v17, database `ledgerly`)                        |
| Storage               | `stledgerlyprodkdfkz7xw`, container `receipts`                                             |
| Key Vault             | `kv-ledgerly-prod-kdfkz7`                                                                  |
| Document Intelligence | `di-ledgerly-prod-kdfkz7xwoayz6` (F0)                                                      |
| Email                 | `acs-ledgerly-prod-kdfkz7xwoayz6` and `email-ledgerly-prod-kdfkz7xwoayz6`                  |
| Observability         | `appi-ledgerly-prod`, `log-ledgerly-prod` (1 GB/day cap)                                   |
| Identities            | `id-ledgerly-api-prod` (API), `id-ledgerly-n8n-prod` (n8n), `id-ledgerly-github-prod` (CI) |

Postgres only accepts connections from Azure services. A new API environment variable goes in the Container App's `env` list in `infra/main.bicep` and needs `./scripts/deploy.sh prod`; the CI Deploy workflow only swaps the image and republishes the web app.

## Ship (one time, in this order)

1. **Merge the pull requests** (M3, then M4). Each merge to `main` runs CI, then the Deploy workflow, which pushes the API image, rolls the Container App (migrations run on start) and publishes the web app. Watch it with `gh run list` / `gh run watch <id> --exit-status`.
2. **Apply the infrastructure**: `./scripts/deploy.sh prod` (needs `az login`). This creates the n8n Container App and gives the API its n8n settings. It is safe to re-run.
3. **Set up n8n right away** (the first visitor becomes its owner): follow `docs/n8n-integration.md`.
4. **Seed the demo data in production** (needs the n8n workflow active):

   ```bash
   az containerapp exec -g rg-ledgerly-prod -n ca-ledgerly-api-prod --command "node dist/seed.js --reset"
   ```

   It creates the five demo accounts and submits the six reports from the team's AI test log through the real workflow, one at a time (about a minute in all), printing each result next to what the test log expected. `--reset` first deletes every report owned by the five demo accounts (and only those), which is how you start over **after every rehearsal**. Without `--reset` it only resets the password when demo reports already exist. `--clear` deletes the demo accounts' reports and submits nothing, for a showcase run on the team's own submissions.

   It prints a new password for all five accounts, **shown once**: update the `demo-password` secret (below). To keep the current password, pass it in: `--command "env SEED_PASSWORD=<demo-password> node dist/seed.js --clear"`. If `az containerapp exec` drops the connection, run it again; the seed is safe to repeat.

5. **Run the demo script against the live site**:

   ```bash
   E2E_WEB_URL=https://orange-grass-0183c8110.6.azurestaticapps.net \
   E2E_PASSWORD='<demo password>' E2E_EXPECT_AI=1 E2E_EXPECT_OCR=1 npm run e2e
   ```

   Each run leaves one reimbursed "Chicago follow-up …" report behind, which is harmless.

## Where the credentials are

All in Key Vault `kv-ledgerly-prod-kdfkz7`; read one with `az keyvault secret show --vault-name kv-ledgerly-prod-kdfkz7 -n <name> --query value -o tsv`.

| Secret               | What                                            |
| -------------------- | ----------------------------------------------- |
| `demo-password`      | Password for all five demo accounts (set Dec 7) |
| `n8n-owner-email`    | n8n owner sign-in                               |
| `n8n-owner-password` | n8n owner password                              |
| `gemini-api-key`     | Gemini key for the n8n credential (you add it)  |

Every seed run prints a new password: update `demo-password` to match (`az keyvault secret set --vault-name kv-ledgerly-prod-kdfkz7 -n demo-password --value '<password>' -o none`).

## Health

- `GET <api>/readyz`: `{"status":"ready","version":"<git sha>-<run>"}` means the API and database are up.
- `GET <api>/healthz`: the process is up (does not touch the database).
- n8n: `GET <n8n>/healthz`.
- Errors carry a reference (correlation ID). Find the request in Application Insights:
  `AppRequests | where Properties["correlation.id"] == "<id>"`. From the CLI, without extensions:
  `az rest --method POST --resource https://api.loganalytics.io --uri "https://api.loganalytics.io/v1/workspaces/<customerId>/query" --headers 'Content-Type=application/json' --body '{"query":"AppRequests | take 5"}'`.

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
