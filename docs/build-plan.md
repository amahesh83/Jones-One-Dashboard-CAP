# Jones One Dashboard (CAP): end-to-end build plan

**Approved by the owner on 2026-12-11.** Written by Claude (claude-opus-5-5) as project manager. It applies
Codex (gpt-6.2-sol)'s two reviews and the owner's answer "All in release 1". Step numbers such as `3.4` are
stable. Dates come from the step dependencies through a script (section 7). Nothing
here changes a rule in `README.md` or `AGENTS.md`.

---

## 1. Summary

**What we are building.** One website where finance, procurement, AP and project staff see what was ordered,
received, invoiced and paid, per company and currency, with everything the previous app had or the owner
approved: requisitions, contracts, down payment chains, AP worklist, CAPEX/OPEX, accruals, G/L, EUR group view,
a pivot builder, personal layouts, comments and follow-ups, non-SAP datasets and the admin tools. Every number
matches SAP and opens the documents behind it. It runs on SAP BTP with HANA Cloud and copies SAP ECC nightly.

**How.** Think of a factory. SAP tables are the raw material. Each measure is a machine that has its own
written recipe. Quality control checks every batch against SAP. Only batches that pass reach the shop shelf,
which is the screens.

| Milestone | What the owner sees | Target | Late case |
|---|---|---|---|
| M1 | The full journey on synthetic data: card, rows, export, audit | **2027-01-20** | 2027-01-22 |
| M2 | The same build on BTP with company sign-in | **2027-02-10** | 2027-02-19 |
| M3 | First usable: the owner checks reconciled QAS Invoiced for all company codes, one FY 2025 month, with drill-through and export | **2027-03-25** | 2027-04-19 |
| M4 | Pilot starts on QAS with the core measures and wave-1 screens | **2027-06-03** | 2027-07-15 |
| M5 | Everything in release 1 built and reconciled on QAS | **2027-08-24** | 2027-10-19 |
| M6 | Full release 1 live in production | **2027-10-21** | 2028-01-17 |
| Hand-over | Support team runs it | **2027-11-11** | 2028-02-07 |

| | |
|---|---|
| Size | 129 steps in 10 phases. Appendix A maps 268 inventory items to steps |
| Agent time | **680.5-1087.5 agent hours** (builder plus a reviewer of another model, one fix round included) |
| People time (assumed) | Owner 128-222 h; Finance 42-70 h; Basis 20-40 h; BTP and identity admins 10-20 h |
| What sets the dates | The year-end freeze, Basis installing the DP Agent, three SAP permission batches, Finance decisions and reconciliation, user testing, then production. Coding is not the bottleneck |

**Your next step:** send the requests in steps 0.2, 0.5 and 0.11.

---

## 2. Owner decisions

The owner answered all five on 2026-12-11 (`docs/decisions.md`). Dates and hours were estimated for one pilot
company and 3 years of history; re-estimate them after the first load (3.7).

| # | Question | Answer |
|---|---|---|
| N1 | Which company and closed month should the first QAS load and pilot use? Which 2 or 3 Finance users will check the numbers, and who books Finance and Basis time (section 7.3)? | All company codes (decision 18); the first check is one closed FY 2025 month. The owner checks the numbers after the demo and creates user IDs for test Finance users. The owner books the time |
| N2 | Who gives and removes access? Who may see supplier and company names on screens and in exports? Must the app work only on the company network or company devices (A34)? | Two named admins give and remove access. Names visible to admins only (option B) until UAT. The app works only from the company network or VPN, or from a company-managed device; a device that is neither is refused. Entra Conditional Access enforces it, because BTP apps are internet-facing by default; confirm with the security team |
| N3 | What HANA budget and history window should we plan for? | Strictly fiscal year 2025 (decision 19): nothing from later years and no older open items. So open and unpaid totals leave out older items, there is no prior year to compare with, and reconciliation compares with SAP limited to FY 2025. Measure size after the first load (3.7) |
| N4 | Four old workflows change on the new platform (section 10): technical queries, user administration, release approvals, product name. Do the planned replacements do the job for you? | Yes to all four defaults. The other choices: an in-app SQL workbench (about 30-45 agent hours more, no date change) or instant push of a name change (about 4 hours more) |
| N5 | Which finance reports are in release 1, and who signs off their definitions? | G/L spend, trial balance (A28's RTP-001), month-end close and project/WBS cost in release 1. WBS margin only if Finance defines the formula by 2027-06-10. The rest of A28 (P&L, VAT, consolidation, costing, aged debtors, treasury) after go-live, as the owner recorded. A named Finance lead signs off |

Later questions, with the date each is needed, are in section 13.

---

## 3. Words used

| Word | Meaning |
|---|---|
| TST, QAS, PRD | Test, quality and production copies of SAP ECC, client 300. Agents read only TST, QAS and DEV, bounded (`AGENTS.md`). The owner does every PRD read and load |
| BTP, subaccount, space | SAP's cloud. Test subaccount with space `jod-dev`; production with `jod-prd` |
| HANA Cloud, HDI container | The cloud database and one box in it: `jod-db` for the app, `jod-tst`, `jod-qas`, `jod-prd` per SAP source |
| React, Fiori elements (FE) | React for the overview and money drill-through; Fiori elements for lists, worklists and admin (decision 4) |
| DP Agent, ABAP adapter | The program in the company network that reads SAP tables in batch for HANA Cloud (decision 5) |
| RAW, CORE, MART | SAP data as copied; cleaned data; finished numbers. Screens read MART only |
| Publish, reconcile | Switch screens to a checked batch in one move; prove totals equal SAP's by company, period and currency |
| Field evidence | Proof that a SAP field exists and means what we think, per system (`docs/field-evidence.md`) |
| Parity | Our number equals the old app's for the same test case |
| OO (owner-only) | SAP connections, production, secrets, CI triggers and permissions. The owner runs these and merges their PRs |

---

## 4. How each step runs

1. The builder works on a branch and adds tests.
2. The `verify` check must pass. CI stays under 5 minutes; today it takes under 1.
3. A reviewer of another model runs the tests and posts `VERDICT … @ SHA`.
4. The reviewer merges after an APPROVE on the final commit with `verify` green, unless the step is OO.
5. For OO steps the owner runs the action and merges the PR.
6. Until the admin screens exist (Phase 7), settings come from checked-in config files.

---

## 5. Where we are (verified 2026-12-11)

| Item | State |
|---|---|
| CAP skeleton, roster, required `verify` check, Invoiced calculation and parity | Merged (PRs 1 to 4). Sol ran 15 Invoiced tests and parity: all passed |
| `jod-*` naming | Merged (PR 5, decision 12). This worktree and `main` are at `cb959cd` |
| Roles in `xs-security.json` | Four role collections (`JOD_Viewer`, `JOD_Analyst`, `JOD_Technical`, `JOD_Admin`); the scopes inside keep the `DASH_*` names that `srv/access.ts` and `@requires` use (A69, step 2.5) |
| `db/`, `load/`, `app/` | Empty |
| BTP, HANA, DP Agent, SAP users | Not set up; the sister app has not run on the company's BTP yet |
| Field evidence | Invoiced on TST, a little on QAS. Missing: BSIK/BSAK `AUGDT/AUGBL/REBZG/WSKTO`, EKET, TCURR, TFACT/FFACT, `/SAPPCE/TDPC*`, `LOEKZ`, RBCO |
| Currency | Document and local currency only (decision 10) |
| Secret scanning | Not in CI; GitHub push protection is an owner setting (0.15) |

---

## 6. The steps

**Who:** Agents (builder and reviewer), O owner, Adm BTP or identity admin, Ba Basis, F Finance, U users,
Reviewer (a reviewer model doing a check). **Needs:** steps that must finish first, and "from" dates no step can
start before. **Agent h:** low-high. **Cal d:** working days, target-late. Every "Done when" is the acceptance
check.

### Phase 0: Requests and decisions (people)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 0.1 | Pilot answers (N1). **Done 2026-12-11** (decision 18) | Choose who tries it first | O | from 2026-12-14 | Done: all company codes, recorded in `docs/decisions.md` | 0.5-1 | 5-10 |
| 0.2 | BTP entitlements for test (CF runtime, HANA Cloud, `hdi-shared`, XSUAA, Destination, Connectivity); production capacity request with a provisional budget | Ask for the cloud space | O, Adm (OO) | from 2026-12-21 | Entitlements visible; production request logged | 1-2 | 5-10 |
| 0.3 | HANA Cloud test instance, mapped to `jod-dev` | Get the test database | Adm | 0.2 | An HDI container can be created | 0.5-1 | 5-10 |
| 0.4 | Sign-in trust (subaccount, IAS, Entra) and the access rule (N2, decision 14) | Fit the front-door lock | Adm | 0.2 | A test user signs in from the company network or VPN and from a company-managed device; sign-in from a device that is neither is refused | 1-2 | 10-15 |
| 0.5 | Basis and contract check: agent version, JCo, network path, Cloud Connector need, contract cover, SAP Note 3255746 | Check the SAP pipe fits and is allowed | O, Ba | from 2026-12-21 | Written answer to each point | 1-2 | 10-20 |
| 0.6 | Install the DP Agent; register the ABAP adapter; TST then QAS remote sources | Lay the SAP pipe | Ba, Adm (OO) | 0.3, 0.5, from 2027-01-18 | Table metadata visible; no data copied | 1-2 | 10-20 |
| 0.7 | Only if 0.6 fails: the owner decides another route (no direct-database fallback, decision 5). Adds 10-30 days to every later step | Plan B for the pipe | O | 0.6 | New decision recorded | 0-1 | 0-0 |
| 0.8 | Access rules (N2): who gives and removes access; no access by default; who sees names | Decide who holds the keys | O | from 2026-12-14 | Recorded; tested in 2.4 and 8.1 | 0.5-1 | 5-10 |
| 0.9 | Finance batch 1: invoice-age basis, incomplete-origin rule, committed categories and states, the SAP report each measure is checked against | Finance's first rules | F, O | from 2027-01-18 | One decision line each | 1-2 | 15-25 |
| 0.10 | Real-data handling before any QAS load (who sees it, screenshots, retention); start the DPIA | Agree how real data is handled | O | from 2027-01-04 | Rules recorded; DPIA opened | 1-2 | 10-20 |
| 0.11 | SAP read permission batch B1 (TST, QAS): RBKP, RSEG, RBCO, BKPF, BSEG, BSIK, BSAK, TBSL, EKKO, EKPO, EKBE, LFA1, T001 and org texts, MARA, MAKT, T023T, T009, T009B, DPC tables, AUSP, CABN | Keys to the first storerooms | O, Ba (OO) | 0.5, from 2027-01-18 | Bounded probe (at most 200 rows) works per table | 1-2 | 15-25 |
| 0.12 | Support model and UAT owners | Who answers questions after launch | O | from 2027-01-04 | Names and hours recorded | 0.5-1 | 10-15 |
| 0.13 | Production: entitlements, HANA instance, IAS trust, PRD DP Agent, PRD read user | Prepare the production building | Adm, Ba (OO) | 0.2, from 2027-04-01 | Same checks as 0.3-0.6, in production | 1-2 | 20-30 |
| 0.14 | Later questions L1-L9 (section 13) | Settle the open items | O | from 2027-01-04 | Answers recorded by each date | 0.5-1 | 20-30 |
| 0.15 | GitHub secret scanning and push protection | A smoke alarm for secrets | O (OO) | from 2026-12-14 | Setting on | 0-0.5 | 1-1 |
| 0.16 | Finance batch 2: CAPEX/OPEX mapping, accrual rule, due-date rule (L5), spend-under-contract basis, trial balance and WBS margin definitions, named A28 reports (N5) | Finance's remaining rules | F, O | 0.9 | One decision line each | 2-3 | 30-45 |
| 0.17 | Permission batch B2: EKKN, EKBZ, ESSR, ESLH, ESLL, FAGLFLEXA, COEP, COOI, LFB1, LFM1, CSKS, CSKT, TKA01, PROJ, PRPS, PRHI, CEPC, CEPCT, SKA1, SKB1, SKAT, AUFK, set tables, EBAN, EBKN, USR21, ADRP, USR02 | Keys to the master and requisition rooms | O, Ba (OO) | 0.11 | Probes work | 0.5-1 | 15-25 |
| 0.18 | Permission batch B3: EKET, EKAB, VBKPF, VBSEGK, T008T, TCURR, TCURF, TCURX, TCURV, TCURN, a G/L totals table, CDHDR, CDPOS | Keys to the last storerooms | O, Ba (OO) | 0.17 | Probes work | 0.5-1 | 15-25 |
| 0.19 | Mail or Teams channel for notifications (A33): app registration and destination | A way to send messages | Adm (OO) | 0.2, from 2027-03-01 | A test message reaches a user | 0.5-1 | 10-20 |
| 0.20 | Book Finance, Basis and reviewer time against section 7.3 | Reserve people's time | O | from 2026-12-14 | Bookings confirmed | 0.5-1 | 5-10 |

### Phase 1: Workshop (synthetic data, laptop and CI)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 1.1 | Pin Node 24 locally; clean `npm ci`; record CI time | Same tools everywhere | Agents | from 2026-12-14 | `verify` green; Node matches CI | 1-2 | 1-1 |
| 1.2 | SAP-shaped synthetic fixture (RBKP, RSEG, RBCO, BKPF, BSEG, BSIK, BSAK, EKKO, EKPO, EKBE, EKET, DPC, masters) covering every parity case in `docs/lessons.md`, including the non-PO case through RBCO | Fake data shaped like SAP's | Agents | 1.1 | No business data; old parity cases pass | 6-10 | 2-3 |
| 1.3 | RAW layer with load id, source and client (decision 6) | Shelf for data as it arrives | Agents | 1.2 | Fixture loads in tests | 4-6 | 1-2 |
| 1.4 | CORE Invoiced built from RAW | First cleaning machine | Agents | 1.3 | Invoiced parity unchanged | 6-10 | 2-3 |
| 1.5 | MART and staged publish: versions, control totals by company, period and currency, one active pointer, data-only rollback to the previous version | Only checked batches go live | Agents | 1.4 | A failed batch never goes live; switch is atomic; rollback deletes nothing | 8-12 | 2-4 |
| 1.6 | Company scope on every read, including `$count`, `$apply`, `$expand` and export; "All companies I can access" only by explicit choice (A58) | Everyone sees only their companies | Agents | 1.5 | Negative test per read path | 6-10 | 2-3 |
| 1.7 | Invoiced service with readiness states and `424 SourceNotPublished` | "Not ready" is never shown as zero | Agents | 1.6 | Test per state | 4-6 | 1-2 |
| 1.8 | Export: CSV and XLSX, refuse more than 5,000 rows (no partial file), formula escaping, metadata sheet and disclaimer, `expected_version` (409), names withheld per setting, audit written before the file leaves | Safe, labelled downloads | Agents | 1.6 | Tests for each rule | 8-12 | 2-4 |
| 1.9 | Audit of queries (who, what filter, no results) and exports (count, filter hash) | A visitor book | Agents | 1.6 | Admin-only read; rows written | 4-6 | 1-2 |
| 1.10 | One version per view: card, rows, paging and export use one batch, or the user is asked to refresh | The label matches the box | Agents | 1.8, 1.9 | Test publishes between pages and before export | 3-5 | 1-2 |
| 1.11 | Minimal React shell: banner, company picker, Invoiced card, explanation drawer, rows, export button | A first screen | Agents | 1.7 | Playwright smoke test | 8-12 | 2-4 |
| 1.12 | Parity harness per measure, kept fast | A scale for every machine | Agents | 1.4 | `npm run parity` covers each measure | 2-4 | 1-2 |
| 1.13 | Synthetic journey check: card to rows to export, with the version check and the audit row, and paging across a publish | Prove the whole line works | Agents | 1.10, 1.11, 1.12 | One end-to-end test passes in CI | 2-3 | 1-1 |

### Phase 2: On BTP (test subaccount)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 2.1 | How the app reads source containers (`jod-db` plus `jod-tst`, `jod-qas`): cross-container access or one app per source, proven with two disposable containers | Read two sources without mixing them | Agents, O | 0.3, 1.13 | Proof deployed and removed; choice recorded | 6-10 | 2-4 |
| 2.2 | MTA extension file per subaccount; no secrets in git | One address label per building | Agents | 2.1 | Build passes; no credentials in git | 2-4 | 1-2 |
| 2.3 | First deploy of the synthetic build to a disposable HANA target | Switch it on in the cloud | O (OO) | 0.4, 2.2 | App answers on BTP | 2-4 | 1-3 |
| 2.4 | Company sign-in; app access table holds each user's role and companies, set by admins (A34); no entry means no access; removed access stops working | Real key cards | Agents, Adm | 0.8, 2.3 | Two users see different companies; removal tested | 6-10 | 2-4 |
| 2.5 | Four roles (A69): viewer reads; analyst also validates and publishes uploads; technical also queries and runs pulls; admin also manages access and settings; checked on the server | Which badge opens which door | Agents | 2.4 | Test per role and route | 2-4 | 1-2 |
| 2.6 | Monitoring: health, logs, alert on a failed deploy | A smoke alarm | Agents, O | 2.3 | Test alert reaches the owner | 3-5 | 1-2 |
| 2.7 | Recovery plan: every database change works with the previous app version or has a tested rollback; data recovery by an approved HANA instance-recovery drill | Know how to undo and rebuild | Agents, Adm | 2.3 | Rule in `setup/README.md`; drill booked (8.6) | 3-4 | 1-2 |

### Phase 3: The SAP pipe and the first real data

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 3.1 | QAS field evidence for Invoiced, including RBCO, with bounded reads | Check the real labels | Agents, O | 0.6, 0.11 | Evidence row per Invoiced field | 3-5 | 2-4 |
| 3.2 | Loader through the DP Agent into RAW: batch only, bound by client, company and period; filters proven to run in SAP, including header to line (BKPF to BSEG); load source and cut-off defined | Taps that let through only what we ask for | Agents, O (OO) | 3.1, 2.4, 2.7 | Probe shows push-down; no unbounded statement | 8-14 | 4-7 |
| 3.3 | Nightly run (built on synthetic data first): staged batch, control totals against SAP, publish only after reconciliation, retry, missed-run alert, re-load window for late postings, reversals and clearing changes; no whole-run row ceilings, each statement bounded (A-pending-621) | The night shift that checks each delivery | Agents | 1.13, 2.3 | A failed check keeps the last good batch; test per case | 10-16 | 3-5 |
| 3.4 | First bounded QAS load: all company codes, one batch per company, one closed FY 2025 month, staged and not visible | The first small delivery | O (OO) | 3.2, 3.3, 0.10, 0.1 | Batch staged with control totals | 2-4 | 2-4 |
| 3.6 | The dashboard's database user reads MART only, never RAW or SAP | Shop staff stay out of the storeroom | Agents | 3.4 | Negative test passes on BTP | 2-3 | 1-2 |
| 3.8 | First-look checks on the exact small build, before any person sees real data: sign-in, removed access, direct links, `$count` and `$apply`, totals, exports, hidden names, usability, speed | Safety check before opening the door | Reviewer, O | 3.6 | Written pass for each check | 4-6 | 2-4 |
| 3.5 | Finance reconciles in the app against SAP (FBL1N, MIR5, ME80FN) limited to FY 2025; only counts and pass or fail go into the repo; then published to the Finance users; then a demo, after which the owner checks the numbers (decision 18) | Finance and the owner check our scale against SAP | F, O, Agents | 3.8, 0.9, 0.20, from 2027-02-15 | Signed result; batch published; owner has checked the numbers after the demo | 2-4 | 5-10 |
| 3.7 | Re-plan from the measured load (time, volume, HANA size) | Re-plan with real numbers | Agents, O | 3.5 | Sections 1 and 7 updated | 1-2 | 1-1 |
| 3.9 | Widen in controlled batches to the rest of FY 2025 for all company codes; each batch reconciled before it is published | Grow one checked step at a time | O (OO), F, Agents | 3.5 | Each batch signed | 2-4 | 5-10 |

### Phase 4: Measures

Each measure has a sheet (definition, source fields, sign, currency basis, reconciliation test), synthetic tests
and parity. Phase 4 calculations may start during Phase 1; wiring them into the app starts after M1. Live checks:
4.17 for the pilot set, 6.16 for the rest.

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 4.1 | Sheet template and one test per known pitfall | One recipe format | Agents | 1.13 | Used by every measure | 1-2 | 1-1 |
| 4.2 | Committed: PO document date; returns negative; deleted lines only consumed value; categories and states from config | What we promised to buy | Agents | 4.1 | Parity passes | 6-10 | 2-3 |
| 4.3 | Received (A39): `BPMNG × NETPR ÷ PEINH`; reversal sign from the debit/credit flag; local amount at the PO's own exchange rate; half-up; no fallback | What arrived, at the PO price | Agents | 4.2 | Reversal and exchange-rate cases pass | 4-6 | 1-2 |
| 4.4 | Open commitment (B2): needs received and invoice history; per line 0 if deleted, final invoice or no invoice expected; delivery complete gives received minus invoiced, otherwise net minus invoiced; floor at 0, then negate returns | What we still owe | Agents | 4.3 | Sheet lists every input; parity passes | 8-12 | 2-4 |
| 4.5 | Commitment ageing: 0-30, 31-60, 61-90, 91+ days; 730-day look-back with a count of older lines (never dropped silently); the 5,000 cap applies to the line list only; business date and time zone from config | How old open orders are | Agents | 4.4 | Out-of-window count tested | 4-6 | 1-2 |
| 4.6 | Paid (A38, A42): ZP and KZ only, own amount; ZR out; reversals kept; settlement classes separate (vendor payment, non-cash key 21, unclassified); `PAID_NET` withheld; down payments separate; Paid by month | What we paid | Agents | 4.1 | Reversal and class cases pass | 8-12 | 2-4 |
| 4.7 | PO header and line counts (F07) and unique POs per vendor | How many orders and lines | Agents | 4.2 | Headers never counted from joined rows | 2-4 | 1-2 |
| 4.8 | Lifecycle statuses (B8): delivery, invoice and payment independent, with UNKNOWN | Traffic lights per line | Agents | 4.4, 4.6 | Decision table tested | 6-8 | 2-3 |
| 4.9 | Timing (B9): overdue tolerance (3 days, config), invoice lag, negative lags as exceptions | Late or on time | Agents | 4.8 | Synthetic tests; live in 6.5 | 4-8 | 1-3 |
| 4.10 | Supplier classes (F10, A53): six classes adding back exactly to Invoiced; intercompany from the vendor characteristic | Six bins that add up | Agents | 4.1 | Six-term sum equals Invoiced | 6-10 | 2-3 |
| 4.11 | Down payment chains (A44, A49, A52, A56): seven measures, certified running total never added, identity-break flag, FI reconciliation, owner card text | The subcontract ledger | Agents | 4.1 | Parity passes | 10-16 | 3-5 |
| 4.12 | Planned allocation (B5) and saved scopes after allocation (B12), including the optional IT scope | Split an order fairly | Agents | 4.2 | Synthetic tests; live in 6.2 | 6-10 | 2-3 |
| 4.13 | People (B11) and the technical-creator list (A65), counts-only audit | Who created what | Agents | 4.1 | Synthetic tests; live in 6.4 | 6-8 | 2-3 |
| 4.14 | Fiscal periods per company variant; period-over-period | The company calendar | Agents | 4.1 | Test per variant | 3-5 | 1-2 |
| 4.15 | Display names (T001 `BUTXT`, LFA1 `NAME1`) behind the names option (A27e); exports drop hidden names | Names only for those allowed | Agents | 1.13 | Test per option | 3-5 | 1-2 |
| 4.16 | Descriptions for company, plant, purchasing org and group, document type, item category, material, material group; SAP texts in the workspace language | Labels everywhere | Agents | 4.1 | Code plus description on every list | 4-6 | 1-2 |
| 4.18 | Supplier invoice ageing (Payables): open vendor items by invoice age on the 0.9 basis; "Invoice age" wording (due dates stay off unless L5 says otherwise); separate from commitment ageing | How old unpaid invoices are | Agents | 4.6, 0.9 | Never mixed with 4.5 | 4-6 | 1-2 |
| 4.19 | Incomplete invoice origin: invoices whose PO or non-PO origin is missing, per company and currency, with the contributing rows; unknown stays empty, never zero | Invoices we cannot place | Agents | 1.13, 0.9 | Rows add to the total | 3-5 | 1-2 |
| 4.17 | Pilot reconciliation on QAS for the pilot companies: 4.2-4.8, 4.10, 4.11, 4.14-4.16, 4.18, 4.19 (B5, B9, B11, B12 wait for 6.16) | Check the pilot recipes against SAP | Agents, F, O (OO) | 3.9, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10, 4.11, 4.14, 4.15, 4.16, 4.18, 4.19 | Each measure signed and published | 8-14 | 25-45 |

### Phase 5: Wave-1 screens and the pilot

Pilot acceptance covers only what the pilot measures feed. Filters and columns whose data arrives in Phase 6
show "Not loaded yet".

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 5.1 | Shell (React): approved look (A25), left menu with report folders, banner, data as of, light/dark, menu position, header size, command palette, timing line (A30), no cross-currency totals, keyboard, laptop width | Walls, signs and lights | Agents | 1.13 | Playwright and axe smoke tests | 10-16 | 3-5 |
| 5.2 | Global filter bar: date with basis, company, vendor, material, material group with Non-PO, purchasing org and group, plant, account assignment, cost centre, WBS, G/L, PR and PO creator, status, currency and amount basis, fiscal period, saved scope, CAPEX/OPEX, document type, item category, internal order, PO text; remembered per user, except "All companies" and group view, which are never restored (A58) | One set of filters for every page | Agents | 5.1, 4.14, 4.16 | Each filter reaches the server; A58 tested | 10-16 | 3-5 |
| 5.3 | Today: five doorway cards (Ordered, Invoiced, Open commitment, Paid, PO headers), supplier-class trio, Need your attention (at most 3), Where work is waiting; card opens explanation, rows, then report; empty, loading and error states; fits 1,170 px at 1440×900 | The front display | Agents | 5.2, 4.8, 4.10 | Cards match their measures | 10-14 | 3-5 |
| 5.4 | Card library and grid (drag, wider, narrower, undo), five starter layouts, saved layouts and views per user, shareable links | Arrange your own display | Agents | 5.3 | Layouts survive sign-out; a layout grants nothing | 10-16 | 3-5 |
| 5.5 | Charts: monthly trend, Paid by month, measure bars, receipt by currency, class bars and stacked, company bars, ageing bars, Pareto, lanes, segment bar, sparklines; each with a table; never summed across currencies | Pictures of numbers | Agents | 5.1 | Each chart has a table and passes axe | 8-12 | 2-4 |
| 5.6 | Spend analysis (React): pivot, Pareto, top 5 plus Others, period-over-period, Top-10 vendors ranked by Invoiced (switchable), category treemap with Non-PO block, trend by fiscal period stacked by material group; cost centre, WBS and CAPEX/OPEX views after 6.2 and 6.8 | Where the money goes | Agents | 5.5, 5.2, 4.10 | Totals equal Invoiced per currency | 12-18 | 3-6 |
| 5.7 | Purchase orders overview (React): ordered, open commitment, commitment ageing, statuses, headers vs lines, received, partial deliveries, GR/IR, invoiced not paid, after-the-fact POs, and stage counts each shown on its own (A57 F08) | The orders page | Agents | 5.5, 5.2, 4.5, 4.7, 4.8 | Each figure reconciles; no funnel shape | 10-14 | 3-5 |
| 5.8 | PO detail (FE): ME2N columns, vendor and WBS presets, no-receipt lines report, object page with timeline, totals check, export | The order list | Agents | 5.7, 1.8 | Totals checks pass; exports audited | 10-14 | 3-5 |
| 5.9 | Open commitment detail (FE): each open line with net, received, invoiced and flags | The working behind "still owed" | Agents | 5.8 | Lines add to the card | 4-6 | 1-2 |
| 5.10 | Invoices and AP worklist (FE): All, Open, Ageing, Due and overdue, Blocked, Parked, Paid, Exception; supplier items (FBL1N) with open, cleared, all, parked, special G/L, clearing; totals check; export. Due, blocked and parked fill in at 6.7 | The invoice to-do list | Agents | 5.2, 4.6, 4.18 | Totals check passes; empty tabs say why | 10-16 | 3-5 |
| 5.11 | Payables and supplier reports: Invoiced by month, Paid and separation ledger, Invoiced by supplier class, class mix, subcontractor spend, Invoiced by company, incomplete invoice origin with rows | Standard reports | Agents | 5.5, 4.19, 4.10 | Each report reconciles | 8-12 | 2-4 |
| 5.12 | Vendors 360 (React): spend, open POs, unique PO count, statuses, down payment chains; contracts and delivery performance after 6.5 and 6.6 | One supplier on one page | Agents | 5.6 | Figures match other pages | 8-12 | 2-4 |
| 5.13 | Down payment chains: summary (React) and chain list (FE), paged, seven measures, end-of-job release, identity checks | The subcontract ledger screen | Agents | 5.5, 4.11 | Reconciles with 4.11 | 8-12 | 2-4 |
| 5.16 | "Needs you" page: exceptions in the user's scope, one action each; never says "nothing needs you" when a check failed or is missing (F09) | Today's to-do list | Agents | 5.3 | Failed-check case tested | 4-6 | 1-2 |
| 5.14 | Pilot checks on the exact pilot build: the 3.8 list again, plus every wave-1 page, export and direct link; p95 under 3 s at pilot volume | Safety check before the pilot | Reviewer, O | 4.17, 5.4, 5.6, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.16 | Written pass for each check | 6-10 | 3-5 |
| 5.15 | Pilot on QAS; feedback; fixes | First users try it | U, O, Agents | 5.14 | Pilot users sign off or fixes are scheduled | 4-10 | 15-20 |

### Phase 6: The rest of release 1 (runs alongside the pilot)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 6.1 | Enterprise masters (A23b): cost centres, projects and WBS, profit centres, G/L accounts, vendor extensions, internal orders, hierarchies | Name tags for every cost object | Agents | 0.17, 4.16 | Evidence, loads, descriptions; hierarchy filters work | 12-20 | 4-7 |
| 6.2 | Account assignment and actual lines (EKKN, RBCO, BSEG, FAGLFLEXA, COEP, services, delivery costs, CO commitments as a cross-check, intercompany partner); no double counting; B5 live | Link spend to cost objects | Agents, F | 6.1 | WBS and cost-centre views and the WBS preset reconcile | 12-20 | 5-10 |
| 6.3 | Requisitions: backlog, release waits, ageing, PR to PO cycle time, by creator; POs without PR with the exception list (D6) | The requisition pages | Agents | 0.17, 5.7 | Reconciles with ME5A | 12-18 | 4-6 |
| 6.4 | Creators and ownership, and My documents for key users: SAP users mapped to company sign-ins; role-restricted | Who does what; my own documents | Agents, O | 6.3, 4.13, 0.10 | Mapping and privacy rules tested | 10-14 | 3-5 |
| 6.5 | Schedule lines: overdue deliveries, delivery performance (±3 days), B9 live | Did goods arrive on time | Agents | 0.18, 4.9 | Evidence; reconciles | 6-10 | 2-4 |
| 6.6 | Contracts and renewals: utilisation, renewals, spend under contract % | The contracts page | Agents, F | 0.18, 0.16 | Reconciles with ME2K or ME80FN | 10-14 | 3-5 |
| 6.7 | AP extras: due dates per L5, block reasons, parked invoices, payment method; due this week; due buckets; invoice and payment timeliness | The full AP to-do list | Agents, F | 0.18, 0.16, 5.10 | Tabs filled; reconciles with FBL1N | 10-14 | 3-5 |
| 6.8 | Finance and accruals: CAPEX/OPEX from the mapping as filter, dimension and report; accrual candidates; month-end close page and chip | Month-end helpers | Agents, F | 6.2, 0.16 | Finance signs rules and figures | 12-18 | 4-6 |
| 6.9 | G/L spend, trial balance, project/WBS cost, and WBS margin if its formula is decided (N5) | The accounting pages | Agents, F | 6.2, 0.18, 0.16 | Reconciles with the named SAP reports | 14-22 | 5-8 |
| 6.10 | Process health and the Where-work-is-waiting evidence page (median days per stage, export) | Where work is stuck | Agents | 6.3, 4.8 | Lanes match their source | 6-10 | 2-4 |
| 6.11 | Document flow drawer from any row: PR, release, PO, GR, IR, FI document, clearing or payment, with branches | Follow one order end to end | Agents | 6.3 | Matches SAP for sample documents | 6-10 | 2-4 |
| 6.12 | EUR group view: rate tables with evidence; the approved policy (M on posting date for invoiced, paid, received; M on PO date for committed; P/EURX month-end on the as-of date for open commitment and ageing, label kept until the SAP code is verified); each allocated line converted and rounded half-up to 2 decimals, then summed; at most 0.01 EUR difference per group; rate details stored; missing rate fails closed. Off until the evidence and a decision lifting decision 10 are on `main` | One currency for the group view | Agents, O | 0.18 | Reconciles within tolerance; switch tested | 12-18 | 4-6 |
| 6.13 | Explore pivot builder v1 (A14): about 8 measures by 10 dimensions, saved explorations, export; same scope and currency rules | Build your own table | Agents | 6.2, 5.4 | Each result reconciles with its base measure | 16-26 | 5-9 |
| 6.14 | Remaining library cards (received, lines, requisitions, renewals, top suppliers, due this week, chains, paid trend, month-end, accruals, G/L spend, process, ageing, payment and line status, POs without PR, blocked, overdue, after-the-fact, spend under contract) | Fill the display case | Agents | 6.3, 6.5, 6.6, 6.7, 6.8, 6.9 | Each card reads a reconciled measure | 6-10 | 2-4 |
| 6.15 | Drill-down, drill-back and "Open in SAP" links (A32); SAP address from config | Doors between pages and back to SAP | Agents, O | 6.11 | Links tested; no host in the repo | 4-6 | 1-2 |
| 6.17 | Non-SAP datasets (A31): admins register a dataset template (columns, types, keys, period, company, currency); analysts upload Excel or CSV; validation against template and control totals; versioned, labelled, kept apart from SAP data, mapped to SAP keys, company-scoped, listed in the catalogue, usable in Explore. No budget vs actual page (non-goal) | Add data that is not in SAP, safely | Agents | 2.5, 7.9, 6.13 | A bad file is refused; a good one is versioned and scoped | 12-18 | 4-6 |
| 6.18 | Collaboration (A33): comment on any number, row or document with its view; follow-ups with assignee, due date and status; flagged when the next load changes the figure; email or Teams notice with a link to the exact view; "my follow-ups"; everything audited. Separate from scheduled email (L3) | Talk about a number where it is | Agents | 6.15, 0.19 | Each action tested, including the change flag | 14-22 | 5-8 |
| 6.16 | Full QAS reconciliation: B5, B9, B11, B12 live and every Phase 6 measure, all companies and the history window, in the Finance batches of 7.3 | Final quality check on QAS | Agents, F, O (OO) | 6.2, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.12, 6.13, 6.14, 7.5 | Every measure signed and published | 8-14 | 15-25 |

### Phase 7: Admin and operations (Fiori elements)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 7.1 | Users and access (A69): admins set role and companies, and enable or disable access; at least one enabled admin always; nobody changes their own role; every change audited. Accounts and passwords stay in Entra (N4) | Who has which key | Agents | 2.5 | Rules tested | 8-12 | 2-4 |
| 7.2 | Settings: thresholds, committed categories and states, status mapping, CAPEX/OPEX mapping, PO-without-PR exceptions (D6), saved scopes, names option, creator list (A65), payment document types with their counts report (A38), workspace (time zone, business date, history, retention, language, schedule), notification rules; every change audited | The control dials | Agents | 4.2, 4.9, 4.12, 4.13, 4.15, 6.8 | Each setting changes its measure in a test | 14-22 | 4-7 |
| 7.3 | Data quality (Proof against SAP): as-of time, last good and failed loads, reconciliation status and SAP control totals per measure | The quality board | Agents | 3.3 | Shows each check's result and totals | 6-8 | 2-3 |
| 7.4 | Data pulls (A37), technical and admin roles: run now or schedule within approved bounds (period, companies, allow-listed tables); one job at a time per source; cancel; per table rows, duration, control totals and completeness; plain refusal reasons; history; link to the table in 7.10. Never publishes a failed reconciliation. SAP connections and their changes stay owner-only | Run the night shift by hand, safely | Agents, O (OO) | 3.3, 2.5 | Bounds, single job, cancel and refusal tested | 8-12 | 3-5 |
| 7.5 | Snapshots and history: retention, two previous full versions; backfill strictly FY 2025, with nothing from later years and no older open items (N3, decision 19) | Keep earlier versions of the figures | Agents, O (OO) | 3.9 | FY 2025 backfill reconciled; nothing outside FY 2025 loaded; rollback tested | 6-10 | 5-10 |
| 7.6 | Alerts and runbook: failed or missed load, failed reconciliation, sign-in errors, quota | Who is called, and what they do | Agents | 2.6, 3.3 | Each alert tested once | 4-6 | 1-2 |
| 7.7 | Information page: measure definitions, EUR policy, worked examples, data as of | How things are counted | Agents | 4.17 | Matches the measure sheets | 3-5 | 1-2 |
| 7.8 | Name and look (A-pending-649): admin sets product and module names; strict, audited; the saver sees it at once, other open screens within 30 seconds (N4) | Rename the app | Agents | 2.5 | Audit row; other screen updates | 4-6 | 1-2 |
| 7.9 | Data-feeds catalogue (A29), admin and technical roles: each SAP or non-SAP source, what it feeds, scope, last good load, row counts, status (loaded, verified, planned, not allowed), open items; keeps the README diagram current | A list of every input | Agents | 3.3, 2.5 | Matches the loads; answers "table not loaded" | 6-8 | 2-3 |
| 7.10 | Technical query access (A27, A27a; N4 default): technical and admin roles query a separately authorised, company-scoped copy of RAW in HANA Database Explorer with their own read-only user (never the dashboard user); template queries in the repo; "table not loaded" answers from 7.9 | Ad-hoc queries without touching SAP | Agents, Adm | 7.9, 3.6 | A user without rights is refused; scope holds | 6-10 | 3-5 |
| 7.11 | Release records (A-pending-743, 774; N4 default): each deploy records commit, archive, approver (admins for test, owner for production) and the evidence minimum (row counts, totals by company and currency, scope, reconciliation result); data rollback by choosing the previous version; code rollback by owner decision | A signed record of every release | Agents, O (OO) | 2.7, 3.3 | First test deploy has a complete record | 4-6 | 2-3 |
| 7.12 | Admin walk-through of 7.1-7.11 by an admin user | Check the control room works | O, Agents | 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11 | Signed walk-through | 1-2 | 1-2 |

### Phase 8: Release tests (8.1-8.3 and UAT only after everything is built and the DPIA is approved)

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 8.1 | Security review by another model: scope on every read and export, audit, roles, access removal, technical query isolation, uploads, common web risks | Safety inspection | Reviewer | 6.15, 6.16, 6.17, 6.18, 7.12, 8.4 | No open blocker | 8-12 | 4-6 |
| 8.2 | Accessibility (WCAG AA, keyboard) on Edge and Chrome | Everyone can use it | Agents | 6.15, 6.16, 6.17, 6.18, 7.12, 8.4 | axe clean; keyboard walk-through passes | 6-10 | 2-4 |
| 8.3 | Performance: p95 under 3 s at full QAS volume and history; HANA size check | Quick at busy times | Agents | 6.15, 6.16, 6.17, 6.18, 7.12, 8.4 | Measured and recorded | 6-10 | 2-4 |
| 8.4 | DPIA approved | Privacy paperwork signed | O | 0.10, 6.4 | Approved | 1-2 | 10-20 |
| 8.6 | Recovery drill on the test instance with the approved instance recovery; compatible rollback rehearsed | Practise the undo | Adm, Agents | 2.7, 7.5 | Restore time measured | 3-5 | 2-4 |
| 8.5 | UAT with the five user groups, page by page | A full test drive | U, O, Agents | 8.1, 8.2, 8.3, 8.4, 8.6, 0.12 | Each page signed | 6-12 | 15-20 |
| 8.7 | Repeat the 5.14 checks on the release candidate | Re-check the exact build | Reviewer | 8.5 | Written pass | 4-6 | 2-3 |

### Phase 9: Production and hand-over

| # | What we build | In simple words | Who | Needs | Done when | Agent h | Cal d |
|---|---|---|---|---|---|---|---|
| 9.2 | PRD field evidence for every field used: the owner runs the bounded PRD reads and records the results; agents only review the recorded evidence (no deploy) | Check production's labels | O (OO) | 0.13, 6.16 | Evidence complete for PRD | 6-10 | 5-8 |
| 9.1 | Deploy the release candidate unchanged to `jod-prd`, after UAT | Install the same build | O (OO), Agents | 8.7, 9.2 | App runs in production | 3-5 | 1-3 |
| 9.3 | PRD loads for all companies and the history window, run by the owner and reconciled per measure; agents review the reconciliation results only | Fill and check production | O (OO), F | 9.1 | Every measure published | 6-10 | 8-12 |
| 9.4 | Launch checks: source and role isolation, compatible rollback, recovery drill result, alerts, one complete scheduled production load | Final checks | Reviewer, O | 9.3, 8.6 | Written pass | 4-6 | 2-4 |
| 9.5 | Go-live: release-1 users get access; old app timetable (L8) | Open the doors | O (OO) | 9.4 | Users signed in | 1-2 | 1-1 |
| 9.6 | Hypercare: two weeks of daily load watch and fixes | Stand by for two weeks | Agents, O | 9.5 | No open severe issue | 8-16 | 10-10 |
| 9.7 | Hand-over: setup README, runbook, support model live | Hand over the keys | Agents, O | 9.6, 0.12 | Support team confirms | 3-5 | 3-5 |
| 9.8 | Launchpad tile, only if the company uses a launchpad | A sign on the main street | Agents, Adm | 9.5 | Tile opens the app | 1-2 | 1-1 |

---

## 7. Time plan

### 7.1 Assumptions (not verified)

| # | Assumption |
|---|---|
| A1 | No work 2026-12-24 to 2027-01-01 and 2027-12-24 to 2028-01-03 |
| A2 | SAP year-end freeze until 2027-01-15: no installs or permission changes. Finance is in year-end close until 2027-02-12: decisions only from 2027-01-18, reconciliation from 2027-02-15 |
| A3 | Irish public holidays (2027-02-01, 03-17, 03-29, 05-03, 06-07, 08-02, 10-25, 12-27, 12-28); owner and Finance away 2027-08-09 to 08-20 |
| A4 | Owner about half a day per working day; Finance about 4 hours a week, more in reconciliation weeks; Basis about a day a week when needed |
| A5 | Agent hours cover build, review and one fix round. At most three build steps run at once (file ownership and review capacity); the most critical step goes first and Finance reconciles one batch at a time; the script schedules with these limits |
| A6 | Each SAP permission batch takes 15-25 working days; batches run one after another |
| A7 | The ABAP adapter works for ECC tables as documented; no direct-database route |
| A8 | QAS volume is within twice TST's, PRD within three times |
| A9 | The late case uses the high end of every duration; go-live never falls in the year-end freeze (it would move to 2028-01-17) |

### 7.2 Phases, hours and dates (computed)

| Phase | Steps | Agent h | Start | Target end | Late end |
|---|---|---|---|---|---|
| 0 Requests and decisions | 20 | 14.5-29.5 | 2026-12-14 | 2027-05-06 | 2027-05-17 |
| 1 Workshop | 13 | 62-98 | 2026-12-14 | 2027-01-20 | 2027-01-22 |
| 2 On BTP | 7 | 24-41 | 2027-01-21 | 2027-02-10 | 2027-02-19 |
| 3 SAP pipe, first real data | 9 | 34-58 | 2027-02-02 | 2027-04-07 | 2027-05-04 |
| 4 Measures | 19 | 96-153 | 2027-01-21 | 2027-05-27 | 2027-07-07 |
| 5 Wave-1 screens, pilot | 16 | 132-204 | 2027-02-09 | 2027-06-29 | 2027-08-26 |
| 6 Rest of release 1 | 18 | 182-284 | 2027-03-19 | 2027-08-24 | 2027-10-19 |
| 7 Admin and operations | 12 | 70-107 | 2027-03-12 | 2027-07-07 | 2027-09-07 |
| 8 Release tests | 7 | 34-57 | 2027-04-02 | 2027-09-29 | 2027-11-30 |
| 9 Production, hand-over | 8 | 32-56 | 2027-08-25 | 2027-11-11 | 2028-02-07 |
| **Total** | **129** | **680.5-1087.5** | | | |

Phase 0's end is its last request (production, 0.13). Owner hours by phase (assumed): 0: 30-50, 1: 4-8,
2: 6-10, 3: 10-16, 4: 8-14, 5: 16-28, 6: 18-34, 7: 8-12, 8: 16-30, 9: 12-20.

### 7.3 People time to book

| Check batch | Step | Finance h | When (target) |
|---|---|---|---|
| C1 First look: Invoiced, all company codes, one month | 3.5 | 6-10 | 2027-03-15 to 2027-03-25 |
| C2 Widening | 3.9 | 4-6 | 2027-03-26 to 2027-04-07 |
| C3 Pilot measures | 4.17 | 10-16 | 2027-04-08 to 2027-05-27 |
| C4 Phase 6 measures as they land | 6.2, 6.6, 6.7, 6.8, 6.9 | 12-20 | 2027-05-28 to 2027-07-07 |
| C5 Full QAS pass | 6.16 | 6-10 | 2027-07-13 to 2027-08-24 |
| C6 Production | 9.3 | 4-8 | 2027-10-04 to 2027-10-15 |

Basis: 8-12 h around 0.5-0.6, 6-12 h for the three permission batches, 6-16 h for production (0.13).
Reviewer models: one review per build PR, on the AGENTS roster. Re-check all bookings after 3.7.

### 7.4 What a late dependency does

| Dependency | Needed by (target) | Unlocks |
|---|---|---|
| DP Agent connected (0.6) | 2027-02-18 | Everything with real data |
| Permission batch B1 (0.11) | 2027-02-18 | First load and pilot measures |
| Finance batch 1 (0.9) | 2027-02-17 | First-look reconciliation, 4.18, 4.19 |
| Permission batch B2 (0.17) | 2027-03-19 | Masters, assignments, requisitions, people |
| Permission batch B3 (0.18) | 2027-04-19 | Schedule lines, contracts, parked, rates, G/L totals |
| Finance batch 2 (0.16) | 2027-06-10 | Contracts, AP extras, finance, G/L pages |
| Notification channel (0.19) | 2027-04-06 | Collaboration |
| Production building (0.13) | 2027-08-25 | Production |

On the critical path (section 8), each week late moves go-live by about a week.

### 7.5 Why these dates differ

- **Compared with Draft 2** (M6 2027-10-15), go-live is 1 week later. The pilot reconciliation is now separate from the full pass. Release tests wait for admin work, privacy approval and all checks. Production deploys only after UAT. Eight decided capabilities have been added.
- **Compared with Draft 1** (2027-06-25), go-live is 17 weeks later, for the scope and SAP-permission reasons above.
- **Compared with Sol** (first usable 2027-04-09, full release 2027-11-26, fallback 2028-01-21): M3 is 2027-03-25 because the nightly run (3.3) is built on synthetic data while the pipe is laid, so only evidence, loader, first load, checks and reconciliation run in series after permission batch B1. M6 is 2027-10-21 because Phase 6 runs alongside the pilot; the late case (2028-01-17) is close to Sol's fallback.

---

## 8. Critical path (computed)

(from 2026-12-21) → 0.5 → 0.11 → 3.1 → 3.2 → 3.4 → 3.6 → 3.8 → 3.5 → 3.9 → 4.17 → [Finance queue] 6.2 → 6.9 → [Finance queue] 6.8 → [Finance queue] 6.6 → [Finance queue] 6.7 → 6.14 → 6.16 → 8.1 → 8.5 → 8.7 → 9.1 → 9.3 → 9.4 → 9.5 → go-live 2027-10-21.

An arrow is a dependency from the step table. A link marked [Finance queue] or [build queue] is resource-driven:
the step has no dependency on the one before it, but waits because Finance checks one batch at a time, or at most
three build steps run at once (assumption A5).

The longest waits are Basis work after the freeze (permission batch B1, then the DP Agent), Finance
reconciliation one batch at a time, and UAT. Agents keep building on synthetic data while they wait.

---

## 9. Quality gates

| Gate | Step | Passes when |
|---|---|---|
| G1 | 1.13 (M1) | The synthetic journey works end to end, with scope, version, export and audit tests |
| G2 | 2.4, 2.5 (M2) | Company sign-in works, four roles are enforced, and removed access stops working |
| G3 | Before any live mapping | Field evidence exists for every SAP field used on that system |
| G4 | 3.8 | Checks pass on the exact build before any person sees real data |
| G5 | 3.5 (M3) and each batch after | Finance reconciles before publishing; at M3 the owner also checks the numbers after a demo |
| G6 | 5.14 (M4) | Pilot checks pass on the exact pilot build |
| G7 | 6.15, 6.16, 6.17, 6.18, 7.12 (M5) | Links, non-SAP datasets and collaboration built; everything reconciled on QAS; admin walk-through signed |
| G8 | 8.5 | UAT signed only after security, accessibility, performance, privacy and the recovery drill |
| G9 | 9.4 | PRD evidence, isolation, compatible rollback, recovery, alerts and a full scheduled run proven |
| G10 | 9.7 | Support model live; someone else has tested the runbook |

---

## 10. Old workflows and their replacements

Each replacement must do the same job. The owner approved the four that change how staff work (N4) on
2026-12-11.

| # | Old workflow | Replacement (default) | Step | Owner choice |
|---|---|---|---|---|
| W-1 | SQL workbench over raw copies (A27, A27a), admin and technical only | Technical query access on a separately authorised, company-scoped RAW copy in HANA Database Explorer; templates in the repo; catalogue answers "not loaded"; graphical building through Explore | 7.10, 7.9, 6.13 | N4: or rebuild in the app (+30-45 h) |
| W-2 | Users screen: create, enable, disable, reset (A69) | Accounts and passwords in Entra; roles, companies, enable and disable in the app with the A69 safety rules | 2.4, 7.1 | N4 |
| W-3 | Release transport with admin and owner approvals and evidence (A-pending-743, 774) | Release record per deploy with the same approvers and evidence; data rollback by version | 7.11, 1.5 | N4 |
| W-4 | Product and module names, live to open screens (A-pending-649) | Same setting; other screens update within 30 seconds | 7.8 | N4: or instant push (+4 h) |
| W-5 | HANA connection screens, test connection, extract wizard, dry run | BTP bindings (owner-only); Data pulls and the catalogue show status | 7.4, 7.9 | No change for staff |
| W-6 | Creating workspaces in the app | One container per SAP source (decision 12) | 2.1 | No change for staff |
| W-7 | Test sign-in and dev password sign-in (A5, A-pending-773) | Company sign-in; mocked users in local tests only (A34) | 2.4 | Already decided |
| W-8 | SAP field-check tool | Bounded evidence steps | 3.1, 9.2 | No change for staff |
| W-9 | Invoice-origin upload bridge | Non-SAP datasets with templates (A31) | 6.17 | No change for staff |
| W-10 | Deployment guard, dev-admin scripts, dead code, Insights rail | Extension files, access table, Needs you page | 2.2, 2.4, 5.16 | No change for staff |

---

## 11. Risks

| # | Risk | What we do |
|---|---|---|
| R1 | Basis capacity and the freeze delay the DP Agent | Request now (0.5); build on synthetic data meanwhile |
| R2 | The ABAP adapter is too slow or needs permissions Basis will not give | Ask early; no direct-database fallback; owner decides (0.7) |
| R3 | Contract terms or SAP Note 3255746 limit this use | Confirm before 3.2 (0.5) |
| R4 | Permission batches take longer than 25 days | Send each batch as soon as the last is granted |
| R5 | Field evidence shows a field means something else | Evidence before mapping (G3) |
| R6 | Finance time is short | Book it (7.3); reconcile in named batches |
| R7 | HANA cost with a long history | Decide N3 early; measure at 3.7 |
| R8 | Release 1 is large | Usable milestones M3 and M4 come early |
| R9 | React and Fiori elements pages look different | Shared colours and wording |
| R10 | Privacy of people data and names | DPIA early; names admin-only by default |
| R11 | Explore, collaboration or long history are slow | Pre-aggregated MART; 8.3 |
| R12 | Late postings, reversals or clearing changes alter closed months | Re-load window and control totals (3.3) |
| R13 | No reviewer of another model is available | Fallback reviewer from the AGENTS roster |
| R14 | Recovery or rollback is unproven | Compatible changes (2.7); drill (8.6) before launch |
| R15 | BTP is reachable from the internet, but decision 14 allows only the company network or VPN, or company-managed devices | Conditional Access; refusal from any other device tested in 0.4 |

---

## 12. Not in release 1 (agreed non-goals)

No write-back to SAP; no budget or planning input and no budget vs actual (non-SAP budgets may be stored as
datasets, but no comparison page); no savings tracking; no external users; no S/4HANA; no phone layout; no
event-driven alerts; no same-day data; no real-time replication or triggers on ECC. Non-PO spend is in.

---

## 13. Later questions

| # | Question | Recommended answer | Needed by |
|---|---|---|---|
| L1 | AI analytics (never approved): in release 1? | No; a later release | 2027-06-10 |
| L2 | Model builder beyond Explore v1 (A22 slices 2-4, A15 packs)? | Later release | 2027-06-10 |
| L3 | Scheduled email of a saved view (N-20, never decided)? | No; A33 notices cover the approved need | 2027-04-06 |
| L4 | Which non-SAP datasets come first (A31)? | One simple template to prove the flow | 2027-06-21 |
| L5 | Due dates: enable with Finance's rule, or keep "Invoice age" only? | "Invoice age" only, unless Finance gives the rule in 0.16 | 2027-07-02 |
| L6 | Buyer workload, vendor concentration, PO-text search, glossary page (never decided)? | PO-text search yes (already a filter); glossary is the Information page; the other two later | 2027-02-19 |
| L7 | Creator credit and the greeting row (F01 not agreed)? | Credit on the Information page; no greeting | 2027-05-28 |
| L8 | When does the old app stop? | Four weeks after go-live | 2027-10-21 |
| L9 | Row scope by company code only (the old SEC-03 also named purchasing org)? | Company code only, as later decided | 2027-02-04 |

---

## 14. What changed after Sol's second review

| Sol point | Applied | Rejected or changed |
|---|---|---|
| MUST 1: A31, A33, A29, A37 | 6.17, 6.18, 7.9, 7.4 with checks; mail or Teams channel 0.19 | None. All four are recorded as decided |
| MUST 2: approved workflows | Section 10 replacements and N4. Four roles (2.5) and account safety (7.1) restored; branding (7.8) and release records (7.11) restored | Technical queries use HANA Database Explorer on a scoped copy by default, not an in-app workbench; the owner may choose otherwise (N4) |
| MUST 3: missing deliverables and labels | 5.16 Needs you page, no-receipt report (5.8), receipt by currency (5.5), supplier invoice ageing (4.18, 5.10) separate from commitment ageing, incomplete origin defined (4.19), appendix states corrected | None |
| MUST 4: measure rules | 4.3, 4.4, 4.5, 4.6, 5.2 (A58), 5.7 (stage counts, F08), 6.12 (P/EURX, per-line rounding, 0.01 EUR, off until on `main`) | None |
| MUST 5: first real data | 1.2 (RBCO), 1.10, 1.13, 3.4 after the pilot choice (0.1, done), 3.6 before 3.8 before 3.5, 3.9 | None |
| MUST 6: schedule loops | 4.17 vs 6.16 split; release tests (8.1-8.3) after 6.15-6.18, 7.12 and the DPIA (8.4); UAT after all checks; production after UAT; launch gates in 9.4; owner runs and merges OO work | None |
| SHOULD 1: certainty | WBS margin and A28 reports under N5; greeting out (L7); early partial launch removed | None |
| SHOULD 2: bookings and one table | 7.3; one milestone table in section 1; dates generated from the step table | None |

---

## 15. What is verified and what is assumed

**Verified:** PRs 1-5 merged and this worktree at `cb959cd`; decision 12; two roles in `xs-security.json`;
CI steps; field-evidence gaps. The old app's register rows A27, A27a, A28, A29, A31, A33, A34, A37, A57, A69,
A-pending-743 and the EUR policy in A-pending-773; the incomplete-origin wording and the Payables ageing
placeholder in the old screens. All dates and totals in sections 1, 7 and 8 come from one script run over the
step table. The script is not stored in the repo.

**Not checked by me:** the old app's ADR texts in full; SAP KBAs, SAP Note 3255746 and the DP Agent tutorial
(Draft 1 sources); the test suite in this worktree (no packages installed).

**Assumed:** section 7.1, all hours and durations, people hours, and table counts per batch.

---

## Appendix A. Inventory of the previous app, mapped to steps

State in the old app: **W** working on TST data; **P** partly (placeholder, synthetic only, grouped figures only, or limited);
**N** never built (documents only); **ret.** built but removed in `d830592`. Sources: brief = `PROJECT_BRIEF.md`;
cat = `requirements-catalogue.md`; reg = decision register; fe = `frontend/src`; be = backend routes.

### A.1 Measures and calculations

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 1 | Invoiced | metric-definitions; be `/overview/invoiced` | W | 1.4, 1.7 |
| 2 | Committed (Ordered) | be `/overview/committed` | W | 4.2 |
| 3 | Received (A39) | be `/overview/received` | W | 4.3 |
| 4 | Open commitment (B2) | be `/overview/open-commitment` | W | 4.4 |
| 5 | Ageing of open commitment (out-of-window count; cap on the list only) | be `/overview/ageing` | P | 4.5 |
| 6 | Paid, three classes (A38, A42) | be `/overview/paid` | W | 4.6 |
| 7 | Paid net (withheld) | metric-definitions | N | 4.6 (stays withheld until evidence) |
| 8 | Down payments kept separate | be `/overview/paid` | W | 4.6 |
| 9 | Paid by month | be `/overview/paid-monthly` | W | 4.6, 5.5 |
| 10 | Invoiced by month | be `/overview/invoiced-monthly` | W | 5.5, 5.11 |
| 11 | Ordered by month | be `/overview/ordered-monthly` | W | 5.5 |
| 12 | PO header count (A57 F07) | be `/overview/po-headers` | W | 4.7 |
| 13 | PO line count | be `/overview/po-headers` | W | 4.7 |
| 14 | Unique POs per vendor | be vendor-detail | P | 4.7, 5.12 |
| 15 | Lifecycle statuses (B8) | be po-line-status, payment-status | W | 4.8 |
| 16 | Timing: overdue and invoice lag (B9) | be timing (not routed) | P | 4.9, 6.5 |
| 17 | Six supplier classes (F10, A53) | be `/overview/supplier-spend` | W | 4.10 |
| 18 | Intercompany vendor characteristic | reg A53 | W | 4.10 |
| 19 | DPC seven measures and running total | be subcontract-certificates | W | 4.11 |
| 20 | DPC identity-break flag | be subcontract-certificates/chains | W | 4.11 |
| 21 | Planned allocation (B5) | metric-definitions | P | 4.12, 6.2 |
| 22 | Saved scopes after allocation (B12), optional IT scope | brief 5.4; cat DM-05, N-10 | P | 4.12 |
| 23 | People and technical creators (B11, A65) | be creator list | P | 4.13, 6.4 |
| 24 | Spend under contract % | brief 3.4; cat N-07 | N | 6.6 |
| 25 | PR backlog value and count | cat OV-06, RQ-01 | N | 6.3 |
| 26 | POs without PR, with exception list (D6) | cat OV-07 | N | 6.3, 7.2 |
| 27 | After-the-fact POs | cat N-06 | N | 5.7 |
| 28 | Overdue deliveries | cat OV-09, PO-05 | N | 6.5 |
| 29 | Blocked invoices | cat OV-08, N-09 | N | 6.7 |
| 30 | Vendor delivery performance ±3 days | cat VN-03 | N | 6.5 |
| 31 | Invoice timeliness | cat VN-04 | P | 4.9 |
| 32 | Payment timeliness | cat VN-05 | N | 6.7 |
| 33 | PR to PO cycle time | cat RQ-04 | N | 6.3 |
| 34 | Accrual candidates | cat N-03 | N | 6.8 |
| 35 | CAPEX/OPEX split | cat N-02 | N | 6.8 |
| 36 | Group EUR measures | be reporting-currency (status only) | P | 6.12 |
| 37 | Incomplete invoice origin (invoices whose PO or non-PO origin is missing) | fe areas, report (later) | N | 4.19, 5.11 |
| 38 | Where work is waiting (median days per stage) | fe ret. process card | P ret. | 5.3, 6.10 |
| 39 | "Needs you" page and Need your attention card | fe rail "Needs you" page; ret. attention card | W | 5.16, 5.3 |
| 40 | General ledger spend | fe catalogue | N | 6.9 |
| 41 | Trial balance | fe catalogue; reg A28 RTP-001 | N | 6.9 (N5) |
| 42 | WBS margin (formula not yet defined) | fe catalogue | N | 6.9 (N5) |
| 43 | Month-end close status | fe catalogue, ret. card | N | 6.8 |
| 44 | Top-10 vendors ranked by Invoiced | be top-suppliers (ranked by ordered value) | W (wrong basis) | 5.6 |
| 45 | Received valued per pricing unit, no fallback | reg A39 | W | 4.3 |
| 46 | Buyer workload | cat N-11 | N | L6 |
| 47 | Vendor concentration | cat N-12 | N | L6 |

### A.2 Pages and screens

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 48 | Today / Overview (Open Ledger) | fe ret. Today; reg A-pending-568 | W ret. | 5.3 |
| 49 | Home hub with five area cards | fe functional Home | W | 5.3, 5.4 |
| 50 | Area: Procurement | fe areas | W | 5.4, 5.7 |
| 51 | Area: Payables | fe areas | W | 5.4, 5.10 |
| 52 | Area: Projects | fe areas | P | 5.4, 5.11, 6.9 |
| 53 | Area: Suppliers | fe areas | W | 5.4, 5.6 |
| 54 | Area: Group finance | fe areas | P | 5.4, 6.12 |
| 55 | Spend analysis | fe ret. spend-analysis; cat SA | P ret. | 5.6 |
| 56 | Vendors 360 | fe ret. vendors; cat VN | P ret. | 5.12 |
| 57 | Requisitions | brief 3.2; cat RQ | N | 6.3 |
| 58 | Purchase orders | fe ret. purchase-orders; cat PO | P ret. | 5.7 |
| 59 | People / Creators and ownership | cat PP | N | 6.4 |
| 60 | Document flow (as a drawer) | cat DF | N | 6.11 |
| 61 | Settings | fe Settings panel | P | 7.2 |
| 62 | Contracts and renewals | cat N-04 | N | 6.6 |
| 63 | Finance and accruals | brief 3.2 | N | 6.8 |
| 64 | Invoices and AP worklist | fe ret. invoices; cat N-09 | P ret. | 5.10, 6.7 |
| 65 | My documents | cat N-08 | N | 6.4 |
| 66 | Down payment chains | fe ret. down-payment-chains | W ret. | 5.13 |
| 67 | Projects and WBS margin | fe catalogue | N | 6.9 |
| 68 | General ledger spend | fe catalogue | N | 6.9 |
| 69 | Month-end close | fe catalogue | N | 6.8 |
| 70 | Trial balance | fe catalogue | N | 6.9 |
| 71 | Process health | fe ret. process-health | P ret. | 6.10 |
| 72 | Information (EUR policy, worked examples) | fe Information | W | 7.7, 6.12 |
| 73 | Data quality / Proof against SAP (A57 F12) | fe ret. DataQuality | P ret. (freshness and version only; SAP control totals not shown) | 7.3 |
| 74 | Explore pivot builder (A14) | reg A14 | N | 6.13 |
| 75 | Users screen, admin only (A69) | fe SettingsUsers | W | 7.1 (N4) |
| 76 | Data pulls area (A37) | reg A37 | P | 7.4 |
| 77 | "Coming" page for unbuilt reports | fe ret. reports index | W ret. | 5.1 (until each lands) |

### A.3 Reports and checks

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 78 | PO detail (ME2N) | be `/reports/po-detail` | W | 5.8 |
| 79 | Vendor preset (ME2L) | fe report | W | 5.8 |
| 80 | WBS preset (ME2J) | fe report (later) | N | 5.8, 6.2 |
| 81 | Committed vs open commitment | fe committed-open | W | 5.7 |
| 82 | PO lines with no receipt (report) | fe no-receipt-exceptions | W | 5.8, 5.7 |
| 83 | Supplier account items (FBL1N) | be `/reports/supplier-items` | W | 5.10 |
| 84 | Invoiced by month report | fe invoiced-monthly | W | 5.11 |
| 85 | Paid and separation ledger | fe paid-ledger | W | 5.11 |
| 86 | Supplier invoice ageing report (Payables) | fe ageing-buckets (placeholder) | P | 4.18, 5.10 |
| 87 | Incomplete invoice origin report | fe (later) | N | 5.11 |
| 88 | WBS and cost centres report | fe (later) | N | 6.2 |
| 89 | Invoiced by supplier class | fe report | W | 5.11 |
| 90 | Group invoiced by company (own currency; EUR later) | fe report | W | 5.11, 6.12 |
| 91 | Open commitment detail | fe report | P (grouped figures, no line list) | 5.9 |
| 92 | Supplier class mix | fe report renderer | W | 5.11 |
| 93 | Subcontractor spend | fe report renderer | W | 5.11 |
| 94 | PO line sample | fe alias of PO detail | W | 5.8 |
| 95 | PO by number, by WBS, by supplier | fe legacy catalogue | P | 5.8 |
| 96 | Totals check behind PO detail | be po-detail/reconciliation | W | 5.8 |
| 97 | Totals check behind supplier items | be supplier-items/reconciliation | W | 5.10 |
| 98 | Payment document types counts report (A38 P1) | be paid report | W | 7.2 |
| 99 | Reconciliation to SAP reports (ME2N, ME2L, ME2K, ME5A, ME80FN, MB5S, FBL1N, MIR5, KSB1, CJI3) | brief 5.5; cat DM-06 | P | 3.5, 4.17, 6.16 |
| 100 | Excel export for the two detail reports (A-pending-774) | be export routes | W | 1.8, 5.8, 5.10 |

### A.4 Cards

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 101 | Headline strip (five doorway cards) | fe ret. headline | W ret. | 5.3 |
| 102 | Supplier-class trio with six-class bar | fe ret. supplier-spend | W ret. | 5.3 |
| 103 | Attention card | fe ret. attention | P ret. | 5.3 |
| 104 | Trend (ordered plus invoiced monthly) | fe ret. trend | W ret. | 5.5, 6.14 |
| 105 | Received card | fe ret. received | W ret. | 6.14 |
| 106 | PO lines panels | fe ret. PoLinePanels | W ret. | 6.14 |
| 107 | Requisitions card | fe ret. requisitions | N | 6.14 |
| 108 | Renewals card | fe ret. renewals | N | 6.14 |
| 109 | Top suppliers card (now by Invoiced) | fe ret. suppliers | W ret. | 6.14 |
| 110 | Invoices due this week | fe ret. due | N | 6.7 (L5) |
| 111 | Down payment chains card | fe ret. SubcontractCertificatesCard | W ret. | 6.14 |
| 112 | Paid trend card | fe ret. paid-trend | W ret. | 6.14 |
| 113 | Month-end card | fe ret. month-end | N | 6.8 |
| 114 | Accruals card | fe ret. accruals | N | 6.8 |
| 115 | G/L spend card | fe ret. gl-spend | N | 6.9 |
| 116 | Where work is waiting card | fe ret. process | P ret. | 5.3 |
| 117 | Ageing card | fe ret. AgeingCard | P ret. | 6.14 |
| 118 | Payment status card | fe ret. PaymentStatusCard | W ret. | 6.14 |
| 119 | PO-line status card | fe ret. StatusCard | W ret. | 6.14 |
| 120 | Committed card and rows | fe ret. CommittedCard | W ret. | 5.3 |
| 121 | Invoiced card and rows | fe ret. InvoicedCard | W ret. | 1.11, 5.3 |
| 122 | Paid card | fe ret. PaidCard | W ret. | 5.3 |
| 123 | Today summary | fe ret. TodaySummary | P ret. | 5.3 |
| 124 | POs without PR card | cat OV-07 | N | 6.14 |
| 125 | Blocked invoices card | cat OV-08 | N | 6.14 |
| 126 | Overdue deliveries card | cat OV-09 | N | 6.14 |
| 127 | After-the-fact POs card | brief 3.2 | N | 6.14 |
| 128 | Spend under contract % card | brief 3.2 | N | 6.14 |
| 129 | PR backlog card | cat OV-06 | N | 6.14 |
| 130 | Open commitment card | cat OV-05 | W | 5.3 |
| 131 | Incomplete origin card | fe areas | N | 5.11 |
| 132 | Companies in scope and FX status cards | fe areas | P | 5.4, 6.12 |
| 133 | Category treemap with Non-PO block drilling to G/L | cat OV-12 | N | 5.6, 6.2 |
| 134 | Stage counts PR, PO, GR, IR, Paid, each shown on its own (A57 F08: no funnel implying one flow) | cat OV-13 | N | 5.7, 6.3 |
| 135 | Spend trend by fiscal period stacked by material group | cat OV-10, D3 | N | 5.6 |
| 136 | Pareto | fe ret. Pareto; cat SA-02 | W ret. | 5.6 |
| 137 | Top 5 plus Others comparison | fe ret. spend-analysis | W ret. | 5.6 |
| 138 | Pivot by any dimension | cat SA-01 | N | 5.6, 6.13 |
| 139 | Period-over-period | cat SA-03 | N | 5.6 |
| 140 | Cost-centre roll-up | cat SA-04 | N | 5.6, 6.2 |
| 141 | WBS roll-up | cat SA-05 | N | 5.6, 6.2 |
| 142 | CAPEX/OPEX dimension | brief 3.2 | N | 6.8 |

### A.5 Charts

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 143 | Invoiced monthly line | fe charts | W | 5.5 |
| 144 | Paid monthly | fe charts | W | 5.5 |
| 145 | Measure bars | fe charts | W | 5.5 |
| 146 | Receipt by currency | fe charts | W | 5.5 (listed in its done-when) |
| 147 | Class bars and stacked, segment bar | fe charts; ret. SegmentBar, ClassBar | W | 5.5 |
| 148 | Company bars | fe charts | W | 5.5 |
| 149 | Ageing bars | fe charts (placeholder); ret. AgeingBars | P | 5.5 |
| 150 | WBS chart | fe charts (placeholder) | N | 5.5, 6.2 |
| 151 | Lanes | fe ret. Lanes | W ret. | 5.5 |
| 152 | Sparklines and mini charts | fe Home | W | 5.5 |
| 153 | Chart primitives with table alternative (HBars, LineChart) | fe ret. | W ret. | 5.5 |

### A.6 Filters

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 154 | Date range with basis selector | cat FL-01 | P | 5.2 |
| 155 | Company code with description; "All companies I can access" | cat FL-02; reg A58 | W | 1.6, 5.2 |
| 156 | Vendor (code or name) | cat FL-03 | W | 5.2 |
| 157 | Material | cat FL-04 | N | 5.2, 4.16 |
| 158 | Material group including Non-PO | cat FL-05 | N | 5.2 |
| 159 | Purchasing org and group | cat FL-06 | N | 5.2 |
| 160 | Plant | cat FL-07 | N | 5.2 |
| 161 | Account assignment category | cat FL-08 | N | 5.2, 6.2 |
| 162 | Cost centre | cat FL-09 | N | 5.2, 6.1 |
| 163 | WBS, hierarchy-aware | cat FL-10 | N | 5.2, 6.1 |
| 164 | G/L account | cat FL-11 | N | 5.2, 6.1 |
| 165 | PR creator | cat FL-12 | N | 5.2, 6.3 |
| 166 | PO creator | cat FL-13 | N | 5.2, 4.13 |
| 167 | Document status | cat FL-14 | P | 5.2 |
| 168 | Currency and amount basis toggle | cat FL-15 | W | 5.2, 6.12 |
| 169 | Fiscal year and period | cat N-17 | N | 4.14, 5.2 |
| 170 | Saved scope, shown on every page | brief 5.4; cat UX-13 | N | 4.12, 5.2 |
| 171 | CAPEX/OPEX | brief 3.1 | N | 6.8 |
| 172 | Document type and item category | cat N-17, D5 | P | 5.2 |
| 173 | Internal order and PO text | D5 | N | 5.2, 6.1 |
| 174 | Group view (role-gated, never saved) | reg OL-23 | W ret. | 5.2 |
| 175 | Filters remembered per user, applied to every page | cat FL-16, FL-17; reg A36 | W ret. | 5.2 |
| 176 | PO report filters (type, vendor, PO, statuses, currency) | fe po-detail | W | 5.8 |
| 177 | Supplier items filters (status incl. parked, vendor, document, year, special G/L, currency, cleared from/to) | fe supplier-items | W | 5.10 |

### A.7 Look, navigation and cross-cutting behaviour

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 178 | Explanation drawer (six parts) and "show rows" | fe ret. MetricPane; cat UX-03, UX-04 | W ret. | 5.3 |
| 179 | Document drawer with facts, timeline and "open full page" | fe DocumentDrawer | W | 5.8 |
| 180 | Every visual drills through; drill-down and drill-back (A32) | cat OV-14; reg A32 | P | 5.5, 6.15 |
| 181 | Open in SAP links; SAP document numbers with transaction | reg A32; cat DF-03 | N | 6.15 |
| 182 | Readiness states | be readiness | W | 1.7 |
| 183 | Data as of / freshness | cat UX-07 | W | 5.1 |
| 184 | Environment banner | cat UX-12, WS-03 | W | 5.1 |
| 185 | Light and dark; menu position and header size | cat UX-08; fe ret. Appearance | W ret. | 5.1 |
| 186 | Keyboard, WCAG AA, laptop width, Edge and Chrome | cat UX-09, UX-10; D10 | P | 5.1, 8.2 |
| 187 | Command palette | fe CommandPalette | W | 5.1 |
| 188 | Timing line on every action (A30) | fe timing | W | 5.1 |
| 189 | Card library and customise grid (A36) | fe ret. DashboardGrid | W ret. | 5.4 |
| 190 | Five work profiles and starter layouts | fe ret. profiles | W ret. | 5.4 |
| 191 | Saved views and personal layouts per user | be `/dashboard/views`, `/layout`, `/profile` | W ret. | 5.4 |
| 192 | Shareable URLs | cat UX-06 | P | 5.4 |
| 193 | Product and module names, admin setting, applied to open screens (A23, A-pending-649) | fe branding; be branding | W | 7.8 (N4) |
| 194 | Company code plus description everywhere (A23a) | reg A23a | W | 4.16, 5.1 |
| 195 | Names permission (A27d, A27e) | be names settings | W | 4.15 |
| 196 | No cross-currency totals badge | fe shell | W | 5.1 |
| 197 | English UI with SAP texts in workspace language | brief 3.3 | P | 4.16 |
| 198 | Designed empty, loading and error states | cat UX-11 | W | 5.3 |
| 199 | Insights rail | fe ret. InsightsRail | P ret. | Folded into 5.16 |
| 200 | Greeting row (F01 not agreed) and month-end chip | reg A57, A-pending-568 | P ret. | Greeting L7 (not in baseline); chip 6.8 |
| 201 | Reports menu with folders and coming tags | fe ret. sidebar | W ret. | 5.1 |
| 202 | Creator credit | fe CreatorCredit | W | L7 |
| 203 | Overview p95 under 3 s; every query bounded | cat UX-01, UX-02, OPS-01 | P | 8.3, 3.2 |

### A.8 Export, audit, access, settings and operations

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 204 | CSV and XLSX export, refusal over 5,000 rows | be export; cat UX-05 | W | 1.8 |
| 205 | Formula escaping, metadata sheet, disclaimer | be export | W | 1.8 |
| 206 | Export pinned to version (409) | be export | W | 1.8, 1.10 |
| 207 | Export audit (count, filter hash) before the file leaves | be export | W | 1.8, 1.9 |
| 208 | Query audit (who queried what, no results) | brief 6; cat SEC-05 | P | 1.9 |
| 209 | Company-code row scope | cat SEC-03 | W | 1.6, 2.4 |
| 210 | Entra sign-in (A34) | cat SEC-01 | N | 2.4 |
| 211 | Four roles: viewer, analyst, technical, admin (A69) | cat SEC-02; reg A69 | W | 2.5 |
| 212 | Names hidden by field for roles without approval | cat SEC-04 | W | 4.15, 6.4 |
| 213 | SAP user to Entra mapping | brief 3.2 Settings | N | 6.4 |
| 214 | Thresholds (tolerance, buckets, look-back) | cat N-18 | W | 7.2 |
| 215 | Status mapping | cat ST-02 | N | 7.2 |
| 216 | CAPEX/OPEX mapping | brief 3.2 Settings | N | 7.2 |
| 217 | IT scope profiles edited by admin | cat ST-01 | N | 7.2 |
| 218 | Creator list import (A65) | be creator list | W | 7.2 |
| 219 | Committed categories and states | metric-definitions | W | 7.2 |
| 220 | Payment document types (A38) | be paid report | W | 7.2 |
| 221 | Workspace settings: time zone, business date, history years, snapshot retention, period type, language, schedule | brief 2; cat N-16 | P | 7.2, 7.5 |
| 222 | Notification rules (weekly summary unavailable) | fe Settings | P | 7.2, 6.18; scheduled email L3 |
| 223 | Extract status, last good and failed loads, query diagnostics | brief 2; cat ST-04 | W | 7.3 |
| 224 | Run now, schedule, bounded selection, one job at a time, cancel, per-table results and timings (A37) | reg A37 | P | 7.4 |
| 225 | Snapshots, history and two rollback versions | brief 2; enterprise-source doc | P | 7.5 |
| 226 | Structured logs, health, alerts | cat OPS-04 | P | 2.6, 7.6 |
| 227 | Backups and recovery (D12) | reg D12 | N | 2.7, 8.6 |
| 228 | Encryption and secret handling | brief 6; cat WS-07, SEC-07 | P | 2.2, 0.15, 8.1 |
| 229 | GDPR and DPIA (D7) | cat SEC-06 | N | 0.10, 8.4 |
| 230 | Support model and UAT (D11) | cat N-21, N-22 | N | 0.12, 8.5, 9.7 |
| 231 | Deploy and run locally in one command | cat OPS-05 | W | 1.1, 2.2 |
| 232 | One isolated source per workspace | cat WS-01 | W | 2.1 |
| 233 | Under 50 users, previous-day data, nightly copy | cat N-14, N-15; brief 8.1 | P | 3.3, 8.3 |
| 234 | Short-lived query cache | cat OPS-02 | P | 8.3 (only if needed) |

### A.9 SAP data sources

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 235 | Invoices: RBKP, RSEG, BKPF, BSEG | brief 4 | W | 3.2 |
| 236 | Vendor items: BSIK, BSAK; posting keys TBSL | brief 4 | W | 3.2, 4.6 |
| 237 | Purchasing: EKKO, EKPO, EKBE | brief 4 | W | 4.2-4.4 |
| 238 | Account assignment EKKN; RBCO | brief 4 | N | 6.2 |
| 239 | Schedule lines EKET | brief 4 | N | 6.5 |
| 240 | Requisitions EBAN, EBKN | brief 4 | N | 6.3 |
| 241 | Services ESSR, ESLH, ESLL; delivery costs EKBZ | brief 4 | N | 6.2 |
| 242 | Vendor LFA1, LFB1, LFM1 | brief 4; reg A23b | P | 4.15, 6.1 |
| 243 | Material MARA, MAKT, T023T | brief 4 | N | 4.16 |
| 244 | Cost centre, project, WBS, profit centre, G/L, orders, sets | reg A23b | N | 6.1 |
| 245 | Actual lines FAGLFLEXA, COEP; CO commitments COOI | brief 4 | N | 6.2 |
| 246 | Users USR21, ADRP, USR02 | brief 4 | N | 6.4 |
| 247 | Org and text tables T001, T001W, T001K, T024, T024E, T161T, T163Y, T16FT | brief 4 | P | 4.16 |
| 248 | Rates TCURR, TCURF, TCURX, TCURV, TCURN | brief 4; reg A-pending-774 | N | 6.12 |
| 249 | Fiscal variants T009, T009B; block reasons T008T | brief 4 | N | 4.14, 6.7 |
| 250 | Contract releases EKAB | brief 4 | N | 6.6 |
| 251 | Change documents CDHDR, CDPOS | brief 4 | N | 6.3, 6.11 |
| 252 | Parked invoices VBKPF, VBSEGK | reg A-pending-774 | N | 6.7 |
| 253 | Down payment chain tables `/SAPPCE/TDPC01, 20, 21, 22` | reg A49 | W | 4.11 |
| 254 | Vendor characteristic AUSP, CABN | reg A53 | W | 4.10 |
| 255 | Dictionary checks DD02L, DD03L | reg A-pending-774 | W | 3.1, 9.2 |
| 256 | Non-SAP datasets: Excel and CSV with templates, validation, versions (A31) | reg A31 | N | 6.17 |
| 257 | Product and project costing sources (A23b slice 9) | enterprise-source doc | N | N5 |

### A.9b Decided capabilities and workflows added in the final plan

| # | Item | Source | State | Step |
|---|---|---|---|---|
| 258 | Data-feeds catalogue page: each source, what it feeds, scope, last load, row counts, status (A29) | reg A29 | N | 7.9 |
| 259 | Architecture diagram for business and technical readers (A29) | reg A29 | P (old docs) | README diagram, kept current in 7.9 |
| 260 | Comments and questions on any number, row or document, keeping the view (A33) | reg A33 | N | 6.18 |
| 261 | Follow-ups with assignee, due date and status; flagged when the next load changes the figure; "my follow-ups" (A33) | reg A33 | N | 6.18 |
| 262 | Notification by email or Teams with a link back to the exact view (A33) | reg A33 | N | 0.19, 6.18 |
| 263 | Technical query tool over copied data, admin and technical roles (A27, A27a) | reg A27, A27a | W | 7.10 (N4) |
| 264 | Release approval and verification records (A-pending-743, 774) | reg | P (record store never worked) | 7.11 (N4) |
| 265 | Data-only rollback to the previous working version (A-pending-743) | reg | P | 1.5, 7.11 |
| 266 | App works only from the company network or VPN, or a company-managed device (A34; decision 14) | reg A34 | N | 0.4 (N2) |
| 267 | Accounts: create, enable, disable, reset password (A69) | reg A69; fe SettingsUsers | W | Entra for accounts and passwords; 7.1 for roles, companies, enable and disable (N4) |
| 268 | Account-safety rules: at least one enabled admin, no self role change, audit of every change (A69) | reg A69 | N | 7.1 |

### A.10 Approved requirements and decisions, by ID

Every catalogue ID and register decision maps to the items above or to a step:

| IDs | Maps to |
|---|---|
| WS-01, 03, 07 | #232, #184, #228. WS-02, 04, 05, 06: replaced (section 10, W-5, W-6) |
| ST-01 to 04 | #217, #215, #75/#211, #223 |
| FL-01 to 17 | #154 to #175 |
| OV-01 to 14 | in order: #2, #3, #1, #6, #4, #25, #26, #29, #28, #135, #44, #133, #134, #180 |
| SA-01 to 05 | in order: #138, #136, #139, #140, #141 |
| VN-01 to 05 | #56, #14, #30, #31, #32 |
| RQ-01 to 05 | 6.3 |
| PO-01 to 05 | 5.7, 5.8, #28 |
| PP-01 to 03 | 6.4 |
| DF-01 to 05 | 6.11, #181 |
| UX-01 to 13 | in order: #203, #203, #178, #178, #204, #192, #183, #185, #186, #186, #198, #184, #170 |
| DM-01 to 06 | 4.1, Phase 4, 4.8, 4.12, #99 |
| SEC-01 to 07 | #210, #211, #209, #212, #208, #229, #228 |
| OPS-01 to 05 | #203, #234, decision 6 (raw kept replaces OPS-03), #226, #231 |
| N-01 | Non-goal (budget) |
| N-02 to N-10 | in order: #35, #34, #62, Non-PO in (#133, #158), #27, #24, #65, #64, #22 |
| N-11, 12, 13, 19; N-20 | L6; L3 |
| N-14 to 18 | in order: #233, #233, #221, #169 and #172, #214 |
| N-21, 22, 23 | #230, D10 (Edge, Chrome; English) |
| NG-01 to 08 | Section 12 |
| AI-01 to 03 | L1 |
| Old brief owner decisions (catalogue section 8.1) | spend = invoiced, switchable: #44, #138. Category = material group plus cost centre: #133, #140. No budget vs actual: section 12. CAPEX/OPEX, accruals, AP worklist, Non-PO in: #35, #34, #64, #133. IT as optional scope: #22. Contracts, after-the-fact POs, spend under contract %, self-service in: #62, #27, #24, #65. Under 50 users, previous-day data: #233. Nightly copy plus snapshots: #225. Fiscal periods: #169. ±3 days on time: #30. English: #197. Five user groups: #190, 8.5. My documents for key users: #65. 3 years of history: superseded by decision 19, strictly FY 2025: N3, 7.5. Ageing buckets: #5. Non-PO block: #133. Access by company code: #209. Document flow from the copy: #60 |
| Register A14, A22, A15 | 6.13; L2 |
| A23, A23a, A23b | #193, #194, 6.1 |
| A25, A-pending-568 (Open Ledger) | 5.1, 5.3 |
| A27, A27a, A27d, A27e | #263 (7.10), #195 |
| A28 | 6.9 and N5 |
| A29, A30, A31, A32, A33, A34 | #258, #188, #256 (6.17), #180/#181, #260 to #262 (6.18), #210/#266 |
| A36, A37 | 5.2, 5.4, #224 |
| A38, A39, A42, A44, A49, A52, A53, A56 | 4.6, 4.3, 4.11, 4.10 |
| A57 (F02 to F14), A58 | 4.7, 7.3, #195, #134, 5.16, 1.6; F01 is L7 |
| A65, A69 | 4.13; 2.5, 7.1, #267, #268 |
| D6, D7, D10, D11, D12 | 7.2, 0.10/8.4, 8.2, 0.12, 8.6 |
| E1, E2 (performance); E3 to E5 (AI) | 8.3; L1 |
| Old Q5 (due dates off) | L5 |
| A-pending-621 (no whole-run ceilings) | 3.3 |
| A-pending-649, 743, 773, 774 | 7.8; 7.11; W-3 and 6.12 (EUR policy); 6.7, 6.12, 7.11, W-8 |
