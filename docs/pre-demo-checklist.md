# Pre-demo checklist (Dec 14)

## The day before

- [ ] `main` is green: `gh run list --limit 3` shows CI and Deploy succeeded on the latest commit.
- [ ] Live end-to-end run passes (`docs/runbook.md`, step 5) with `E2E_EXPECT_AI=1 E2E_EXPECT_OCR=1`.
- [ ] Reset the demo reports: `node dist/seed.js --reset` (runbook step 4). Every result should match its "expected" line. Save the new password.
- [ ] Record a **backup video** of the full demo script on the live site (screen recording), in case the network fails in the room.
- [ ] Cost check: Cost Management for `rg-ledgerly-prod` is on track for under $75 a month.
- [ ] Gemini API key has quota left (Google AI Studio dashboard).
- [ ] Note the current API image tag (`curl <api>/readyz`), for the rollback plan.
- [ ] No merges to `main` from now until after the demo.

## One hour before

- [ ] Warm up: `curl <api>/readyz` returns `ready`; `curl <n8n>/healthz` returns OK. Both apps run one replica at all times, so there is no cold start, but this proves it.
- [ ] The seed reset above already warmed n8n and Gemini. If it ran more than an hour ago, submit one throwaway report and reject it.
- [ ] n8n: the workflow is **Active**; the last execution succeeded.
- [ ] Open four tabs in one browser window and sign in as Dana, Jordan, Riley and Avery (`docs/demo-script.md`).
- [ ] `blue-door-bistro.png` is on the desktop.
- [ ] Jordan's Approvals queue shows the five test-log reports (Dallas, Chicago, Atlanta, Boston, December purchase); Riley's "Ready to reimburse" shows the Denver dinner.
- [ ] Browser zoom at 110-125% for the projector; notifications off; other tabs closed.

## Rollback plan

- API misbehaving: roll back to the noted image tag (`docs/runbook.md`, "Roll back"). About two minutes.
- n8n misbehaving: deactivate the workflow. Submissions then go to the manager with the "AI review unavailable" banner, which is a designed path worth showing.
- Everything down: play the backup video and walk through the architecture diagram in `docs/design.md`.
