# Coverage and gaps

Legend. **Expected**: expected values computed in the oracle schema (`JOD_TESTREF`). **SAP cross-checked**: *inputs* proven equal to SAP by digest (D1 to D5, see [sap-cross-check-method.md](sap-cross-check-method.md)); the transformation itself is not computed in SAP. **Rebuild SQL**: whether `sql/` was re-run into a scratch schema and reproduced the oracle exactly.

## Coverage table

| # | Measure | Expected computed | SAP cross-checked | Rebuild SQL | Open gaps |
|---|---|---|---|---|---|
| 1 | Committed | Yes (1,123 groups) | Inputs yes (D1 per-currency net values, D2 PO items); one PO item price spot check in ME23N | Exact | G3 |
| 2 | Open commitment | Yes (1,123 groups) | Inputs yes (D2, D3) | Exact | G3 |
| 3 | Received | Yes (864 groups) | Inputs yes (D3 history) | **Not reproduced** (G1) | G1, G3 |
| 4 | PO counts | Yes (381 groups; vendor counts 4,059 groups) | Inputs yes (D2) | PO counts exact; vendor counts approximate (G2) | G2 |
| 5 | Commitment ageing | Yes (179 groups, as of 2025-12-31) | Inputs yes (D2) | Exact | G3 |
| 6 | Invoiced | Yes (1,383 groups), reuses the Reconcile thread's view (PR 119) | PO origin: inputs yes (D3). Non-PO: reconciled by the Reconcile thread | Rebuilt after the EKBE reload (PO origin 368,961 lines, non-PO 83,215) | G11 |
| 7 | Paid | Yes (`EXP_PAID`, 792 rows, sql/65) | Reconcile thread (PR 119): payments 43,829 matched DB02 | Rebuilt from the PR 119 logic | G5 (clearing classes) |
| 8 | Supplier classes | Yes (2,761 groups; six classes add to Invoiced) | Via Invoiced | Rebuilt after the EKBE reload | G11 |
| 9 | Incomplete origin | Yes (833 groups: both 550, no non-PO 29, no PO 254) | Via Invoiced | Rebuilt after the EKBE reload | G12 |
| 10 | Down-payment chains | Yes (28 company × currency groups, 14,175 chain-month rows) | Inputs yes (D4: 152,719 segments, 4,658 chains) | Not re-run | G9 |
| 11 | Payables ageing | Yes (335 groups, as of 2025-12-31) | Inputs yes (D5: 39,015 items) | Not re-run | G13 |
| 12 | Lifecycle | Yes (413 groups; delivery and invoice) | Inputs yes (D2, D3) | Not re-run | G7 |
| 13 | Timing | Yes (175 company-month rows, 268,106 measured invoice rows) | Inputs yes (D3) | Event-basis rebuild (`EXP_TIMING_EV`, 188 rows, 373,185 invoice rows) | G4 |
| 14 | Fiscal periods | Yes (216 groups; no posting month differs from the period key) | Not cross-checked in SAP | Not re-run | G10, G14 |
| 15 | Descriptions | Partly (company 25 codes, vendor 7,087 codes, no blank text) | Not cross-checked | Not re-run | G8 |
| 16 | Allocation | Yes (59 groups; 10 multi-account lines, no sign flips; allocated total equals Committed exactly) | Inputs not separately checked | Not re-run | G15 |
| 17 | People | Partly (421 company-month rows; PR counts 12 months) | Not cross-checked | Not re-run | G6 |

## Known differences and gaps

| ID | Gap or difference | Evidence | What closes it |
|---|---|---|---|
| G1 | The rebuild SQL for `EXP_RECEIVED` does not reproduce the oracle. Keys and event counts are identical, but amounts differ in 327 of 864 groups (181 document, 146 local). The oracle table is authoritative; the SQL in `50-expected-po-side.sql` is marked approximate. | Re-run into a scratch schema, `EXCEPT` both ways; a variant using the posted amounts (`WRBTR`/`DMBTR`) was worse (863 differing groups) | Recover the original statement from the console that built it, or derive the intended rule from the Received sheet and re-run |
| G2 | Rebuild SQL for `EXP_VENDOR_PO` gives 4,035 rows, the oracle has 4,059. | Same method | Same as G1 |
| G3 | SAP spot checks are thin: one PO item price read in ME23N. The PO history tab, ME2N list views, FBL1N and MIR5 views were not compared. | Method doc | A short WebGUI session per sample class |
| G4 | RESOLVED 14 Dec 2026. EKBE reloaded by own posting year 2025 plus the older POs it references; counts match SAP (DB02). Invoiced PO origin +48,521 lines (320,440 to 368,961). Received and Timing now have event-basis tables (`sql/62`). Remaining limit: Timing for older POs whose goods receipt was posted before 2025 is UNKNOWN. | PR 119 | Done; the cohort-basis tables are kept as the earlier oracle |
| G5 | RESOLVED 14 Dec 2026. Paid is in the oracle (`sql/65`, `TR_PAID_EVT`, `EXP_PAID`, 792 rows). NON_CASH_21 and UNCLASSIFIED clearing classes: SQL written 15 Dec in `sql/66-paid-clearing.sql` (not run yet; runbook `docs/runbooks/paid-oracle-classes.md`). | Reconcile thread (PR 119) | Owner runs `sql/66`; Finance reviews the two classes |
| G6 | `EBAN` has no company code in the pilot copy, so PR counts cannot be attributed to a company. Creator classes (technical, business) need the owner's identity map; without it the app must show "unavailable". | Source counts doc | Load `BUKRS` for requisitions (or map by plant); owner supplies the identity map |
| G7 | Lifecycle payment status is not computed (it depends on Paid events). | Lifecycle sheet | After G5 |
| G8 | Description texts exist only for company and vendor. Plant, purchasing organisation and group, document type, item category, material, material group source tables are not loaded. | Pilot table list | Load the text tables |
| G9 | Down-payment chains: the identity Certified = Awaiting + Payable + Retention breaks for chains in several company × currency groups. Possibly an artifact of the FY2025 window (earlier segments missing). | `EXP_DPC.IDENTITY_BREAKS` | Check a few breaking chains in SAP; widen the window for chains |
| G10 | Fiscal: the company calendars in the data are calendar months (variant K4), with no special periods in 2025. Non-calendar years and special periods cannot be tested from this data; use synthetic fixtures. | `EXP_FISCAL` | Synthetic calendar fixtures |
| G11 | `TR_INV` and `EXP_INVOICED` are not limited to 2025: vendor-item sources carry other years. The app filters FY2025 by period. | Table content | Filter by `PERIOD LIKE '2025%'` in tests |
| G12 | Incomplete origin depends on the Finance setting for required origins (step 0.9, no default). The oracle stores presence flags per group, not a decision. | Sheet | Finance decision |
| G13 | Payables ageing has no executable app calculation yet and rests on a proposed rule (invoice age, not due date). The oracle follows the proposed rule. | Sheet | Finance decision on step 0.9 |
| G14 | Fiscal and People oracle values were not cross-checked in SAP. | Method doc | Digest on `BKPF` periods; `EKKO` creator counts |
| G15 | Allocation inputs (`EKKN`) were not digest-compared with SAP. | Method doc | Add an `EKKN` digest |
| G16 | Rebuild SQL status: scripts 00 to 40 and the Committed, Open, PO counts and Ageing statements were re-run into a scratch schema and reproduced the oracle exactly (the scratch schema was dropped). Other statements are copied from the build and were not re-run. | This session | Re-run after the EKBE reload |

## Observations that matter for tests

| Observation | Why it matters |
|---|---|
| 154 PO lines excluded because history is in another currency than the PO (for example a PO in one currency invoiced in another) and 1 line with no PO rate | Real edge cases for the exclusion list (family F14) |
| Return items exist (11 lines) | Sign tests (F3) have real cases |
| 10 multi-account lines (8 percent-split, 2 quantity-split), 2 lines without account rows | Allocation tests have real cases, including UNASSIGNED |
| Supplier-class line counts add up to the included Invoiced line count | Identity F5 holds in the data |
| Fiscal: no posting month differs from the period key | No non-calendar evidence |
