# The FY2025 oracle as the control-totals source for the first end-to-end test

Why: publishing needs expected totals that do not come from the loaded rows (`srv/publish.ts`). SAP's own totals
tables are the production source (decision 30, probe P9 still open). For the first test on `jod-dev` the independent
FY2025 oracle in HANA schema `JOD_TESTREF` (`docs/test-evidence/`, cross-checked to SAP in DB02) stands in for them.
A run that finds a difference does not publish; it says which groups differ (names, never amounts).

## What the run reads

Setting `jod.load` in `CDS_CONFIG` of `deploy/test.mtaext` (never in git with real values; this one holds only table
and column names, so the table and column names below may be copied as is — but see the warning on its `measures`
list first):

> **Warning: do not copy `"measures":["invoiced","received"]` from the example below verbatim into the go-day
> `deploy/test.mtaext`.** That list is only an example of shape. Copied verbatim, it restricts every run and
> rebuild in that deployment to those two measures: the deployment list is a hard limit (a caller can narrow it,
> never widen it), and `srv/run-service.ts` (lines 51–53) rejects any other asked measure with "That measure is
> not enabled for runs in this deployment". Omit `measures` entirely to run every wired measure, or list every
> measure you intend to build. See the go-day verification checklist in `jod-dev-redeploy-preflight.md` §3.

```json
{"jod":{"load":{"year":"2025","schema":"JOD_PILOT","measures":["invoiced","received"],"controls":{
  "invoiced":{"relation":"\"JOD_TESTREF\".\"EXP_INVOICED\"",
    "columns":{"company_code":"BUKRS","period":"PERIOD","basis":"BASIS","currency":"CCY","lines":"LINES","total":"AMOUNT"}},
  "received":{"relation":"\"JOD_TESTREF\".\"EXP_RECEIVED_EV\"",
    "columns":{"company_code":"BUKRS","period":"PERIOD","basis":"BASIS","currency":"CCY","lines":"LINES","total":"AMOUNT"}}}}}}
```

The left names are the app's; the right names are a guess from the oracle's SQL and are **not verified** against the real tables: check
each with `SELECT * FROM "JOD_TESTREF"."<table>" LIMIT 1` (column names only; do not paste values) and adjust before the run.

Rows of one group are added (EXP_INVOICED has one row per origin PO and non-PO; the app's check is per company, month,
basis and currency). Only periods of the load's year are read. The runtime user needs SELECT on `JOD_TESTREF` as it has
on `JOD_PILOT` (grant by the owner; PR #128 runbook).

## What each measure needs

| Measure | Control sets (`jod.load.controls`) | Oracle table | Status |
|---|---|---|---|
| Invoiced | `invoiced` | `EXP_INVOICED` directly, columns as above | **Ready to try.** The oracle counts included lines only, as the app does. First run may still show differences; the message names the groups |
| Committed | `committed` (by month) and `committed_build` (per company, basis, currency: line count and total of all ledger lines) | `EXP_COMMITTED` has the by-month grain but also category and state; `committed_build` needs the unsigned net of every ledger line | **Needs a view.** Create `JOD_TESTREF.CTL_COMMITTED` limited to the app's default selection (category PO, states the app keeps). For `committed_build` map a `period` column as well: the run then reads only the load's year and adds the months. Foreign-currency POs are valued at the PO's own rate and deleted lines count only what was consumed (the PO ledger, `srv/po-ledger.ts`, from the oracle's rules in `docs/test-evidence/measure-inventory.md`). Committed builds only the POs dated in the load's year (the PO cohort, as the oracle's `TR_PO_LINE` does); the older POs the loader also brings in for receipts and invoices stay out of it. Deleted lines are counted in `lines` like the rest, at what was consumed (never at their net); a company, month and currency with only held, blocked or unreleased lines still needs a row with 0 lines (the view in `oracle-control-views.sql` does this; `test/run-now.test.js` proves both rules against the app) |
| Received | `received` (company, month, basis, currency: lines and total) | `EXP_RECEIVED_EV` | **Try it.** The oracle's own re-run did not reproduce `EXP_RECEIVED` earlier (327 of 864 groups differ in amount); the event-basis table `EXP_RECEIVED_EV` is the one to map. Differences are named by group |
| Paid | `paid` and `paid_classes` | `EXP_PAID` has two classes only. `docs/test-evidence/sql/66-paid-clearing.sql` adds the other two (`NON_CASH_21`, `UNCLASSIFIED`) and the views `CTL_PAID` and `CTL_PAID_CLASSES`; steps in `paid-oracle-classes.md`. `paid`: `lines` = every classified event of all four classes, `total` = vendor payments only. `paid_classes`: exact per class | **Needs the 66 SQL run first.** Until then the run stages Paid as failed (`Paid class count or signed amount controls differ`) and does not publish it. The classes are the app's own rules restated in SQL, so a pass proves the code, not the rules: Finance must still sign off the two classes |
| Open Commitment | `open_build` (per company, basis, currency: count and net of every PO line of the year; the same figures as `committed_build`), `open_progress` (the same groups: total received and total invoiced), `open` (open amount per company, basis, currency, lines counted, all months added; PO category, ACTIVE state, deleted lines count zero) | `EXP_OPEN_COMMITMENT` has company, month, category, state, basis and currency: a view that adds the months and keeps category PO and the selected states gives `open`; `open_progress` needs the received and invoiced totals of `TR_LINE_EXP` | **Needs three views.** The decision table is the app's own; the oracle is an independent re-statement of it |
| Commitment Ageing | the three Open Commitment sets (no new view) | `EXP_AGEING` is the oracle's own re-statement; the run checks that the buckets add up to the `open` totals | **Ready once Open Commitment is.** As-of date is 31 December of the load's year, buckets 30/60/90, look-back 730 days (`config/commitment-ageing.json`; the run keeps its own copy in `load/run-now.ts` and a test fails if they differ). If any line falls outside the look-back window the run is refused, because then the source's open totals cannot check it. The list of lines is complete and uncapped by design |
| PO counts | `po_counts` (per company: PO headers and PO lines of the selected population) and `open_build` (its DOCUMENT counts are the source's PO lines per company) | no `EXP_PO_COUNTS` row fits: headers must be counted once per company, not per month and state | **Needs one view** (`CTL_PO_COUNTS` in `oracle-control-views.sql`). Vendor counts are counted from the same lines and have **no independent figure** (the oracle did not reproduce `EXP_VENDOR_PO`: 4,035 against 4,059). The run does check them against the checked headers: per company, the vendor counts plus the POs that have only deleted lines must equal the PO header count, so a PO counted under two vendors or dropped fails the run (`vendorCountsDiffer`) |
| Down-payment chains | `dpc_counts` (per company: chain, document and segment rows) and `dpc_fi` (FI totals per company, currency, posting key, special G/L, debit/credit: columns `BUKRS, CURRENCY, POSTING_KEY, SP_GL_IND, SHKZG, AMT_DOCCUR_NET`; **required**, and every company named in `dpc_counts` needs at least one row (give a zero row for a company with nothing open): a run without it is refused, because it is the only outside check on the amounts. Map a `period` column on it, or build the view for the load year only; the run reads the whole relation otherwise) | `EXP_DPC` has chain amounts only, not these two | **Needs two views.** Counts must be what the loader keeps: TDPC20 documents posted in the year, and the TDPC21 and TDPC01 rows of those chains (not every row of the source). The run uses the whole year as both the period and the running total (1 January to 31 December); a month window is a later setting. The check on the amounts is the FI reconciliation, not an oracle figure. For a real load a **mismatch** between a chain group and the FI totals blocks the publish and names the company and currency; a synthetic load only shows it |
| People | `people_orders` (per company and currency: every standard-PO header of the year and the value of its lines) | the source's own `EKKO` and `EKPO`, not `TR_LINE_EXP`: People counts every order created, also one with no eligible line | **Needs one small table** (`CTL_PEOPLE_ORDERS` in `oracle-control-views.sql`: grouped counts and totals, so it outlives the source copy; orders with a blank company code are left out, 1 in the FY2025 copy) and this entry in `jod.load.controls`: `"people_orders": {"relation": "\"JOD_TESTREF\".\"CTL_PEOPLE_ORDERS\"", "columns": {"company_code": "BUKRS", "period": "PERIOD", "currency": "CURRENCY", "po_headers": "H", "total": "AMOUNT"}}`. Without it People is not built (`No order headers from the source for People`) and the live version stays |
| Allocation | `committed` (the same set as Committed: the selected lines and their signed total per company, basis and currency, months added) and `allocation_accounts` (per company: EKKN account rows of the selected lines, and how many of those lines have any) | `EXP_ALLOCATION` has account lines per company, currency and distribution, but also counts per distribution and only the document basis; `TR_ALLOC` is the per-account table | **Needs one view** (`CTL_ALLOC` in `oracle-control-views.sql`; the `committed` view is the Committed one). What is checked outside: the lines and amounts being split, and the account rows and assigned lines. The split of each line is the app's own rule (weights as in the oracle: one account takes all, else percentages adding to 100, else quantities, else values; half-even rounding, remainder to the largest share). **Open risks:** account assignment of types other than cost centre or WBS (asset, order) is not loaded, and the run is refused for such a line (a WBS of all zeros counts as not set, a blank one too; the numeric form is recalled, not yet seen on QAS); an account line with no positive weight refuses the run. Both show up on the first run |
| Timing | `timing_invoices` (per company: invoice receipts posted in the year, and how many belong to a PO item with several goods receipts) | `EXP_TIMING_EV` (event basis): `INVOICE_ROWS` and `AMBIGUOUS` per company and month | **Ready, no view needed.** Map `company_code=BUKRS, period=PERIOD, invoices=INVOICE_ROWS, ambiguous=AMBIGUOUS`; the run reads the year's months and adds them. A company the oracle has no row for must have no invoices in the load. What is checked outside is the invoice population and the ambiguous ones; the lag figures (median, negative lags) are the app's own, because the oracle's medians per month cannot be added into a company median. Known gap: the goods receipt of an older PO posted before the load's year is not loaded, so that invoice shows as unknown (the oracle has the same gap, see `coverage-and-gaps.md`) |
| Fiscal periods | `invoiced` (the same monthly set as Invoiced; no new view) | the Invoiced mapping above | **Ready once Invoiced is.** For a company whose fiscal year variant is a calendar-month one (K4 by default; the list is `CALENDAR_VARIANTS` in `srv/core-fiscal.ts`) a fiscal period is a calendar month, so the source's monthly Invoiced totals check every period total. Any other variant, or none, refuses the run naming the company and the variant. The first real run therefore shows which variants the FY2025 companies use; a new variant needs its period table (T009/T009B, not loaded). `PERIV` is now part of the T001 load. Special periods 13 to 16 stay empty because the posting period of a document is not loaded |
| Lifecycle (PO-line half) | `open_build` and `open_progress` (the Open Commitment sets) and `lifecycle_statuses` (per company, category, dimension DELIVERY or INVOICE, status, document currency: lines and signed net) | `EXP_LIFECYCLE` has these groups but also splits by `ITEM_STATE` | **Needs one view** (`CTL_LIFECYCLE` in `oracle-control-views.sql`: category PO, states ACTIVE and DELETED, states added together). Statuses are checked outside group by group, so a wrong status rule shows up as the named group. The **payment half is not built**: it needs an invoice ledger and a payment ledger from FI (payment-to-invoice link, complete companies, its own controls), so the payment statuses and down-payment counts stay empty and that part of the Lifecycle screen shows no data |

## Single-year history scope (owner decision, 17 Dec 2026)

Decision: "history limited to a single year, same year scope only for all — this is testing; production loads
full data". The reference relations are year-scoped to match the loader: the app loads EKBE by
`GJAHR` = load year (`load/plan.ts:63`, applied to EKBE at `load/plan.ts:187`), so `20-po-hist.sql`
(`TR_PO_HIST`) and the `TR_PO_HIST_EV` read in `62-event-basis.sql` now carry `AND h.GJAHR = '<YEAR>'`
(`<YEAR>` = load/event year, replaced by hand like `<REF>`/`<SRC>`/`<CLIENT>`). Without it the reference
sees later-year invoice/receipt history the app never loads and wrongly excludes lines for history currency
(the `BAD` rollup in `30-ledger.sql` / `TR_LEDGER_EV` in `62-event-basis.sql`). Production's full-history
load is not affected; this scopes only the test reference. Other EKBE reads were checked and deliberately
not scoped: `10-po-line.sql` already filters the cohort by `BEDAT` to the load year (`20250101`–`20251231`
hardcoded there); `60-invoiced-nonpo.sql`
(`TR_INV`) treats each EKBE row as its own invoiced line with no history-currency rollup, and the run reads
only the load year's periods, so extra years cannot exclude an in-year line there;
`received-pre-exclusion-control.sql` Q3 deliberately classifies EKBE rows against `:load_year` (window
orphans inside/outside the year), which a `<YEAR>` predicate would destroy. `50-expected-po-side.sql` and
the `apply/EXP_RECEIVED_EV_PRE.sql` view read `TR_PO_HIST(_EV)`/`TR_LEDGER_EV`, so they pick the scope up
on rebuild with no text change.

**Owner-run step needed:** re-run the oracle SQL in an owner-authorized session after this change (agents do
not run SQL), in this order, substituting `<YEAR>`:

1. `20-po-hist.sql` → `TR_PO_HIST`
2. `30-ledger.sql` → `TR_LEDGER`; `40-line-exp.sql` → `TR_LINE_EXP`
3. `50-expected-po-side.sql` → `EXP_COMMITTED`, `EXP_OPEN_COMMITMENT`, `EXP_PO_COUNTS`, `EXP_AGEING`,
   `EXP_RECEIVED`, `EXP_VENDOR_PO`, `EXP_LIFECYCLE`, `EXP_TIMING`, `EXP_PEOPLE`, `EXP_PR_COUNTS`
4. `80-allocation-fiscal-payables.sql` → `TR_ALLOC`, `EXP_ALLOCATION`, `EXP_FISCAL`, `EXP_DESCRIPTIONS`,
   `EXP_PAYABLES_AGEING` (built on `TR_LINE_EXP`)
5. `62-event-basis.sql` → `TR_PO_HIST_EV`, `TR_LEDGER_EV`, `EXP_RECEIVED_EV`, `EXP_TIMING_EV`
   (`TR_PO_LINE_EV` is rebuilt by the same file but its text is unchanged), then re-apply
   `apply/EXP_RECEIVED_EV_PRE.sql` if that view is in use
6. Recreate/refresh the `CTL_*` views in `oracle-control-views.sql` (`CTL_NET`, `CTL_PROGRESS`, `CTL_OPEN`,
   `CTL_COMMITTED`, `CTL_PO_COUNTS`, `CTL_ALLOC`, `CTL_LIFECYCLE`) over the rebuilt `TR_LINE_EXP`/`TR_ALLOC`/
   `EXP_LIFECYCLE`

**`EXP_LIFECYCLE` is a materialized table, not a view over `TR_LINE_EXP`** (`50-expected-po-side.sql`, from
`TR_LINE_EXP`, which is `TR_LEDGER` over `TR_PO_HIST`). Rebuilding `TR_PO_HIST`/`TR_LEDGER`/`TR_LINE_EXP`
(steps 1–2) does not refresh it, and recreating `CTL_LIFECYCLE` over the old table still reads stale rows:
single-year scope changed both the `BAD` history-currency exclusion and every line's `REC_DOC`/`INV_DOC`
progress, so status groups flip (e.g. to `NOT_DELIVERED`) and lines the app now includes are missing. The
17 Dec morning report (#58, 7797916244) records the `TR_*` rebuild and `CTL_NET`/`CTL_PROGRESS`/`CTL_OPEN`/
`CTL_COMMITTED`/`CTL_PO_COUNTS` recreated, with Q6 passing all 17 companies, but no `EXP_LIFECYCLE` rebuild
and no `CTL_LIFECYCLE` recreation — consistent with Lifecycle alone failing first at
`AE01 PO DELIVERY NOT_DE…` (AE01 was a pre-rebuild Q6 mismatch company with app-only lines). Owner-run fix:
re-run the `EXP_LIFECYCLE` statement (step 3) against the rebuilt `TR_LINE_EXP`, recreate `CTL_LIFECYCLE`
(step 6), then rebuild Lifecycle alone. No app rule change is indicated: the app decision tables
(`srv/measures/lifecycle.ts`) and the `EXP_LIFECYCLE` CASE rules agree group for group, including a deleted
line carrying its signed net (not its consumed value) under `CANCELLED`.

**Backup/rollback:** the previous definitions are recoverable from git (the SQL files are versioned). In
HANA, before rebuilding, keep the old tables under `<NAME>_BAK_<date>` — for each table `<NAME>` to be
rebuilt, run in the owner session (shown for `TR_PO_HIST`; repeat with each name):

```sql
CREATE TABLE <REF>.TR_PO_HIST_BAK_20261217 AS SELECT * FROM <REF>.TR_PO_HIST;
```

Rollback is dropping the rebuilt relation and renaming the backup back (owner session only); do not drop a
`_BAK_` table until the rebuilt controls have been compared.

## What would let Paid publish (a HANA step for later)

Paid is built and staged on every run but cannot publish against the oracle today, because the app checks four entry classes and the
oracle computes two. Written from reading `srv/measures/paid.ts`, `srv/core-paid.ts` and `srv/paid-publish.ts`; not yet tried on HANA.

| Step | What |
|---|---|
| 1 | Extend `docs/test-evidence/sql/65-paid.sql` (or add a sibling file) so the oracle computes all four classes the app's `classify` gives: `VENDOR_PAYMENT` and `DOWN_PAYMENT` (done), `NON_CASH_21` (posting key 21; signed plus for debit, minus for credit) and `UNCLASSIFIED` (the other lines of a clearing: items cleared by a document, leaving out the clearing document's own line, special G/L items and, for a payment-type clearing, lines in another currency or not credit memos) |
| 2 | Keep the app's event rules: a reversed payment counts twice (on posting and on the reversal date); an open payment on account with neither clearing nor invoice reference does not count; the event month is the calendar month of the event date |
| 3 | Create `CTL_PAID_CLASSES` (company, month, basis, currency, `entry_class`, `lines`, signed `total`) over all four classes, and `CTL_PAID` (company, month, basis, currency, `lines` = every classified event, `total` = `VENDOR_PAYMENT` only). The two must have exactly the same company, month, basis and currency groups |
| 4 | Map `paid` and `paid_classes` to them. The class check is exact: the number of groups and, for each, the line count and signed total must match, or the run keeps Paid off with `Paid class count or signed amount controls differ` |

Until then the run reports Paid as `not-published` or `build-failed`; the other measures are not affected.

## In the redeploy preflight

Section 3 of `jod-dev-redeploy-preflight.md` gets one more line: add the `jod.load` setting above to `CDS_CONFIG`
(merge it with `jod.admins`; it is one JSON object). Without it a run loads and builds but publishes nothing.

## The control views

`oracle-control-views.sql` (same folder) holds the views for Committed and Open Commitment (`CTL_NET`, `CTL_PROGRESS`,
`CTL_OPEN`, `CTL_COMMITTED`). **They must leave out the lines the PO ledger leaves out** (unknown category, negative net,
no PO rate, history in another currency), as the oracle does: they are built on `TR_LINE_EXP`, which already excludes them.
A view built straight on the source tables would count those lines too, and the first net check would fail. The app stores
the lines it left out in `jod.core.LedgerNotes` (company, reason, count) so the two lists can be compared. The SQL is **not run**
yet; run it on its own, check one group by hand and then point the run at it.

## What this test does and does not prove

The oracle was computed from the same `JOD_PILOT` copy that the loader reads. A run that passes against it proves that
the app's logic gives the oracle's figures. It does not prove that the copy matches SAP; that was checked separately in
DB02 (`docs/runbooks/fy2025-pilot-reconciliation.md`). Say so in the test record (preflight section 7).

## Before nightly runs

Every run keeps a full FY copy in RAW under a new `load_id`. Decision 30 keeps three nightly loads; a clean-up of older
loads (`discardLoad`) has to exist before runs are scheduled. Not part of this PR.
