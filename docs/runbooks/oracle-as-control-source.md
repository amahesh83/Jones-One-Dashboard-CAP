# The FY2025 oracle as the control-totals source for the first end-to-end test

Why: publishing needs expected totals that do not come from the loaded rows (`srv/publish.ts`). SAP's own totals
tables are the production source (decision 30, probe P9 still open). For the first test on `jod-dev` the independent
FY2025 oracle in HANA schema `JOD_TESTREF` (`docs/test-evidence/`, cross-checked to SAP in DB02) stands in for them.
A run that finds a difference does not publish; it says which groups differ (names, never amounts).

## What the run reads

Setting `jod.load` in `CDS_CONFIG` of `deploy/test.mtaext` (never in git with real values; this one holds only table
and column names, so the example below may be copied as is):

```json
{"jod":{"load":{"year":"2025","schema":"JOD_PILOT","measures":["invoiced"],"controls":{
  "invoiced":{"relation":"\"JOD_TESTREF\".\"EXP_INVOICED\"",
    "columns":{"company_code":"BUKRS","period":"PERIOD","basis":"BASIS","currency":"CCY","lines":"LINES","total":"AMOUNT"}}}}}}
```

Rows of one group are added (EXP_INVOICED has one row per origin PO and non-PO; the app's check is per company, month,
basis and currency). Only periods of the load's year are read. The runtime user needs SELECT on `JOD_TESTREF` as it has
on `JOD_PILOT` (grant by the owner; PR #128 runbook).

## What each measure needs

| Measure | Control sets (`jod.load.controls`) | Oracle table | Status |
|---|---|---|---|
| Invoiced | `invoiced` | `EXP_INVOICED` directly, columns as above | **Ready to try.** The oracle counts included lines only, as the app does. First run may still show differences; the message names the groups |
| Committed | `committed` (by month) and `committed_build` (per company, basis, currency: line count and total of all ledger lines) | `EXP_COMMITTED` has the by-month grain but also category and state; `committed_build` needs the unsigned net of every ledger line | **Needs a view.** Create `JOD_TESTREF.CTL_COMMITTED` limited to the app's default selection (category PO, states the app keeps) and a second view for the build totals from `TR_LINE_EXP`; check against the first run's message |
| Paid | `paid` and `paid_classes` | `EXP_PAID` (classes VENDOR_PAYMENT, DOWN_PAYMENT only) | **Cannot pass yet.** The app also checks `NON_CASH_21` and `UNCLASSIFIED`, which the oracle has not computed (`docs/test-evidence/coverage-and-gaps.md`). `paid` totals would be `lines` = all events, `total` = vendor payments only. Until the two classes exist the run stages Paid as failed and does not publish it |
| Received, DPC | needs PR #132 (real source label), then a control set each | `EXP_RECEIVED_EV`, `EXP_DPC` | Next PRs |
| Open Commitment, Ageing, PO Counts, Allocation, Lifecycle, Timing | no RAW-to-canonical mapping yet | | Next PRs |

## In the redeploy preflight

Section 3 of `jod-dev-redeploy-preflight.md` gets one more line: add the `jod.load` setting above to `CDS_CONFIG`
(merge it with `jod.admins`; it is one JSON object). Without it a run loads and builds but publishes nothing.

## What this test does and does not prove

The oracle was computed from the same `JOD_PILOT` copy that the loader reads. A run that passes against it proves that
the app's logic gives the oracle's figures. It does not prove that the copy matches SAP; that was checked separately in
DB02 (`docs/runbooks/fy2025-pilot-reconciliation.md`). Say so in the test record (preflight section 7).

## Before nightly runs

Every run keeps a full FY copy in RAW under a new `load_id`. Decision 30 keeps three nightly loads; a clean-up of older
loads (`discardLoad`) has to exist before runs are scheduled. Not part of this PR.
