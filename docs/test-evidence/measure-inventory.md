# Measure inventory (17 measures)

Source of truth for each rule is the measure sheet in `docs/measures/`. This page collects what is needed to compute and test each measure from the FY2025 QAS copy. The 17 sheets are the entries of the measure catalogue (`srv/admin-information-catalogue.ts`). `SRC` is the pilot schema, `ORC` is the oracle schema.

## Shared rules (apply to every PO-based measure)

| Rule | Detail |
|---|---|
| Client | Every table and join filters the test client (`MANDT`). |
| Amount units | SAP stores amounts with 2 decimals. External amount = stored amount × 10^(2 − CURRDEC) from `TCURX`. A currency missing from `TCURX` has 2 decimals. Example: a 3-decimal currency multiplies by 0.1. |
| Document vs local | Two bases, never mixed: DOCUMENT (PO or invoice currency) and LOCAL (company-code currency). No total across currencies. |
| PO local value | Same currency: net. Otherwise the PO's own rate `EKKO.WKURS` with `TCURF` factors (rate type M, valid-from = 99999999 − `GDATU` ≤ PO date). Direct rate (> 0): net × rate × TFACT / FFACT. Indirect (< 0): net × TFACT / (−rate × FFACT). Rounded half-up at local-currency decimals. |
| Line state | `LOEKZ` L → DELETED; `EKKO.MEMORY` X → HELD; `LOEKZ` S → BLOCKED; `EKKO.FRGRL` X → UNRELEASED; else ACTIVE (first match wins in that order). |
| Category | `EKKO.BSTYP`: F PO, K CONTRACT, L SCHEDULING_AGREEMENT, A RFQ, else UNKNOWN. |
| Flags | `ELIKZ` delivery completed, `EREKZ` final invoice, `REPOS` invoice expected (Y/N in the oracle). Return item = `RETPO` X. |
| Received value | Each goods-receipt event (EKBE VGABE 1) = `BPMNG × NETPR_ext / PEINH`, half-up at document decimals; `SHKZG` S +, H −. Never `WRBTR`/`DMBTR` for receipts. |
| Invoiced (PO) | EKBE VGABE 2 `WRBTR` (document) and `DMBTR` (local), signed by `SHKZG` (S +, H −), external units. |
| Returns | History sign is turned and floored at 0; return lines count negative in Committed, Open and Ageing. |
| Ledger exclusions | Unknown category; negative net; no PO rate for a foreign-currency line; history in another currency (`HSWAE` ≠ local, or invoice `WAERS` ≠ PO currency). Excluded lines are listed with a reason, never silently dropped. |
| Default selection | Category PO; states ACTIVE (+ DELETED showing only the consumed value). HELD, BLOCKED, UNRELEASED are separate selectable states. |
| Fiscal year | FY2025 = PO document date 2025 for the PO cohort; invoice and receipt events by their own posting date. |

## Per measure

| # | Measure | Sheet | Formula and rules in short | Main sources | Oracle table (grain) |
|---|---|---|---|---|---|
| 1 | Committed | committed | Signed net of PO lines by document date month. Deleted = consumed value = min(max(received, invoiced), net). Returns negative. | EKPO, EKKO, TCURX, TCURF, T001, EKBE | `EXP_COMMITTED` (company, month, category, state, basis, currency) |
| 2 | Open commitment | open-commitment | Deleted, final invoice, no invoice expected → 0. Delivery completed → max(received − invoiced, 0). Else max(net − invoiced, 0). Per line, per basis, then signed. | as Committed | `EXP_OPEN_COMMITMENT` (same grain) |
| 3 | Received | received | Sum of receipt events per posting month (returns reversed with their own sign); events counted. | EKBE VGABE 1, EKPO | `EXP_RECEIVED` (company, month, category, basis, currency) |
| 4 | PO counts | po-counts | Distinct PO headers and eligible lines from the committed ledger; separate vendor PO counts per company, vendor, currency. | ledger, EKKO | `EXP_PO_COUNTS`, `EXP_VENDOR_PO` |
| 5 | Commitment ageing | commitment-ageing | Whole days from PO date to as-of date; buckets 0–30, 31–60, 61–90, 91+; look-back 730 days (older lines counted separately); open commitment signed. | ledger, ageing settings | `EXP_AGEING` (company, category, bucket, basis, currency; as-of 2025-12-31) |
| 6 | Invoiced | invoiced | PO-based + non-PO, signed, net of tax, credits and reversals netted; posting date. Standard POs only (decision 22). Non-PO sources: RBCO G/L lines of invoice-verification documents without PO lines; BSIK/BSAK vendor items (invoice and credit-memo posting keys, no special G/L, not RMRP-posted). | EKBE, RBKP, RSEG, RBCO, BSIK, BSAK, BKPF | `EXP_INVOICED` (company, month, origin, basis, currency) |
| 7 | Paid | paid | Payment and clearing events (ZP/KZ with clearing document or invoice reference), reversals on their own dates. **Built by the Reconcile thread (PR 119, `20-paid.sql`); not duplicated here.** | BSAK, BKPF, T001 | PR 119 reconciliation |
| 8 | Supplier classes | supplier-classes | Invoiced split into six exclusive classes by vendor number; six totals add back to Invoiced exactly. | Invoiced + vendor key | `EXP_SUPPLIER_CLASS` |
| 9 | Incomplete origin | incomplete-origin | A group is reported when a required origin (PO, non-PO) is absent; required-origin setting has no default until Finance records step 0.9. | Invoiced groups | `EXP_INCOMPLETE_ORIGIN` (presence flags per group) |
| 10 | Down-payment chains | down-payment-chains | Seven measures per chain, company, currency: Certified, Awaiting release, Released, Payable, Retention held, Paid, Still to pay. Identity: Certified = Awaiting + Payable + Retention. | TDPC01, TDPC20, TDPC21 | `EXP_DPC`, `TR_DPC_M` (chain, month) |
| 11 | Payables ageing | payables-ageing | Gross open vendor items at the as-of date (open + cleared after the date), aged by posting date; labelled "Invoice age"; never due or overdue. | BSIK, BSAK | `EXP_PAYABLES_AGEING` |
| 12 | Lifecycle | lifecycle | Delivery and invoice statuses per PO line (first matching row wins); payment status per invoice document (cannot be attributed to a PO line). | ledger | `EXP_LIFECYCLE` |
| 13 | Timing | timing | Invoice posting date − the single goods-receipt posting date, in days; multi-receipt invoices unscored and counted. | EKBE | `EXP_TIMING` |
| 14 | Fiscal periods | fiscal-periods | Posting date → company fiscal period by fiscal-year variant; period-over-period only when both present. | BKPF, T001 (T009/T009B) | `EXP_FISCAL` |
| 15 | Descriptions | descriptions | Code kept, SAP text in workspace language, English fallback, else "unavailable"; no guessing. | T001, LFA1 (others not loaded) | `EXP_DESCRIPTIONS` |
| 16 | Allocation | allocation | Planned PO-line amount split over EKKN account lines by positive shares; half-even rounding; remainder to largest share; sum equals the line exactly. | EKKN, ledger | `EXP_ALLOCATION`, `TR_ALLOC` |
| 17 | People | people | PR and PO counts and amounts by creator class (technical, business, unclassified); business is a floor. | EKKO, EKPO, EBAN | `EXP_PEOPLE`, `EXP_PR_COUNTS` |

## Supplier class rules (measure 8)

Strip leading zeros and upper-case the vendor key, then: blank → UNCLASSIFIED; prefix `IC` → INTERCOMPANY; exactly 4 digits → INTERNAL_EMPLOYEE (this check comes before the prefix checks); first digit 1 → CREDITOR; 8 → SUBCONTRACTOR; 5 or 6 → PROVISIONAL_OTHER; anything else → UNCLASSIFIED.

## Down-payment chain rules (measure 10)

Chain = vendor (`KOART` K), subcontract type (`DPCTP` SUBC), PO blank or starting 8. Documents with `DOC_STAT` 1, 3 or 4. Segment sign: H +, S − on the net document-currency amount. Buckets by `DPCPT`: 1 Certified; G with special G/L K Awaiting release; B Payable; F with special G/L J Retention held; D on a payment document (`DPCDT` PA) whose object key does not start 0100 → Paid. Chains that break the identity are counted, not summed.

## Allocation and rounding rules (measure 16)

Weights: single account → 1; percentages summing to 100 → `VPROZ`; else quantity → `MENGE`; else value → `NETWR`. Shares are rounded half-even at the currency decimals, the remainder goes to the largest share (ties by account number). Lines with no account rows are UNASSIGNED.

## Settings the tests must read, not hard-code

Ageing bucket bounds (30/60/90), look-back (730 days), as-of date, included states, included categories, required origins (Finance 0.9), fiscal calendar. Defaults used for the oracle: 30/60/90, 730, 2025-12-31, ACTIVE + DELETED consumed, PO.
