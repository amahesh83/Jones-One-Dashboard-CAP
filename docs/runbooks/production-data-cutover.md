# Production data cut-over and the real-data gate (part 4 of the go-live pack)

**Owner only.** Every SAP connection and every production load is run by the owner (`AGENTS.md`,
`docs/sap-access.md`). Agents review the recorded counts and pass or fail, nothing else. The loader (build
plan 3.2) and the nightly run (3.3) are **owned by Codex Backend and are not built yet**; this part states
what they must satisfy in production and what the owner does around them. It does not design the loader.

Build plan: 0.10, 0.13, 3.2, 3.3, 8.4, 9.2, 9.3, 9.4.

## 1. The gate: no production row before all of these

| # | Gate | Pass when | Source |
|---|---|---|---|
| R1 | Real-data handling rules recorded (0.10): who sees the data, screenshots, retention, where downloads live | Written, dated, on `main` or in the owner's records | Build plan 0.10 |
| R2 | DPIA approved (8.4) | Approved, with the date and the approver | Build plan 8.4, risk R10 |
| R3 | Names hidden from non-admins until UAT | Tested on the exact build (smoke S12) | Decision 14 |
| R4 | PRD field evidence for **every field used** (9.2) | Evidence row per field, recorded by the owner; agents have only reviewed it | Build plan 9.2, gate G3 |
| R5 | Loader and nightly run built, reviewed and green on synthetic data (3.2, 3.3) | Merged, tests per case | Codex Backend |
| R6 | The history window is decided in writing (section 2) | Decision on `main` | Open item O1 |
| R7 | First checks passed on the exact small build before any person sees real data (3.8, gate G4) | Written pass for each check | Build plan 3.8 |
| R8 | UAT, security, accessibility, performance and recovery drill signed (G8) | Part 5 section A | Build plan 8.1 to 8.7 |
| R9 | Connection deviations D1 to D5 closed for PRD | See section 3 | `dp-agent-readiness.md` |

If any is "no", the answer is **no-go for loading**. There is no "load a little to test": a small real load is a
real load.

### What the DPIA needs from the repository (inputs, not the DPIA itself)

The DPIA is the owner's document. These facts are in the repository today and belong in it.

| Data held | Where | Personal data? | Control in the app |
|---|---|---|---|
| Supplier and company names | Raw `LFA1`; names shown to admins only | Can be: a sole trader's name is a person's name | Hidden from non-admins until UAT (decision 14) |
| Creator ids (`ERNAM` or `AFNAM`, SAP user ids) | The people measure (`docs/measures/people.md`); SAP source not yet verified | Yes: they identify employees | Never returned; classes only. A65 owner list is an input |
| Sign-in ids and roles | `jod.access.AppUsers`, `UserCompanies` | Yes | Admins only; every change audited |
| Audit trail | Audit tables | Yes: who did what | Read by the two named admins only (decision 26) |
| Raw SAP rows | HANA Cloud, kept, not cleared (decision 6) | Mixed | Retention rule still open (build plan 7.5); the DPIA must state it |
| Exports | Downloads from the app | Mixed | Scope applies; export refuses more than 500,000 rows as CSV and 5,000 as Excel |

Questions the DPIA must answer that the repository cannot: lawful basis, retention period, who is the
controller contact, subject-rights process, and whether a processor review of BTP and HANA Cloud is on file.

## 2. History window (decision needed: O1)

Decision 19 says **strictly FY2025: nothing from later years and no older open items** and replaces
decision 15. The benchmark also gives a full-history figure. Production needs one clear answer. Numbers are
from `docs/qas-fy2025-source-counts-2026-12-14.md` and were measured on **QAS**, not PRD.

| Option | Scope | QAS evidence | Needs |
|---|---|---|---|
| A. FY2025 only | All company codes, FY2025, per decision 19 | Measured: 6,257,598 rows, 38.5 minutes, about 259 MB in HANA, every table that has a SAP count equal to it (the `SAPPCE_TDPC` tables have none) | Nothing new. Figures stop at the end of 2025, so a 2027 launch has no current-year numbers |
| B. FY2025 plus a recent-window delta | A, then each night the recent window and the SAP change log | Not measured. Delta design is in 3.3. The change log tables (`CDHDR`, `CDPOS`) are in permission batch B3, not loaded | Decision 19 amended; step 3.3 built; batch B3 granted |
| C. Full history 2012 to 2026 | Everything QAS holds, as a ceiling | **Estimated, not measured:** about 54.1 million rows and 5.4 hours, to be read as 5 to 8 hours. HANA size is not measured; scaling the FY2025 size linearly gives roughly 2 to 3 GB (inference) | Decision 19 replaced; decision 15's three-year release rule reconciled; the 3.7 re-plan |

Production volumes are unknown. **Before choosing, the owner runs bounded count-only reads on PRD** (counts
per table and company code for the window, no rows) and records them as aggregates. Do not use the QAS
numbers as a promise for PRD.

Suggested: **B**, because A alone does not show current figures and C is untested at that size. This is a
suggestion for the owner, not a decision.

## 3. Connection to PRD (owner and Basis; deviations to close first)

PRD follows the same pattern as QAS and test, with every shortcut of the test build undone.

| Item | Production rule | Closes |
|---|---|---|
| DP Agent host | A **managed server that stays on**, not a laptop | D2 |
| Allowed connections on the production HANA Cloud instance | The agent host's one outgoing address and BTP only | D1 |
| SAP user | A dedicated, **read-only** user for PRD, narrowed by a trace to the tables in the batches B1 to B3, recorded | D3 |
| Passwords | Typed by the owner into SAP's and HANA's own screens; never in chat, a file or the repository; rotated after setup | D4 |
| Objects | Created by a dedicated HANA user in a dedicated schema, not `DBADMIN` | D5 |
| Remote source name | Settled by build plan 2.1; not the test name by habit | D7 |
| Streaming Read | **Off**, by owner decision (14 Dec) | |
| Client | The production client chosen with Basis. **Never write to SAP** | |
| Tables only | No extractors, no ODP objects (SAP Note 3255746) | |
| Basis answers | Written answers to the questions in `dp-agent-readiness.md` step 0, including the minimum agent version (SAP Note 2419138 is cited there; its number is not verified here, so check it before relying on it) | 0.5 |

How the loader reaches the virtual tables from the app's `jod-db` container is step 2.1 and 3.2, owned by
Codex Backend. This runbook does not decide it. Whatever is chosen, production gets its own remote source
and its own virtual tables, and the pilot schema `JOD_PILOT` on the test instance is **dropped once the
loader is live** (owner rule, 14 Dec).

## 4. Rules the loader must follow in production (owner rule 14 Dec, 14:51 UTC)

Copied in short from section 7 of the QAS counts record. Codex Backend builds to them; the owner checks them
in the timing log.

| # | Rule |
|---|---|
| 1 | Small requests, never whole tables. One big pull of `EKPO` ran the agent out of memory |
| 2 | Slice keys per table: PO tables by the first 7 characters of the PO number (about 1,000 POs); `BSEG` and `FAGLFLEXA` by company code and the first 6 characters of the document number; `SAPPCE_TDPC20` by company code and date; `SAPPCE_TDPC21` and `SAPPCE_TDPC01` by exact chain keys (the pilot over-fetched and kept 18%); headers and small tables in one request |
| 3 | The window filter goes into the SAP request, as literal values (variables were not proven pushed down) |
| 4 | Client filter on every table |
| 5 | **Count check per table:** the loaded count equals the SAP count for the same filter. A mismatch fails the run |
| 6 | One timing log row per table: start, end, seconds, rows, slices, note |
| 7 | Streaming Read off |
| 8 | One stream at a time until a parallel test shows the agent's memory holds |

## 5. Cut-over run

All times are the owner's. Nothing starts without the gate in section 1.

| # | Step | Who | Pass when |
|---|---|---|---|
| 1 | Freeze the plan: window (O1), load window with Basis outside SAP's batch window (O7), stop time, who is on call | Owner | Written |
| 2 | Deploy the empty app and pass smoke tests S1 to S17 (part 3) | Owner | All pass |
| 3 | Bounded probes on PRD: at most 200 rows per table, client and key filtered, and a count for the window. Prove the filter reaches SAP (Explain Plan), including header to line (`BKPF` to `BSEG`) | Owner, Basis | Probe works per table; no unbounded statement |
| 4 | Load order (dependencies from the slice keys): small reference tables (`T001`, `TCURX`, `TCURF`, `TBSL`); then headers and year-filtered tables (`BKPF`, `EKKO`, `RBKP`, `RSEG`, `RBCO`, `BSIK`, `BSAK`); then lines keyed from loaded headers (`BSEG`, `FAGLFLEXA`, `EKPO`, `EKKN`, `EKET`, `EKBE`); then `SAPPCE_TDPC20`, then `SAPPCE_TDPC21` and `SAPPCE_TDPC01`; then `LFA1` for suppliers seen | Owner (loader) | Count equals SAP for every table |
| 5 | Control totals per company code and fiscal period against SAP | Owner, loader | Match exactly, or the run fails |
| 6 | Stage, then check, then publish **all measures together** (gap GP6; `multi-company-publish-gap.md`: one load holds everything published so far, or the publish is refused) | Loader, owner | A failed check keeps the last good batch; nothing half-published |
| 7 | Finance reconciles in the app against SAP (FBL1N, MIR5, ME80FN), limited to the window. Fill `first-month-reconciliation.md` outside the repository | Finance, owner | Signed. Only counts and pass or fail come back to the repository |
| 8 | Re-run smoke S11 (company scope) and S12 (names hidden) on real data | Owner | Pass |
| 9 | One complete **scheduled** production load, start to finish, unattended | Owner, reviewer | Passes (gate G9) |
| 10 | Release the data to users (go-live, part 5) | Owner | Part 5 signed |

### Expected duration (not a promise)

| Scope | Time | Basis |
|---|---|---|
| FY2025, all companies, QAS | 38.5 minutes | Measured, 14 Dec 2026 |
| Full 2012 to 2026, QAS | About 5.4 hours (5 to 8) | Estimated: whole-table counts divided by measured rates; assumes the same speed on bigger volumes, one stream, agent on a laptop |
| Production | Unknown | Measure the first company-code slice and the per-table log, then re-plan (build plan 3.7) |

A nightly full reload is **not realistic** at this speed; a nightly delta is. Plan the schedule on the delta.

### Stop rules

| Event | Action |
|---|---|
| Any count mismatch | Stop. Do not publish. Find the cause. Make a **new** load; a staged load cannot be staged again |
| Agent "No more memory" or loss of connection | Stop. Halve the slice size, load that table again. Check the agent host and its address (the laptop address change caused a silent stop before) |
| Unexpected popup, warning or authorisation message in SAP | Stop. Note the text. Do not click through |
| A run overruns the stop time | Stop at the next table boundary. Resume in the next window |
| Anything touching write access, PRD users or permissions | Stop. Owner and Basis only |

## 6. Evidence to bring back to the repository

Only these, and only as aggregates. No row, name, document number, amount or credential. A PR or comment
that contains one is a defect.

| Item | Form |
|---|---|
| Probe results (9.2) | Table, field, exists yes or no, row count |
| Load log | Per table: start, end, seconds, rows, slices, count equal yes or no |
| Control totals | Pass or fail per company code and period |
| Finance reconciliation | Signed pass or fail per measure; counts only |
| Smoke tests | Pass or fail per test |
