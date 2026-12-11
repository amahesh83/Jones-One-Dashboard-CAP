# Decisions

One line each, newest last. A decision is in force once it is on `main`. Detail, if needed, goes
in a one-page ADR in `docs/adr/`.

| # | Date | Decision | By |
|---|---|---|---|
| 1 | 2026-12-08 | Rebuild on SAP CAP, BTP Cloud Foundry and HANA Cloud; the previous app is the reference | Owner |
| 2 | 2026-12-11 | Two subaccounts: test (`jod-dev` space, TST and QAS) and production (`jod-prd` space, PRD) | Owner |
| 3 | 2026-12-11 | CAP Node.js 10 with TypeScript; FastAPI dropped | Owner, agreed by Claude, Opus, Codex |
| 4 | 2026-12-11 | Overview and money drill-through in React; worklists and admin in Fiori elements | Owner, agreed by Claude, Codex |
| 5 | 2026-12-11 | Data moves by DP Agent ABAP adapter in batch; no real-time replication or triggers on ECC | Agreed by Claude, Opus, Codex |
| 6 | 2026-12-11 | Raw tables are kept in HANA Cloud, not cleared after loading | Agreed by Claude, Codex |
| 7 | 2026-12-11 | First milestone: Invoiced on synthetic data, end to end, matching the reference app | Agreed by Claude, Opus, Codex |
| 8 | 2026-12-11 | Claude Code, Codex and OpenCode: whoever is free builds; a different model reviews at the exact head and, if it approves, merges; owner-only changes wait for the owner; no agent coordination tooling | Owner |
| 9 | 2026-12-11 | CI on GitHub-hosted runners with a spending limit | Agreed by Claude, Codex |
| 10 | 2026-12-11 | Document and local currency only until reporting-rate evidence exists | Agreed by Claude, Codex |
| 11 | 2026-12-11 | Repository `amahesh83/Jones-One-Dashboard-CAP`, private; `main` protected by the required `verify` check | Owner |
| 12 | 2026-12-11 | Application display name `Jones One Dashboard`; spaces use `jod-<environment>`, source-specific HANA container targets use `jod-<source>`, and CLI-visible resource names use the `jod-` prefix | Owner |
