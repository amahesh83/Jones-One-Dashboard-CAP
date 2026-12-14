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
| 13 | 2026-12-11 | Build plan `docs/build-plan.md` approved: every feature of the previous app and every requirement already approved for it is in release 1 | Owner |
| 14 | 2026-12-11 | Two named admins give and remove access; supplier and company names are visible to admins only until UAT; the app is reachable only from the company network or a company-managed device, enforced by Entra Conditional Access and to be confirmed with the security team | Owner |
| 15 | 2026-12-11 | Release 1 keeps 3 years of history; a backfill to 2012 is separate, sized work | Owner |
| 16 | 2026-12-11 | Replacements for old workflows: technical queries in HANA Database Explorer on a company-scoped copy; accounts in Entra, roles and companies in the app; a release record per deploy; a product name change reaches open screens within 30 seconds | Owner |
| 17 | 2026-12-11 | Finance reports in release 1: G/L spend, trial balance, month-end close, project/WBS cost; WBS margin only if Finance defines it by 2027-06-10; other finance reports after go-live; a named Finance lead signs off | Owner |
| 18 | 2026-12-11 | The first QAS load and pilot cover all company codes; the owner checks the numbers after the demo and creates user IDs for test Finance users | Owner |
| 19 | 2026-12-11 | History is strictly fiscal year 2025: nothing from later years and no older open items are loaded (replaces decision 15) | Owner |
| 20 | 2026-12-11 | Codex builds the Phase 4 calculations while Claude builds Phase 1; they are wired into the app after M1 | Owner |
| 21 | 2026-12-11 | The test space `jod-dev` shares the HANA Cloud instance `vob-hana-dev` with Jones Vendor Onboarding; the `vob-dev` space that owns it is kept | Owner |
| 22 | 2026-12-11 | Invoiced counts standard purchase orders only (category F); other types are counted separately as not matched. Foreign-currency invoices without a PO wait for step 3.1 and stay left out and counted. A date range only partly covered shows the covered dates with a "partial" label. For unconfirmed SAP fields, look in docs/field-evidence.md, then the old project's docs, then ask the owner | Owner |
| 23 | 2026-12-11 | Before asking the owner or calling something unknown, agents search the old project's docs (read only); for SAP fields they check `docs/field-evidence.md` first. Current rules win for current decisions | Owner |
| 24 | 2026-12-11 | Wiring of measures into the app may start once the seam pull request is merged, before step 1.13 (changes decision 20). Steps 4.18 and 4.19 may be built ahead on synthetic data, with Finance's rule a required setting that has no default | Owner |
| 25 | 2026-12-11 | Three units each build, review and merge their own pull requests: Claude (platform), Codex (wiring, then screens; Phase 4 calculations until OpenCode joins) and OpenCode from 2026-12-17 (pure calculations, evidence look-ups). A project manager session on a 30-minute timer reads GitHub, finds stalled work and nudges the units; it never builds or merges. The rules are proposed in pull request #35 (`AGENTS.md`, "Units and the project manager"), which the owner merges | Owner |
| 26 | 2026-12-12 | Admin role and audit scope (step 7.1): the admin role can be given through the app only to user ids listed in the deployment setting `jod.admins`, which the owner sets (decision 14's named admins); admins still set the other roles and companies and turn people on or off. The two named admins, and only they, read the whole audit trail, whichever companies they hold: it is the one exception to company-code scope (README rule 5), because a record with rows left out is not an audit trail | Owner |
| 27 | 2026-12-12 | Until 2026-12-14 02:00 Europe/London, Codex covers the platform, calculations/wiring and OpenCode lanes; normal lane ownership resumes after that | Owner |
| 29 | 2026-12-14 | First admins and company scope (issue 116; number 28 is held for the pending decision-28 PR): when the app starts and no enabled admin exists, it creates the user ids in the deployment setting `jod.admins` as enabled admins, once and audited; while any enabled admin exists it changes nothing, so a removed person is never added back. The two ids in the deployment setting `jod.super_admins` (the same two as in `jod.admins`) are super admins: while they are enabled admins they see every company code in the live data, including codes added later, and can hand out any of them. Any other admin, and everyone else, keeps only the companies given to them. Ids match ignoring letter case. Real ids live only in the git-ignored `deploy/*.mtaext`, never in git or issues (extends decision 26) | Owner (chat, 14 Dec 16:33 and 16:35 UTC) |
