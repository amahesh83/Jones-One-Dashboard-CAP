# FY2025 pilot: Invoiced and Paid totals, and how to compare them with SAP

Status: **method and checks recorded 2026-12-14. Business totals are NOT in this repository** (real
amounts stay out of git, `AGENTS.md`). Only counts, pass or fail, and invented examples are here.
Source: QAS client 300, FY2025, as loaded into the throwaway pilot schema `JOD_PILOT`
(`docs/qas-fy2025-source-counts-2026-12-14.md`). Display and `SELECT` only; nothing written to SAP.

## 1. What this is

| Item | What |
|---|---|
| Purpose | Compute Invoiced and Paid from the pilot copy, per company code, month and currency, with the app's own rules, and give Finance a way to compare them with SAP |
| Rules followed | `docs/measures/invoiced.md` (I1 to I16), `docs/measures/paid.md` (P1 to P10), mirrored from `srv/core-invoiced.ts`, `srv/invoiced.ts`, `srv/core-paid.ts`, `srv/measures/paid.ts`. If a script and the app disagree, the app wins |
| SQL | [`pilot-reconciliation/`](pilot-reconciliation/): `00-discovery.sql`, `10-invoiced.sql`, `20-paid.sql`, `30-sap-side-checks.sql`, `90-cleanup.sql` |
| Writes | Three helper **views** in `JOD_PILOT` (`RC_FACT`, `RC_INV`, `RC_PAID_EVT`); no data copied. `90-cleanup.sql` drops them |
| Month | Calendar month of the posting date (Invoiced) or event date (Paid). Variant `K4` has no `T009B` rows for 2025 (source-counts doc, section 1), so calendar months are the only calendar available. Not yet checked against `BKPF-MONAT` |
| Amounts | SAP amounts shifted once by `TCURX` (`10^(2 - CURRDEC)`, missing = 2 places), exact decimal. Document and local currency kept apart, never added across currencies |

## 2. Run order

1. Open HANA Database Explorer on the pilot instance (the owner signs in).
2. `00-discovery.sql` (columns and counts), then the two `CREATE VIEW` statements in `10-invoiced.sql`
   and `20-paid.sql`, then each query. One statement at a time.
3. `30-sap-side-checks.sql`: run each check in SAP `DB02` (SQL Editor, schema `SAPABAP1`) and again in the
   pilot with `JOD_PILOT` in place of `SAPABAP1`. The rows must be identical.
4. `90-cleanup.sql` when done.

Console notes (Database Explorer): keep each statement on its own; the run button is more reliable than
F8; a modal error swallows typed text, so dismiss it first. The editor auto-closes quotes, which broke
long typed statements; set the text through the page's editor object instead of typing it.

## 3. Result of the 2026-12-14 run (counts only)

### 3.1 Copy matches SAP exactly

Same filter run in `DB02` (SAP) and in the pilot (`30-sap-side-checks.sql`). Row count **and** raw amount
checksum matched to the cent on every check.

| Check | Rows | Match |
|---|---:|---|
| S1 posted invoice items, posting year 2025 (`RSEG` + `RBKP`), 16 companies | 369,208 | exact |
| S2 PO invoice receipts for POs dated 2025 (`EKBE` VGABE 2) | 320,440 | exact |
| S3 non-PO vendor invoice items (FI) | 83,215 | exact |
| S4 ordinary cleared ZP/KZ payments | 43,829 | exact |

### 3.2 What Invoiced includes and leaves out

| Origin | Source | Lines | Why |
|---|---|---:|---|
| PO | `EKBE` receipts, included | 320,440 (92,983 invoices) | Posted invoice, same company, category F |
| PO | left out: no matching `RBKP` header | 51,087 (27,004 documents) | See findings 1 and 2 |
| PO | left out: header belongs to another company | 131 (36 documents) | I10 |
| Non-PO | `BSAK` cleared vendor lines, included | 81,387 | Keys 21/22/31/32, no special G/L, not posted by invoice verification |
| Non-PO | `BSIK` open vendor lines, included | 1,828 | same |
| Non-PO | vendor lines left out | 112,939 + 510 posted by invoice verification (`RMRP`); 47,055 + 95 other posting keys; 33,336 + 8,014 special G/L K; 1,112 + 2,162 special G/L J | I5, I6 |
| Non-PO | type B (`RBCO`) included | **0** | Every FY2025 invoice has `RSEG` lines (369,208 `RBCO` lines are on PO invoices) |
| Non-PO | `RBCO` left out | 369,208 on PO invoices; 417 on invoices not posted (status A, B, D) | I4 |
| All | candidate lines / included lines | 1,029,721 / 403,655 | |

Controls that must be 0 (the app refuses the run otherwise) were all 0: PO history without a PO header,
`RBCO` without header, one invoice counted as both PO and non-PO, vendor line without `BKPF` header, item
both open and cleared, bad posting date, debit/credit not S or H, currency decimals outside 0 to 6,
duplicate line identity. Included lines posted outside calendar 2025: 0.

### 3.3 Paid

45,381 Paid events in FY2025 company codes (class vendor payment), of which 768 are reversal events
(768 reversed ZP/KZ pairs, each counted + on posting and - on the reversal date). 49 events fall in
2026 (clearing or reversal after year end). No down-payment events (special G/L A) in the pilot.

## 4. Findings (verified unless marked)

| # | Severity | Finding | Evidence | Smallest fix |
|---|---|---|---|---|
| 1 | **MAJOR** | The pilot loaded `EKBE` for POs **dated** 2025. PO-based Invoiced therefore misses invoices posted in 2025 for older POs: 48,521 lines, **13.2% of the lines and 13.3% of the raw amount** of PO invoice receipts for posted 2025 invoices (SAP S2: 368,961 lines in total versus 320,440 loaded). By company the gap ranges from none to over 95% of the invoice-table amount | `30-sap-side-checks.sql` S2; `10-invoiced.sql` Q4 | Load `EKBE` by **invoice year** (`GJAHR = 2025`, `VGABE` 2) for Invoiced, or load PO history for every PO that has an FY2025 receipt. Settles the "which FY2025" point in source-counts section 1 |
| 2 | QUESTION | 9,242 PO receipt lines with invoice year 2025 have no `RBKP` header. All are FI documents of type `YA` created by the down-payment chain add-on (`AWTYP = DIDPC`). They are counted once, as non-PO vendor lines. Finance should confirm that subcontract invoices belong under non-PO | `10-invoiced.sql` Q2 plus a join to `BKPF` | Owner or Finance decision; no code change if non-PO is right |
| 3 | note | 41,431 PO receipt lines belong to 2026 invoices and 414 to 2024; their headers are not in the FY2025 load, so they are correctly left out of 2025 | grouped by invoice year | none |
| 4 | note | Type B (`RBCO` without `RSEG`) contributes nothing in FY2025; rule I16 is untested on this data | Q2 | none |
| 5 | note | Mixed-vendor invoice exclusion (I15) and category exclusion (I14) matched no row | Q2 | none |
| 6 | open | Paid reversal date: if the reversal document is missing from the load the script uses the earliest `AUGDT`; the app uses the first one it finds. Not exercised unless Q3 shows a count | `20-paid.sql` Q3 | none unless Q3 > 0 |

Finding 1 is why a "does Invoiced equal SAP" comparison for the PO part will differ until the load filter
changes. The non-PO part, Paid, and the PO part for POs dated 2025 match SAP's own tables exactly.

## 5. Comparing with SAP reports (owner or Finance; display only, FY2025, QAS client 300)

The `DB02` checks above prove the copy. These steps compare the **measure** with what Finance sees in SAP
screens. Transaction names are those in the build plan and decision register; check the exact selection
fields on your release.

| Measure part | SAP report | Selection | Compare with | Known reasons for a difference |
|---|---|---|---|---|
| PO-based Invoiced | `MIR5` (invoice documents) or `FBL1N` filtered to the PO invoice documents | Company code, posting date in the month, status posted | Query Q1, origin PO, document currency | Tax: SAP shows gross, the app is net. Credit memos: the app nets them. Finding 1 (older POs) |
| Non-PO Invoiced | `FBL1N`, open **and** cleared items | Company code, posting date in the month, document types of non-PO vendor invoices, posting keys 21/22/31/32 | Query Q1, origin NON_PO | Special G/L excluded; invoices posted by invoice verification (`RMRP`) are PO-based; tax removed |
| Both | `ME80FN` (purchasing document analysis) | Optional: PO-level view of what was invoiced | Per PO, not per month | PO date versus invoice date |
| Paid | `FBL1N`, cleared items, document types ZP and KZ | Company code, posting date in the month | `20-paid.sql` Q1 | Open payments on account are excluded; a reversed payment is counted on both dates; down payments are separate; Paid uses the clearing date unless a partial payment names its invoice |

Fill the template in section 6 outside this repository and bring back only counts and pass or fail.
The tolerance proposed in `docs/runbooks/first-month-reconciliation.md` (0.00) applies.

## 6. Template (invented numbers)

| Company | Basis | Currency | Month | App PO | App non-PO | App total | SAP report | Difference | Result |
|---|---|---|---|---:|---:|---:|---:|---:|---|
| Z001 | Local | XXX | 2025-03 | 1,000.00 | 200.00 | 1,200.00 | 1,200.00 | 0.00 | Pass |
| Z001 | Document | YYY | 2025-03 | 500.00 | 0.00 | 500.00 | 540.00 | -40.00 | Explained: tax in SAP list |
| Z002 | Local | XXX | 2025-03 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | Pass (no activity) |

| Paid example | Basis | Currency | Month | App Paid | SAP report | Difference | Result |
|---|---|---|---|---:|---:|---:|---|
| Z001 | Local | XXX | 2025-03 | 900.00 | 900.00 | 0.00 | Pass |
| Z001 | Local | XXX | 2025-04 | -50.00 | -50.00 | 0.00 | Pass (a reversal is negative on its own date) |

## 7. Not done

- The monthly SAP-side numbers from `FBL1N` and `MIR5` screens: needs Finance to name the report and selection (build plan 0.9).
- `BKPF-MONAT` versus posting-date month.
- Special periods 13 to 16 (none expected under `K4`; not checked).
- Non-cash (key 21) and unclassified clearing classes of Paid.
