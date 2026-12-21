# V3 acceptance fixture inventory

Written for the V3 screen acceptance pass. It records which required synthetic states are already
demonstrable with the repository's synthetic fixtures, which need a new fixture case, and which
cannot exist until a service contract does (Group EUR). Planning only: no code, test or fixture is
changed by this document.

**Codes in this document are the fixture's own codes.** Companies are `S001`-`S004` (the real-shaped
masters also carry client `100` rows that must be ignored); suppliers are `00009000nn`; document
numbers are synthetic (`5100000001`, `1900000001`, `4500000001`, ...). `IE01`/`AE01` in the V3
preview are mock examples, not fixture codes. Never copy preview values, production names, company
codes, vendor keys or amounts into fixtures, tests, screenshots or docs.

## Where the synthetic fixture lives

| Source | What it is | Where |
|---|---|---|
| SAP-shaped loads | One folder per load under `load/synthetic/`; `masters/` is added to every load; `loadSynthetic` inserts RAW + load metadata only | `load/synthetic.ts`; `load/synthetic/README.md`; `load/synthetic/masters/*.csv`; `load/synthetic/<scenario>/*.csv` |
| In-memory server | Loads, builds, checks and publishes the `invoiced` scenario; users are granted companies explicitly; returns OData for service tests | `test/server.js` (`CONTROLS`, `publishSynthetic`, `grant`, `startServer`) |
| Browser e2e server | Real built screen + synthetic server; publishes `invoiced` once for `demo` (granted `S001`, `S002`) and exposes port `4322` to publish a newer version mid-view | `e2e/server.js` |
| Parity inputs / expected | Synthetic reference ledgers, controls and expected JSON; never real SAP data | `parity/<measure>/input/*`; `parity/<measure>/expected.json`; `parity/README.md` |
| E2E route mocks | Per-spec `page.route(...)` payloads that supply states the small synthetic server does not publish | `e2e/*.spec.js` |

## What the fixture provides today

| Area | Provided today | Source |
|---|---|---|
| Companies and local currencies | `S001` local `JPY`, `S002` local `BHD`, `S003` and `S004` local `EUR`; `PERIV` `K4`; all `MANDT=300` plus ignored `MANDT=100` rows. `TCURX`: `BHD` 3 decimals, `JPY` 0. | `load/synthetic/masters/T001.csv`, `TCURX.csv` |
| Document currencies | `invoiced`: `S001` document `BHD`, `S002` document `JPY`. `non-po`: `S003`/`S004` `EUR`. `purchasing`: `S001` `BHD` plus one `EUR` PO; `S002` `JPY`. `payments`/`paid`: `S001` `BHD`+`JPY`, `S002` `JPY`+`BHD`. `committed`: `S003`/`S004` `EUR` only. Parity cases use `BHD`/`JPY`/`EUR`/`USD`; e2e mocks add `JOD`/`GBP`. | scenario `BKPF.csv`, `EKKO.csv`, `BSIK.csv`, `BSAK.csv`; `parity/*/input/*`; `test/server.js` `CONTROLS` |
| Origins and bases | `DOCUMENT` and `LOCAL` in every published summary and parity case; origins `PO` and `NON_PO` in `invoiced`/`non-po` and parity `invoiced`/`incomplete-origin`; `non-po` also covers FI vendor lines and `RBCO` type B. | `load/synthetic/invoiced`, `non-po`; `parity/invoiced`, `incomplete-origin`; `test/server.js` |
| Posting-date coverage | `invoiced`: Jan 2026 only (2026-01-01 to 2026-01-21). `non-po`: Jan-Aug 2025 (multiple months). `purchasing` PO dates: Jan-Mar 2026. `payments`: Jan-Mar 2026. `paid`: Jan-Jul 2026. `down-payments`: 2025-01-15. `committed`: 2026-01-10 to 2026-01-11. Parity: `invoiced` 2026-01-01 to 01-05; `paid` Jan-Jun 2026; `committed` Jan-Feb 2026; `people` Jan-Feb 2026; `down-payment-chains` Jan/Mar-Apr 2026; `payables-ageing` Dec 2025-Jun 2026. | scenario CSVs; `parity/*/input/*`; `load/synthetic/README.md` |
| Supplier classes | SAP-shaped loads use suppliers `0000900001`-`0000900003`, which classify as `UNCLASSIFIED` only. Six-class coverage exists in `parity/supplier-classes/input/spend.csv` (all six buckets, credit, missing key, unmatched key, second basis/currency) and its expected JSON; `test/readiness.test.js` and `core-invoiced.test.js` mutate supplier keys to populate all six; e2e mocks return all six. | `load/synthetic/masters/LFA1.csv`; `parity/supplier-classes/*`; `test/readiness.test.js`; `test/core-invoiced.test.js`; `e2e/area-pages.spec.js`, `e2e/home.spec.js` |
| PO data | `purchasing`: 12 EKKO/EKPO lines with categories `PO`/`CONTRACT`/`SCHEDULING_AGREEMENT`, states active/held/blocked/unreleased/deleted/return, EKBE receipts and reversals, EKKN account allocation split, EKET schedules, a rate boundary and an indirect rate, and one missing-rate PO. `committed`: EKKO/EKPO `S003`/`S004` EUR only (one deleted/return line). `invoiced`: EKKO/EKBE link for PO invoice lines. | `load/synthetic/purchasing/*`, `committed/*`, `invoiced/EKKO.csv`, `invoiced/EKBE.csv`; `load/synthetic/README.md` |
| Paid / payments | `payments`: ZP/KZ/AB/ZR, clearing, explicit partial payment, unattributed payment, reversal pair on its own date; README says payment `1500000008` is unattributed so net Paid is not reproduced. `paid`: Jan-Jul 2026 rows. Parity `paid`: ZP/KZ classes, reversal in its own month, ZR excluded, zero-Paid settlement/key-21 months, down-payment-only month, BHD/JPY bases. | `load/synthetic/payments/*`, `paid/*`; `parity/paid/*`; `test/paid-summary.test.js` |
| Committed | `committed` fixture: S003/S004 EUR same-currency EKKO/EKPO; adapter refuses foreign currency/deleted lines until WKURS mapping is finished (README). Parity `committed`: S001/S002 BHD/JPY, return, deleted line at consumed value, observed zero, settings filtering. | `load/synthetic/committed/*`; `parity/committed/*`; `test/committed.test.js`, `committed-summary.test.js` |
| Open commitment | Parity `open-commitment/input/scenario.json`: 13 rows, S001 (12) and S002 (1), BHD/JPY/EUR, January 2026 dates, categories PO/SA, ACTIVE/DELETED/BLOCKED, return lines, delivery/invoice progress. No load/synthetic folder. | `parity/open-commitment/input/scenario.json`; `test/open-commitment*.test.js` |
| Fiscal periods | No load fixture or parity folder. `test/fiscal-wiring.test.js` builds from `invoiced` with test calendars for S001/S002 and explicit special period 13; pure-function cases cover April year, special periods 13-16, rollover and unavailable prior periods. E2E mocks supply period rows. | `test/fiscal-wiring.test.js`; `test/fiscal-periods.test.js`; `e2e/fiscal-trend.spec.js`, `home.spec.js`, `area-pages.spec.js` |
| Down payment chains | `down-payments`: S003 EUR chains 10 and 11 (`DOC_STAT` 1, parked, and a status 3/4 reversal pair), TDPC01/20/21. Parity `down-payment-chains`: C1 EUR/USD, healthy/no-PO/reversal-pair/identity-break chains, FI 39 K/J controls. | `load/synthetic/down-payments/*`; `parity/down-payment-chains/*`; `test/down-payment-chains.test.js`, `dpc-publication.test.js` |
| People | Parity `people/input/ledger.csv`: C1/C2 companies, EUR/JPY, PR/PO, Jan-Feb 2026, creator classes and an unclassified case. No load/synthetic People fixture; `buildPeople` consumes rows in `test/people-publish.test.js`. E2E mocks supply coverage/groups. | `parity/people/*`; `test/people*.test.js`; `e2e/people.spec.js` |
| Other measures | `received`, `timing`, `lifecycle`, `allocation`, `incomplete-origin`, `payables-ageing`, `po-counts` have parity or synthetic contract inputs under `parity/`; `blank-fields` and `refused` cover F4-F7 blank/refusal cases. | `parity/*`; `load/synthetic/blank-fields/*`, `refused/*`; `test/*` |

## Synthetic load folders and primary consumers

`load/synthetic.ts` adds `masters/` to every folder. A folder is one load, so folders reuse document
numbers; load one at a time. `load/synthetic/README.md` names the parity case and expected result for
each folder.

| Folder | Main tables | Primary consumers |
|---|---|---|
| `invoiced` | BKPF, BSIK, BSAK, BSID, BSAD, MSEG, EKKO, EKBE, RBKP, RSEG | `test/server.js` `publishSynthetic`; `e2e/server.js`; `test/readiness.test.js`, `scope.test.js`, `journey.test.js`, `one-version.test.js`; `parity/invoiced/check.js` |
| `non-po` | BKPF, BSEG, BSIK, BSAK, EKKO, EKBE, RBKP, RSEG, RBCO | `test/core-invoiced.test.js` (non-PO goldens, supplier classes via mutation) |
| `purchasing` | EKKO, EKPO, EKBE, EKKN, EKET, TCURF | `test/po-ledger.test.js`, `allocation.test.js`, `run-now.test.js`, `synthetic-fixture.test.js` |
| `payments` | BKPF, BSAK, BSIK | `test/synthetic-fixture.test.js` (row inventory/parity pitfalls); `load/synthetic/README.md` parity case 4; no service test loads it yet |
| `paid` | BKPF, BSAK | `test/paid-service.test.js`, `paid-summary.test.js`, `roles.test.js`, `synthetic-fixture.test.js` |
| `down-payments` | SAPPCE_TDPC01/20/21 | `test/dpc-publication.test.js`, `supplier-names.test.js` |
| `committed` | EKKO, EKPO | `test/committed-service.test.js`, `committed-summary.test.js`, `core-committed.test.js`, `admin-feeds.test.js` |
| `refused` | EKKO, EKPO, EKBE, RBKP, RSEG | `test/core-invoiced.test.js` blank-date listing; refusal/STOP tests |
| `blank-fields` | EKKO, EKPO, EKBE, BKPF, BSIK, BSAK, TCURF | `test/synthetic-fixture.test.js`, `received-blank.test.js`, F4-F7 acceptance tests |

## E2E specs and what they mock

| Spec | Mocked payloads / notable states |
|---|---|
| `home.spec.js` | `invoiced/summary`, `paid/summary`, `committed/summary`, `open-commitment/summary`, `invoiced/supplierSpend`, `fiscal-periods/Periods`. Includes multi-currency, partial, wrong-period, 424 unpublished, 409, 422, 503 retry and Group EUR unavailable. |
| `area-pages.spec.js` | The same summaries plus `invoice-timing/Coverage`, `po-counts/Companies`, `po-counts/Vendors`, `down-payment-chains/Groups`; 424 honest dash. |
| `invoiced-scope.spec.js` | `invoiced/summary`, `Lines`, `supplierSpend`, `exportLines`, `companies/myCompanies`; date ranges, version pinning, explicit scope. |
| `invoiced-by-company.spec.js` | `invoiced/summary`; currency chips, partial + `not_published`, wrong-period, no-data, 424, 500 retry, large decimals. |
| `supplier-classes.spec.js`, `supplier-class-bars.spec.js` | `invoiced/summary`, `invoiced/supplierSpend`; six buckets, 409, 422, 503, 424, loading/empty states. |
| `invoiced.spec.js`, `invoiced-company-bars.spec.js`, `one-version.spec.js` | Real `e2e/server.js` synthetic `invoiced` data (no route mocks); `one-version` also calls port `4322` to publish v2 while a view is open. |
| `paid.spec.js` | `paid/Lines`, `exportLines`; 2026-01/02 rows, negative reversal, zero class, 409. |
| `open-commitment.spec.js` | `open-commitment/Groups`, `exportGroups`; BHD/JPY/LOCAL, negative values, many currencies/chart caps, 409. |
| `committed-rows.spec.js` | `committed/Lines`, `exportLines`; BHD/JOD/EUR/USD, observed zero row, 409/503 and late-export conflicts. |
| `commitment-ageing.spec.js` | `commitment-ageing/Coverage`, `Groups`, exports; `business_date` 2026-12-10 / `Europe/London`, negative and zero rows, 500 initial, 409 paging/export. |
| `po-counts.spec.js`, `supplier-po-counts.spec.js` | `po-counts/Companies`, `Vendors`, exports; 409, 424, empty rows, paging. |
| `po-overview.spec.js` | `po-counts`, `open-commitment`, `commitment-ageing`, `lifecycle`; zero/negative/long decimals, 201-row paging, independent retryable errors. |
| `received.spec.js` | `received/Events`, exports; positive/negative events, 409/export errors. |
| `down-payment-summary.spec.js`, `dpc-chain-list.spec.js` | `down-payment-chains/Coverage`, `Groups`, `Chains`, exports; EUR/JPY, reversal/zero rows, 424/409/503. |
| `invoice-timing.spec.js` | `invoice-timing/Coverage`, `Groups`, exports; available/no_data, 409/503, negative exceptions. |
| `fiscal-trend.spec.js` | `companies/myCompanies`, `fiscal-periods/Periods`; 2025-13 / 2026-01 / 2026-03 periods, filters, 409 on later page. |
| `people.spec.js`, `needs.spec.js` | `people/Coverage`,`Groups`; `incomplete-origin/Coverage`,`Groups`; 424/409/empty. |
| `upcoming-states.spec.js`, `information.spec.js` | `invoiced/summary`, `po-counts/*` 424/empty; information measures/examples/currencyPolicy 503. |
| Admin specs (`data-feeds`, `run-panel`, `admin-settings`, `snapshots-history`, `users-access`, `settings`, `shell`, `approuter-entry`) | `feeds`, `run`, diagnostics, `settings`, `snapshots`, `access-admin`, `myCompanies`, `myAccess`; 401/403/409/500/503 and CSRF flows. `shell` and `report-keyboard-navigation` otherwise use the real `e2e/server.js`. |

## V3 acceptance scenario map

| Scenario | Status today | Source / exact gap | Consuming test |
|---|---|---|---|
| Two companies with different currencies | **Demonstrable** | `invoiced` S001 document `BHD`/local `JPY`, S002 document `JPY`/local `BHD`; `test/server.js` `CONTROLS`; `e2e/server.js` grants `demo` S001,S002; `readiness.test.js`, `paid-summary.test.js`, `committed-summary.test.js`, `e2e/shell.spec.js`, `invoiced.spec.js` | Existing service tests and e2e; new V3 acceptance spec can read the same publish |
| A forbidden company | **Demonstrable at service level; browser needs test setup, not new CSV rows** | `committed` fixture S003/S004 published; `test/committed-service.test.js` grants viewer S003 only and S004 returns 403; `test/scope.test.js` alice S001 asks S002 -> 403; `test/readiness.test.js` alice asks S002 -> 403; `paid-summary.test.js`, `open-commitment-summary.test.js`. Gap: `e2e/server.js` grants `demo` S001,S002 and publishes only `invoiced`; no e2e spec requests S003/S004. Add an acceptance test grant/publish setup (or publish `committed` and grant S003 only), then assert S004/S002 -> 403. | Service tests already cover; new `e2e/v3-acceptance.spec.js` (or extend scope/committed e2e) |
| A missing rate | **Demonstrable; no new CSV needed (not in default e2e publish)** | `load/synthetic/purchasing/EKKO.csv` PO `4500000010`, BUKRS S001, WAERS EUR, WKURS `0.00000`; `load/synthetic/README.md` ("one foreign-currency PO without a rate excluded"); `test/synthetic-fixture.test.js` ("missing exchange rate"); `test/po-ledger.test.js` lists `4500000010` as `no PO rate`; `test/run-now.test.js` expects DataNote S001 `no PO rate`; `blank-fields` PO `4500000025` (SEK, no TCURX) is the adjacent missing-master case. For a browser state, use a route mock or publish a `purchasing`-based measure; no raw rows to add. | `test/po-ledger.test.js`, `test/run-now.test.js`, `test/synthetic-fixture.test.js`; new V3 acceptance spec/mock if screen-visible |
| A true zero | **Demonstrable** | `parity/invoiced/expected.json` S001 NON_PO `0.000` BHD and `0` JPY (also produced by the `invoiced` SAP-shaped load via `sap-keys.json`); `test/paid.test.js` / `parity/paid` zero-Paid months 2026-04/05; `test/committed.test.js` / `parity/committed` observed zero on deleted line S002 `4500000007`; `parity/incomplete-origin` present-zero group; `parity/down-payment-chains` USD zero group; e2e mocks zero rows in `po-overview.spec.js`, `commitment-ageing.spec.js`, `committed-rows.spec.js`, `dpc-chain-list.spec.js`, `home.spec.js`. `readiness.test.js` inserts a March zero row test-side. | Existing tests/mocks; new acceptance spec can use `invoiced` zero group or a zero mock |
| A held last-good version | **Demonstrable** | `load/synthetic/refused` STOP rows; `test/publish.test.js` "failed batch never goes live and the last good version stays"; `test/multi-company-publish.test.js` T6; `test/one-version.test.js` and `test/journey.test.js` publish v2 then stale 409; `e2e/server.js` port `4322` + `e2e/one-version.spec.js`; `snapshots-history.spec.js` history/previous version mocks | Existing publish/service tests and `e2e/one-version.spec.js` |
| A failed API | **Demonstrable via e2e route mocks** | No CSV fixture needed. `424 SourceNotPublished`: `home`, `area-pages`, `invoiced-by-company`, `dpc-chain-list`, `people`, `needs`, `supplier-classes`, `supplier-po-counts`, `upcoming-states`; `500/503`: `home`, `invoiced-by-company`, `commitment-ageing`, `down-payment-summary`, `dpc-chain-list`, `information`, `data-feeds`, `settings`; `409 VersionChanged`: `home`, `paid`, `open-commitment`, `committed-rows`, `commitment-ageing`, `down-payment-summary`, `invoice-timing`, `po-counts`, `fiscal-trend`, `people`, `needs`; `422` in `home`. | Existing e2e specs; reuse the same route-mock pattern in the V3 acceptance spec |
| An unsupported / as-of period | **Demonstrable with a scope caveat** | Selected dates outside published coverage (`readiness: wrong-period`) in `test/readiness.test.js`, `paid-summary.test.js`, `committed-summary.test.js` and e2e `home.spec.js`/`invoiced-by-company.spec.js`; unsupported fiscal year `compare` returns 400 and empty current period 424 in `test/fiscal-wiring.test.js`; as-of snapshot exists for Commitment Ageing (`business_date`/`time_zone` in `parity/commitment-ageing/expected.json`, `test/commitment-ageing-service.test.js`, mocks `2026-12-10`). There is no generic as-of report-date contract across measures. | Existing readiness/fiscal/ageing tests; new V3 acceptance spec for the screen state |
| Partial coverage | **Demonstrable** | `readiness: partial` + `covered_from`/`covered_to` tested on `invoiced` in `test/readiness.test.js`, on `paid` in `paid-summary.test.js`, on `committed` in `committed-summary.test.js`; e2e `home.spec.js` partial and `invoiced-by-company.spec.js` partial plus `not_published` company; `area-pages.spec.js` and `home.spec.js` show it beside totals, never zero. | Existing service tests and e2e specs; same payloads for V3 acceptance |
| Signed reversals | **Demonstrable** | `load/synthetic/invoiced`: BKPF `1900000001`/`1700000001` linked `STBLG` pair and EKBE `5100000002` `SHKZG=H`; `parity/invoiced` `REVERSAL` row and zero net; `load/synthetic/payments` / `paid`: BKPF `1500000001`/`1500000007` `ZP` reversal pair, BSAK reversal; `parity/paid` reversal in its own month; `parity/lifecycle` `I5-R`/`I9-R` and payment `7003`; `load/synthetic/purchasing` `EKBE` receipt reversal and return item; `parity/open-commitment` return lines; `parity/committed` negative returns; `down-payments` chain 11 status 3/4 reversal pair (`parity/down-payment-chains` chain 30). | Existing parity/service/e2e tests; new acceptance spec can use `invoiced` reversal or `paid` mocks |
| Different months | **Partly demonstrable; new Invoiced fixture case needed for real multi-month Invoiced** | Demonstrable for `paid`/`payments` (Jan-Jul 2026), `non-po` (Jan-Aug 2025), `purchasing` (Jan-Mar 2026), parity `paid` (Jan-Jun), `committed` (Jan-Feb), `people` (Jan-Feb), `payables-ageing` (Dec-Jun), and e2e fiscal/paid mocks. Gap: `load/synthetic/invoiced` and `parity/invoiced` are single-month January 2026; `e2e/server.js` publishes only `invoiced`; `test/server.js` `CONTROLS` only period `2026-01`. **Add** a new scenario folder `load/synthetic/multi-month/` (never rewrite `invoiced`, which parity pins): `BKPF`, `BSIK`/`BSAK`, `RBKP`, `RSEG`, `EKKO`, `EKBE` rows for S001, document `BHD`/local `JPY`, posting date `20260210` (plus the shared masters), one-line scenario: S001 has a January and a February 2026 invoice so Invoiced summary and fiscal trend return two months. Consume in a new `test/v3-acceptance-fixtures.test.js` (or `test/server.js` helper) and `e2e/v3-acceptance.spec.js`. | New fixture test/acceptance spec; existing paid/fiscal mocks cover the screen side |
| Group EUR | **Impossible until a contract exists** | `README.md` rule 7 (no total across currencies; reporting currency off until rate types, direction and factors are verified); `docs/decisions.md` decision 10; `docs/build-plan.md` step 6.12 (EUR group view off until evidence and decision). UI must keep saying Coming later / Group EUR not available, as asserted in `e2e/home.spec.js` and `e2e/invoiced-by-company.spec.js`. No fixture row can supply this. | Blocked on owner/rate contract, not a fixture |

### Fixture gaps, in one list

1. **Multi-month Invoiced (new scenario needed):** add `load/synthetic/multi-month/` with the
   entities and fields in the table above for a February 2026 S001 posted invoice; keep parity's
   `invoiced` folder unchanged. Test consumer: new acceptance test/spec (or a `test/server.js`
   publish helper). On the screen side, existing `home`/`fiscal-trend`/`paid` mocks already show
   multiple months/periods.
2. **Browser forbidden-company check (test setup only):** no CSV gap. Publish `committed` or grant
   `demo` fewer companies in an acceptance test server; assert 403 for an ungranted company.
3. **Browser missing-rate state (wiring/mock only):** no CSV gap; the `purchasing` fixture already
   has PO `4500000010` with `WKURS=0` and the ledger/run tests list `no PO rate`. Surface it through
   a mock or a published measure test if the acceptance pass must see it on screen.
4. **Supplier classes from a real load (optional gap):** SAP-shaped loads currently produce only
   `UNCLASSIFIED`; parity/e2e cover all six classes. Add synthetic suppliers in `LFA1`/`EKKO`
   whose keys normalize to `1...`, `8...`, four digits, `IC...`, `5/6...` and blank only if a V3
   acceptance screen must show all six from a published load rather than a mock.

## Do not do

- Do not add real SAP or business data; no real company codes, vendor keys, PO numbers, names,
  amounts, screenshots or logs. Use `S001`-`S004`, `00009000nn` and synthetic dates.
- Do not copy `IE01`/`AE01` or any number from the V3 preview; those are mock examples.
- Do not change an existing fixture, expected JSON or parity case to make a failing assertion pass.
  Fix the code or add a new scenario/case; parity expectations stay exact.
- Do not weaken scope, axe, keyboard, version-pinning or unknown-is-never-zero assertions.
- Do not touch SAP connectivity, credentials or permissions; no SAP writes.
