# Currency contract: existing support and additive Group EUR proposal

**Superseded for Group EUR by decisions 37 and 38 (2026-12-24)** and `docs/measures/group-currency.md`: where this page
says that Group EUR stays off, or proposes its rates, those two now apply. The description of what exists in document
and company currency still holds until each report is changed.

Slice: `opencode/v2-currency-contract`, from `origin/main` at `01e6fe5`.
Documentation and analysis only: no code, service, deployment or SAP change is included.

This page:

1. publishes what the existing CAP endpoints, entities and fields actually support per money
   measure and currency basis, **before** any coverage is promised;
2. names every place where a company's local EUR could be mistaken for a Group EUR figure today,
   and states the UI rule that prevents it;
3. proposes an **additive** CAP contract for metric values, including Group EUR, and the
   rate-selection questions and acceptance tests that must be settled first;
4. states what was not verified in this slice.

No SAP/BTP/HANA system was contacted. No credentials, business values, document ids or vendor
keys are used here.

## 1. Existing endpoint, entity and field support per money measure

Definitions used in the table:

- **Document currency** = the source document's currency (`basis = DOCUMENT`).
- **Company-local** = the company code's own local currency (`basis = LOCAL`, `T001-WAERS`).
  It is **not** a reporting currency and **not** Group EUR.
- **Group EUR** = one EUR-converted group view across companies and currency bases.
  Today it does not exist: `currencyPolicy().eur_view_on` is `false`
  (`srv/admin-information.ts:41-50`, tested in `test/admin-information.test.js:95-96`), and
  decision 10 keeps document and local currency only until reporting-rate evidence exists
  (`docs/decisions.md:17`).
- `file:line` references are to this worktree at the base commit above.

| Measure | Service entity / function | Company-local field(s) | Document-currency field(s) | Group EUR support | Exact date field(s) | Evidence |
|---|---|---|---|---|---|---|
| Invoiced | `InvoicedService.Lines`; `summary()`; `supplierSpend()`; `exportLines()` | `net_local`, `currency_local`; `Total.basis='LOCAL'` + `currency` + `total` | `net_document`, `currency_document`; `Total.basis='DOCUMENT'` | **No** | `posting_date` (source `BUDAT`), inclusive; summary coverage is `min/max(posting_date)` | `srv/invoiced-service.cds:8-56`, `srv/invoiced-service.cds:65-71`; `db/core.cds:10-16`; `db/mart.cds:50-66`; `srv/summary.ts:48-56`; `srv/core-invoiced.ts:103`; `docs/measures/invoiced.md:9-11,28` |
| Paid | `PaidService.Lines`; `summary()`; `exportLines()` | `basis='LOCAL'` + `currency` + `amount` | `basis='DOCUMENT'` + `currency` + `amount` | **No** | `month` (`YYYY-MM`) = rule-defined event month from event date: payment posting date for down payments/explicit partial payments, clearing date for ordinary cleared payments (fallback payment posting date), reversal date for reversals. Summary takes dates but compares `YYYY-MM` months | `srv/paid-service.cds:6-42`; `srv/paid-service.ts:16-32`; `db/core-paid.cds:3-14`; `db/mart-paid.cds:7-20`; `srv/core-paid.ts:240-242`; `docs/measures/paid.md:7,18,33,41` |
| Committed | `CommittedService.Lines`; `summary()`; `exportLines()` | `amount_local`, `currency_local`; `Total.basis='LOCAL'` | `amount_document`, `currency_document`; `Total.basis='DOCUMENT'` | **No** | `document_date` = PO header date `EKKO-BEDAT`, inclusive | `srv/committed-service.cds:6-46`; `srv/committed-service.ts:21-28`; `db/core-committed.cds:9-13`; `db/mart-committed.cds:8-24`; `srv/core-committed.ts:83-85`; `docs/measures/committed.md:18,28` |
| Open commitment | `OpenCommitmentService.Groups`; `summary(companies)`; `exportGroups()` | `basis='LOCAL'` + `currency` + `open_commitment` | `basis='DOCUMENT'` + `currency` + `open_commitment` | **No** | No date dimension: `covered_from`/`covered_to` are always null; no `business_date`/as-of field is exposed | `srv/open-commitment-service.cds:6-46`; `srv/open-commitment-service.ts:12-35`; `db/core-open-commitment.cds:3-10`; `db/mart-open-commitment.cds:8-20`; `docs/measures/open-commitment.md:7,19` |
| Commitment ageing | `CommitmentAgeingService.Coverage`, `Groups`, `Lines`; `exportCoverage/Groups/Lines()` | Groups: `basis='LOCAL'` + `currency` + `open_commitment`; Lines: `open_local`, `currency_local` | Groups: `basis='DOCUMENT'`; Lines: `open_document`, `currency_document` | **No** | `business_date` (configured workspace as-of date) for ageing; `document_date` (PO date) is the age start; `age_days` is UTC calendar days | `srv/commitment-ageing-service.cds:6-62`; `db/core-commitment-ageing.cds:6,17-38`; `db/mart-commitment-ageing.cds:8-63`; `docs/measures/commitment-ageing.md:7,17-19,27` |
| Received | `ReceivedService.Events`; `exportEvents()` | `amount_local`, `currency_local` | `amount_document`, `currency_document` | **No** (its local leg is already converted using the PO's own rate/TCURF on the PO date, which is **not** the Group EUR rate policy) | `posting_date` (goods receipt posting date) | `srv/received-service.cds:6-27`; `db/core-received.cds:3-16`; `db/mart-received.cds:8-27`; `srv/core-received.ts:244-254`; `docs/measures/received.md:7,16` |
| Down payment chains (DPC) | `DpcService.Coverage`, `Groups`, `Chains`; `exportCoverage/Groups/Chains()` | **None** — document currency only (`basis: 'DOCUMENT'` in the calculation; no local fields in MART/CORE) | `currency` + seven signed measures (`certified_period`, `awaiting_release`, `released`, `payable`, `retention_held`, `paid`, `still_to_pay`) and separate `certified_running_total`; FI controls in same document currency | **No (not applicable in current policy)** | No row-level date in `Groups`/`Chains`; source documents use posting date `TDPC20-PSTNG_DATE`; coverage exposes `period_from`, `period_through`, `running_from`, `running_through` | `srv/dpc-service.cds:6-93`; `db/core-dpc.cds:3-62`; `db/mart-dpc.cds:5-89`; `srv/measures/downPaymentChains.ts:99,104,286,323`; `docs/measures/down-payment-chains.md:7,19,27,34` |
| Lifecycle | `LifecycleService.Statuses`, `DownPayments`; `exportStatuses/exportDownPayments()` | **None published** — `StatusGroups` carries document currency only. The payment input computes LOCAL only for control reconciliation | `document_net` + `currency` (delivery/invoice/payment status groups) | **No (not applicable in current policy)** | No date column in `StatusGroups`/`DownPayments`; ranges select invoice documents by earliest original invoice-line posting date and down payments by payment date (settlements/reversals of in-range invoices count regardless of date) | `srv/lifecycle-service.cds:6-41`; `db/core-lifecycle.cds:3-17`; `db/mart-lifecycle.cds:8-35`; `srv/measures/lifecycle.ts:63,217-219`; `docs/measures/lifecycle.md:7,37` |
| People | `PeopleService.Coverage`, `Groups` (no export function) | **None** — amounts use document currency `currency_code`; note `basis` here means `exact`/`floor` class basis, not DOCUMENT/LOCAL | `currency_code`, `amount_text` | **No (not applicable in current policy)** | `created_on` (inclusive period); coverage exposes `date_from`, `date_to` | `srv/people-service.cds:6-9`; `db/core-people.cds:4-21`; `db/mart-people.cds:7-37`; `srv/core-people.ts:26,71`; `docs/measures/people.md:7-8,19-20,42` |
| Incomplete invoice origin | `IncompleteOriginService.Coverage`, `Groups` (no export function) | `basis='LOCAL'` + `currency`; `po_total`, `non_po_total`, `total_text` (and coverage `source_total_text`) | `basis='DOCUMENT'` same fields | **No** | None in service; date-bounded snapshots are refused; values inherit the Invoiced posting-date grouping snapshot | `srv/incomplete-origin-service.cds:6-9`; `db/core-incomplete-origin.cds:4-39`; `db/mart-incomplete-origin.cds:7-54`; `srv/core-incomplete-origin.ts:34`; `docs/measures/incomplete-origin.md:7,28,32` |
| Supplier classes | `InvoicedService.supplierSpend()` (no separate service/entity or export) | `SupplierGroup.basis='LOCAL'` + `currency` + `invoiced` + `buckets[].amount` | `basis='DOCUMENT'` same fields | **No** | Inherits Invoiced rows; `date_from`/`date_to` filter on `posting_date` | `srv/invoiced-service.cds:28-51`; `srv/invoiced-service.ts:10-40`; `docs/measures/supplier-classes.md:7-8,24-27,43-44` |
| Fiscal periods | `FiscalPeriodService.Periods`; `compare()`; `exportPeriods()` | `basis='LOCAL'` + `currency` + `total`; `compare()` requires explicit basis | `basis='DOCUMENT'` same fields | **No** | `fiscal_year` + `fiscal_period` (mapped from posting date through the company fiscal calendar; calendar boundaries in `FiscalPeriodCalendar.start_date/end_date`; special periods 13-16 keyed only) | `srv/fiscal-service.cds:6-42`; `srv/fiscal-service.ts:25-30,68,87-90`; `db/core-fiscal.cds:3-22`; `db/mart-fiscal.cds:7-19`; `srv/core-fiscal.ts:40-49`; `docs/measures/fiscal-periods.md:7,21-23,34` |
| Allocation (planned) | `AllocationService.Coverage`, `Groups`, `Lines`; `summary(companies)`; `exportCoverage/Groups/Lines()` | `basis='LOCAL'` + `currency`; `source_total`, `allocated_total`; `amount` per share | `basis='DOCUMENT'` same fields | **No** | No date field in allocation views; shares come from planned PO-line amounts | `srv/allocation-service.cds`; `srv/allocation-service.ts`; `db/core-allocation.cds:3-41`; `db/mart-allocation.cds:7-71`; `srv/allocation-publish.ts`; `srv/measures/allocation.ts`; `docs/measures/allocation.md:7,15-38` |
| Payables ageing (supplier invoice ageing) | **No OData service today** — MART views `mart.PayablesAgeGroups/PayablesAgeCoverage` only; publish via `srv/payables-ageing-publish.ts` | `basis='LOCAL'` + `currency` + `total_text` (coverage per company/basis/currency) | `basis='DOCUMENT'` same fields | **No** | `as_of` (as-of date) and `age_basis` (required setting, only `posting_date` supported now; invoice posting date); no due-date basis | `db/core-payables-ageing.cds:4-22`; `db/mart-payables-ageing.cds:7-30`; `srv/payables-ageing-publish.ts`; `srv/measures/payablesAgeing.ts:3,59-85`; `docs/measures/payables-ageing.md:14-16,48-51` |

Not money measures, for completeness: PO counts carry counts, and vendor counts carry currency but
no amount (`srv/po-counts-service.cds:6-42`); invoice timing carries days and counts
(`srv/timing-service.cds:6-44`); descriptions carry text only.

### Coverage counts today

- Money measures listed: **14**.
- Group EUR support today: **0 yes**, **14 no** — 11 have a company-local basis exposed but no
  conversion; 3 are document-currency only with no approved Group EUR policy (DPC, lifecycle,
  people).
- Company-local basis exposed: **11** (all except DPC, lifecycle, people).
- Document currency exposed: **14** (all).
- Served by an OData service/function today: **13**; published to MART only, no service:
  **1** (payables ageing).
- Measures with any `LOCAL`/`DOCUMENT` exchange-rate conversion today: **0** for Group EUR.
  Received's LOCAL leg is an intra-measure conversion from PO currency to company currency using
  the PO's own rate (`docs/measures/received.md:7,16`), not reporting-currency conversion.

## 2. Where local EUR could be mistaken for Group EUR today, and the UI rule

### Places at risk today

1. **Information / currency policy.** `CURRENCY_POLICY.eur_view_on` is `false`
   (`srv/admin-information.ts:41-50`), exposed by `information/currencyPolicy()`
   (`srv/admin-information-service.cds:19-22,60`). The page prints "EUR view: Off"
   (`app/dashboard/pages/information/index.jsx:143`). Missing/errored policy must not read as
   "on".
2. **Home KPI cards, single-company scope.** A single company whose local currency is EUR shows
   `Company currency · EUR · <date basis>` (`app/dashboard/home.jsx:274-282`). That is the
   company's local EUR, not a group figure. Multi-company and All scopes already show the exact
   text `Group EUR not available for this selection` (`app/dashboard/home.jsx:294-296`; covered
   by `e2e/home.spec.js:443-462`, including a fixture with two LOCAL EUR companies that are
   never pooled or relabelled).
3. **Home "Invoiced by company" panel.** The currency chips include `EUR`, and selecting `EUR`
   shows both DOCUMENT-EUR and LOCAL-EUR bars per company (`app/dashboard/home.jsx:700-749`).
   The chip is only a currency filter; it is not a Group EUR view.
4. **Invoiced by company report.** Combos are `basis × currency` per company; when EUR appears
   it shows the note "EUR group view: Coming later. There is no group total in EUR or any other
   currency" (`app/dashboard/pages/invoiced-by-company/index.jsx:186,192-197,233-260`).
5. **Invoiced report and supplier classes.** Rows and charts label `Local × EUR` with company
   code (`app/dashboard/pages/invoiced/index.jsx:28,38,217-259,325`; supplier-classes badge shows
   currency and basis at `app/dashboard/pages/supplier-classes/index.jsx:323`). A LOCAL EUR row
   for one euro-zone company could be read as "EUR group" if the basis or company is dropped.
6. **Other report pages and exported rows** (Paid, Committed, Received, Open commitment,
   Commitment ageing, Fiscal trend, DPC): each carries company code + basis/currency, and a
   `Local currency` column can be `EUR` for a euro-zone company
   (`app/dashboard/pages/committed/index.jsx:81`,
   `app/dashboard/pages/received/index.jsx:88-94,168`).
   Fiscal trend groups by `company_code|basis|currency|origin`
   (`app/dashboard/pages/fiscal-trend/index.jsx:65-103`).
7. **Summary functions.** `invoiced/summary`, `paid/summary`, `committed/summary` and
   `open-commitment/summary` return one `Total` per `company_code × basis × currency` (and
   origin/class where present). Several LOCAL-EUR company rows in one response are **not** a
   Group EUR total; a client that filters `currency === 'EUR' && basis === 'LOCAL'` and sums
   them would manufacture one.
8. **Fiscal period `compare()`** takes an explicit basis (`srv/fiscal-service.ts:30,68`) and
   returns comparisons per company, currency, basis and origin. LOCAL EUR series across
   companies must not be merged into a Group EUR series.
9. **Information worked examples** show `basis` `LOCAL` as "the company's currency"
   (`srv/admin-information-service.cds:36`), not a reporting currency.
10. **Upcoming entry** "EUR group view" is a Coming later item
    (`app/dashboard/upcoming.jsx:35`); it is not available functionality.

### Exact UI rule

- **`Group EUR` is a reserved label.** Only a server-returned value with `basis = GROUP_EUR` may
  be labelled `Group EUR` (or `EUR group total`). Today there is no such server value; every
  Group EUR slot shows **`Group EUR not available for this selection`** (exact text) when
  `eur_view_on !== true` or the selection is multi-company / All.
- **Single-company switch.** A local-currency figure may headline a card only when exactly one
  company is selected; it must keep the label `Company currency · <CCY>` (or `Local basis ·
  <CCY>` with the company code), never `Group EUR`. This is the existing single-company rule
  (`app/dashboard/home.jsx:221-241,274-297`).
- **Never relabel.** A `LOCAL` row or `Local currency` column stays labelled `Local` /
  `Company currency` with company code; a `DOCUMENT` row stays `Document`. No screen or export
  may rename either to `Group EUR`, `EUR group`, `Group total` or `EUR total`.
- **No browser pooling.** A EUR currency chip/filter is not a group view. Never sum rows across
  companies, bases or currencies in the browser (README rule 7, `README.md:75`; redesign rules
  `docs/screens/ui-revamp-v2.md:43-45,95,316`). Only a server `GROUP_EUR` metric for the exact
  selected scope and filters may be displayed as a group figure.
- **Honest states.** If the requested group figure is unavailable, show the exact unavailable
  text and the reason; never show `0`, a blank, or a local EUR figure in its place.

## 3. Proposed additive CAP contract (no breaking changes)

### 3.1 Additivity rules

- Nothing existing changes: current entities, functions, `basis` values `DOCUMENT`/`LOCAL`,
  summary shapes, export columns and `currencyPolicy()` stay as they are. No required field is
  added to an existing type.
- New read-only OData service, proposed path `metric-values`, with new types listed below. It
  can be implemented per measure or as a cross-measure projection; the contract shape is the
  same either way.
- Access is `DASH_Viewer`, company scope is enforced server-side (same as `srv/scope.ts`), each
  read is recorded with `recordQuery`, and version pinning behaves like today: a stale
  `expected_version` is `409 VersionChanged`.
- **Today's honest value:** while `eur_view_on = false`, a request for `GROUP_EUR` returns a row
  with `value_status = 'UNAVAILABLE'`, `value = null`, `coverage = 'NONE'`,
  `reasons = ['EUR_VIEW_OFF']` (plus `'POLICY_NOT_APPROVED'` for measures outside policy).
  Asking for a `basis` outside the enum is `400`. No fallback value is ever returned.

### 3.2 Proposed types

```cds
type MetricQuery {
  metric_id        : String(64);
  basis            : String(12);   // GROUP_EUR | COMPANY_LOCAL | DOCUMENT
  companies        : String;       // same comma-list contract as existing services; grants applied
  date_from        : Date;
  date_to          : Date;
  as_of            : Date;
  fiscal_year      : String(4);
  fiscal_period    : Integer;
  grain            : String(12);   // NONE | MONTH | QUARTER | FISCAL_PERIOD | YEAR | AS_OF
  filters          : String;       // canonical JSON text of report filters (see below)
  expected_version : String;       // "<measure>:<version>" per pinned measure, repeatable
}

type RateEvidence {
  policy_id           : String(40);   // e.g. 'group-eur-v1'
  policy_revision     : String(64);   // immutable hash/revision of approved policy + config
  rate_type           : String(16);   // approved label per metric (e.g. 'M' or 'P/EURX', unverified)
  date_basis          : String(24);   // posting_date | event_date | po_document_date | as_of_month_end | as_of
  rate_date           : Date;
  rate_value          : String(64);   // exact decimal string
  rate_direction      : String(8);    // direct | indirect (only after evidence)
  factor_from         : String(32);
  factor_to           : String(32);
  rate_source_table   : String(20);   // only verified table names after evidence
  rate_source_revision: String(64);   // rate extract/load id or revision
  rate_source_as_of   : Timestamp;
  rounding            : String(12);   // HALF_UP
  rounding_decimals   : Integer;      // 2 for EUR
  tolerance_per_group : String(16);   // '0.01' maximum per group
}

type MetricValue {
  metric_id          : String(64);
  measure            : String(32);
  basis              : String(12);    // GROUP_EUR | COMPANY_LOCAL | DOCUMENT
  company_code       : String(4);     // COMPANY_LOCAL: the one company on this row; GROUP_EUR: null
  currency           : String(3);     // ISO 4217; always 'EUR' when basis = GROUP_EUR
  value              : String(128);   // signed exact decimal string; null when not available
  value_status       : String(12);    // VALUE | UNAVAILABLE
  coverage           : String(12);    // COMPLETE | PARTIAL | NONE
  reasons            : many String;   // reason codes (never amounts or keys)
  rows_total         : Integer;
  rows_converted     : Integer;
  rows_missing_rate  : Integer;
  rows_invalid_rate  : Integer;
  rows_missing_date  : Integer;
  rows_missing_policy: Integer;
  companies          : many String;   // exact applied company codes
  filters            : String;        // canonical JSON of applied report filters, echoed exactly
  fiscal_year        : String(4);
  fiscal_period      : Integer;
  period_from        : Date;
  period_to          : Date;
  as_of              : Date;
  as_of_time_zone    : String(64);
  grain              : String(12);
  grain_key          : String(16);    // e.g. '2025', '2025-03', '2025-Q1', '2025-P03'
  bucket_start       : Date;
  bucket_end         : Date;
  measure_version    : Integer;       // published snapshot version
  load_id            : String(36);
  data_as_of         : Timestamp;     // load timestamp behind the version
  published_at       : Timestamp;     // when that version went live
  contract_version   : String(16);    // 'currency-contract-v1'
  rate_evidence      : RateEvidence;  // present/complete for GROUP_EUR; null otherwise
}

type MetricValueLine {               // optional drill-through; bounded, same scoping
  metric_id          : String(64);
  basis              : String(12);
  currency           : String(3);
  company_code       : String(4);
  document_key       : String(40);
  line_key           : String(60);
  source_amount      : String(128);   // exact signed decimal string
  source_currency    : String(3);
  rate_date          : Date;
  rate_value         : String(64);
  rate_direction     : String(8);
  factor_from        : String(32);
  factor_to          : String(32);
  rate_source_revision: String(64);
  converted_amount   : String(32);    // exact signed decimal, 2 places for GROUP_EUR
}
```

Field rules:

- **Metric ID and metric coverage.** Stable `<measure>.<submetric>` ids, for example:
  `invoiced.total`, `invoiced.supplier_spend`, `paid.vendor_payment`, `paid.down_payment`,
  `paid.non_cash_21`, `paid.unclassified`, `committed.total`, `open_commitment.total`,
  `commitment_ageing.open`, `received.total`, `dpc.certified_period`,
  `dpc.certified_running_total`, `dpc.awaiting_release`, `dpc.released`, `dpc.payable`,
  `dpc.retention_held`, `dpc.paid`, `dpc.still_to_pay`, `lifecycle.delivery_net`,
  `lifecycle.invoice_net`, `lifecycle.payment_net`, `people.document_amount`,
  `incomplete_origin.po_total`, `incomplete_origin.non_po_total`,
  `supplier_class.invoiced`, `supplier_class.bucket`, `fiscal_period.total`,
  `allocation.source_total`, `allocation.allocated_total`, `payables_ageing.total`.
  `supplier_class.bucket` and `allocation.*` require their filter/key fields in `filters`.
- **Basis enum.** Exactly `GROUP_EUR`, `COMPANY_LOCAL`, `DOCUMENT`. `GROUP_EUR` implies
  `currency = 'EUR'`; `COMPANY_LOCAL` is per company and never pooled across companies;
  `DOCUMENT` is per document currency and never pooled across currencies.
- **Exact signed decimal string.** No number type, no exponent, no thousand separators, no
  leading plus; `^-?[0-9]+(\.[0-9]+)?$`; for `GROUP_EUR`, exactly two fractional digits
  (`^-?[0-9]+\.[0-9]{2}$`). Zero is an observed value; missing/withheld is `null`, never `"0"`.
- **Scope and filters.** Response echoes the exact applied company list, date/period/as-of,
  fiscal year/period, grain and canonical `filters` JSON (per measure: origin, category, state,
  entry class, supplier class, aging bucket, group kind/dimension/status, age basis, etc.).
  The server applies them; the client never filters to scope.
- **Time grain.** `NONE | MONTH | QUARTER | FISCAL_PERIOD | YEAR | AS_OF`. When a grain is
  used, each row carries `grain_key`, `bucket_start`, `bucket_end`; as-of measures
  (`open_commitment`, `commitment_ageing`, `payables_ageing`) return `AS_OF` with `as_of` and
  no date range. Clients never add rows across grains.
- **Value status, coverage, reasons.** `value_status` is `VALUE` or `UNAVAILABLE`; `coverage`
  is `COMPLETE`, `PARTIAL` or `NONE`. Reason codes (stable strings, no business values):
  `OK`, `EUR_VIEW_OFF`, `POLICY_NOT_APPROVED`, `NO_ROWS`, `COMPANY_NOT_PUBLISHED`,
  `OUT_OF_COVERAGE`, `RATE_MISSING`, `RATE_INVALID`, `RATE_FACTOR_MISSING`,
  `RATE_DATE_MISSING`, `CURRENCY_UNSUPPORTED`, `TCURX_MISSING`, `IDENTITY_RULE_UNAPPROVED`.
  Missing rate/evidence is fail-closed: the affected GROUP_EUR value is `UNAVAILABLE` with
  `value = null`. Per current policy ("a missing rate stops the view instead of guessing",
  `srv/admin-information.ts:48`; ADR-0028 §4,
  `docs/adr/0028-reporting-currency-policy.md` in the old project
  Jones-Procurement-Dashboard at commit `0446c82`), any missing/invalid rate in the requested
  scope
  withholds the GROUP_EUR value; counts and reasons are returned. Existing DOCUMENT and
  COMPANY_LOCAL rows stay available unaffected.
- **Snapshot/version and timestamps.** Each row pins `measure_version`, `load_id`, `data_as_of`
  (load time) and `published_at` (pointer move time); a response combining measures pins each
  measure separately. `expected_version` mismatch is `409 VersionChanged`, as today.
- **EUR rate evidence.** For `GROUP_EUR`, `rate_evidence` carries the approved policy id and
  revision, rate type, date basis, `rate_date`, exact rate, direct/indirect flag, factors,
  verified source table, rate source revision/load and extract time, rounding `HALF_UP`, 2
  decimals and `0.01` tolerance per group. Per-line rate evidence is available in
  `MetricValueLine`; every converted amount keeps its applied rate, rate type, rate date and
  source revision (ADR-0028 §3). The approved policy table is:

  | Metric | Approved rate type (unverified SAP code) | Approved date basis |
  |---|---|---|
  | Invoiced | `M` monthly average | invoice posting date |
  | Paid | `M` monthly average | payment posting date (conflicts with measure's clearing-date event basis — see 3.3) |
  | Received | `M` monthly average | receipt posting date |
  | Committed | `M` monthly average | PO document date (`document_date`) |
  | Open commitment | `P/EURX` month-end closing | as-of date (no as-of field exists today — see 3.3) |
  | Commitment ageing | `P/EURX` month-end closing | as-of date (`business_date`) |

  All other money measures in section 1 have **no approved rate policy**; requesting
  `GROUP_EUR` for them returns `UNAVAILABLE` with `POLICY_NOT_APPROVED` (and
  `EUR_VIEW_OFF` today) rather than guessing a rate or date.

### 3.3 Rate-selection questions that need evidence (before any conversion)

1. **Rate type codes.** Is `M` the monthly average rate type in this system? Is `P/EURX` one
   `KURST` code, two codes (`P` and `EURX`) or a description? `KURST` is recalled as four
   characters or fewer, so the six-character text `P/EURX` cannot be a literal code. Which
   rate type applies per measure/company/client?
2. **Direct vs indirect quotation.** What does a negative `UKURS` mean in this system, and how
   is an indirect quotation applied? The PO own-rate path uses
   `amount * rate * TFACT / FFACT` for positive/direct and divides for negative/indirect
   (`docs/measures/received.md:16`, ADR-0028). The loader formula must be proved to match it
   with verified evidence.
3. **Factors.** Do factors come from `TCURR` (`FFACT`/`TFACT`) or `TCURF` when the `TCURR` row
   has zero factors; which wins; are they always positive; and which direction (`FFACT`/`TFACT`
   vs `factor_from`/`factor_to`) is correct? ADR-0028 warns the current layer's
   `factor_from/factor_to` naming would invert the ratio if mapped naively.
4. **Effective date and validity.** Confirm `GDATU`'s inverted-date meaning and the lookup
   rule: exact rate valid on the measure date, nearest earlier rate, or only an exact date. For
   month-end closing (`P/EURX`) confirm whether "month-end rate on the as-of date" means the
   last day of the as-of month, the last business day, or an exact-date lookup, and which time
   zone decides the date (workspace time zone vs SAP system date). What happens for an as-of
   date that is not month-end (commitment ageing's `business_date`, payables ageing's `as_of`)?
5. **TCURX scaling.** Confirm `TCURX` has no `MANDT`, missing row means 2 decimal places, and
   how 0-, 3-, 5-decimal currencies scale amounts and rates. Repo docs record an earlier QAS
   observation that EUR has no `TCURX` row (`docs/blank-source-values.md:58`); that was not
   re-verified here. Confirm `UKURS` precision/scale and how it combines with factors.
6. **EUR identity.** If the source currency or company local currency is already EUR, is an
   explicit identity rate of `1` allowed under policy, or must a EUR-to-EUR rate row exist?
   ADR-0028 §4 currently forbids "no identity conversion from EUR to EUR"; this must be
   settled explicitly because many companies/POs are EUR-native.
7. **Reversal handling.** Which rate date applies to reversals and credit memos: the original
   document date or the reversal's own posting/reversal date? Current measures book reversals
   on their own dates (`docs/measures/paid.md:7,41`; decision 30). For Paid, the measure's
   event date is clearing date for ordinary cleared payments, while ADR-0028 names "payment
   posting date" as the chosen date basis — resolve the conflict before converting Paid.
8. **Source side of GROUP_EUR.** Is GROUP_EUR built by converting each source document amount
   from document currency, or by converting each company's LOCAL amount to EUR? Received's
   LOCAL leg is already converted at the PO's own rate on the PO date, so converting LOCAL
   again would compound rates. ADR-0028 says "each allocated line" but does not name the
   source currency side. Confirm per measure, including how DOCUMENT/LOCAL bases map into one
   GROUP_EUR figure.
9. **As-of fields.** Open commitment has no exposed as-of/business date (`summary` returns
   null coverage dates and no business date). Commitment ageing has `business_date`; payables
   ageing has `as_of`. Confirm the as-of source for open commitment (load business date,
   workspace config, or a new field) before month-end rates can be selected.
10. **Missing-rate blast radius.** Confirm whether one missing/invalid rate withholds the
    entire requested GROUP_EUR response, only the affected company/group, or only that
    metric row; the contract's proposed default is to withhold the affected selected-scope
    GROUP_EUR value and report counts/reasons, never a partial amount or zero.
11. **Rounding and tolerance.** Confirm half-up at 2 decimal places per converted line before
    summing (ADR-0028 §3), the negative half-up convention, and how the `0.01` EUR per-group
    tolerance is checked, displayed and audited. Confirm whether allocation's half-even
    rounding runs before or after EUR conversion.
12. **Policy extension.** Confirm whether measures outside ADR-0028's six (DPC, lifecycle,
    people, incomplete origin, supplier classes, fiscal periods, allocation, payables ageing)
    get a rate type/date basis, what their metric grain and source side are, and that
    "Ageing" in ADR-0028 means PO commitment ageing, not payables ageing.

### 3.4 Acceptance tests for the additive contract

1. **Backward compatibility.** Existing OData metadata, entities, functions, `basis`
   `DOCUMENT`/`LOCAL`, summary shapes and export column lists are unchanged; schema diff shows
   only additive types. Existing suites (`npm test`, lint, typecheck, build, e2e) pass
   unchanged.
2. **Switch off today.** With `eur_view_on = false`, every `GROUP_EUR` request returns
   `value_status = 'UNAVAILABLE'`, `value = null`, `coverage = 'NONE'`, reason
   `EUR_VIEW_OFF`; no `"0"` or partial EUR figure appears. `currencyPolicy()` still reports
   `false`.
3. **Enum and decimal shape.** Only the three basis values are accepted; others return 400.
   `GROUP_EUR` always has `currency = 'EUR'`. Values match the exact signed decimal-string
   regex; `GROUP_EUR` values have exactly 2 decimals; null is used for unavailable.
4. **Synthetic rounding parity (ADR-0028 examples).** 80-digit working precision is used.
   - **Case A (100 USD flow, synthetic `M` rate `0.92` EUR per USD):** 100 × 0.92 = `92.00` EUR.
   - **Case B (three 1 USD lines and one 3 USD line, synthetic rate `0.005` EUR per USD):** each
     1 USD line converts to `0.005` EUR and rounds half-up to `0.01` EUR, summing to `0.03` EUR;
     the single 3 USD line converts to `0.015` EUR and rounds half-up to `0.02` EUR; the
     `0.01` EUR difference stays within the `0.01` EUR per-group tolerance.
   Negative and zero-decimal/three-decimal currency cases are covered.
5. **Date basis per measure.** For each approved metric a rate row on the measure's date basis
   is selected and a rate on a different date is refused (no silent nearest-date fallback
   unless the evidence-based rule allows it): invoice posting date (Invoiced), receipt posting
   date (Received), PO document date (Committed), as-of month-end (Open commitment,
   Commitment ageing), and the resolved Paid event-date rule. Wrong-date and missing-date cases
   return `RATE_DATE_MISSING`/`UNAVAILABLE`.
6. **Factors, direction and TCURX.** Direct and indirect quotations, non-unit `FFACT`/`TFACT`,
   `TCURF` zero-factor fallback, and currency scaling for 0/2/3/5-decimal currencies produce
   the same result as the independent PO own-rate path; missing factors or `TCURX` fail closed.
7. **Missing/invalid rate coverage.** Missing rate, zero/negative rate, missing factors,
   missing date, unsupported currency and missing policy each withhold GROUP_EUR (`value =
   null`, `value_status = 'UNAVAILABLE'`) with the matching reason code and row counts; the
   existing DOCUMENT/COMPANY_LOCAL rows are still returned unchanged.
8. **Reversals and cancellations.** A reversal nets against its original under the confirmed
   rate-date rule; a cross-period reversal uses its own event date rate; a same-rate pair nets
   to zero; a different-rate pair yields the exact converted residual; rounding is per line.
9. **Scope, filters, grain and as-of.** Responses echo exact companies, dates, fiscal year/
   period, filters, grain and as-of; changing any filter creates separate rows; each
   COMPANY_LOCAL row carries its `company_code` and no row mixes companies in COMPANY_LOCAL or
   currencies in DOCUMENT; GROUP_EUR never pools *unconverted* source currencies, pooling only
   after each line is converted to EUR; fiscal-period/quarter/month buckets use the server
   calendar and never sum in the browser; out-of-coverage and not-published companies are
   reported, not zero-filled.
10. **Versioning and snapshots.** A stale `expected_version` returns `409 VersionChanged`;
    responses pin measure version, load id and data timestamps; rate evidence pins policy
    revision and rate source revision; rollback changes the live version and the recomputed
    values; two different policy revisions cannot be mixed in one response.
11. **Access, scope and audit.** A `DASH_Viewer` may read; anonymous is 401; a caller cannot
    read companies outside their granted scope on the new endpoint; queries are recorded by
    `recordQuery`; no SAP write path exists; reads stay bounded (route 200 rows,
    paging/500-row cap as applicable).
12. **UI rule tests.** Multi-company and All selections show the exact text `Group EUR not
    available for this selection`; single-company local EUR is labelled `Company currency` /
    `Local` with the company code and never `Group EUR`; no browser arithmetic or pooling;
    axe/keyboard checks remain clean in both themes.

## 4. What is NOT verified

- **No SAP access.** No SAP TST/QAS/DEV connection, credentials, metadata read or data read was
  used for this document. All SAP table/field names above (`TCURR`, `KURST`, `GDATU`, `UKURS`,
  `TCURF`, `FFACT`, `TFACT`, `TCURX`, `CURRDEC`, `T001`, `EKKO`, `EKBE`, `BSEG`, DPC tables)
  are quoted from repository docs and are marked unverified there unless earlier owner-run
  evidence is recorded.
- **No rate evidence.** Rate type semantics (`M`, `P/EURX`), direct/indirect sign, factor
  direction and source (`TCURR` vs `TCURF`), effective-date validity, TCURX scaling and any
  EUR identity rule are not verified against this system. Repo statement that EUR has no
  `TCURX` row (`docs/blank-source-values.md:58`) was not re-checked here.
- **No real-data reconciliation.** No measure has been reconciled to SAP in this slice; several
  measure sheets state synthetic-only or unreconciled status, and allocation / payables ageing
  explicitly have no reference numeric parity (`docs/measures/allocation.md:3,39`,
  `docs/measures/payables-ageing.md:3-4,12,33`). DPC, lifecycle, people and incomplete-origin
  mappings remain unverified or synthetic.
- **No runtime check.** No build, test run, OData call or UI walkthrough was performed; this
  document is based on reading the worktree at `01e6fe5`. The exact existing field list may
  evolve in other open branches, so re-check before implementing the contract.
- **Not implemented.** The additive contract, its service, UI changes, rate loader, policy
  switch and acceptance tests are proposals only. `eur_view_on` remains `false` and decision 10
  remains in force (`docs/decisions.md:17`).
- **No business data included.** No amounts, document ids, vendor keys, company names or SAP
  extracts are present in this file.
