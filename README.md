# Agent Expense Project

An AI-assisted expense management portal — employees submit expense reports with receipts, an n8n AI agent reviews them for policy violations and fraud signals, and managers/finance approve through a role-based workflow on Azure.

Built for the IDSC 4590 capstone showcase, Dec 14 2026.

## Repo layout

```
apps/      # web (React/Vite) and api (Node/Express) — to be scaffolded
packages/  # shared code (Zod schemas, types)
infra/     # Bicep infrastructure-as-code
docs/      # design docs, n8n workflow export
.github/   # CI/CD workflows
```

See `docs/requirements.md` for the full build specification.
