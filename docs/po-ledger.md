# PO ledger

`srv/po-ledger.ts` turns RAW into one row per PO line dated in the load's year, with its net value, what was received and
invoiced, and a reason when a line cannot be valued. Every measure that works from PO lines reads it, so a line is valued
the same way everywhere. The rules are the FY2025 oracle's (`docs/test-evidence/measure-inventory.md`, "Shared rules", and
`docs/test-evidence/sql/10`, `20`, `30`); the oracle SQL was cross-checked to SAP.

| Rule | How the ledger does it |
|---|---|
| Cohort | POs whose date (`EKKO.BEDAT`) is in the year; a PO with a blank date is always in the cohort, listed and never assigned to a year. Older POs the loader brings in for receipts and invoices stay in RAW but not in the ledger |
| Amounts | SAP stores two decimals; external amount = stored x 10^(2 - `TCURX` places) |
| Foreign currency | PO's own rate `WKURS` with the newest rate-type-M `TCURF` factor valid on the PO date; direct rate multiplies, negative (indirect) rate divides; rounded half-up at local places. Same code as a receipt (`calculateReceivedEvent`) |
| Received | Each goods receipt (EKBE `VGABE` 1): quantity x PO price / price unit, per event, signed by `SHKZG` |
| Invoiced | EKBE `VGABE` 2: `WRBTR` (document) and `DMBTR` (local), signed |
| Returns | History sign turned, then floored at zero |
| Deleted lines | Consumed = larger of received and invoiced, never more than the net. Other lines carry no consumed value |
| Listed, not dropped | Unknown category, blank PO currency, negative net, no PO rate for a foreign line, blank mandatory date, or history in another currency than the company's: the line goes to `excluded` with its reason, its company, and what is known of it (period, category, state, exact DOCUMENT/LOCAL net) |
| PO with no currency | A PO whose `WAERS` is blank (4 on QAS FY2025) cannot be valued, so its lines are listed as `blank PO currency`. That reason comes before `no PO rate`, so the cause is not hidden behind the rate. A currency that is present but not three capital letters, or a company with no usable currency in T001, still stops the load and names the codes |
| PO with no date | A PO whose `BEDAT` is blank (or `00000000`) belongs to no year and no period: it is always listed as `blank mandatory date`, with no period, never forced into a year or a sentinel date |
| Blank vendor | A PO line with a blank `LIFNR` (stock transport orders carry a supplying plant `RESWK` instead) keeps the explicit `NO_SUPPLIER` bucket in the ledger and in the PO counts, shown as "No supplier (internal transfer or blank)". A bucket, not an error |

## Listed rows and control totals

A listed row is real and in SAP, so a source control total may still hold it while the built rows do not
(`docs/blank-source-values.md` §12 D2: publish without the listed rows, reconcile the rest). A measure built from
the ledger reconciles like this (`srv/measures/reconcile.ts`, `srv/po-reconciliation.ts`):

- The listed rows' exact contributions are subtracted from the source control before it is compared with the built
  rows: a group matches as given, or after the listed rows of that group are taken out. Each control is reconciled
  with the same signed semantics as the measure's own rows: the unsigned net for the net controls, the signed
  Committed amount (return items turned, deleted lines at what was consumed) for the Committed stage, the open
  amount (zero for deleted, finally invoiced or not-expected lines, limited by what was delivered and invoiced) for
  Open Commitment, and received/invoiced for the progress controls. A contribution that cannot be worked out
  exactly is absent, and the group refuses rather than subtracting a different number. A counted group that would
  go negative cannot be what the source had; a signed amount may go negative (a return, an open credit) because the
  exact match still decides. A listed row's period is its PO month, and a blank PO date has no period, so it
  matches no month group.
- A listed line with no known currency group is exchanged as a count-only `UNVALUED`/`XXX` marker on both the
  expected and the actual side: it is reported as counted, never valued. The month (`period`), all-months (`ALL`),
  build and progress shapes each aggregate their markers by their own key, so several months never produce two rows
  with the same key. Progress controls get the same marker with zero received and invoiced.
- A measure is never held by markers alone: every source group must reconcile exactly after the listed rows are
  taken out, and the counted money must still match. When every PO line of the population was listed, the valued
  population is empty and the stage may have no source totals: that is allowed only when the listed rows explain
  it, and the markers still show what was counted. When a group does not reconcile, the version fails and the last
  good version stays live; the exception report names the listed rows (`jod.load.RunProblems`, one record per
  listed line keyed by the run; counts per company, table, field and reason in `jod.core.DataNotes`, both written
  by Committed, Open Commitment, PO Counts, Commitment Ageing, Lifecycle and Allocation).

An all-listed population (every PO line listed) publishes the measures whose empty result is explained: Committed,
Open Commitment, PO Counts (with its per-company coverage rows), Commitment Ageing (with its covered companies) and
Lifecycle (a checked version with no status rows). Allocation is the one exception: it splits only selected PO lines
over their EKKN account rows and does not read EKKN for listed lines, so an empty version could not show that the
source's account-row controls are covered. It refuses with "No PO lines to allocate", and the run records that
refusal. A pinned test keeps the refusal.

Used by Committed, Open Commitment, PO Counts, Commitment Ageing, Lifecycle and Allocation.

Memory (15 Dec 2026): items (EKPO) and history (EKBE, receipts and invoices only) are read in blocks of 2,000 PO numbers, and Allocation reads EKKN the same way with only the columns it uses, so a block of raw rows is in memory at a time plus the finished lines. The small tables (EKKO, T001, TCURF, TCURX) are read whole. Received and Invoice timing page the same way (blocks of 2,000 PO numbers, shared helper `srv/raw-blocks.ts`; each block's rows are inserted before the next is read, so the result is identical to a whole read, with a test at block size 1). Invoiced asks the database for invoice-receipt history only (EKBE VGABE '2') but is not paged, because its reversal and credit-memo rules look across rows. Paid is left whole on purpose for the same reason (cross-document clearing rules): wrong numbers are the worst failure, so it moves only with a reconciliation proof. Not proven on jod-dev until the first run. Excluded lines are stored per measure as counts by company and reason (`jod.core.DataNotes` for the exception report; `jod.core.LedgerNotes` keeps the legacy per-measure counts).

History: the ledger reads the load's EKBE rows, which the loader fetches by posting year (`GJAHR`). If more years are loaded later, the cohort's history will include events of those years too.
