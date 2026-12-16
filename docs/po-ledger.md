# PO ledger

`srv/po-ledger.ts` turns RAW into one row per PO line dated in the load's year, with its net value, what was received and
invoiced, and a reason when a line cannot be valued. Every measure that works from PO lines reads it, so a line is valued
the same way everywhere. The rules are the FY2025 oracle's (`docs/test-evidence/measure-inventory.md`, "Shared rules", and
`docs/test-evidence/sql/10`, `20`, `30`); the oracle SQL was cross-checked to SAP.

| Rule | How the ledger does it |
|---|---|
| Cohort | POs whose date (`EKKO.BEDAT`) is in the year. Older POs the loader brings in for receipts and invoices stay in RAW but not in the ledger |
| Amounts | SAP stores two decimals; external amount = stored x 10^(2 - `TCURX` places) |
| Foreign currency | PO's own rate `WKURS` with the newest rate-type-M `TCURF` factor valid on the PO date; direct rate multiplies, negative (indirect) rate divides; rounded half-up at local places. Same code as a receipt (`calculateReceivedEvent`) |
| Received | Each goods receipt (EKBE `VGABE` 1): quantity x PO price / price unit, per event, signed by `SHKZG` |
| Invoiced | EKBE `VGABE` 2: `WRBTR` (document) and `DMBTR` (local), signed |
| Returns | History sign turned, then floored at zero |
| Deleted lines | Consumed = larger of received and invoiced, never more than the net. Other lines carry no consumed value |
| Listed, not dropped | Unknown category, negative net, no PO rate for a foreign line, or history in another currency than the company's: the line goes to `excluded` with its reason |
| PO with no currency | A PO whose `WAERS` is blank (4 on QAS FY2025) cannot be valued, so its lines are listed as `no PO rate`, as the oracle does. A currency that is present but not three capital letters, or a company with no usable currency in T001, still stops the load and names the codes |

Used by Committed now, which writes the exclusions as notes. Open Commitment, Commitment Ageing, PO Counts, Allocation and Lifecycle read the same rows in later PRs.

Memory (15 Dec 2026): items (EKPO) and history (EKBE, receipts and invoices only) are read in blocks of 2,000 PO numbers, and Allocation reads EKKN the same way with only the columns it uses, so a block of raw rows is in memory at a time plus the finished lines. The small tables (EKKO, T001, TCURF, TCURX) are read whole. Received and Invoice timing page the same way (blocks of 2,000 PO numbers, shared helper `srv/raw-blocks.ts`; each block's rows are inserted before the next is read, so the result is identical to a whole read, with a test at block size 1). Invoiced asks the database for invoice-receipt history only (EKBE VGABE '2') but is not paged, because its reversal and credit-memo rules look across rows. Paid is left whole on purpose for the same reason (cross-document clearing rules): wrong numbers are the worst failure, so it moves only with a reconciliation proof. Not proven on jod-dev until the first run. Excluded lines are stored per measure as counts by company and reason (`jod.core.LedgerNotes`).

History: the ledger reads the load's EKBE rows, which the loader fetches by posting year (`GJAHR`). If more years are loaded later, the cohort's history will include events of those years too.
