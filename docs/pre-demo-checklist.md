# Pre-demo checklist (Dec 14)

## The day before

- [ ] `main` is green: `gh run list --limit 3` shows CI and Deploy succeeded on the latest commit.
- [ ] Live end-to-end run passes (`docs/runbook.md`, step 5) with `E2E_EXPECT_AI=1 E2E_EXPECT_OCR=1`.
- [ ] The seeded demo reports are cleared (`node dist/seed.js --clear`, runbook step 4), and the team's own submissions from `docs/demo-script.md` are on the site.
- [ ] The **demo video** is recorded and captioned (shot list in `docs/demo-script.md`), and a copy is saved on the laptop, not only online.
- [ ] Cost check: Cost Management for `rg-ledgerly-prod` is on track for under $75 a month.
- [ ] Gemini API key has quota left (Google AI Studio dashboard).
- [ ] Note the current API image tag (`curl <api>/readyz`), for the rollback plan.
- [ ] No merges to `main` from now until after the demo.

## One hour before

- [ ] Warm up: `curl <api>/readyz` returns `ready`; `curl <n8n>/healthz` returns OK. Both apps run one replica at all times, so there is no cold start, but this proves it.
- [ ] Warm up n8n and Gemini: one teammate submits a throwaway report with a fresh receipt; the manager rejects it.
- [ ] n8n: the workflow is **Active**; the last execution succeeded.
- [ ] On the laptop, sign in as an employee, a manager and Finance in separate tabs of one window (sessions are per tab).
- [ ] The manager's Approvals queue shows the flagged team reports; Finance's "Ready to reimburse" shows the clean one.
- [ ] The video loops on screen 1; the governance slide is on screen 2 or printed; the QR code is on the table.
- [ ] Browser zoom at 110-125% for the projector; notifications off; other tabs closed.

## Rollback plan

- API misbehaving: roll back to the noted image tag (`docs/runbook.md`, "Roll back"). About two minutes.
- n8n misbehaving: deactivate the workflow. Submissions then go to the manager with the "AI review unavailable" banner, which is a designed path worth showing.
- Everything down: the video keeps looping; talk from the governance slide.
