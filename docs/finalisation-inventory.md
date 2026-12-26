# Finalisation inventory — Wave 0 (docs-only)

Status: inventory only. No feature file, schema, configuration, load, deploy, SAP/BTP/HANA/CF
system or browser session was changed by this work. This document is public-safe: it records
route, file, capability, source-field and contract facts only; no business values, company or
supplier names, real identifiers, credentials or private handover material.

It is the Wave 0 inventory for the owner finalisation direction posted on issue #58
(2026-12-26T15:07:59Z). It records the current state at the pinned base and maps the work to the
owner's provisional **UXF-01..09** IDs. It is not a second tracker: the only IDs introduced are
the owner's UXF IDs; existing issue/AUD references are quoted where public.

## 1. Pin and verification

| Fact | Verified value |
|---|---|
| Base (`origin/main`) | `32ccccd5dc57a47fb09c22b5dca19567ff2ec383` |
| Open pull requests at inventory start | 0 (`gh pr list --repo amahesh83/Jones-One-Dashboard-CAP --state open` returned none) |
| Worktree | fresh `opencode/finalisation-inventory` worktree off `origin/main` = `32ccccd5` |
| Frozen data | the frozen load named in #58 (not repeated here); 18 active measures, all `checked` |
| Owner brief read | issue #58 comment created `2026-12-26T15:07:59Z` (full body read) |
| Freeze record read | issue #58 comment `8095701511` (2026-12-26T14:45:55Z); freeze table also in `8093340627` |
| AUD-201/202/203 | reported fixed by PR #697 (`250b2ccf`) and verified live on `32ccccd5` in #58 `8095701511`; this lane did not re-run the live checks and changes none of that code |

Verification performed fresh in this lane: `git fetch origin`, `git rev-parse origin/main`
(above), `gh pr list ... --state open` (empty), and issue #58 reads through `gh`. No live CF,
BTP, SAP or HANA query was made, no credentials were used and no live browser session was
available (see section 6).

### Active measures on the frozen load (names and active versions only)

From #58 comments `8093340627` / `8095701511` (all `checked`; no live DB query by this lane):

| Measure | Active version | Measure | Active version |
|---|---:|---|---:|
| allocation | 2 | lifecycle | 3 |
| commitment-ageing | 3 | open-commitment | 3 |
| committed | 3 | paid | 3 |
| down-payment-chains | 3 | payables-ageing | 1 |
| fiscal-periods | 3 | people | 2 |
| incomplete-origin | 1 | po-counts | 3 |
| intercompany | 1 | project-costs | 1 |
| invoice-timing | 3 | received | 7 |
| invoiced | 3 | recoverable-money | 1 |

### What this inventory is and is not

- It is derived from the source tree at `32ccccd5` (`app/dashboard/**`, `srv/**`, `db/**`,
  `docs/**`, `test/**`, `e2e/**`) plus public #58 records.
- It does **not** re-run acceptance, SAP reconciliation, performance or live audit checks. The
  audit reference for AUD-201/202/203 is the live re-check recorded in #58 `8095701511`; AUD-24
  speed sample is in `8095916668`; neither is re-measured here.
- No load, rebuild, publish, deploy, data-table widening or SAP access is proposed. New source
  fields or years that are not in the current RAW allow-list are named as owner-approval items,
  not as implementation tasks in these waves.
- Earlier inventory `docs/screens/v3-route-contract-map.md` is now stale (18 reports, no Group
  EUR, etc.); it is listed in section 4 and was not edited by this docs-only lane.

## 2. Screen × feature register

### 2.1 Route and page discovery facts

- Page folders are discovered automatically: `app/dashboard/build.js:8-20` reads every folder in
  `app/dashboard/pages/` that has `index.jsx`; a new page folder needs no shared-file edit to be
  built. There are **27 page folders**: 21 reports, 1 reference (`information`) and 5 admin
  pages (`admin-rules`, `admin-settings`, `data-feeds`, `snapshots`, `users-access`).
- Hash routes and aliases are parsed in `app/dashboard/router.js:27-109`: `home` (also
  `#/home-next`), `home-classic`, `needs`, `reports`, `compare`, `favourites`, `downloads`,
  `information`, `settings/<section>` (sections `appearance`, `access`, `companies`,
  `notifications`; any other section is not-found), `area/<id>`, `report/<id>` with optional
  `/rows`, `/exports` and `?slice=...`, `admin/<id>` with alias `settings-admin -> admin-settings`,
  `upcoming/<id>`, and `notFound`. `#main-content` is the skip link, not a screen.
- The shell composes every surface in `app/dashboard/main.jsx`: new Home for `home`
  (`HomeNextPage`, main.jsx:1694), classic Home for `home-classic` (main.jsx:1716), Compare
  (`CompareCompaniesPage`, main.jsx:1728), Action centre (`NeedsYouPage`, main.jsx:1763),
  areas (`AreaPage`, main.jsx:1766), library/favourites/downloads/information/settings and the
  admin hub/registered pages (main.jsx:1740-1822).
- `ReportFrame` (`report-frame.jsx:540-1120`) supplies the shared Overview / Rows / Exports
  tabs, title/definition/Info dialog, snapshot/version line, search/filter/chips, drawer/full
  page support and export action area. Shared transaction tables live in
  `report-rows.jsx` / `report-rows.js` and `row-parts.jsx`.

### 2.2 Shell and non-report surfaces

Column meanings: **Click targets** = what can be clicked and where it lands; **Grain** = what
data/source the surface uses; **State/export** = status, coverage, paging and export facts.

| Surface / route(s) | UI files | Backend / docs | Click targets → landing | Grain / source | State, paging, export | UXF |
|---|---|---|---|---|---|---|
| Shell chrome, navigation, palette, scope control, profile, downloads modal and banners (all routes) | `app/dashboard/main.jsx`, `ui.jsx`, `styles.css`, `scope.jsx`, `scope-storage.js`, `request-guard.js`, `api.js`, `service-state.js`, `export-watch.js`, `focus-trap.js`, `router.js`, `build.js` | `companies/myCompanies()` and `companies/myAccess()` (`srv/companies-service.*`, `srv/access.ts`), audit/export guards (`srv/audit.ts`, `srv/export.ts`) | Rail/nav/area/report/pinned buttons route by hash; Ctrl+K palette searches static destinations; scope button opens popover; profile menu opens Settings, Downloads, Information, sign-out; download clicks recorded in session-only modal; report header star toggles pin; definition Info opens dialog; session/export banners offer retry/sign-in | No measure rows; shell keeps applied scope in state/session storage, never in URL except Group EUR query flag on EUR pages; no company data in palette, URLs or logs | Scope is required on most data routes and suppressed on scope-free/admin routes; 401/403 render access/not-found panels; preferences persist in localStorage; no export from shell | UXF-03, UXF-04, UXF-07, UXF-08, UXF-09 (cross-report frame/header/back behaviour) |
| Home (new) — `#/home`, `#/home-next` alias | `home-next/index.jsx`, `model.js`, `data.js`, `trend.jsx`, `trend-model.js`, `months.jsx`, `companies.jsx`, `cards.jsx`, `attention.jsx`, `attention-model.js`, `age-model.js`, `layout.js`, `customise.jsx`, `money.js`, `return-position.js`, `company-history.js`, `styles.js`; `eur-choice.js`; classic wrapper styles in `home-styles.js` | `/invoiced/headline`, `/invoiced/monthly`, `/invoiced/summary`, `/paid/summary`, `/paid/monthly`, `/committed/summary`, `/committed/monthly`, `/open-commitment/summary`, `/commitment-ageing/summary`, `/incomplete-origin/...` (via `home-next/index.jsx:196-236`); UI `eur-choice.js`; docs `docs/measures/*`, `group-currency.md` | Figure amount buttons open their report (Invoiced, Paid, Committed, Open Commitment); trend chart month markers show hover/focus detail only (no navigation); the `See the monthly amounts` dialog month labels and the company month table month labels link to Invoiced rows only when not in Group EUR; attention items open Action centre / Commitment Ageing / Invoiced NON_PO slice; company row opens company months or a company drawer; `Invoiced without a PO` links to Invoiced `origin=NON_PO` rows; pins open reports | Headline totals per company/basis/currency (or server EUR); monthly series per company/basis/currency with EUR columns; commitment ageing snapshot bands/key date; incomplete-origin counts; no raw transaction lines | Each part has its own loading/error/version state; Home repeats the same version between figure and monthly series; no shared cross-service snapshot; no export or row drawer; figures refresh on scope/version changes; peak heights/word counts measured in prior audit records (section 6) | UXF-01, UXF-02, UXF-03, UXF-04, UXF-07, UXF-09 |
| Home classic — `#/home-classic` | `home.jsx`; legacy helpers `home-company-first.*`, `home-chart.*`, `home-drill.js`, `home-trend.js`; notice at `home.jsx:471-474` | Same Home reads as before (summary/monthly/fiscal periods); not in `EUR_PAGES` (`eur-choice.js:12-20`) | Old Home links to areas/reports/needs; old-Home notice link to `#/home`; no navigation-rail link (reachable by address) | Legacy company-currency amounts only | Kept for compatibility; notice present on all branches per AUD-203 fix; no Group EUR; no export | UXF-09 (maintain until owner approves removal) |
| Compare — `#/compare` | `compare-companies.jsx`, `compare-panels.jsx`, `compare-model.js`, `compare-data.js`, `compare-dialogs.jsx`, `compare-company-first.jsx`, `compare-common.jsx`, `home-styles.js` | `invoiced/summary`, `invoiced/supplierSpend`, `paid/summary`, `committed/summary`, `open-commitment/summary`, `fiscal-periods/Periods`, `po-counts/Companies`, `po-counts/Vendors`, `companies/myCompanies()` (`compare-data.js:9-14, 87-124`); docs `invoiced.md`, `paid.md`, `committed.md`, `open-commitment.md`, `fiscal-periods.md`, `po-counts.md`, `group-currency.md` | Metric toggles; company identity drawer; coverage/thresholds dialogs; order-volume rows link to `#/report/po-counts/rows?slice=...` (`compare-companies.jsx:134`); invoiced NON_PO links to Invoiced rows (`compare-panels.jsx:328,712`); cards link to Procurement/Projects/Supplier PO counts/Needs; Back to Home; company scope picker | Multiple measures per company, by currency/basis; supplier spend groups; vendor/PO counts; fiscal periods; no invoice or PO line list | Every source independent; no server paging/search; full returned rows loaded into client model; Group EUR server values; no export; performance sample in #58 brief (5406 words, 163 buttons, 6080px at 1440×900) | UXF-07 |
| Action centre (Needs you) — `#/needs` | `needs.jsx`, `needs-styles.js`; `incomplete-origin-eur.jsx`, `incomplete-origin-eur.js` | `incomplete-origin/Coverage`, `Groups`, `GroupsEur`; `/incomplete-origin/...`; docs `incomplete-origin.md`, `group-currency.md` | Task/category rows open explicit report destinations with focus; unresolved-origin links to Invoiced; `Open Invoiced report`; Overdue by company panel; back/refresh/retry | Only published exception check is incomplete invoice origin; queue count = returned Group rows; no Group EUR amounts? yes server `GroupsEur`; counts only; no invoice lines | Snapshot version pins Coverage/Groups; version conflict/unknown distinct from zero; no export, no drawer; categories with unpublished measures are marked awaiting data; project-margin category text is stale (section 4) | UXF-05, UXF-07, UXF-08 |
| Reports library — `#/reports` | `library.jsx`, `library-styles.js` | No service; uses `registry.js`, `areas.js`, `upcoming.jsx`; static definitions and questions | Area tiles, report buttons (open report with heading focus), star toggles; upcoming links; collapsed coming-later groups; search opens palette | Route/registry metadata only; no figures | Static screen; no scope panel; invisible admin entries; ready/held/upcoming grouping; no export | UXF-07, UXF-08 |
| My favourites — `#/favourites` | `library.jsx` (`FavouritesPage`), `favourites.js` | LocalStorage `jod-pinned-reports` + `jod-recent-reports`; no service | Report buttons open report; star unpin; browse reports; recent list | Pinned/recent report ids only; never data | Static; capped pins/recent; no export; no scope | UXF-07 |
| Downloads — `#/downloads` (also downloads modal) | `main.jsx` (`DownloadsContent`, anchor recording) | No service; session-only history of anchor downloads in memory | "Reports with exports" / "on-screen reports" buttons open reports; clear session list | Browser-requested file names/times only; file contents never stored | Session-only; no server folder; no export action here | UXF-07 (navigation consistency) |
| Information (reference) — `#/information`, `#/report/information` | `pages/information/index.jsx`, `styles.js` | `information/measures()`, `examples()`, `currencyPolicy()` (`srv/admin-information-service.cds/.ts`); docs measures and `group-currency.md` | Measure search; index jump buttons; expandable synthetic worked examples; tabs/scroll regions | Measure metadata (status, live version, live/loaded dates, definition), synthetic examples, currency policy text; no company data | Scope-free; live metadata not version-pinned; no export/drawer; **currency policy currently returns stale EUR-off text** (`srv/admin-information.ts:44-53`) | UXF-08 |
| Settings — `#/settings` + `appearance`, `access`, `companies`, `notifications` | `settings.jsx`, `settings-styles.js`; `home-layout.js`; `shell-preferences.js`, `preferences.js`, `number-format.js` | `companies/myAccess()` and `companies/myCompanies()` (shell result reused; no extra fetch); no measure data | Appearance: theme, amounts compact/exact, charts line/bars, spacing, header size, menu position, Home layout reorder/reset, pinned reports; Numbers & Currency preview/save/reset; Access role list/retry; Company codes list (opens scope picker; does not apply scope); Notifications static Coming later | Personal/browser preferences; role/access display; company list; no business amounts | Device/storage preferences and scoped number format; no export; validation messages; access states honest; Notifications no endpoint | UXF-03 (saved selection interplay), UXF-08 (no-overclaim) |
| Area — Procurement `#/area/procurement` | `area-page.jsx`, `area-page-styles.js`, `area-company-first.js`, `area-eur.jsx`, `area-eur.js`, `area-currency.js`, `area-trend.js`; `areas.js` row | Fetchers in `area-page.jsx:219-...`: `committed/summary`, `open-commitment/summary`, `po-counts/Companies`, `commitment-ageing/summary`; EUR variants; docs committed/open-commitment/po-counts/commitment-ageing | Reports panel links/pins; figure/chart links/buttons route to report ids (e.g. PO counts, Open Commitment, Commitment Ageing); open commitment line drawer where available; Needs you link; coverage/definition dialogs | Area headline/KPIs/charts from the returned service rows (first 200 per entity), each service own version; no cross-service snapshot | No export; per-panel states; EUR variant via server; first 200 rows; data dates per panel | UXF-05, UXF-07, UXF-08 |
| Area — Payables (Finance & Payables) `#/area/payables` | same area files; `areas.js` row | `invoiced/summary`, `paid/summary`, `fiscal-periods/Periods`, `payables-ageing/Coverage`+`Groups`, `invoice-timing/Coverage`, `incomplete-origin/Coverage`+`Groups`; EUR fetchers (`area-page.jsx:219-435`, `area-eur.jsx`) | Report links and drills to Invoiced, Payables Ageing, Invoice Timing, Fiscal Trend, Action centre; invoice monthly links to Invoiced rows (company currency); origin/breakdown buttons open report slices | Summary totals and group rows only; counts/days for timing; no transaction detail in area charts | No export; first 200 rows; per-source states; Group EUR variant; dashboard dates applied only to sources that accept them (`areas.js:91`) | UXF-05, UXF-07 |
| Area — Projects & Margins `#/area/projects` | same area files; `areas.js` row | `down-payment-chains/Coverage` + `Groups` (and EUR variant); `project-costs` not fetched by area; `areas.js` reports list includes project margin draft | Report links to DPC summary/list/project margin; DPC chart/table links to chain list; forecast unavailable cards | DPC FY2025 activity groups (no chain-level detail in area); no project margin summary in area | No export; first 200 rows; EUR variant; `areas.js` notes no status-grouped read and no reconciliation | UXF-04 (period dates shown), UXF-05, UXF-07, UXF-08 |
| Area — Suppliers `#/area/suppliers` | same area files; `areas.js` row | `invoiced/summary` + `invoiced/supplierSpend`, `po-counts/Vendors`; EUR variants | Report links to Supplier classes / Suppliers by PO count; supplier class chart/PO count chart links/selects; loaded-row sort controls; chart ranks returned groups | Supplier class buckets and vendor PO counts (first 200 returned); counts not spend | No export; `po-counts/Vendors` publication coverage dates; supplier names subject to role; no drill to PO list | UXF-05, UXF-07 |
| Area — Group finance `#/area/group-finance` | same area files; `areas.js` row | `invoiced/summary`, `invoiced/monthly`, `fiscal-periods/Periods`, `allocation/summary` + `Coverage`; EUR fetchers | Report links to Invoiced by company, Fiscal Trend, Allocation; monthly Invoiced bars link to Invoiced rows (company currency); allocation link; origin drill buttons | Company invoiced totals/periods; allocation summary/coverage; fiscal periods (K4 maps only ordinary periods) | No export; first 200 rows; EUR variant; no Quarter totals; no monthly average | UXF-01 (link pattern), UXF-07 |

### 2.3 Admin surfaces

| Surface / route | UI files | Backend / docs | Click targets → landing | Grain / source | State, paging, export | UXF |
|---|---|---|---|---|---|---|
| Admin hub `#/admin` and `#/admin/<id>` | `admin.jsx`, `admin-home.js`, `admin-home.jsx`, `admin-home-styles.js` | `companies/myAccess()` gate; registered admin pages | Hub tabs/sections; admin home cards (some available links, unavailable cards explain); blurbs/subsections | Roles/access and static admin card catalogue; no company data | Admin role gate on both client and server; checking/error/denied states; admin routes render hub only; no export | UXF-08 (stale text/capability checks) |
| Data Feeds `#/admin/data-feeds` | `pages/data-feeds/index.jsx`, `run-panel.jsx`, `diagnostics-panel.jsx`, `styles.js` | `feeds/feeds()`, `feeds/feed(table)`; `run/runs()`, `run/runNow`; `diagnostics/diagnosticsSummary()`, `measureProblems`, `exceptionReport`, `exceptionReportCsv`, `runLogCsv` (`srv/admin-feeds*`, `srv/admin-diagnostics*`, `srv/run-service.*`) | Tabs Run & publish / Data catalogue / Exceptions (only when allowed); status tiles filter catalogue; feed row details; Start run / resume/canary/rebuild with confirm; refresh/retry; exceptions diagnostics; CSV exports for exception report (audited, no 5k cap) and run log | Feed catalogue metadata, run rows/status/progress/measures, problem groups and bounded records; no business amounts | `runNow` owner-only operation behind server `DASH_Admin` and CSRF; 409 RunInProgress; diagnostics gated by runtime setting; run rows 20 newest; no catalogue export | UXF-08 (capability labels only) |
| Snapshots `#/admin/snapshots` | `pages/snapshots/index.jsx`, `styles.js` | `snapshots/overview()`, `snapshots/versions(measure)`, actions `rollbackMeasure`, `republishMeasure` (`srv/admin-snapshots-service.*`, `srv/admin-snapshots.ts`, `srv/audit.ts`); docs/registry | Measure "View versions" opens history; **Roll back / Publish again buttons and confirmation dialog call server actions** (`index.jsx:44-58,121-129,283-364`); refresh/retry | Version status/timestamps, problem group names only; no amounts | `DASH_Admin` server gate; live overview/history not `expected_version` pinned; rollback/republish server validates pair and writes audited action; no exports | UXF-08 (registry and route map say rollback UI absent — stale) |
| Report rules `#/admin/admin-rules` | `pages/admin-rules/index.jsx`, `model.js`, `handoff.js`, `styles.js`; `pages/admin-settings/rules/AppliedRule.jsx`, `Catalogue.jsx` | `rules/catalogue()` (`srv/rules-service.*`, `srv/rules/**`); definitions/registry; docs `docs/business-rules/administration-centre-contract.md` | Search/filters/sort/paginate catalogue; row opens rule drawer; Settings handoff links; Refresh/Retry | Rule descriptors/metadata, no copied report values; consumer status and notes | `DASH_Admin` gate; client-side filter/sort/paging (25/page); no edit in catalogue; no export; rules catalogue has stale Group EUR items (section 4) | UXF-08 |
| Admin Settings `#/admin/admin-settings` | `pages/admin-settings/index.jsx`, `styles.js`, `rules/*`, `AccountList.jsx`, `PartnerList.jsx`, `CsvList.jsx` and `.js` clients | `settings/list()`, `settings/set`, `settings/reset`; `rules/catalogue()`; intercompany accounts/partners list/upload services; `admin-eur-status.ts` / rules status; docs admin contract, group-currency | Refresh/retry; per-setting editor; reset/save; technical reference; intercompany account list CSV upload; partner list upload; EUR rate type status field in rules/status component | Settings values/defaults/change actor/time; global configuration; no business rows | `DASH_Admin`; CSRF on writes; server validation; errors keep draft; audited; no export | UXF-04 (admin source naming), UXF-08 |
| Users & Access `#/admin/users-access` | `pages/users-access/index.jsx`, `styles.js` | `access-admin/Users`, `Companies`, actions `setUser`, `setCompanies`; `companies/myCompanies()` choices (`srv/access-admin*`, shared `srv/access.ts`) | Refresh; user role/enable editor + Save; company grant editor + Save; Add user; next-page buttons for Users/Companies; client search loaded users | `AppUsers` and `UserCompanies`; roles viewer/analyst/technical/admin; no measure data | `DASH_Admin`; CSRF on actions; admins can assign only companies they hold (decisions 26/29); users/companies pages `$top=200` with explicit next; no export | UXF-08 (text only) |
| Upcoming destinations `#/upcoming/<id>` and not-found | `upcoming.jsx`; `main.jsx`; `router.js` | No service; static entries; docs registry | Back button; static description; no action | Static coming-later list; some entries are stale (section 4) | No data, no export; unknown route renders not-found panel | UXF-08 |

### 2.4 Report routes (21)

Paths in this table are relative to `app/dashboard/pages/<id>/` for UI files unless noted.
Backend paths are relative to repo root. Each row names the measure docs read.

| Route / id (area) | UI files | Backend service/CDS and data layer; measure docs | Current click targets → where they land | Transaction grain and source fields available today | Status / coverage / paging / export facts | UXF |
|---|---|---|---|---|---|---|
| `#/report/po-overview` (procurement) | `index.jsx`, `eur.jsx`, `procurement-cf.js`, `styles.js` | `srv/po-counts-service.*`, `srv/open-commitment-service.*`, `srv/commitment-ageing-service.*`, `srv/lifecycle-service.*`, `srv/po-ageing-service.cds/.ts`; `db/core-{po-counts,open-commitment,commitment-ageing,lifecycle}.cds`, `db/mart-{po-counts,open-commitment,commitment-ageing,lifecycle}.cds`; docs `po-counts.md`, `open-commitment.md`, `commitment-ageing.md`, `lifecycle.md`, `group-currency.md` | Company bars set server company slice across cards; per-card More; ageing group Expand; View those POs opens in-page ageing line table (`index.jsx:680-704,1573-1641`); links to Committed, Open Commitment, Received (`:979,1000,1424,1437`); tabs Overview/Rows/Exports; exports per dataset | Four independent services: PO counts (company header/line counts), Open Commitment groups (company/category/basis/currency/open amount/line_count), Commitment Ageing Coverage + groups, Lifecycle status groups (company/group_kind/category/dimension/status/currency/line_count/document_net); ageing line detail = `mart.CommitmentAgeingLines` fields document/line key, date, age, bucket, open document/local only | Each card has own version/readiness; no shared snapshot; company slice filters each service; per-service exports (CSV/XLSX) coverage/groups/statuses at that version; ageing line detail paged via `PoAgeingService.detail`; Group EUR ageing lines blocked; no PO item text/supplier/qty/history | UXF-05, UXF-07, UXF-08 |
| `#/report/po-counts` (procurement) | `index.jsx`, `styles.js` | `srv/po-counts-service.*`; `srv/measures/po-counts.ts`; `db/core-po-counts.cds`, `db/mart-po-counts.cds`; docs `po-counts.md` | Company chart bars filter Companies/Vendors by company (`index.jsx:172-201`); Rows table sort/filter; tabs; CSV/XLSX export companies/vendors; back Procurement | Counts only: Companies (company, coverage dates, po_headers, po_lines); Vendors (company, vendor_code/name where allowed, currency, coverage dates, po_count); no amounts, no PO line list | One version pins both datasets and exports; `$top=200`-style paging in table/load more; slice on company; export full company scope; no transaction detail | UXF-05, UXF-07, UXF-08 |
| `#/report/committed` (procurement) | `index.jsx`, `eur.jsx`, `styles.js` | `srv/committed-service.cds/.ts`; `srv/measures/committed.ts`, `srv/core-committed.ts`; `db/core-committed.cds`, `db/mart-committed.cds`; docs `committed.md`, `group-currency.md` | Company chips set slice; shared Rows table filters/pagination; tabs; exports require complete date range; back Procurement | `CommittedLines`: company, PO document_date, document_key, line_key, category, amount_document/currency_document, amount_local/currency_local and EUR fields; summary totals; monthly; no supplier/qty or PO item description | Version pinned Lines/exports; `$top=200`/paged rows with Load more; complete date range required for export; Group EUR view (`LinesEur`) and exports; no row drawer | UXF-05, UXF-07, UXF-08 |
| `#/report/open-commitment` (procurement) | `index.jsx`, `eur.jsx`, `eur-chart.jsx`, `bars.js`, `items.jsx`, `items-request.js`, `styles.js` | `srv/open-commitment-service.cds/.ts`, `srv/open-commitment-eur.ts`, `srv/open-commitment-detail-service.cds/.ts` and `open-commitment-detail-*.ts` (`check`, `query`, `eur`), `srv/po-ledger.ts`; `db/core-open-commitment.cds`, `db/core-commitment-ageing.cds`, `db/mart-open-commitment.cds`, `db/mart-commitment-ageing.cds`; docs `open-commitment.md`, `commitment-ageing.md`, `drill-down-pilot-contract.md`, `group-currency.md` | Company chart bars slice Groups; `View items` beside a PO group opens in-page OrderItems table (`index.jsx:474-487,589-600`); OrderItems has server filters/search/sort/paging, Back to totals; tabs Overview/Rows/Exports; exports groups CSV/XLSX; **document/history actions are not wired**; back Procurement | Groups: company, category, basis, currency, open_commitment, line_count. Order lines via `explore`: document/line keys, document date, age days/bucket, open/ordered/received/invoiced amounts (document/local or EUR), supplier code/name (role), purchasing group, delivery/final/no-invoice/return flags, row check; `document` action has assignments and delivery dates; `history` action has dated receipt/invoice rows. Proof P1-P8 runs per request/company, WAITING where incomplete | Groups version-pinned with exports; OrderItems uses server paging/marker, filters/search, no export (`items.jsx:255`), no document/history buttons; Group EUR line view uses EUR amounts; parent total/count shown above rows; empty-vs-unavailable distinct | UXF-04, UXF-05, UXF-07 |
| `#/report/commitment-ageing` (procurement) | `index.jsx`, `eur.jsx`, `styles.js` | `srv/commitment-ageing-service.cds/.ts`, `srv/commitment-ageing-summary.ts`, `srv/commitment-ageing-eur.ts`, `srv/measures/commitmentAgeing.ts`, `srv/core-commitment-ageing.ts`; `db/core-commitment-ageing.cds`, `db/mart-commitment-ageing.cds`; docs `commitment-ageing.md`, `group-currency.md` | Chart bars set company/basis/currency/category/bucket slice on Rows (`index.jsx:396-417,441-477,680`); shared row tables sort/filter; tabs; exports Coverage/Groups; back Procurement | Coverage: business_date, time_zone, metric_revision, lookback days, included/outside/truncated counts; Groups: company, basis, currency, category, bucket, open_commitment, lines; service also exposes `Lines`/`LinesEur` (complete single-company line list) and `exportLines`/`exportLinesEur`; EUR fields stored in core Lines; page does not call them | One snapshot version pins Coverage/Groups/exports; `$top=200` Load more; chart slice; exports coverage/groups CSV/XLSX; no Lines on page, no drawer, no routeTab/routeSlice binding at present | UXF-04, UXF-05, UXF-08 |
| `#/report/received` (procurement) | `index.jsx`, `eur.jsx`, `styles.js` | `srv/received-service.cds/.ts`, `srv/received-eur.ts`, `srv/received-publish.ts`, `srv/received-diagnosis.ts`, `srv/received-exceptions.ts`, `srv/measures/received.ts`, `srv/core-received.ts`; `db/core-received.cds`, `db/mart-received.cds`; docs `received.md`, `group-currency.md`, `blank-source-values.md` | Event row opens drawer (`index.jsx:187-268`); drawer/row action sets company+document currency slice; shared Rows filters/paging; tabs; exportEvents CSV/XLSX; back Procurement | `ReceivedEvents`: company, posting_date, document_key, line_key, year_key, receipt_key, receipt_line, account_assignment, amount_document/currency_document, amount_local/currency_local, EUR fields; valuation uses PO current price (BPMNG × NETPR × PEINH) and local rate; no supplier/PO description/qty UoM | Displayed version pins Events/exports; server rows paged; drawer line facts; export full scope at version; no full-page detail or deep link binding (page keeps local tab/slice state); Group EUR lines/totals/EUR export are in service | UXF-05, UXF-07, UXF-08 |
| `#/report/people` (procurement) | `index.jsx`, `eur.jsx`, `styles.js` | `srv/people-service.cds/.ts`, `srv/people-eur.ts`, `srv/people-publish.ts`, `srv/measures/people.ts`, `srv/core-people.ts`; `db/core-people.cds`, `db/mart-people.cds`; docs `people.md`, `group-currency.md` | Shared ReportRows with server paging/sort for Coverage, Groups, Creators (creator rows only when setting on), Group EUR variant; refresh/retry; tabs; no drawer/no drill | Coverage per company (period dates, state, counts, reason); Groups per company/document_kind/classification/currency_code/amount_text/documents; Creators per company/creator/class/currency; EUR groups/creators; source raw `EKKO`/`EBAN`/`T024` creator wiring; no PR source path; no creator emails displayed | Version pins reads; server paging/sort via ReportRows; no export functions; no slice; Group EUR exists in service/page; creator privacy flags; first-load `Coverage` queries and service version handling | UXF-05, UXF-07, UXF-08 |
| `#/report/supplier-po-counts` (suppliers) | `index.jsx`, `present.js`, `styles.js` | `srv/po-counts-service.cds/.ts` (`Vendors`, `exportVendors`); `srv/measures/po-counts.ts`; `db/core-po-counts.cds`, `db/mart-po-counts.cds`; docs `po-counts.md` | Currency chips select returned currency (presentation); chart top groups; table sort/pager; loaded-row search; tabs; exports vendors CSV/XLSX; back Suppliers | Vendor count groups: company_code, vendor_code, vendor_name (roles), currency, coverage date_from/date_to, po_count; counts only, no PO line list | Reads all pages with `PAGE_SIZE=1000` and version pin; client pager/sort/search over loaded rows; export full company scope; no server slice; no drawer | UXF-05, UXF-07, UXF-08 |
| `#/report/invoiced` (payables) | `index.jsx`, `eur.jsx`, `view.js`, `styles.js` | `srv/invoiced-service.cds/.ts`, `srv/invoiced.ts`, `srv/invoiced-eur.ts`, `srv/measures/...`; `db/core.cds` (`InvoiceLines`), `db/mart.cds` (`InvoiceLines`, `InvoiceLinesEur`); docs `invoiced.md`, `supplier-classes.md`, `group-currency.md` | Company bars and supplier-class bars/chips set slice (company/month/basis/currency/origin/bucket); row `Details` opens invoice line drawer (`index.jsx:774,1158-1192,1510`); tabs Overview/Rows/Exports with routeTab/routeSlice/onRouteState bound (`:912`); exports Lines/LinesEur; explore links to supplier classes/related reports; back Payables | Invoice line: company, posting_date, document_key, line_key, origin (PO/NON_PO), event_kind, net_document/currency_document, net_local/currency_local, reversal_document/line, document_type, supplier_key, EUR fields (`eur_*`, original, rate date/source); summary totals by company/basis/currency/origin; supplierSpend buckets | Summary version pins Lines/supplierSpend/exports; server paging/filter/sort with shared ReportRows; loaded-row search; drawer line facts (no full-page target); exports version-pinned CSV/XLSX full scope; upstream data has version/readiness/partial/wrong-period states; Group EUR view through LinesEur/exportLinesEur | UXF-01, UXF-02, UXF-05, UXF-07, UXF-08 |
| `#/report/paid` (payables) | `index.jsx`, `eur.jsx`, `view.js`, `styles.js` | `srv/paid-service.cds/.ts`, `srv/paid-eur.ts`, `srv/paid-publish.ts`, `srv/measures/paid.ts`, `srv/core-paid.ts`; `db/core-paid.cds`, `db/mart-paid.cds`; docs `paid.md`, `group-currency.md` | Paid chart bars set company/basis/currency slice (`index.jsx:293-365`); row opens Paid line drawer (`:198-252`); tabs and exports; back Payables; Group EUR variant | `PaidLines`: company, month (event month), basis, currency, entry_class, source_year, payment_key, line_key, event_key, amount, plus document/local currency, EUR fields; entry classes VENDOR_PAYMENT, NON_CASH_21, UNCLASSIFIED, DOWN_PAYMENT; no supplier/document number/posting key in published line; summary/monthly/EUR lines | Version pinning on Lines paging/summary/export; Rows shared table paging/filter/sort with loaded search; drawer line facts; exports require complete date range and cover full month scope; Net Paid withheld; Group EUR view/export; no routeSlice (tab binding only) | UXF-05, UXF-07, UXF-08 |
| `#/report/invoice-timing` (payables) | `timing/index.jsx`, `view.js`, `styles.js` | `srv/timing-service.cds/.ts`, `srv/timing-publish.ts`, `srv/measures/timing.ts`, `srv/core-timing.ts`; `db/core-timing.cds` (`Coverage`, `Groups`, `TimingPairs`), `db/mart-timing.cds`; docs `timing.md` | Company bars set company slice (`timing/index.jsx:320-366`); rows open drawer (`:214-314`); filters/sort; tabs; exports Coverage/Groups CSV/XLSX; back Payables | Coverage counts per company (source invoices, pair rows, ambiguous invoices); Groups per company/revision/definition with status/measured/unknown/ambiguous/median/exception counts/bounds; `core.TimingPairs` holds per-pair document/line dates but is not exposed in mart/service | Coverage snapshot version pins Groups/exports; `$top=200` paging; drawer per company/group; exports Coverage/Groups only (not pair list); dashboard dates ignored; Group EUR is a no-amount report (choice says no amounts) | UXF-05, UXF-07, UXF-08 |
| `#/report/payables-ageing` (payables) | `index.jsx`, `eur.jsx`, `view.js`, `styles.js` | `srv/payables-ageing-service.cds/.ts`, `srv/payables-ageing-eur.ts`, `srv/payables-ageing-publish.ts`, `srv/measures/payablesAgeing.ts`; `db/core-payables-ageing.cds`, `db/mart-payables-ageing.cds`; docs `payables-ageing.md`, `group-currency.md` | Ageing chart bars/chips set company/basis/currency/bucket filters (`index.jsx:404-475`); shared tables sort/filter; tabs; Exports tab explicitly unsupported; back Payables | Coverage: company/basis/currency, age_basis, as_of, source/open/cleared/eligible/zero counts; Groups: company/basis/currency/bucket, age_basis, as_of, total_text, line_count; EUR group lines anonymous; **no item keys/vendor/document in published mart**; source raw `BSIK/BSAK/BKPF/T001/TCURX` used by run-now (posting-date age only) | Version pinning on Coverage/Groups; dashboard dates ignored; filter/slice server predicates; no export functions (`AGEING_EXPORTS_REASON`); no drawer; `age_basis`/`as_of` verbatim; FBL1N-style item list is not stored | UXF-05, UXF-07, UXF-08 |
| `#/report/recoverable-money` (payables) | `index.jsx`, `present.js`, `styles.js` | `srv/recoverable-money-service.cds/.ts` (read-only Coverage/Totals/Duplicates/Credits/Advances only; no actions/export), `srv/recoverable-money-publish.ts`, `srv/core-recoverable-money.ts`; `db/core-recoverable-money.cds`, `db/mart-recoverable-money.cds`; docs `recoverable-money.md` | Tabs Overview/Rows/Exports and refresh/retry only; no row click/drawer; explore links to Payables Ageing and Invoiced (`index.jsx:417-420`); back Payables | Coverage counts by company; Totals by company/category/currency amount_text/item_count; Duplicates by company/group/supplier/invoice reference/currency/document and duplicate amount/count/dates/documents string; Credits/Advances item rows company/document/line/supplier/posting date/currency/amount/special G/L; document currency only; no supplier names; no local/EUR; documents string truncation possible | `PAGE_SIZE=200` `$top` only, no paging/skip; no server search/sort; same version across entities; no export (`index.jsx:375-376,411`); header `As of —` when coverage rows have multiple as_of values (`:270-272,283,297`); no document-level link | UXF-04, UXF-06, UXF-07 |
| `#/report/intercompany` (payables) | `index.jsx`, `eur.jsx`, `items.jsx`, `shared.jsx`, `styles.js`, `words.js` | `srv/intercompany-service.cds/.ts`, `srv/intercompany-service-eur.ts`, `srv/intercompany-export.ts`, `srv/intercompany-build.ts`, `srv/intercompany-list-store.ts`, `srv/intercompany-outside-eur.ts`, `srv/measures/intercompany*.ts`; `db/core-intercompany.cds` (`IntercompanyLines`, `Accounts`, `Links`, `Pairs`, `Points`, `Partners`, `Excluded`, `Builds`; service reads core/actions; no `mart-intercompany.cds` in tree); docs `intercompany.md`, `group-currency.md` | Pair table company links open PairView (`index.jsx:46-68,199-261`); amount/`Lines` buttons open Items lines table (`index.jsx:31-33,236-238`); line row opens Document (`items.jsx:45-78,125-141`); Back to lines/pair/all pairs; pair export CSV/XLSX (`index.jsx:102-130`); no tabs other than Overview (`:363`); no pair paging/search | Overview: booked invoices by company/currency/state/nature; pairs by seller/buyer/currency/state with sold/bought/difference/outcome/paid; lines include document number/year/item, partner, nature, route, currency, amount/local, order, match label, clearing; Document view returns own lines, partner document lines if authorized (`partner_book`), same-order chain; access masking (`NO_ACCESS`); migration/stepped nature rules | One live version; `WAITING` when totals/lines disagree; action results hold data in memory (not URL/storage); lines Rows paged 25/50/100 with server paging; Document detail; pair export version-pinned; no export for lines/pair view; dense all-pairs table; one-side masking preserved | UXF-05, UXF-07 |
| `#/report/down-payment-summary` (projects) | `down-payment-summary/index.jsx`, `eur.jsx`, `present.js`, `styles.js` | `srv/dpc-service.cds/.ts`, `srv/dpc-publish.ts`, `srv/eur-dpc.ts`, `srv/measures/downPaymentChains.ts`; `db/core-dpc.cds`, `db/mart-dpc.cds`; docs `down-payment-chains.md`, `group-currency.md` | Certified chart bars set company+currency slice and jump Rows (`index.jsx:325-365,455`); loaded-row search; load More Coverage/Groups; explore link to Down Payment Chain List (`:789,855-856`); tabs; exports Coverage/Groups CSV/XLSX; back Projects | Coverage: period_from/through, running_from/through, row counts per company; Groups: company/currency, seven period measures (certified_period, awaiting_release, released, payable, retention_held, paid, still_to_pay), certified_running_total separate, reconciliation diagnostics, contributing_row_keys string plus child `DpcGroupKeys`; EUR Groups aggregate company/rate_type | Coverage+Groups snapshot version pins reads/exports; `$top=200` Load more; chart slice company/currency; exports coverage/groups; no chain-level/drawer from summary; no Group EUR chain details on this page (EUR aggregate); FY2025 activity only, not closing balance | UXF-04, UXF-05, UXF-07, UXF-08 |
| `#/report/dpc-chain-list` (projects) | `dpc-chain-list/index.jsx`, `eur.jsx`, `identity.js`, `present.js`, `styles.js` | `srv/dpc-service.cds/.ts` (`Chains`, `ChainsEur`, `exportChains`, `exportChainsEur`), `srv/measures/downPaymentChains.ts`, `srv/eur-dpc.ts`; `db/core-dpc.cds` (`DpcChains`, `DpcChainKeys`, `DpcChainsEur`), `db/mart-dpc.cds`; docs `down-payment-chains.md`, `group-currency.md` | Certified chart bars slice company+currency (`index.jsx:247-305`); loaded-row search; Rows paging / More chains; explore link to summary (`:674`); tabs/exports Chains CSV/XLSX; back Projects | One row per chain: company, currency, chain_id, purchase_order, purchase_order_item, vendor_code, flags, seven period measures, certified_running_total; contributing keys in `DpcChainKeys` child (list page requests fields; key identity checked); EUR rows shown via chain row from `ChainsEur`/`eur.jsx`; no date field, vendor name not on list; no segment/document rows | Live version pins later pages/exports; server `$top=200` paging; loaded-row search/sort; chart bars; exports Chains (CSV/XLSX); no drawer or per-chain detail; Group EUR chain view; no segment/document view | UXF-05, UXF-07, UXF-08 |
| `#/report/supplier-classes` (suppliers) | `index.jsx`, `eur.jsx`, `present.js`, `styles.js` | `srv/invoiced-service.cds/.ts` (`summary`, `supplierSpend`, EUR variants), `srv/measures/supplier-classes.ts`, `srv/invoiced-eur.ts`; `db/core.cds` `InvoiceLines`; docs `supplier-classes.md`, `invoiced.md`, `group-currency.md` | Group chips select loaded company/basis/currency group (presentation only; `index.jsx:651`), client sort controls; class label/buckets display; loaded-row search; link to Invoiced report (`:633,811`); tabs/Overview/Rows/Exports; back Suppliers | Invoiced summary groups by company/basis/currency/origin; supplier spend groups per company/basis/currency with six exclusive buckets (CREDITOR, SUBCONTRACTOR, INTERNAL_EMPLOYEE, INTERCOMPANY, PROVISIONAL_OTHER, UNCLASSIFIED) exact amounts; no class field on `InvoiceLines` and no class→line slice; EUR groups via `supplierSpend` currency_view | Summary version pins supplierSpend; summary readiness/coverage; too-many-rows explanation; no class-bucket export (Exports tab says use Invoiced Lines export); no drawer; no server slice/paging; Group EUR pages show server EUR groups with own bucket values; no browser totals | UXF-05, UXF-07, UXF-08 |
| `#/report/fiscal-trend` (group-finance) | `index.jsx`, `eur.jsx`, `present.js`, `styles.js` | `srv/fiscal-service.cds/.ts`, `srv/fiscal-publish.ts`, `srv/measures/fiscal-periods.ts`, `srv/core-fiscal.ts`; `db/core-fiscal.cds`, `db/mart-fiscal.cds`; docs `fiscal-periods.md`, `group-currency.md` | Server sort/filter (`fiscal_year`, `basis`), chips/filters, loaded-row search; shared rows paging; tabs/exports Periods CSV/XLSX (incl. EUR); explore links; back Group finance | `FiscalPeriodTotals`: company, fiscal_year, fiscal_period, basis, currency, origin, total, lines; EUR periods per rate_type; K4 mapping only period 1-12 to calendar months; special periods 13-16 have no dates and stay separate; no Quarter totals | Version-pins paging/sorting/export; 200-row server pages; dashboards dates ignored; no slice; server compare/trend declared but compare control unwired (per registry); no drawer | UXF-07, UXF-08 |
| `#/report/invoiced-by-company` (group-finance) | `index.jsx`, `present.js`, `styles.js` | `srv/invoiced-service.cds/.ts` (`summary` only), `db/core.cds` `InvoiceLines`; docs `invoiced.md` | Basis/currency chips select loaded combination; loaded-row search; selected bar link opens Invoiced with company/basis/currency/origin slice (`index.jsx:438`, `invoiceLinkFor`); tabs; exports unsupported; explore links; back Group finance | Invoiced summary rows only: company, basis, currency, origin, total, lines; no invoice line list; no Group EUR on this page | Summary version/readiness/coverage/not_published; no export (summary service has no export function for totals); no drawer; no routeSlice; dashboard posting dates applied to summary; Group EUR not exposed here though Invoiced summary has an EUR contract (stale registry rationale) | UXF-05, UXF-07, UXF-08 |
| `#/report/allocation` (group-finance) | `index.jsx`, `eur.jsx`, `logic.js`, `styles.js` | `srv/allocation-service.cds/.ts`, `srv/allocation-publish.ts`, `srv/measures/allocation.ts`, `srv/measures/costGroups.ts`; `db/core-allocation.cds`, `db/mart-allocation.cds`; docs `allocation.md`, `group-currency.md` | Summary/filter options; Rows server-paged Groups and Lines with filters/sort/count/loaded search (`index.jsx:553-605`); export dialog confirm; exports Coverage/Groups/Lines incl. EUR; directory links to Group finance; tabs; no drawer | Coverage: company source/account line counts; Groups: company/basis/currency/category source/allocated counts/totals; Lines: company/document/line/basis/account_line/category/currency/cost_center/wbs_element/gl_account, 19 carried EKKN fields, amount and EUR fields; planned PO-line split once across account lines; synthetic calculation (not SAP-reconciled); no individual actual posting allocation | Live-version pinning across summary/filterOptions/Coverage/Groups/Lines/exports; 409/424; `$top=200` bootstrap then server rows; filter options cover every scoped published group; exports version-pinned full company scope; no drawer; no routeSlice; dashboard dates ignored | UXF-05, UXF-07, UXF-08 |
| `#/report/project-costs` (projects; title "Project margin (draft)") | `index.jsx`, `logic.js`, `styles.js` | `srv/project-costs-service.cds/.ts`, `srv/project-costs-build.ts`, `srv/project-costs-order-lines.ts`, `srv/project-costs-publish.ts`, `srv/measures/projectFigures.ts`, `srv/measures/costGroups.ts`; `db/core-project-costs.cds`, `db/mart-project-costs.cds`; docs `project-costs.md` | Project search (number/name), sort options, First/Next marker paging (`index.jsx:333-391`); project row opens project detail; WBS element selection toggles lines; Show/Hide 2025 lines (`:104,134`); First/Next order lines paging; exports Projects/Cost and revenue lines via CSV/XLSX (`:399-435`); tabs Overview/Exports; no explicit ReportFrame backHref (shell breadcrumb supplies navigation) | `ProjectCostLines`: company, project, wbs, cost_element, fiscal_year, revenue, cost, requisition, purchase_order (EUR as SAP stores it, ledger 0001); `ProjectCostTotals`: project/WBS rollups incl. margin/margin % and loaded-year columns; `ProjectCostOrderLines`: allocated order-line share with received/invoiced/open split; no individual SAP postings or monthly records; no WBS tree in UI; no FI/CO posting list | Service actions `projects`, `project`, `lines`, `orderLines` re-add and check scope/version/audit; `WAITING` on stored-lines/totals mismatch; project paging 50; order lines paging 50; exports project/line files version-pinned CSV/XLSX, names only for name roles; draft not Finance-confirmed; no consolidation; Group EUR setting does not apply (stored EUR) | UXF-05, UXF-07, UXF-08 |

## 3. Gap matrix mapped to UXF-01..09

Each item records the current behaviour from source, what is missing against the owner's
required outcome, what source fields/tables exist today, and the smallest feasible slice for a
wave. "Owner approval" marks anything that would need a new extract, allow-list, year, load or
business-definition decision; no widening is proposed here.

### UXF-01 — Home month drill in Group EUR (P1)

- **Current (source):** `home-next/months.jsx:56` deliberately renders a plain month label when
  `eur` is true (`{eur || !values.invoiced ? monthLabel(month) : <a href={invoicedDrillHash(...)}>`);
  `home-next/trend.jsx:195-200` does the same in the monthly amounts dialog. The company-currency
  path builds `#/report/invoiced/rows?slice=...` with `company`, `month`, `basis=LOCAL`,
  `currency` via `home-company-first.js:962-972`. Home already records return position for
  report links (`home-next/return-position.js`, `home-next/index.jsx:221-224,403-407`).
  Invoiced Rows binds `routeTab`/`routeSlice` (`pages/invoiced/index.jsx:912` and
  `:164-271,1158-1192`), filters posting month server-side and has Back behaviour through shell
  navigation.
- **Missing:** a clickable Group EUR month label that opens the same-scope Invoiced line list in
  the EUR view at the same version/rate type/period, with the EUR slice expressed server-side
  (never silently substituting local-currency rows), and a Back that restores filters/sort/page/
  scroll/focus. Also needs the chart/axis month labels and dialog months to behave consistently
  with the month table.
- **Source/fields:** `core.InvoiceLines` / `mart.InvoiceLines` already hold `posting_date`,
  `company_code`, `document_key`, `line_key`, `origin`, `net_document`/`net_local` and EUR
  fields; `mart.InvoiceLinesEur` / `InvoicedService.LinesEur` and `exportLinesEur` exist; the
  `month`/date bounds already work in Rows. No new SAP field or load is needed. Rate type/date
  source is already returned by the EUR services (`srv/eur-read.ts`, `eur-view.js`).
- **Smallest feasible slice (Wave 1):** Home UI link for EUR months + Invoiced EUR rows slice
  handling. Ownership touchpoint: Home owns `home-next/**`; Invoiced page is Finance-family
  owned, so either the coordinator grants the small `pages/invoiced/**` slice to the Wave 1
  blocker owner or Finance owner lands the EUR-slice support first. Synthetic regression must
  prove the link includes EUR view/version/company/month and that pre-fix (EUR label has no
  link / local fallback) fails; e2e checks Back preserves state.
- **No owner approval needed** for data; approval only if EUR line detail requires a new
  endpoint beyond the existing LinesEur/Lines service.

### UXF-02 — Home month table books-currency Invoiced column (P1)

- **Current (source):** `home-next/index.jsx:230-234` passes the same `view` and `eur` to three
  `useMeasure` monthly reads (`/invoiced/monthly`, `/paid/monthly`, `/committed/monthly`);
  `home-next/trend-model.js:39-75` (`shownRows`, `chartView`) resolves **one currency** for all
  series (`currency = ...`; `byMonth` filters rows by that one currency); `months.jsx:12-13`
  builds `chartView` for one company with its currency; header `months.jsx:49` prints
  `${item.label}, ${months.currency}` and `months.jsx:15-16,49,62` uses that single currency.
  In the EUR view a non-EUR company therefore shows only EUR columns, not an additional
  books-currency Invoiced column.
- **Missing:** for a non-EUR company in Group EUR, add an Invoiced column in the company's
  books/local currency alongside the EUR columns (and label it separately), from compatible
  server series over the same company/month/population, without browser conversion or adding
  the two. No change to approved definitions; same version.
- **Source/fields:** `InvoiceLines` stores both `net_document`/`net_local` and `eur_*`; the
  Invoiced service already computes `monthly` for company currency (`srv/invoiced.ts`
  `summariseMonthly`, `srv/invoiced-service.cds` `monthly`) and EUR monthly
  (`srv/invoiced-eur.ts`, `srv/invoiced-service.ts:70-72`), pinned by `expected_version`.
  Existing data is sufficient; no new source fields or load.
- **Smallest feasible slice (Wave 1):** add/prove a paired server series for the Home month
  table (new small `srv/home-series-service.cds/.ts` preferred to avoid owning Invoiced
  service; or extend `monthly` if coordinator assigns it) returning both EUR and books-currency
  Invoiced series for the same company/month/version; update `home-next/month*.jsx`/
  `trend-model.js` to carry and label both; no conversion in browser. Tests: synthetic non-EUR
  company in Group EUR shows both labeled columns; values compare to server series; different
  versions are refused; browser never adds/converts. Existing `/invoiced/monthly` alone cannot
  return both views in one response; two separate calls would need explicit same-version proof
  and are less safe than a paired server endpoint.
- **No new extract/load.** If the coordinator prefers extending the existing Invoiced service,
  assign `srv/invoiced-service.cds/.ts` and `srv/invoiced*.ts` to that backend slice for Wave 1
  only; otherwise keep it in Finance family.

### UXF-03 — Home first-visit default Group EUR (P1)

- **Current (source):** `eur-choice.js:27-34` `readEurChoice` returns true only when the hash
  contains `currency=EUR` or `sessionStorage['jod-group-eur'] === '1'`; otherwise false.
  `writeEurChoice` (`:36-43`) writes `'1'` for chosen and removes the key when false.
  `main.jsx:438` initializes `groupEur` from it; `main.jsx:905-911` writes the choice and
  appends/removes `currency=EUR` in the address; `seenEntry`/`markEntry` (`eur-choice.js:47-51`)
  distinguish new URL entries. Therefore a brand-new browser opens company currency, not Group
  EUR.
- **Missing:** default to Group EUR whenever no choice has been saved or supplied in the URL;
  preserve explicit Company currency, explicit URL choice and saved selection; use a
  persistence value that distinguishes "explicit EUR" from "unset/default" and "explicit
  company"; test new vs returning browser and explicit URL/saved selection. Distinguish
  `#/home-classic` (never EUR) and report pages in `EUR_PAGES` (`eur-choice.js:4-20`).
- **Source/fields:** browser-only (`sessionStorage`/URL), no server data or schema. No new
  field.
- **Smallest feasible slice (Wave 1):** change `eur-choice.js` persistence semantics
  (`'1'` explicit EUR, `'0'` explicit company, absent = default true for EUR-capable routes;
  keep explicit address `currency=EUR`; check `seenEntry` for new entries). Shell integration
  point in `main.jsx:438,905-911` belongs to the Shell owner; Home owner supplies the API
  contract and tests. Because other pages import `eur-choice.js`, only the Home/currency owner
  edits it and all other slices consume it unchanged. Synthetic unit/e2e: fresh storage opens
  Home in Group EUR; explicit company persists across reload; explicit URL EUR overrides;
  explicit saved company is not overwritten by default; pages outside `EUR_PAGES` keep their
  own currency; old Home stays company currency.

### UXF-04 — Real key/as-of date and consistent header in EUR (P1)

- **Current (source):**
  - Home Open Commitment figure (`home-next/model.js:21-24`) uses `dates: 'No date range
    applies'`; `home-next/index.jsx:238-240` uses `figure.dates` for non-periodic figures and
    never reads the server's `key_date`. The Open Commitment service **does** return `key_date`
    (`srv/open-commitment-service.cds:31`, `srv/open-commitment-service.ts:65`) and the age card
    uses `age.keyDate` from Commitment Ageing (`home-next/age-model.js:155`,
    `home-next/cards.jsx:63-73`), so the headline and age card disagree.
  - Recoverable Money top passes `null` when coverage rows have more than one `as_of`:
    `pages/recoverable-money/index.jsx:270-272` builds `asOfDescription` as `'as-of date per
    coverage row'`, then `:283,297` pass `null` for that case to `asOfText`, producing
    `As of: —`, while the Coverage table body shows each row's `as_of` (`:186-215`, `:199`).
    The report frame's `asOf` metadata also carries that description (`:395,401`).
  - Header/rate naming: `eur-view.js:49-60` prints `EUR, rate type <type>, <date rule>`; the
    administrator rate type setting is `currency.eur_rate_type` (`srv/admin-settings-registry.ts:103-108`)
    and is read on every request (`srv/eur-read.ts:11`). The shared header component is
    `eur-parts.jsx:46-48` (`EurLabelLine`). Some pages use `EurLabelLine` with their own
    `rateType`, while `Information` still prints the stale policy (section 4).
- **Missing:** show the real server key date/date basis on the Home Open Commitment figure
  (or explicitly "key date unavailable" if the service omits it); show the real server as-of
  date and version at the top of Recoverable Money (including when per-company rows differ —
  never a dash when the body has dates; show the returned dates or state that it is per
  company without inventing one); name the EUR rate type/admin source consistently in the
  header/definition line (`currency.eur_rate_type`, with actual rate type from server).
  Keep each measure's own date semantics (Invoiced posting date, Paid event month, Committed
  PO document date, ageing business date, Open Commitment key date).
- **Source/fields:** already returned (`key_date`, `as_of`, `version`, `rate_type`); no schema
  or load change. `main.jsx` already reads as-of from `[data-as-of]` and emits a fallback
  (`main.jsx:80-103,1797`); for Recoverable Money it currently reads the frame asOf metadata,
  so fixing the page should also fix the shell label.
- **Smallest feasible slice (Wave 1):** Home `model.js`/`index.jsx`/`cards.jsx` carries
  `result.key_date`; Recoverable Money page (Finance slice or assigned Wave 1 fix) passes the
  distinct date(s)/version correctly; shared `EurLabelLine`/header (Shell owner) adds
  consistent rate-type/admin-source wording. Tests assert real date renders, absent date says
  unavailable, header names setting source; no invented values. No owner approval needed.

### UXF-05 — Complete drill journeys and source-backed transaction lists (P1)

This is a family of gaps; each family's current evidence and feasible slice is below. The
cross-cutting requirement is the mandatory journey: overview aggregate → contributing
scoped line list (server paged, paginated/sort/search/filter, stable key) → selected document
/line detail → related SAP records per authorized link → Back restores exact filter/sort/page/
marker/scroll/focus. Every clicked additive total must tie exactly to its underlying rows in
the same load/version/currency/basis/date/filter/eligibility; non-additive stats use the
correct population and definition. No browser fetch-all, no page-only sum; no synthetic link
from equal dates/amounts.

**5a. Procurement / PO Items (ME2N-style list, PO detail/history, ageing lines)**

- **Current:** PO Overview ageing groups can open a published line table, but (i) in Group EUR
  the action is replaced by "Line detail not available in Group EUR yet"
  (`pages/po-overview/index.jsx:689,702-704,1383,1459`; note registry line 316 also still says
  no Group EUR broadly); (ii) the line table fields are only document/line key, document date,
  age days, open document/local amounts, currencies (`srv/po-ageing-service.cds:17-26`;
  `po-ageing-service.ts:170-174`; `PoAgeingService.detail`), not item text, supplier,
  quantities, invoice/receipt history; `index.jsx:1626` explicitly says those are not
  published; (iii) `CommitmentAgeingLines` MART selects only `open_document`/`open_local`
  (`db/mart-commitment-ageing.cds:45-63`), although CORE stores EUR fields
  (`db/core-commitment-ageing.cds:28-52`) and a LinesEur view exists (`mart-commitment-ageing.cds:88+`);
  (iv) Commitment Ageing Service exposes `Lines`/`LinesEur` and `exportLines`/`exportLinesEur`
  (`srv/commitment-ageing-service.cds:10,13,58,63`) but the page uses only Coverage/Groups;
  (v) Open Commitment OrderItems uses only `explore` (`pages/open-commitment/items.jsx:15,145`);
  the server already declares `document` and `history` actions (`srv/open-commitment-detail-service.cds:156-171`)
  and the package returns assignments, delivery dates, receipt/invoice history, but no UI
  exposes them; items export is explicitly unavailable (`items.jsx:255`); (vi) there is no
  canonical PO-item list endpoint/table with PO/line/supplier/description/quantities/status
  columns.
- **Available today:** `raw.EKKO` (`BUKRS,LIFNR,BSTYP,BSART,WAERS,BEDAT,WKURS,FRKL,FRGRL,EKGRP,ERNAM`),
  `raw.EKPO` (`NETWR,NETPR,PEINH,MENGE,LOEKZ,RETPO,ELIKZ,EREKZ,REPOS,WEPOS,VRTKZ`),
  `raw.EKBE` (receipt/invoice events: `VGABE,SHKZG,WAERS,WRBTR,DMBTR,BUDAT,GJAHR,BELNR,BUZEI,BPMNG,MENGE`),
  `raw.EKKN` (assignment keys incl. cost centre/WBS/asset/order/network/project/WBS etc.),
  `raw.EKET` (schedule `EINDT,MENGE,ETENR`), `raw.MSEG` (material doc items), `raw.EBAN`,
  `raw.T024` (purchasing-group text), `raw.LFA1` (supplier name for name roles), `raw.T001`;
  `poLedger.ts` already computes per-line net/received/invoiced/open/flags from RAW;
  `open-commitment-detail` returns per-line amounts, supplier, purchasing group, flags,
  delivery dates/assignments/history under P1-P8 proof. The source model has **no loaded**
  `EKPO-TXZ01` item description, `MATNR`, `WERKS`, `MEINS`/UoM, `KNTTP`/account-assignment
  category, `EKPO-AFNAM`/`BANFN`/`BNFPO` requester fields; `EKKO-ERDAT` does not exist (only
  `BEDAT`/`AEDAT` loaded); `EKBE-ETENR` link is not established per `docs/field-evidence.md`.
  Those fields require owner-approved source widening/load, not a screen change. Quantity/UoM
  and full ME2N-style columns cannot be claimed verified from retained data today.
- **Feasible slices:** Wave 2 can (1) wire `document`/`history` actions and full line export
  in Open Commitment using existing service fields; (2) expose Commitment Ageing
  Lines/LinesEur with paging/export and add EUR ageing lines to PO Overview (use existing
  CORE EUR fields/LinesEur, no load); (3) build a source-backed PO item list from existing
  RAW/ledger fields (PO/item, supplier code/name for permitted roles, order date, category,
  purchasing group, ordered/received/invoiced/open values and flags; label missing columns
  unavailable, do not fake quantity/UoM/description), with server filters/paging/totals tied
  exactly to eligible population; (4) reuse existing P1-P8 proof/po-ledger, not a second
  approximation. Full ME2N-style description/material/plant/UoM/requester columns are an
  **owner-approval source gap**, not part of this wave.

**5b. Finance / Payables (invoice line list, payments, AP items, timing, recoverable)**

- **Current:** Invoiced has Lines/LinesEur with server filtering/paging/sort and row drawer
  (drawer is line facts only; no full-page detail, no document/assignment/PO/GR/payment
  drill; `pages/invoiced/index.jsx:774,1158-1192,1510`; registry `invoiced` notes no
  full-page target); Paid has Lines/LinesEur paged/filterable with drawer, but `PaidLines`
  stores no supplier/document reference/document type/posting key; payment events are grouped
  month/entry_class/payment keys only (`db/core-paid.cds`; docs `paid.md`), so "non-cash 21
  explicit" exists as an entry class but no linked document or vendor list; Payables Ageing
  has only aggregate buckets and coverage counts; no item keys or vendor/document items in
  MART/CORE (`db/core-payables-ageing.cds:3-60`; docs `payables-ageing.md`); Invoice Timing
  service/mart exposes only Coverage/Groups (`db/core-timing.cds:29-38` stores `TimingPairs`
  but `db/mart-timing.cds:8-30` exposes Coverage/Groups only); Recoverable Money is
  covered separately in UXF-06; Supplier Class page shows groups only (`supplier-classes`
  `index.jsx` and docs).
- **Available source fields:** raw `BSIK/BSAK` (company, document, line, supplier, posting
  key, special G/L, clearing date/document, currency, WRBTR/DMBTR, PO ref `EBELN/EBELP`,
  invoice ref `REBZG`, tax), `BKPF` (document type, posting date, translation date, reversal,
  header text), `BSEG` (account/partner/trading partner), `RBKP`/`RSEG`/`RBCO` invoice receipt
  data, `TBSL`, `T074T`, `T001`, `TCURX/TCURR/TCURF`, `V_USR_NAME` (names only for roles),
  `LFA1` (supplier names) and `EKKO/EKPO/EKBE/EKKN` for PO/GR links. `InvoiceLines` already
  stores document/line keys, origin, signed amounts and EUR; `PaidLines` and Payables Ageing
  aggregates do not store full FI item/document links. Due-date fields `ZFBDT/ZTERM/ZLSPR`
  are **not in RAW** (doc field-evidence: present in pilot copy/SAP but not loaded); T052 not
  loaded; due-date ageing needs owner approval on source allow-list and Finance rule.
- **Feasible slices (Wave 3):** extend document/line detail with server-side document/line
  detail and related links using already-loaded `BKPF`/`BSEG`/`BSIK`/`BSAK`/`RBKP`/`RSEG`/
  `EKBE`/`EKKO`/`EKPO` keys, preserving one physical FI item counted once and measure grain;
  add a full invoice line/detail and supplier-class→invoice contributor list by classifying
  existing `InvoiceLines.supplier_key` via the approved classifier (not an unfiltered table);
  add Paid event list fields/document-vendor references (from existing BSIK/BSAK/BKPF) while
  keeping NON_CASH_21 explicit and Net Paid withheld; add Payables Ageing FBL1N-style item
  list from existing RAW items, aged from posting date only (no "overdue"), with item keys
  stored/visible; expose `TimingPairs` contributor list from existing core/raw pair keys
  (exact counted/unknown/ambiguous); Recoverable per UXF-06. All require new MART/service
  read code and checks, not new SAP fields; no closing balance/prior-year item promise.
  Due-date ageing or new tables (`T052`, payment block) are **owner-only**.

**5c. DPC / Projects / Allocation**

- **Current DPC:** summary and chain list are aggregate/chain-row views; no chain header→
  segments→documents detail UI or service endpoint; `DpcChains` has chain fields and
  `DpcChainKeys` child table; core DPC only has `DpcGroups`/`DpcChains`/key tables and
  coverage; raw `/SAPPCE/TDPC01`, TDPC20, TDPC21 fields are loaded (TDPC01 header keys,
  TDPC20 document/status/date/object key, TDPC21 segment type/sign/GL/net/gross) and gross
  K/J bridge/control contract is documented (`docs/measures/down-payment-chains.md:37-54`);
  closing balance is explicitly unproven and requires verified opening/closing evidence;
  segment/document links must show ambiguous/missing as exceptions, not invent reversal
  links.
- **Current Projects/Allocation:** `ProjectCostsService` provides project list/detail,
  stored cost/revenue lines, order lines and exports; source ledger `RPSCO` ledger 0001 is
  stored as **WBS/element/year aggregates**, not individual postings/monthly records
  (`docs/measures/project-costs.md:47,59-60`; `pages/project-costs/logic.js` costLinesNote);
  `PRPS/PROJ/RPSCO/CSKU/SET*` are loaded; `ProjectCostTotals` has project/WBS margin and
  year columns; `ProjectCostOrderLines` derives order-line share from allocation + PO ledger;
  there is no WBS tree UI and no FI/CO posting list or invoice linkage; allocation lines
  have WBS/account assignment/cost centre/GL/EKKN fields and exact shares.
- **Feasible slices (Wave 4):** add DPC chain detail/segment list endpoints and UI from
  existing CORE DPC/key tables and RAW TDPC21/TDPC20/TDPC01 (plus loaded `BKPF`/`BSIK`/
  `BSAK` keys where evidenced), preserving net/gross separation, seven measures and running
  total independence, FY2025-only scope, 0100 exclusion, no fabricated reversal link; add
  project/WBS drill paths to the stored lines and order lines that already exist, label
  WBS/element/year aggregates correctly (never "individual SAP posting"), and add source/
  field-gap note for CJI3-style detail; allocation can link to its PO/item/assignment source
  only where existing keys and authorization support it. A full CJI3-style posting/CO actual
  line list is **not in retained data**; obtaining it requires a separately approved source
  extract/design, not this wave. A closing DPC balance or new historical years is
  **owner-only**.

**5d. Intercompany**

- **Current:** Pair view, figure lines, document detail, partner-document masking and pair
  export already exist (`pages/intercompany/index.jsx`, `items.jsx`; service
  `overview/pair/lines/document/exportPairs`). Pair list renders every returned pair in one
  table with no server paging/search (`index.jsx:46-68,173-185`); lines table is server-paged.
- **Missing:** paged searchable pair list and denser comparison layout (UXF-07), plus ensure
  line/document links show confirmed/possible status without synthetic date/amount matching;
  buyer/seller line lists and own authorized documents are supported by existing actions.
- **Source/fields:** loaded intercompany/documents/partners/accounts/migration fields cover
  the contract (`docs/measures/intercompany.md`), no new extract required for pair paging or
  link display; any new match definition needs Finance review, not source widening.
- **Feasible slice (Wave 4):** add server paging/search/filter to overview pair list (new
  action parameters, keep totals/version/pair export), reuse line/document actions; preserve
  one-side access masking and net/gross/VAT wording. No owner approval needed for UI/paging.

### UXF-06 — Recoverable Money paging, search, detail, export, EUR decision (P1)

- **Current (source):** `pages/recoverable-money/index.jsx:23` `PAGE_SIZE=200`; `readEntity`
  (`:57-60`) requests `$top=200` with no `$skip`/marker/next page; `readAll` (`:72-91`) reads
  Coverage then Totals/Duplicates/Credits/Advances once; no client/server paging UI; no
  search/sort/server filter except company scope; `:298` states lists show at most first 200
  rows per entity; `:372-377` Exports tab shows "Export not available" and no export function
  exists (`srv/recoverable-money-service.cds:9-13` only read projections); `:405` and
  `present.js:10` say document currency only and Group EUR not built; `:224` etc. Tabs
  Overview/Rows/Exports use routeTab/onRouteState. `srv/core-recoverable-money.ts` and
  `db/core-recoverable-money.cds` store document-currency only; `RecoverableDuplicates`
  stores a truncated `documents` string and group counts, not per-document child keys.
- **Missing:** exact server paging/marker/search/sort over all eligible rows per entity (no
  200 cap), row/detail page (candidate group → its individual documents; credit/advance item
  details), scope-safe whole-filtered-population export with audit/recheck, and a decision
  on Group EUR/local-currency support from retained data and approved rate basis. Keep
  possible-only labels and never call anything confirmed/savings; never invent recovery.
- **Source/fields available:** raw `BSIK`/`BSAK` (`BUKRS,BELNR,GJAHR,BUZEI,LIFNR,WRBTR,
  DMBTR,WAERS,UMSKZ,SHKZG,AUGDT,AUGBL,BSCHL,EBELN,EBELP,REBZG,...`), `BKPF` (`BUDAT,XBLNR,
  STBLG,BLART,...`), `T001-WAERS`, `TCURX`, `TCURR/TCURF` are loaded; core currently has only
  document-currency amounts and candidate rows; local/company-currency and EUR conversion
  are **not built**, and Group EUR rate basis/rule for this report must be confirmed before
  enabling. Per-document links can be built from retained RAW/CORE candidate rule without
  new SAP fields, but would be new read/build code and checks. No credit-memo document-type
  rule is evidenced. No new extract or load is proposed; Finance confirmation of the 90-day
  window and candidate definitions remains open (`docs/measures/recoverable-money.md`).
- **Smallest feasible slice (Wave 3):** first add paged/search/server-filtered reads and
  detail actions to the existing service/mart (from retained data; likely new MART fields/
  child keys for documents if not derivable), preserve possible-only labels; add scope-safe
  export only after exact filtered population/audit/version proof; state explicitly on the
  page where EUR/local is unavailable pending approved rate basis. If Group EUR cannot be
  safely served from retained data with an approved basis, keep the explicit missing
  capability rather than guessing. Synthetic negative tests: full-population sum vs page
  claims; revoked/stale export produces no file; per-document links match approved rule;
  possible vs confirmed distinction.

### UXF-07 — Dense report simplification/search/paged breakdown; no cross-currency money (P2)

- **Current (source):** Compare (`compare-companies.jsx`, `compare-panels.jsx`,
  `compare-data.js`) builds a client model over all returned summary/fiscal/PO-count rows
  (no server paging/search); Intercompany renders all pairs in one table
  (`pages/intercompany/index.jsx:46-68,173-185`) with no pair search/paging; many report pages
  still rely on loaded-row search (not server search) or client sort/paging over loaded rows
  (e.g., supplier-classes `index.jsx:329,455-477,847-852`; supplier-po-counts `:23,386-431,
  497-519`; DPC summary/chain list); other reports have server paging/filter (Invoiced, Paid,
  Allocation, Fiscal Trend, etc.). Group EUR/no cross-currency comparison is implemented via
  server EUR values and currency partitioning (`compare-model.js`, `compare-data.js:86-124`;
  `intercompany/index.jsx:265-306`) and must be preserved.
- **Missing:** simplify information hierarchy, move density/boilerplate into Info/coverage,
  add searchable/paged breakdowns where lists are large, keep same-scope drill; no money
  comparison across different company currencies; preserve Group EUR server-only conversion.
- **Source/fields:** existing services/data cover these reports; no new extract for layout/
  search/paging. Some server search/paging endpoints are needed for largest tables (e.g.,
  Intercompany pair list, Compare suppliers/vendors, supplier-class bucket classification).
- **Smallest feasible slices:** Wave 1 shared compact frame/table standard; Wave 5 Compare
  and area tidy + supplier/DPC dense pages; Wave 4 Intercompany pair paging. Tests: search/
  filter over full population, page markers/stable tie-break, mixed-currency separation,
  mobile stacking, no nested scroll/full-page sideways scroll.

### UXF-08 — Stale registry/capability notes and descriptions (P2)

- See section 4 for the full file:line inventory. Current contract already has Group EUR in
  services/screens for many reports, deep-link tab/slice binding on many pages, rollback/
  republish UI in Snapshots, and exports where registry says none; several docs and code
  notes still assert old "no Group EUR"/"EUR view off"/"no export"/"rollback blocked" facts.
- **Missing:** update `registry.js` metadata and header, `srv/admin-information.ts` currency
  policy, stale `srv/rules/catalogue-data.ts` entries, stale UI copy in `needs.jsx`,
  `upcoming.jsx`, `eur-view.js` comment, `company-first/primitives.jsx` fallback wording, and
  mark/supersede stale docs (`docs/screens/v3-*`, `docs/currency-contract.md` is already marked
  superseded, `docs/rates/group-eur-rate-evidence-checklist.md`, `docs/build-plan.md` history).
  Do not change behavior or remove capabilities under this ID; verify the actual contract
  from code/test before wording.
- **Feasible slices:** Wave 1 Shell owner updates registry/comments; Admin slice updates
  `srv/admin-information.ts`/`srv/rules/catalogue-data.ts` and Information/Snapshots tests;
  Needs/Areas slice updates `needs.jsx`/`upcoming.jsx`; docs cleanup in a separate docs-only
  commit/PR (owner-only for decisions/build-plan if treated as governance docs). No data or
  extract approval needed.

### UXF-09 — AUD-201/202/203 and classic Home retention (P2)

- **Current (source):** `#697` merged at `32ccccd5` fixed AUD-201 (Commitment Ageing 390px
  overflow), AUD-202 (five area pages 390px overflow), AUD-203 (old Home notice). The live
  re-check is recorded in #58 comment `8095701511` (AUD-201 scroll width 375; all five areas
  fit 375; `#/home-classic` shows notice; `#/home` does not). In code, classic Home notice is
  `home.jsx:471-474`; `main.jsx:1716` renders classic only for `#/home-classic`; `router.js:62-64`
  maps that address; no nav link exposes classic Home. The notice link points to `#/home`.
- **Missing for this wave:** independently re-check on the frozen pair when the final audit
  does it (do not reimplement #697); keep classic Home and its notice until owner approves
  removal; do not regress responsive widths when editing areas/Commitment Ageing (note
  `area-page-styles.js`/`area-eur.jsx` and `commitment-ageing` are in separate slices).
- **Smallest slice:** verification/regression tasks only; no code change planned here. Any
  removal of classic Home requires owner approval (AGENTS owner-only "removing a feature").

## 4. Stale capability registry / notes inventory (UXF-08)

All line numbers are in the pinned tree. `registry.js` entries are long single-line strings;
line numbers refer to the start of that entry's field. The registry is used by the Reports
library, rail status and shell; stale strings are user-visible metadata and must be fixed by
the Shell owner (single writer), while code policy text belongs to its owning slice.

### 4.1 `app/dashboard/registry.js`

| Location | Stale claim / issue | Current contract evidence (pinned tree) |
|---|---|---|
| `registry.js:16-18` | Currency metadata comments say `currencyModes` only has `DOCUMENT`/`LOCAL`; "Group EUR is never a mode (decision 10; no reporting-currency contract)" | Decisions 37/38 (docs/decisions.md) amended decision 10; Group EUR is a server view at `currency_view=EUR`/rate type with `eur-*` services/views (`srv/eur-read.ts`, `eur-types.cds`, `db/mart*.cds` EUR views); not a mode, but "no reporting-currency contract" is false |
| `registry.js:74` (invoiced) | Gaps claim "no Group EUR" and `/rows`, `/exports`, `?slice=` "not bound" | `pages/invoiced/eur.jsx`, `LinesEur`, `exportLinesEur`; `pages/invoiced/index.jsx:912` binds `routeTab`/`routeSlice`/`onRouteState`; `eur-choice.js:4-9` includes invoiced |
| `registry.js:96` (paid) | Gaps claim "no Group EUR" and `/rows`, `/exports`, `?slice=` not bound | `pages/paid/eur.jsx`, `LinesEur`/`exportLinesEur`; `pages/paid/index.jsx:387,431` binds tab route state (slice remains local, so qualify only the slice part) |
| `registry.js:118` (invoice-timing) | Gaps claim "no Group EUR" (counts-only view uses Group EUR choice as a no-amount report) and deep links not bound | `eur-view.js` `EUR_NO_AMOUNT_REPORTS` includes invoice-timing; `eur-choice.js` includes invoice-timing; `pages/timing/index.jsx:435` binds `routeTab`/`routeSlice` |
| `registry.js:140` (payables-ageing) | Gaps claim "no Group EUR" and deep links not bound | `pages/payables-ageing/eur.jsx`; `srv/payables-ageing-service.cds:11,29` `GroupsEur`/`totalsEur`; `db/core-payables-ageing.cds` EUR fields; page binds `routeTab` (`index.jsx:529`; no routeSlice) |
| `registry.js:206` (committed) | Gaps claim "no Group EUR" and deep links not bound | `pages/committed/eur.jsx`; `srv/committed-service.cds` `LinesEur`/`exportLinesEur`; `pages/committed/index.jsx:178` binds `routeTab`/`routeSlice` |
| `registry.js:228` (commitment-ageing) | Gaps claim "no Group EUR" | `pages/commitment-ageing/eur.jsx`; `srv/commitment-ageing-service.cds:12-13` `GroupsEur`/`LinesEur`; `db/core-commitment-ageing.cds` EUR fields (deep-link gap remains true) |
| `registry.js:250` (open-commitment) | Gaps claim "no Group EUR" and deep links not bound | `pages/open-commitment/eur.jsx`; `GroupsEur`/`exportGroupsEur`; `pages/open-commitment/index.jsx:341` binds `routeTab`/`routeSlice`; also `open-commitment-detail` has document/history actions |
| `registry.js:272` (received) | Gaps claim "no Group EUR" (deep links not bound remains true) | `pages/received/eur.jsx`; `srv/received-service.cds` `LinesEur`/`totalsEur`/`exportLinesEur`; `db/core-received.cds` EUR fields |
| `registry.js:294` (po-counts) | Gaps claim "no Group EUR" (counts-only nuance) and deep links not bound | Counts don't take currency; Group EUR choice is supported as no-amount (`eur-view.js` `EUR_NO_AMOUNT_REPORTS`); `pages/po-counts/index.jsx:318` binds `routeTab`/`routeSlice` |
| `registry.js:316` (po-overview) | Gaps claim "no Group EUR" broadly | `pages/po-overview/eur.jsx`, EUR order-status service/UI, Group EUR card/chart views; **remaining true gap:** ageing line detail in Group EUR blocked (`index.jsx:689,1383,1459`); deep links bound (`:1019`) |
| `registry.js:338` (people) | Gaps claim amounts only document currency and "no Group EUR"; pagingSort describes no sort/paging beyond read-all loop | `pages/people/eur.jsx`; `srv/people-service.cds:12-13` `GroupsEur`/`CreatorsEur`; `pages/people/index.jsx:363` binds `routeTab`; ReportRows paging/sort (`:580-650`); no export remains true |
| `registry.js:360` (down-payment-summary) | Gaps claim "no Group EUR" and deep links not bound | `pages/down-payment-summary/eur.jsx`; `DpcService.GroupsEur`/`ChainsEur`; `pages/down-payment-summary/index.jsx:418` binds route tab/slice |
| `registry.js:382` (dpc-chain-list) | Gaps claim "no Group EUR" and deep links not bound | `pages/dpc-chain-list/eur.jsx`; `ChainsEur`/`exportChainsEur`; `pages/dpc-chain-list/index.jsx:354` binds route tab/slice |
| `registry.js:404` (project-costs) | `currencyModes: []` metadata implies no amount currency while report shows stored EUR; gaps omit the known posting-grain limit | Report is EUR-only as SAP stores it (`docs/measures/project-costs.md`; `pages/project-costs/logic.js`); stored lines are WBS/element/year aggregates, not individual postings/monthly (rule 10); no WBS tree still true |
| `registry.js:425-426` (supplier-classes) | pagingSort says "No paging or text search" and coverage says "custom page not wrapped in ReportFrame (no tabs or export)" and "no Group EUR" | Page imports `ReportFrame` (`index.jsx:1,805`); has loaded-row search (`:329,456,598,744,847`), tabs via frame; Group EUR via `eur.jsx`/`supplierSpend` EUR (`srv/invoiced-service.cds`, `docs/measures/supplier-classes.md`); no paging/server slice/class-bucket export remains true |
| `registry.js:447-448` (supplier-po-counts) | pagingSort says `$top=200`; gaps say "custom page not wrapped in ReportFrame" and "no Group EUR" | Page imports `ReportFrame` (`index.jsx:1,608`); reads all pages with `PAGE_SIZE=1000` (`:23,159`) and has client pager; loaded-row search exists (`:516,639`); Group EUR is count-only/no amounts (`eur-view.js`); no server slice remains true |
| `registry.js:470` (fiscal-trend) | Gaps claim "no Group EUR" | `pages/fiscal-trend/eur.jsx`; `PeriodsEur`/`exportPeriodsEur`/`trend`; `srv/fiscal-service.cds` EUR functions |
| `registry.js:492` (invoiced-by-company) | Gaps say "custom page not wrapped in ReportFrame; ... Group EUR unavailable by decision 10 and no server contract" | Page imports `ReportFrame` (`index.jsx:1,624`, has tabs); Invoiced summary has EUR contract (`invoiced/summary` `currency_view`, `eur.ts`/docs `group-currency.md`) though this page does not expose it; "no export, drawer, slice; summary only" remains true |
| `registry.js:514` (allocation) | Gaps claim "no Group EUR" and deep links not bound (all) | `pages/allocation/eur.jsx`; `AllocationService.GroupsEur/LinesEur` and EUR exports; `pages/allocation/index.jsx:246` binds `routeTab`/`onRouteState` (no `routeSlice` binding remains) |
| `registry.js:536` (information) | Gap says "no Group EUR currency mode"; contract points to `InformationService.currencyPolicy()` which returns stale EUR-off text | Actual EUR services/screens exist per decisions 37/38; `srv/admin-information.ts:44-53` must be updated; see 4.2 |
| `registry.js:580` (snapshots) | Says "rollback server action exists in CDS but the page does not call it. Gaps: rollback UI absent (upcoming, blocked, do not touch)" | `pages/snapshots/index.jsx:44-58,121-129,283-364` wires both `rollbackMeasure` and `republishMeasure` actions with confirmation dialog, recheck and result handling; remove stale "absent/blocked" wording |
| `registry.js:646` (users-access) | `roles` metadata lists only `DASH_Admin`; server gate/provider details remain accurate | No change claimed except verify text; no stale Group EUR claim here |

### 4.2 Code policy/notes (not registry)

| Location | Stale statement | Current contract / note |
|---|---|---|
| `srv/admin-information.ts:44-53` | `CURRENCY_POLICY = { eur_view_on: false, ... }`; "A single group view in EUR is planned ... switched off ..." | Decisions 37/38 implemented; EUR services/views/exports and UI exist (`srv/eur-*`, `eur-choice.js`, `app/dashboard/pages/*/eur.jsx`). `Information` page renders this text (`pages/information/index.jsx:174-180`) and reports "EUR view: Off". Update policy text to current state, and keep test assertions aligned; do not claim unverified rates. |
| `srv/rules/catalogue-data.ts:10-12` | `money.basis` status says "Information currency policy shows EUR view off"; `money.group` says "Rate module only ... used by no load, service or screen yet; EUR view still off"; `money.rate_date` says "no rate loader or service consumer yet", "group-currency module is not imported by services or load job" | `srv/eur-read.ts` imports `group-currency`/`admin-settings`; `srv/eur-stage.ts`, `eur-figures.ts`, `eur-groups.ts`, `scoped-service.ts`, `export.ts` and all EUR report services/UI consume EUR. `currency.eur_rate_type` (`admin-settings-registry.ts:103-108`) is live. Update rule catalogue descriptors (Admin/rules owner) cautiously; their "gated definition/dependency" classification may also be stale. |
| `app/dashboard/eur-view.js:1-2` | Comment "No screen uses it yet and Group EUR stays switched off." | Many screens use `eur-view.js` (`eur-figures.jsx`, `eur-parts.jsx`, pages and areas). Fix comment. |
| `app/dashboard/company-first/primitives.jsx:338-343` | Default `DEFAULT_CURRENCY_OPTIONS` includes disabled `'Group EUR (not on this page)'`; `DEFAULT_EUR_EXPLANATION` says Group EUR not shown | Shared component library fallback; check active callers override it (CompanyFirstSurface/FilterBar) or remove stale default capability wording. Do not break tests for standalone synthetic components; shell owner review. |
| `app/dashboard/needs.jsx:41-42,254,256` | Says "no project margin report is registered or published" and "Project forecast and margin measures are not published and no project margin report is registered yet" | `project-costs` ("Project margin (draft)") is registered/published draft (`pages/project-costs/index.jsx:484`, registry `project-costs`, load v1); forecast/projected cost is still unapproved/unpublished (decisions 39/41/42; `docs/measures/project-costs.md`). Update category wording to say draft report exists, forecast not published; do not make forecast available. |
| `app/dashboard/upcoming.jsx:34` | `eur-group` "The approved exchange-rate evidence and group conversion service are still pending." | Group EUR exists (decisions 37/38; `docs/measures/group-currency.md`; live EUR endpoints per #58). Remove or reword the upcoming entry; do not leave a stale "Coming later" EUR view. Also review `upcoming.jsx:5-6` (`po-detail` and `open-commitment-detail` say line-level amounts not available yet) against live `open-commitment-detail` explore/document/history and PO ageing lines; keep genuinely missing capabilities (e.g., full ME2N/PO detail) explicitly named. `upcoming.jsx:28` already says project-cost has a draft. |
| `app/dashboard/home-next/index.jsx:137` | Comment "Group EUR is off, so the text does not send anyone there" above `several` no-total branch | The branch is for multiple-currency company-currency display; Group EUR is not off. Text-only comment update; avoid implying EUR is unavailable in any UI message. |
| `app/dashboard/registry.js` `owner` fields | Every entry has `owner: 'owner assignment pending'` | This is an ownership placeholder rather than capability, but it is stale against owner/lane assignments in AGENTS/issue #58. Optional metadata cleanup during Wave 1; do not invent an owner name that is not agreed. |
| `app/dashboard/areas.js:15-16,71-80` | Comments/labels claim Group EUR for every figure; area availability notes mention "first 200 rows only" etc. | Group EUR server views exist on all five area dashboards (`area-page.jsx:2996-3000`, `area-eur.jsx`); no stale EUR claim here beyond checking that notes still match `area-page.jsx`/`area-eur.jsx` (some detailed notes do). |

### 4.3 Documentation claims that contradict current contracts

| Location | Stale claim | Current fact / recommended handling |
|---|---|---|
| `docs/screens/v3-route-contract-map.md:21,23,54,76,100,103,112,116,117,118,120,183` (and many rows) | Baseline 18 reports / 23 folders; "Group EUR has no server contract"; "Group EUR unavailable/decision 10"; "Group EUR (Group finance EUR total) Unavailable with no server contract"; rollback UI absent; Lines/LinesEur/export not exposed; deep links not bound; no Group EUR on pages that now have it; no 21st/22nd/23rd reports | Dated 2026-12-17/22, based on `f216073a`/`a450669b`; stale at `32ccccd5` (21 reports, 27 page folders, Group EUR decisions 37/38, EUR views/services, rollback/republish UI, many route bindings). Mark superseded or regenerate in a docs-only change owned outside feature lanes; this inventory replaces its facts where they conflict |
| `docs/screens/v3-acceptance-fixtures.md:64,98` | Group EUR "Impossible until a contract exists"; Group EUR unavailable fixtures | Superseded by decisions 37/38 and live EUR services; old fixtures still cover no-Group state where desired but must not be read as the current contract |
| `docs/screens/v3-acceptance-matrix.md:44,63,82,109,146` | Group EUR unavailable / no rate contract; "generic sort/search not built"; old acceptance assumptions | Update or mark superseded; references to old acceptance IDs remain useful history only |
| `docs/currency-contract.md:1-4,33,441` | Top note correctly says superseded for Group EUR, but body still says EUR off / `eur_view_on` false / decision 10 line | Already marked superseded by decisions 37/38 and `docs/measures/group-currency.md`; optionally add a uniform banner to avoid readers missing the header |
| `docs/rates/group-eur-rate-evidence-checklist.md:56` | "Decision 10 keeps EUR off until the evidence and a decision lifting decision 10 are on main" | Checklist predates decisions 37/38; mark historical/superseded for the EUR-off assertion (rate-evidence checklist itself may remain useful) |
| `docs/build-plan.md:98,246` | Currency row says document/local currency only (decision 10); step 6.12 says EUR view off until evidence/decision | Historical plan; decisions 37/38 and owner decision 44 supersede the off/currency-until-evidence statements. Do not silently rewrite owner plan; add cross-reference if docs owner approves |
| `docs/measures/*.md` | Mostly updated with Group EUR sections; `docs/measures/project-costs.md` correctly limits stored lines; `docs/measures/recoverable-money.md` correctly says local/EUR not built; `docs/measures/payables-ageing.md` correctly notes no export | No stale Group EUR claims found in this pass; keep measure sheets as source for definitions and do not widen them in screen PRs |

## 5. File-ownership map for parallel lanes (waves 1–5)

### 5.1 Rules for claiming

1. One writer per file at a time. **Shared shell/frame/table/EUR UI primitives** have one owner
   (Shell integrator) for the whole finalisation; feature lanes request changes there in a PR
   comment and the Shell owner makes them. **Shared backend safety/EUR layer** likewise has
   one owner.
2. Each report family owns its page folder `app/dashboard/pages/<id>/**` and its matching
   `srv/`, `db/`, measure, unit/e2e test files. A new page folder is auto-discovered by
   `app/dashboard/build.js`; no shared page-registration edit is needed.
3. Where two families need a file, the file is listed once in the owner slice; the other lane
   consumes its exported functions/endpoints read-only. If a cross-slice change is needed,
   ask the owner (coordinator keeps one writer).
4. Waves are sequential gates; a file touched in an earlier wave is merged before a later-wave
   lane starts on it. Do not run two lanes on the same file even across waves.
5. Do not edit `docs/decisions.md`, `AGENTS.md`, CI/workflow, SAP access or owner-only areas in
   any lane. This inventory file is the Wave 0 deliverable only.
6. Any `srv/*`, `db/*`, `app/dashboard/*` or test/e2e file not explicitly listed below is
   owned by the shared slice it belongs to (S1 for shell/UI/table/EUR primitives, S2 for
   backend safety/EUR/data layer and schema) and is read-only for feature lanes until the
   coordinator assigns it. `load/**`, `parity/**`, `config/**`, `deploy/**`, `.github/**` are
   out of scope for waves 1–5 unless a separate approved data/deploy task says otherwise.

### 5.2 Shared slices

**S1 — Shared shell, registry, ReportFrame, shared transaction table and EUR UI primitives**
(owner: Shell integrator; Wave 1 and integration throughout)
Files under `app/dashboard/` (top-level):
`main.jsx`, `router.js`, `registry.js`, `areas.js`, `build.js`, `pages.js`, `index.html`,
`styles.css`, `ui.jsx`, `scope.jsx`, `scope-storage.js`, `shell-preferences.js`,
`preferences.js`, `number-format.js`, `date-format.js`, `data-origin.js`, `data-dates.jsx`,
`data-dates-pages.js`, `api.js`, `service-state.js`, `request-guard.js`, `sentence.js`,
`identity.js`, `initials.js`, `sign-in.js`, `my-companies.js`, `contracts.js`,
`focus-trap.js`, `sort-utils.js`, `sort-control.jsx`, `custom-sort.js`,
`custom-sort-control.jsx`, `short-list.jsx`, `use-pinned.js`, `favourites.js`,
`export-dialog.jsx`, `export-run.jsx`, `export-watch.js`, `export-limits.js`,
`migration-note.jsx`, `report-frame.jsx`, `report-rows.js`, `report-rows.jsx`,
`row-parts.jsx`, `report-slice.js`, `report-status.jsx`, `report-unpublished.jsx`,
`report-values.js`, `report-values.jsx`, `report-notes.js`, `library.jsx`,
`library-styles.js`, `upcoming.jsx`, `settings.jsx`, `settings-styles.js`, `home-layout.js`,
`home-chart.js`, `home-chart.jsx`, `home-drill.js`, `home-styles.js`, `home-trend.js`,
`supplier-spend-window.js`, `supplier-spend-window.jsx`, `no-invoices.js`,
`figure-period.js`, `fiscal-complete.js`, `age-bucket.js`, `po-ageing-key.js`,
`eur-view.js`, `eur-figures.jsx`, `eur-parts.jsx`, `eur-line-detail.js`,
`eur-line-detail.jsx`, `eur-refused-export.js`, `incomplete-origin-eur.js`,
`incomplete-origin-eur.jsx`, `compare-common.jsx`, `company-first/**` (component library;
incl. `README.md` and files), `read-adapter.js` (legacy/unwired if touched).
Tests owned by this slice: shared shell/report frame/table tests such as
`test/report-frame*`, `report-rows*`, `report-slice*`, `report-values*`, `registry.test.js`,
`router.test.js`, `company-first-components.test.js`, `settings*`, `preferences*`,
`number-format*`, `export*`, `api*`, `service-state*`, `identity*`, `favourites*`,
`library*`, `home-layout*` (shared parts), and e2e `shell.spec.js`,
`report-keyboard-navigation.spec.js`, `modal-focus-trap.spec.js`,
`custom-sort-controls.spec.js`, `report-control-styles.spec.js`, `report-table-boxes.spec.js`,
`responsive-fixes.spec.js`, `v3-redesign-shell.spec.js`, `v3-redesign-admin-prefs.spec.js`,
`report-shell-company-first.spec.js` etc. New shared transaction-list tests belong here.

**S2 — Shared backend safety/EUR data layer** (owner: backend platform; Wave 1/all)
Files under `srv/`: `scope.ts`, `scoped-service.ts`, `access.ts`, `export.ts`,
`query-options.ts`, `audit.ts`, `audit-service.cds`, `audit-service.ts`, `summary.ts`,
`currency-totals.cds`, `currency-totals.ts`, `group-currency.ts`, `eur-read.ts`,
`eur-stage.ts`, `eur-figures.ts`, `eur-groups.ts`, `eur-types.cds`, `eur.ts`, `source-values.ts`,
`problem-values.ts`, `no-store.ts`, `crash-guard.ts`, `bootstrap.ts`, `server.ts`,
`companies-service.cds/.ts`, `dating.ts`. Database shared: `db/access.cds`, `db/audit.cds`,
`db/load-log.cds`, `db/mart.cds`, `db/raw.cds` (shared schema only; schema-widening is
owner-only and out of scope). Tests: `test/access*`, `roles*`, `scope*`, `export*`,
`eur-read*`, `eur-stage*`, `eur*` shared/primitive tests, `audit*`, `my-access*`,
`scoped-reads*`, `published-only*`, `currency-totals*` and related e2e/authorization tests.
No feature lane edits this slice; any new server guard/API pattern is requested here.

**S3 — Admin & reference surfaces** (owner: Admin/reference lane; Wave 1 text fixes and Wave 5 tidy)
UI: `app/dashboard/admin.jsx`, `admin-home.js`, `admin-home.jsx`, `admin-home-styles.js`;
`app/dashboard/pages/admin-rules/**`, `pages/admin-settings/**`, `pages/data-feeds/**`,
`pages/snapshots/**`, `pages/users-access/**`, `pages/information/**`.
Backend: `srv/access-admin-service.cds/.ts`, `srv/access-admin.ts`,
`srv/admin-diagnostics-service.cds`, `srv/admin-diagnostics.ts`,
`srv/admin-feeds-service.cds`, `srv/admin-feeds.ts`, `srv/admin-information-service.cds`,
`srv/admin-information.ts`, `srv/admin-information-catalogue.ts`,
`srv/admin-information-examples.ts`, `srv/admin-settings-service.cds`,
`srv/admin-settings.ts`, `srv/admin-settings-registry.ts`, `srv/admin-eur-status.ts`,
`srv/admin-snapshots-service.cds`, `srv/admin-snapshots.ts`, `srv/rules-service.cds`,
`srv/rules-service.ts`, `srv/rules/**`, `srv/run-service.cds`, `srv/run-service.ts`,
`srv/run-problems.ts`, `srv/measure-exceptions.ts`; DB `db/admin-intercompany.cds`,
`db/admin-settings.cds`; read-only use of `db/access.cds`; tests under admin/information/
snapshots/rules/settings/access-admin/users/feeds/diagnostics and e2e
`data-feeds.spec.js`, `run-panel.spec.js`, `snapshots-history.spec.js`,
`snapshots-republish.spec.js`, `admin-settings*.spec.js`, `admin-rules.spec.js`,
`users-access.spec.js`, `information.spec.js`, `admin-home*.spec.js`, `admin-v3-audit.spec.js`.
UXF-08 fixes (`srv/admin-information.ts`, `srv/rules/catalogue-data.ts`, stale snapshot
registry wording requests go to Shell owner) belong here.

**S4 — Areas, Compare and Action centre** (owner: Area/Compare lane; Wave 1 for needs/upcoming text, Wave 5 layout)
Files: `app/dashboard/area-page.jsx`, `area-page-styles.js`, `area-company-first.js`,
`area-currency.js`, `area-eur.js`, `area-eur.jsx`, `area-trend.js`, `compare-companies.jsx`,
`compare-company-first.jsx`, `compare-data.js`, `compare-dialogs.jsx`, `compare-model.js`,
`compare-panels.jsx`, `needs.jsx`, `needs-styles.js`; docs none (measure docs owned by families).
Tests/e2e: `test/area-*`, `compare-*`, `needs*`; `e2e/area-*`, `compare-*`, `needs.spec.js`,
`currency-*`, `company-first-acceptance.spec.js`, `v3-redesign-areas.spec.js`,
`v3-redesign-journeys.spec.js`, `v3-redesign-scope-currency.spec.js` etc. It consumes
`home-company-first.js` (Home-owned read-only), `areas.js` and shared EUR primitives.

### 5.3 Wave 1 blockers and Home slices

**S5 — Home UI + Group EUR choice default** (owner: Home lane; Wave 1)
Files: `app/dashboard/eur-choice.js`; `app/dashboard/home-next/**` (all files: `index.jsx`,
`model.js`, `data.js`, `layout.js`, `trend.jsx`, `trend-model.js`, `months.jsx`,
`companies.jsx`, `cards.jsx`, `attention.jsx`, `attention-model.js`, `age-model.js`,
`customise.jsx`, `money.js`, `return-position.js`, `company-history.js`, `styles.js`, plus
any new Home subfile); `app/dashboard/home-company-first.js`; `home-company-first.jsx`;
`home.jsx`; classic Home helper use only (`home-chart.*`, `home-drill.js`, `home-trend.js`
are Shell-owned; request changes there).
Tests: `test/home-*.test.js` (e.g. `home-next-*`, `home-months.test.js`,
`home-company-first.test.js`, `home-company-order.test.js`, `home-layout.test.js`,
`home-route-default.test.js`, `home-po-share-label.test.js`, `eur-*` home tests),
`test/eur-choice.test.js` if present/new; e2e `home-next*.spec.js`, `home-*.spec.js`,
`eur-drilldown.spec.js`, `invoiced-eur.spec.js` (Home-side assertions; coordinate with
Invoiced owner).
Deliver UXF-01/02 UI parts, UXF-03 (with Shell owner wiring `main.jsx` call contract if
needed), UXF-04 Home part. Also fixes stale comments in `home-next/index.jsx:137`.

**S6 — Home backend EUR/series endpoint** (owner: backend series lane; Wave 1)
New files only: `srv/home-series-service.cds`, `srv/home-series-service.ts` (or
`srv/home-series.ts` helper) + new tests `test/home-series.test.js` (or equivalent). It reads
published Invoiced rows/EUR logic from existing `srv/invoiced.ts`/`invoiced-eur.ts` and
`eur-read.ts` read-only, returns compatible same-version EUR + books-currency monthly series
for a company; no schema change, no load. If the coordinator chooses to extend the existing
Invoiced service instead, assign `srv/invoiced-service.cds`, `srv/invoiced-service.ts`,
`srv/invoiced.ts`, `srv/invoiced-eur.ts` to S6 for Wave 1 only (coordinate with Finance owner
before Wave 3); default avoids that overlap.

**S7 — Wave 1 Invoiced EUR month-drill touchpoint** (owner: Finance family, or explicitly
delegated Wave 1 blocker owner)
Files: `app/dashboard/pages/invoiced/**` (only `index.jsx`/`eur.jsx`/`view.js` needed for
EUR month-slice handling and tests). This is the one cross-family touchpoint for UXF-01;
preferred handling: Finance-family owner implements the Invoiced EUR month slice in the
Finance lane, or the coordinator issues a narrow Wave 1 claim on `pages/invoiced/**` and
expects the Finance lane to rebase after Wave 1 merge. No two lanes edit it simultaneously.
Could be combined with S8 if the coordinator wants one Wave 1 Invoiced blocker.

### 5.4 Report-family slices (non-overlapping)

**S8 — Procurement A: PO counts, Committed, Received, People, Suppliers by PO count**
(Wave 2/3)
UI: `app/dashboard/pages/po-counts/**`, `committed/**`, `received/**`, `people/**`,
`supplier-po-counts/**` (all files in each folder).
Backend: `srv/committed-service.cds/.ts`, `srv/received-service.cds/.ts`,
`srv/received-eur.ts`, `srv/received-publish.ts`, `srv/received-diagnosis.ts`,
`srv/received-exceptions.ts`, `srv/po-counts-service.cds/.ts`, `srv/po-counts-publish.ts`,
`srv/people-service.cds/.ts`, `srv/people-eur.ts`, `srv/people-publish.ts`,
`srv/lifecycle-service.cds/.ts`, `srv/lifecycle-publish.ts`,
`srv/core-committed.ts`, `srv/core-received.ts`, `srv/core-people.ts`,
`srv/core-po-counts.ts`, `srv/core-lifecycle.ts`, `srv/measures/committed.ts`,
`measures/received.ts`, `measures/people.ts`, `measures/po-counts.ts`, `measures/lifecycle.ts`;
DB `db/core-committed.cds`, `core-received.cds`, `core-people.cds`, `core-po-counts.cds`,
`core-lifecycle.cds`, corresponding `db/mart-*.cds`, `db/raw-committed.cds` as relevant.
Tests: all `test/*{committed,received,people,po-counts,lifecycle}*.test.js`, including
`core-*`, service/publish tests, `test/supplier-names.test.js` etc; e2e `committed*.spec.js`,
`received*.spec.js`, `people*.spec.js`, `po-counts*.spec.js`, `supplier-po-counts.spec.js`,
`order-status-eur.spec.js`, `long-lists.spec.js`, `currency-fixes.spec.js` as relevant.

**S9 — Procurement B: PO Overview, Open Commitment, Commitment Ageing and shared PO
detail** (Wave 2 pilot)
UI: `app/dashboard/pages/po-overview/**`, `open-commitment/**`, `commitment-ageing/**`
(all files).
Backend: `srv/open-commitment-service.cds/.ts`, `srv/open-commitment-eur.ts`,
`srv/open-commitment-publish.ts`, `srv/open-commitment-detail-service.cds/.ts`,
`srv/open-commitment-detail-check.ts`, `srv/open-commitment-detail-eur.ts`,
`srv/open-commitment-detail-query.ts`, `srv/commitment-ageing-service.cds/.ts`,
`srv/commitment-ageing-summary.ts`, `srv/commitment-ageing-eur.ts`,
`srv/commitment-ageing-publish.ts`, `srv/po-ageing-service.cds/.ts`, `srv/po-ledger.ts`,
`srv/po-reconciliation.ts`, `srv/measures/openCommitment.ts`,
`srv/measures/commitmentAgeing.ts`, `srv/core-open-commitment.ts`,
`srv/core-commitment-ageing.ts`, `srv/measures/openCommitment.ts` etc;
DB `db/core-open-commitment.cds`, `db/core-commitment-ageing.cds`,
`db/mart-open-commitment.cds`, `db/mart-commitment-ageing.cds`.
Tests: `test/open-commitment*`, `open-commitment-detail*`, `commitment-ageing*`,
`po-overview*`, `po-ageing*`, `po-ledger*`, `drill-down*`; e2e `open-commitment*.spec.js`,
`commitment-ageing*.spec.js`, `po-overview.spec.js`, `po-export-unpublished.spec.js`,
`eur-drilldown.spec.js` related. It reads `srv/measures/committed.ts` etc read-only from S8.
The shared `po-ledger.ts` is owned here; Project costs imports it read-only.

**S10 — Finance A: Invoiced, Paid, Payables Ageing, Recoverable Money** (Wave 3)
UI: `app/dashboard/pages/invoiced/**`, `paid/**`, `payables-ageing/**`,
`recoverable-money/**` (all files).
Backend: `srv/invoiced-service.cds/.ts`, `srv/invoiced.ts`, `srv/invoiced-eur.ts`,
`srv/invoiced-publish?` (if present), `srv/paid-service.cds/.ts`, `srv/paid-eur.ts`,
`srv/paid-publish.ts`, `srv/measures/paid.ts`, `srv/core-paid.ts`,
`srv/payables-ageing-service.cds/.ts`, `srv/payables-ageing-eur.ts`,
`srv/payables-ageing-publish.ts`, `srv/measures/payablesAgeing.ts`,
`srv/core-payables-ageing.ts`, `srv/recoverable-money-service.cds/.ts`,
`srv/recoverable-money-publish.ts`, `srv/core-recoverable-money.ts`,
`srv/measures/recoverable-money.ts`; DB `db/core.cds` (InvoiceLines), `db/mart.cds`
(InvoiceLines/LinesEur), `db/core-paid.cds`, `db/mart-paid.cds`,
`db/core-payables-ageing.cds`, `db/mart-payables-ageing.cds`,
`db/core-recoverable-money.cds`, `db/mart-recoverable-money.cds`, measure input tables as
relevant. Note `db/core.cds`/`db/mart.cds` are shared schema files: no edits without S2
owner/coordinator; prefer additive service/read files.
Tests: `test/invoiced*`, `paid*`, `payables-ageing*`, `recoverable-money*`, `eur-invoiced*`,
`eur-paid*`, `eur-payables*`, etc; e2e `invoiced*.spec.js`, `paid*.spec.js`,
`payables-ageing*.spec.js`, `recoverable-money.spec.js`, `eur-*` related.
(Includes Finance-side UXF-01 touchpoint only if S7 is claimed here after Wave 1; default S7.)

**S11 — Finance B: Invoice Timing, Fiscal Trend, Invoiced by Company, Supplier Classes,
Incomplete Origin** (Wave 3/5)
UI: `app/dashboard/pages/timing/**`, `fiscal-trend/**`, `invoiced-by-company/**`,
`supplier-classes/**` (all files).
Backend: `srv/timing-service.cds/.ts`, `srv/timing-publish.ts`, `srv/measures/timing.ts`,
`srv/core-timing.ts`, `srv/fiscal-service.cds/.ts`, `srv/fiscal-publish.ts`,
`srv/measures/fiscal-periods.ts`, `srv/core-fiscal.ts`, `srv/measures/supplier-classes.ts`,
`srv/incomplete-origin-service.cds/.ts`, `srv/incomplete-origin-publish.ts`,
`srv/incomplete-origin-eur.ts`, `srv/core-incomplete-origin.ts`,
`srv/measures/incomplete-origin.ts`; DB `db/core-timing.cds`, `db/mart-timing.cds`,
`db/core-fiscal.cds`, `db/mart-fiscal.cds`, `db/core-incomplete-origin.cds`,
`db/mart-incomplete-origin.cds`; supplier-class reads from `InvoicedService` read-only.
Tests: `test/timing*`, `fiscal*`, `supplier-classes*`, `incomplete-origin*`, EUR variants;
e2e `invoice-timing*`, `fiscal-trend*`, `fiscal-eur*`, `invoiced-by-company*`,
`supplier-classes*`, `incomplete-origin*`, `supplier-class-*`.

**S12 — DPC (Down Payment Chains)** (Wave 4)
UI: `app/dashboard/pages/down-payment-summary/**`, `dpc-chain-list/**` (all files).
Backend: `srv/dpc-service.cds/.ts`, `srv/dpc-publish.ts`, `srv/eur-dpc.ts`,
`srv/measures/downPaymentChains.ts`, `srv/core-dpc.ts` (if present; otherwise `core-dpc`
build helper), DB `db/core-dpc.cds`, `db/mart-dpc.cds`; tests `test/down-payment*`,
`dpc-*`, `eur-dpc*`, parity fixtures; e2e `down-payment-*.spec.js`, `dpc-chain-list.spec.js`,
`eur-*` DPC. No new SAP fields without owner approval; TDPC tables already loaded.

**S13 — Projects + Allocation** (Wave 4)
UI: `app/dashboard/pages/project-costs/**`, `app/dashboard/pages/allocation/**`.
Backend: `srv/project-costs-service.cds/.ts`, `srv/project-costs-build.ts`,
`srv/project-costs-order-lines.ts`, `srv/project-costs-publish.ts`,
`srv/measures/projectFigures.ts`, `srv/measures/costGroups.ts`,
`srv/allocation-service.cds/.ts`, `srv/allocation-publish.ts`,
`srv/measures/allocation.ts`; DB `db/core-project-costs.cds`, `db/mart-project-costs.cds`,
`db/core-allocation.cds`, `db/mart-allocation.cds`.
Tests: `test/project-*`, `allocation*`, `eur-allocation*`, `cost-groups*`; e2e
`project-costs.spec.js`, `allocation-*.spec.js`, `v3-acceptance-routes.spec.js` relevant.
Reads `srv/po-ledger.ts` (S9) and `srv/scope.ts`/`srv/export.ts` (S2) read-only.

**S14 — Intercompany** (Wave 4)
UI: `app/dashboard/pages/intercompany/**` (all files).
Backend: `srv/intercompany-service.cds/.ts`, `srv/intercompany-service-eur.ts`,
`srv/intercompany-export.ts`, `srv/intercompany-build.ts`, `srv/intercompany-list-store.ts`,
`srv/intercompany-outside-eur.ts`, `srv/intercompany-accounts-service.cds/.ts`,
`srv/intercompany-partners-service.cds/.ts`, `srv/intercompany-account-list.ts`,
`srv/intercompany-partner-list.ts`, `srv/intercompany-publish.ts`,
`srv/migration-entries.ts`, `srv/migration-types.ts`, `srv/measures/intercompany*.ts`,
`db/core-intercompany.cds`, `db/admin-intercompany.cds` (admin upload UI belongs S3;
intercompany page reads results).
Tests: `test/intercompany*`, `migration*`, `intercompany-*service*`, `eur-intercompany*`;
e2e `intercompany*.spec.js`, `admin-intercompany?`, `admin-migration-types.spec.js` as related.

### 5.5 Cross-slice dependency notes

- UXF-01: Home S5 ↔ S7/Invoiced page. UXF-02: Home S5 ↔ S6 backend (+ no overlap with
  Finance service unless coordinator chooses the alternate claim).
- UXF-04 header wording: Shell S1 `eur-parts.jsx/eur-view.js` + Home S5 + Finance S10
  Recoverable page; all changes requested through single writer.
- UXF-05 procurement: S9 owns `po-ledger.ts`/detail service; S8 owns summary/page endpoints;
  S13 Project costs order lines imports `po-ledger` read-only. If a shared PO item list
  endpoint is created, place it in S9 (the owner of PO ledger/detail) and have S8/S13 call it.
- UXF-07 Intercompany paging: S14 only; Compare/Areas: S4 only; Supplier/DPC dense: their
  family owners. Shared table/frame standards: S1.
- UXF-08 stale registry strings: S1 edits `registry.js`; Admin S3 edits
  `srv/admin-information.ts`/`srv/rules/catalogue-data.ts`; S4 edits `needs.jsx`;
  `upcoming.jsx`/`eur-view.js`/`company-first/primitives.jsx` are S1; docs cleanup in a
  separate docs-only PR (S1 or docs owner).
- UXF-09: no implementation slice; verify via existing tests/e2e in S1/S5/S4; do not touch
  `home.jsx` notice except to preserve; removing classic Home requires owner approval.

## 6. Baseline metrics (counts only; no business values)

**Fresh live read-only browser measurement was not available to this lane.** The isolated
lane has no authenticated browser session and no live CF/BTP/SAP/HANA access, and the task
prohibits live CF/SAP access. Therefore the required fresh numbers for 32ccccd5 are **not
measured here**.

For continuity, the owner brief (#58 comment `2026-12-26T15:07:59Z`) records prior
counts-only evidence from the independent Astra read-only pass on the earlier frozen pair
`e6f49db8` (not re-measured on `32ccccd5`; do not treat as current baseline):

| Surface / viewport | Prior recorded counts (e6f49db8) | Fresh at 32ccccd5 |
|---|---|---|
| Home at 1440 px | height 2051 px; desktop 592 visible words (formal cap 2100 passed) | not measured |
| Home at 768 px | height 2806 px (formal cap 3200 passed) | not measured |
| Home at 390 px | height 5033 px (formal cap 5100 passed) | not measured |
| Compare at 1440×900 | 5406 words, 163 buttons, 6080 px height | not measured |
| Intercompany overview at 1440 px | 206 pair rows presented at once | not measured |

No amounts, names or other business values are recorded in this table. The earlier audit also
reported 21/21 report overviews opened and five areas opened in that read-only pass; this lane
does not reinterpret that as full acceptance.

## 7. Method and source references

- Public brief: issue #58 comment `15:07:59Z`; freeze comments `8093340627`, `8095701511`;
  speed sample `8095916668`.
- Source code read at `32ccccd5` (examples cited throughout):
  `app/dashboard/router.js`, `main.jsx`, `registry.js`, `areas.js`, `report-frame.jsx`,
  `report-rows.jsx`, `report-rows.js`, `eur-choice.js`, `eur-view.js`, `eur-parts.jsx`,
  `pages/*/index.jsx` and their `eur.jsx`/`view.js`/`logic.js`/`items.jsx` files,
  `home-next/**`, `compare-*`, `needs.jsx`, `area-page.jsx`, `area-eur.jsx`, `upcoming.jsx`,
  `library.jsx`, `settings.jsx`;
  `srv/*service.cds` and matching `srv/*.ts`, `srv/measures/*.ts`, `srv/eur-*`,
  `srv/open-commitment-detail-*`, `srv/po-ledger.ts`, `srv/admin-information.ts`,
  `srv/rules/catalogue-data.ts`; `db/core*.cds`, `db/mart*.cds`, `db/raw.cds`;
  measure docs under `docs/measures/*.md`, `docs/field-evidence.md`, `docs/decisions.md`,
  `docs/screens/v3-*.md`, `docs/drill-down-pilot-contract.md`.
- This inventory is documentation only; no file under `app/`, `srv/`, `db/`, `load/`,
  `parity/`, `config/`, `deploy/`, `e2e/`, `test/` or `.github/` was edited. Only this new
  `docs/finalisation-inventory.md` is added by Wave 0.
