// Canonical registry of the dashboard's registered pages: reports, the reference page and
// admin pages. Pure data and helpers only (no imports, no React, no browser globals) so Node
// tests can import it directly.
//
// Facts are taken from the page code under app/dashboard/pages/* and the read-only V3 route
// contract inventory. Every entry has every field; unknown or inapplicable values are null or
// an empty array rather than a guess. Readiness is 'ready' only for an implemented and tested
// page, 'upcoming' only for a screen that does not exist yet (none of the registered page
// folders) and 'held' only for a documented hold (none here).
//
// drill flags:
//   overview  - an Overview-level control or figure filters/drills the row data (in-page slice)
//   chart     - a chart bar/figure itself triggers the server slice drill
//   rowDetail - a row opens further detail for that row (drawer or expandable detail)
//
// currencyModes lists only server-supported amount bases: 'DOCUMENT' and/or 'LOCAL'. Group EUR
// is never a mode (decision 10; no reporting-currency contract). Count-only or metadata pages
// use [].
//
// dateSemantics uses the fixed enum: 'posting-date', 'event-month', 'po-document-date',
// 'as-of', 'data-load' (the report shows the data as loaded and has no as-of date of its own) or 'none'. Where the published date is a fiscal period or a service coverage window
// with no enum member, 'none' is used and the exact basis is stated in asOf/coverage.

/**
 * @typedef {'report' | 'admin' | 'reference'} EntryKind
 * @typedef {'ready' | 'held' | 'upcoming'} Readiness
 * @typedef {'DOCUMENT' | 'LOCAL'} CurrencyMode
 * @typedef {'posting-date' | 'event-month' | 'po-document-date' | 'as-of' | 'data-load' | 'none'} DateSemantics
 * @typedef {'csv' | 'xlsx'} ExportFormat
 * @typedef {{
 *   id: string,
 *   area: string | null,
 *   label: string,
 *   kind: EntryKind,
 *   path: string,
 *   aliases: string[],
 *   roles: string[],
 *   readiness: Readiness,
 *   reason: string | null,
 *   owner: string | null,
 *   filters: string[],
 *   dateSemantics: DateSemantics,
 *   asOf: string | null,
 *   currencyModes: CurrencyMode[],
 *   snapshot: boolean,
 *   grain: string,
 *   pagingSort: string,
 *   coverage: string,
 *   drill: { overview: boolean, chart: boolean, rowDetail: boolean },
 *   exportFormats: ExportFormat[]
 * }} RegistryEntry
 */

/** @type {RegistryEntry[]} */
export const entries = [
  {
    id: 'invoiced',
    area: 'payables',
    label: 'Invoiced',
    kind: 'report',
    path: '#/report/invoiced',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'posting_date', 'basis', 'currency', 'origin'],
    dateSemantics: 'posting-date',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Invoice lines by company_code, posting_date, document_key, line_key, origin, event_kind, net_document/currency_document, net_local/currency_local and reversal fields; summary totals per company/basis/currency/origin; supplierSpend groups per company/basis/currency with six class buckets and invoiced total.',
    pagingSort: 'Lines $top=50 with Load more; $orderby=company_code,posting_date,document_key,line_key; summary unpaged; supplierSpend server-capped with TooManyRows explained; no text search.',
    coverage: 'Sources: invoiced/Lines, invoiced/summary, invoiced/supplierSpend, invoiced/exportLines (docs/measures invoiced; parity/invoiced, parity/supplier-classes). Controls: company scope, summary version pins supplierSpend/Lines/exports, readiness coverage ready/partial/no-data/wrong-period, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook. Gaps: supplier-key mapping not certified to SAP; a supplier-class bucket slice cannot filter Lines by class; drawer has no full-page target; /rows, /exports and ?slice= deep links are parsed but not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: true },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'paid',
    area: 'payables',
    label: 'Paid',
    kind: 'report',
    path: '#/report/paid',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'month', 'basis', 'currency', 'entry_class'],
    dateSemantics: 'event-month',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Paid lines by company_code, month (YYYY-MM), basis, currency, entry_class, source_year, payment_key, line_key, event_key and amount; summary totals per company/basis/currency with lines.',
    pagingSort: 'Lines $top=200 with Load more; $orderby=company_code,month,basis,currency,entry_class,source_year,payment_key,line_key,event_key; no text search; export requires both dates and covers the full month scope.',
    coverage: 'Sources: paid/Lines, paid/summary, paid/exportLines (parity/paid). Controls: company scope, dashboard dates mapped to month bounds, summary version pins Lines and export, readiness coverage with covered month bounds, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; Net Paid withheld and no headline total shown. Gaps: export disabled without a complete date range; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: false, rowDetail: true },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'invoice-timing',
    area: 'payables',
    label: 'Invoice Timing',
    kind: 'report',
    path: '#/report/invoice-timing',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'data-load',
    asOf: 'load time per company in Coverage',
    currencyModes: [],
    snapshot: true,
    grain: 'Coverage per company_code (loaded_at, source_invoice_count, pair_rows, ambiguous_invoices); Groups per company_code, metric_revision and definition with status, measured, unknown, ambiguous_invoices, median_days, exception_count and exception day bounds.',
    pagingSort: 'Coverage and Groups each $top=200 with Load more; $orderby=company_code; no text search or sort control; slice filters company_code on both entities; export covers the full company scope.',
    coverage: 'Sources: invoice-timing/Coverage, invoice-timing/Groups, exportCoverage, exportGroups (TimingService; parity/timing). Controls: company scope, Coverage snapshot version pins Groups and exports, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook. Gaps: invoice-to-receipt matching not established and ambiguous multi-receipt invoices unscored (stated on page); counts and days only, no amounts or currency mode; folder timing exports page id invoice-timing; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: false, rowDetail: true },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'payables-ageing',
    area: 'payables',
    label: 'Payables Ageing',
    kind: 'report',
    path: '#/report/payables-ageing',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'basis', 'currency', 'bucket'],
    dateSemantics: 'as-of',
    asOf: 'as-of date per coverage and group row, exactly as published',
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Coverage per company_code, basis and currency (age_basis, as_of, source_rows, open_rows, cleared_rows, eligible_rows, zero_open_rows); Groups per company_code, basis, currency and age bucket with age_basis, as_of, total_text and line_count; aggregate buckets only, no item keys.',
    pagingSort: 'Coverage and Groups each $top=200 with Load more; $orderby Coverage company_code,basis,currency and Groups company_code,basis,currency,bucket; no slice, text search or export; dashboard date range ignored.',
    coverage: 'Sources: payables-ageing/Coverage, payables-ageing/Groups (PayablesAgeingService; RAW BSIK/BSAK/BKPF/T001/TCURX path in the run-now job, decisions 32/33; parity/payables-ageing synthetic contract; unit payables-ageing, payables-ageing-publish, payables-ageing-service, payables-ageing-source). Controls: company scope, live version pinning on both entities, 409 VersionChanged, 424 SourceNotPublished, age_basis/as_of returned verbatim with no default, shared read guards and audit. Gaps: synthetic/real aggregate publication not SAP-certified; Finance decision 0.9 age basis pending and the run requires an explicit posting_date basis; no due-date ageing; AR scope unclear; no export functions (Exports tab states this); no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'committed',
    area: 'procurement',
    label: 'Committed',
    kind: 'report',
    path: '#/report/committed',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'document_date'],
    dateSemantics: 'po-document-date',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'PO and scheduling agreement lines by company_code, document_date, document_key, line_key, category, amount_document/currency_document, amount_local/currency_local; summary totals per company/basis/currency.',
    pagingSort: 'Lines $top=200 with Load more; $orderby=company_code,document_date,document_key,line_key; preview 10 rows on Overview; no text search; export requires a complete date range and covers the full company scope.',
    coverage: 'Sources: committed/Lines, committed/summary, committed/exportLines (parity/committed). Controls: company scope, inclusive document_date $filter, first-page version pins Lines and exports, readiness coverage, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook. Gaps: signed amounts stay per row and no headline total is shown; no row drawer or full detail; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: false, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'commitment-ageing',
    area: 'procurement',
    label: 'Commitment Ageing',
    kind: 'report',
    path: '#/report/commitment-ageing',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'basis', 'currency', 'category', 'bucket'],
    dateSemantics: 'as-of',
    asOf: 'business date snapshot (time zone and look-back days in Coverage)',
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Coverage per company_code (version, business_date, time_zone, metric_revision, max_lookback_days, categories, states, included and outside-window line counts); Groups by company_code, basis, currency, category and whole-day age bucket with open_commitment and lines; Lines entity exists but the page exposes only Coverage and Groups.',
    pagingSort: 'Coverage and Groups each $top=200 with Load more; $orderby Coverage company_code and Groups company_code,basis,currency,category,bucket; preview 10 rows; slice filters company_code,basis,currency,category,bucket on Groups; no text search; export covers the full snapshot scope.',
    coverage: 'Sources: commitment-ageing/Coverage, Groups, exportCoverage, exportGroups (CommitmentAgeingService; Lines and exportLines exist but are not shown; parity/commitment-ageing). Controls: company scope, snapshot version pins Coverage, Groups and exports, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; as-of business_date and look-back window shown in Coverage. Gaps: Lines entity/export not exposed on the page; no row drawer; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'open-commitment',
    area: 'procurement',
    label: 'Open Commitment',
    kind: 'report',
    path: '#/report/open-commitment',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'basis', 'currency', 'category'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Open commitment groups by company_code, category, basis, currency, open_commitment and line_count; summary totals per company/basis/currency with lines.',
    pagingSort: 'Groups $top=200 with Load more; $orderby=company_code,basis,currency,category; preview 10 rows on Overview; slice filters company_code,basis,currency,category; no text search; export covers the full company scope.',
    coverage: 'Sources: open-commitment/Groups, open-commitment/summary, open-commitment/exportGroups (parity/open-commitment). Controls: company scope, version pinning on Groups and exports, summary readiness ready/no-data with covered_from/covered_to always null, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; amounts floored per line before grouping. Order lines of a PO group: open-commitment-detail/explore, filters and search held in page memory only, no export of them yet. Gaps: no date dimension by design; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'received',
    area: 'procurement',
    label: 'Received',
    kind: 'report',
    path: '#/report/received',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'posting_date', 'currency_document'],
    dateSemantics: 'posting-date',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Goods receipt events by company_code, posting_date, document_key, line_key, year_key, receipt_key, receipt_line, account_assignment, amount_document/currency_document, amount_local/currency_local.',
    pagingSort: 'Events $top=200 with Load more; $orderby=company_code,posting_date,document_key,line_key,year_key,receipt_key,receipt_line,account_assignment; preview rows on Overview; slice filters company_code and currency_document; no text search; export uses paired posting dates when present.',
    coverage: 'Sources: received/Events, received/exportEvents (parity/received). Controls: company scope, optional posting_date range, displayed version pins Events and exports, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook. Gaps: drawer has no full-page target; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: false, rowDetail: true },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'po-counts',
    area: 'procurement',
    label: 'PO counts',
    kind: 'report',
    path: '#/report/po-counts',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'none',
    asOf: 'publication coverage dates, from and to, per row',
    currencyModes: [],
    snapshot: true,
    grain: 'Company count groups (company_code, date_from, date_to, po_headers, po_lines) and vendor count groups (company_code, date_from, date_to, vendor_code, vendor_name where allowed, currency, po_count); counts only, no amounts.',
    pagingSort: 'Companies and Vendors read on one version with $top=200 and Load more; $orderby company_code for Companies and company_code,vendor_code,currency for Vendors; chart previews the first 8 company rows; slice filters company_code on both datasets; no text search; export covers the full company scope and both datasets.',
    coverage: 'Sources: po-counts/Companies, po-counts/Vendors, exportCompanies, exportVendors (PoCountsService; parity/po-counts). Controls: company scope, one-version pinning across both datasets and exports, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; vendor_name withheld for non-name roles. Gaps: dashboard date range ignored and service publication coverage date_from/date_to shown per row; counts only, no amounts; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'po-overview',
    area: 'procurement',
    label: 'PO Overview',
    kind: 'report',
    path: '#/report/po-overview',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'none',
    asOf: 'per card: PO counts coverage dates, commitment ageing business date snapshot, open commitment and lifecycle publication-defined',
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Four independent datasets: PO counts by company (po_headers, po_lines), open-commitment groups (company_code, category, basis, currency, open_commitment, line_count), commitment-ageing Coverage and Groups (bucket, open_commitment, lines), and lifecycle status groups (company_code, group_kind, category, dimension, status, currency, line_count, document_net).',
    pagingSort: 'Each dataset read with $top=200 and per-card More buttons; fixed per-dataset order (counts company_code; commitment company_code,basis,currency,category; ageing Groups company_code,basis,currency,category,bucket; lifecycle company_code,group_kind,category,dimension,status,currency); company slice filters company_code across all services; no text search; exports cover the full company scope at each service version.',
    coverage: 'Sources: po-counts/Companies+exportCompanies, open-commitment/Groups+exportGroups, commitment-ageing/Coverage+Groups+exportCoverage/exportGroups, lifecycle/Statuses+exportStatuses (unit suites for all four; parity for each). Controls: company scope; each card keeps its own version, loading, error, 409/424 and export version pinning with no shared cross-service snapshot; exports capped at 500,000 rows for CSV and 5,000 for a workbook. Gaps: composite page has no cross-service version; dashboard dates not applied; no row drawer; Lifecycle has no standalone route; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'people',
    area: 'procurement',
    label: 'People',
    kind: 'report',
    path: '#/report/people',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'none',
    asOf: 'company publication period, from and to dates, in Coverage',
    currencyModes: ['DOCUMENT'],
    snapshot: true,
    grain: 'Coverage per company_code (version, date_from, date_to, state, documents, unclassified_documents, reason); Groups per company_code, document_kind, classification, currency_code with amount_text and documents.',
    pagingSort: 'Coverage and Groups read on one version with a $top=200 read-all loop; $orderby Coverage company_code and Groups company_code,document_kind,currency_code,classification; no slice, text search or export; dashboard dates ignored.',
    coverage: 'Sources: people/Coverage, people/Groups (PeopleService; RAW EKKO/EBAN/T024 source wiring; parity/people; unit people, people-publish, people-service, people-source). Controls: company scope, one snapshot version pins Coverage and Groups, 409 VersionChanged, 424 SourceNotPublished; non-available companies show coverage only; creator_id is hidden by default and shown only when the admin setting people.show_creator is true. Gaps: no PR source path or PR-independent creator control, no export functions or controls, no drawer, no date filter; amounts only in document currency (currency_code) with no basis column, so only DOCUMENT mode is recorded; classification unavailable state is coverage-only; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'down-payment-summary',
    area: 'projects',
    label: 'Down Payment Chains — FY2025 activity',
    kind: 'report',
    path: '#/report/down-payment-summary',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'currency'],
    dateSemantics: 'none',
    asOf: 'FY2025 activity (1 January to 31 December 2025): Coverage period dates and running-total dates; not a balance at 31 December 2025',
    currencyModes: ['DOCUMENT'],
    snapshot: true,
    grain: 'Coverage per company_code (period_from/through, running_from/through, chain/document/segment row counts); Groups per company_code and currency with certified_period, certified_running_total, awaiting_release, released, payable, retention_held, paid, still_to_pay, reconciliation diagnostics and contributing_row_keys. Contributing row keys are complete in GroupKeys child rows; the Groups contributing_row_keys string is null when the list exceeds its storage width.',
    pagingSort: 'Coverage and Groups each $top=200 with Load more; $orderby Coverage company_code and Groups company_code,currency; slice filters company_code and currency on Groups; no text search; export covers the full company scope.',
    coverage: 'Meaning: FY2025 DPC activity (1 January to 31 December 2025), not a balance at 31 December 2025 (a closing balance needs a verified SAP opening balance). Sources: down-payment-chains/Coverage, Groups, exportCoverage, exportGroups (DpcService; parity/down-payment-chains). Controls: company scope, one snapshot version pins Coverage, Groups and exports, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; certified running total kept separate from the seven period measures. Gaps: no basis column and amounts are in document currency per company/currency only; synthetic source mapping unverified (stated on page); no status-grouped read; blank company/currency groups do not slice; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'dpc-chain-list',
    area: 'projects',
    label: 'Down Payment Chain List',
    kind: 'report',
    path: '#/report/dpc-chain-list',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'currency'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: ['DOCUMENT'],
    snapshot: true,
    grain: 'One row per published down payment chain: company_code, currency, chain_id, purchase_order, purchase_order_item, vendor_code, flags, seven period measures, certified_running_total and contributing_row_keys; identity checked with identity.js. Contributing row keys are complete in ChainKeys child rows; the Chains contributing_row_keys string is null when the list exceeds its storage width.',
    pagingSort: 'Chains $top=200 with More chains; $orderby=company_code,currency,chain_id; slice filters company_code and currency on Chains; no text search; export covers the full company scope.',
    coverage: 'Sources: down-payment-chains/Chains, exportChains (DpcService; identity.js; parity/down-payment-chains). Controls: company scope, first-page version pins later pages and export, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; rows with missing or non-unique chain identity are flagged and still shown. Gaps: no row drawer or per-chain detail page; no date field on chain rows; vendor_name not requested on the list; amounts in document currency only; /rows, /exports and ?slice= deep links not bound; no Group EUR.',
    drill: { overview: true, chart: true, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'project-costs',
    area: 'projects',
    label: 'Project margin (draft)',
    kind: 'report',
    path: '#/report/project-costs',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'none',
    asOf: 'the loaded fiscal year, named on the page: figures to the end of that year and of that year, as they stood at the data load',
    currencyModes: [],
    snapshot: true,
    grain: 'One row per project and company; a project opens its WBS elements, cost groups and cost elements, and a WBS element its order lines of the loaded year.',
    pagingSort: 'Projects 50 per page with First and Next, sorted by company and number, cost, revenue or margin; search by project number or name; order lines 50 per page.',
    coverage: 'Sources: project-costs/projects, project, orderLines (ProjectCostsService; docs/measures/project-costs.md). Draft: the definition is not confirmed by Finance and the figures are not reconciled to SAP. EUR only, as SAP stores it. Not consolidated: sales between group companies are included. Controls: company scope, one snapshot version pins the project and its order lines, 409 VersionChanged, 424 SourceNotPublished, audit per answer. Gaps: no export, no budget or forecast, no WBS tree, no total across companies.',
    drill: { overview: false, chart: false, rowDetail: true },
    exportFormats: [],
  },
  {
    id: 'supplier-classes',
    area: 'suppliers',
    label: 'Spend by supplier class',
    kind: 'report',
    path: '#/report/supplier-classes',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'posting_date'],
    dateSemantics: 'posting-date',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Supplier spend groups by company_code, basis and currency with invoiced total and exclusive class buckets (CREDITOR, SUBCONTRACTOR, INTERNAL_EMPLOYEE, INTERCOMPANY, PROVISIONAL_OTHER, UNCLASSIFIED) as exact amount strings; summary readiness and coverage.',
    pagingSort: 'No paging or text search; visible client sort controls reorder loaded groups (invoiced total highest/lowest first, company/basis/currency A–Z) and supplier-class buckets (amount highest/lowest first, class A–Z) for display only; group chips select one returned company/basis/currency group as presentation only; no server slice; no export; dashboard posting-date range applied to summary and supplierSpend.',
    coverage: 'Sources: invoiced/summary then invoiced/supplierSpend pinned by expected_version (parity/supplier-classes). Controls: company scope, posting-date range, summary readiness and coverage, 409 VersionChanged withholds all, 424 SourceNotPublished, TooManyRows explains narrowing dates while keeping summary. Gaps: custom page not wrapped in ReportFrame (no tabs or export); no export control (invoiced exportLines exports Lines, not class buckets); no row drawer; supplier-key mapping not certified to SAP; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'supplier-po-counts',
    area: 'suppliers',
    label: 'Suppliers by PO count',
    kind: 'report',
    path: '#/report/supplier-po-counts',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code'],
    dateSemantics: 'none',
    asOf: 'publication coverage dates, from and to, per row',
    currencyModes: [],
    snapshot: true,
    grain: 'Vendor PO count groups by company_code, vendor_code, vendor_name (where name role allows), currency, date_from, date_to and po_count; counts only, no amounts.',
    pagingSort: 'Vendors read all pages with $top=200 pinned to the first-read version; $orderby=po_count desc,company_code,vendor_code,currency; table sort control defaults PO count descending (count asc/desc, vendor/company/currency A–Z, coverage start latest/earliest) and reorders all loaded rows client-side with paging reset; chart ranks the top 8 returned groups by PO count descending (highest first, counts are not spend); currency chips select one returned currency as presentation only; loaded-row search only; no server slice; export covers the full company scope.',
    coverage: 'Sources: po-counts/Vendors, po-counts/exportVendors (PoCountsService; unit po-counts, po-counts-service, supplier-names; parity/po-counts). Controls: company scope, first-read version pins later pages and export, 409 VersionChanged, 424 SourceNotPublished, exports capped at 500,000 rows for CSV and 5,000 for a workbook; vendor_name withheld for non-name roles. Gaps: custom page not wrapped in ReportFrame; dashboard date range ignored and service publication coverage date_from/date_to shown per row; chart ranks the top 8 returned groups by PO count descending and counts are not spend; sort changes display order only; no drawer; no server slice; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'fiscal-trend',
    area: 'group-finance',
    label: 'Fiscal Trend',
    kind: 'report',
    path: '#/report/fiscal-trend',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'fiscal_year', 'basis'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Fiscal period totals by version, company_code, fiscal_year, fiscal_period, basis, currency and origin with total and lines; period 1-12 map to calendar Jan-Dec (K4) and special periods 13-16 have no dates.',
    pagingSort: 'Periods $top=200 paged with server sort (default company_code,fiscal_year,fiscal_period,basis,currency,origin) and server $filter on exact four-digit fiscal_year and basis (ALL/DOCUMENT/LOCAL); loaded-row text search; no slice; exportPeriods CSV/XLSX covers the applied company scope and displayed version; dashboard dates not applied.',
    coverage: 'Sources: fiscal-periods/Periods and fiscal-periods/exportPeriods (FiscalPeriodService; unit fiscal-periods, fiscal-wiring; no parity/fiscal-periods directory found). Controls: company scope, version pins paging, sorting and export, 409 version conflict withholds rows and exports, 424 SourceNotPublished, export capped at 500,000 rows for CSV and 5,000 for a workbook, missing numbered periods shown as unknown. Gaps: service compare is unwired with no compare control; fiscal-year and basis filters do not change the export; no Quarter totals because the service returns monthly periods; the dateSemantics enum has no fiscal-period value so none is recorded with the fiscal year/period basis stated here; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'invoiced-by-company',
    area: 'group-finance',
    label: 'Invoiced by company',
    kind: 'report',
    path: '#/report/invoiced-by-company',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'posting_date'],
    dateSemantics: 'posting-date',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Summary totals per company_code, basis, currency and origin with total and lines; no line rows.',
    pagingSort: 'No paging, sort, text search, slice or export; basis/currency chips select one returned combination for display only; dashboard posting-date range applied to summary.',
    coverage: 'Sources: invoiced/summary only (parity/invoiced). Controls: company scope, posting-date range, summary readiness ready/partial/no-data/wrong-period with coverage and not_published, 409/424 handling, totals never summed in the browser. Gaps: custom page not wrapped in ReportFrame; no export, drawer or slice; uses summary only (no Lines); Group EUR unavailable by decision 10 and no server contract.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'allocation',
    area: 'group-finance',
    label: 'Allocation',
    kind: 'report',
    path: '#/report/allocation',
    aliases: [],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['company_code', 'basis', 'currency', 'category'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: ['DOCUMENT', 'LOCAL'],
    snapshot: true,
    grain: 'Coverage per company_code (source_line_count, account_row_count); Groups per company_code, basis, currency and category with source/allocated line and share counts, unassigned lines and exact source/allocated totals; Lines per company_code, document_key, line_key, basis and account_line with category, currency, cost centre, WBS, G/L and every carried EKKN assignment field plus exact amount; summary totals per company/basis/currency across categories.',
    pagingSort: 'Coverage, Groups and Lines read pinned to one live version; Overview shows first 200 rows and summary totals; Rows tab has server-paged Groups and Lines with allow-listed $filter on company_code, basis, currency and category, server sort, $count and loaded-row search; no date dimension; CSV/XLSX exports cover the full company scope at the displayed version.',
    coverage: 'Sources: allocation/Coverage, Groups, Lines, summary(), filterOptions(), exportCoverage/Groups/Lines (AllocationService; unit allocation-service; synthetic calculation plus EKKN mapping evidence). Controls: company scope, live-version pinning, 409 VersionChanged, 424 SourceNotPublished, no cross-currency totals (mixed $apply sums refused), exports capped at 500,000 rows for CSV and 5,000 for a workbook, shared read guards and audit; filter options cover every scoped published group, not the first page. Gaps: synthetic calculation and EKKN field mapping evidence only, not reconciled to SAP; saved scope documents are not applied by the service; zero-share and unassigned_account_line data-quality notes are counted from loaded rows only because reason codes are not in the MART views; dashboard date range ignored; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: ['csv', 'xlsx'],
  },
  {
    id: 'information',
    area: null,
    label: 'Information',
    kind: 'reference',
    path: '#/report/information',
    aliases: ['#/information'],
    roles: ['DASH_Viewer'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: [],
    dateSemantics: 'none',
    asOf: 'live_since and loaded_at metadata in the measure list',
    currencyModes: [],
    snapshot: false,
    grain: 'Measure metadata per measure sheet (measure, sheet, title, status, definition, tooltip, live_version, live_since, loaded_at); invented worked-example lines and results; currency policy (eur_view_on, in_force, planned).',
    pagingSort: 'No server sort, paging or slice; local client-side search over measure title, sheet, status, definition and tooltip with measure index jump buttons; collapsed examples; no export.',
    coverage: 'Sources: information/measures(), information/examples(), information/currencyPolicy() (InformationService; unit admin-information; parity fixtures referenced by examples tests). Controls: scope-free global reference, live metadata not version-pinned, explicit loading/empty/error states, missing fields shown Not available; measure status is not SAP or Finance certification; currency policy text only with EUR view off until evidence. Gaps: no export; no drawer; policy is text only; no Group EUR currency mode.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'data-feeds',
    area: null,
    label: 'Data Feeds',
    kind: 'admin',
    path: '#/admin/data-feeds',
    aliases: [],
    roles: ['DASH_Technical', 'DASH_Admin'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['table', 'sap_name', 'status', 'loads', 'last_load_id', 'last_source', 'last_loaded_at', 'rows_in_last_load', 'last_good_at'],
    dateSemantics: 'none',
    asOf: 'last_loaded_at and last_good_at feed metadata; run timestamps',
    currencyModes: [],
    snapshot: false,
    grain: 'Feed catalogue metadata per table (table, sap_name, status, loads, last_load_id, last_source, last_loaded_at, rows_in_last_load, last_good_at); run rows (run_id, timestamps, requester, year, status, load_id, problem, progress, measures); diagnostics problem groups, first 20 records and exception report rows.',
    pagingSort: 'Catalogue client-side search and status filter over all returned feeds; runs service returns the 20 newest runs with no paging; no company scope or date filters; diagnostics records first 20 per measure; no sort controls.',
    coverage: 'Sources: feeds/feeds(), feeds/feed(table), run/runs(), run/runNow, diagnostics/diagnosticsSummary(), measureProblems, exceptionReport, exceptionReportCsv, runLogCsv. Roles: client gate DASH_Technical or DASH_Admin; feeds requires DASH_Technical, run requires DASH_Admin, diagnostics requires DASH_Viewer plus the runtime D5 setting diagnostics.record_detail_roles checked on every handler. Controls: scopeOptional; feed metadata not versioned; CSRF on runNow with 409 RunInProgress; diagnostics hidden when disallowed; audited CSV exception report (complete, no 5000-row cap) and run-log CSV. Gaps: no catalogue export and no XLSX; runNow triggers load/build/publish in the load job (owner-only action, never a SAP write from the browser); table approval status not reported; Data Quality, Data pulls and Technical query are upcoming; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: true },
    exportFormats: ['csv'],
  },
  {
    id: 'snapshots',
    area: null,
    label: 'Snapshots',
    kind: 'admin',
    path: '#/admin/snapshots',
    aliases: [],
    roles: ['DASH_Admin'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: [],
    dateSemantics: 'none',
    asOf: 'live_since, staged_at and loaded_at in version history rows',
    currencyModes: [],
    snapshot: false,
    grain: 'Overview per measure ever published (measure, live_version, live_since, previous_version, rollback_targets, can_roll_back); version history rows per measure (version, status checked/failed, problem group names, staged_at, loaded_at, is_live, is_previous, is_rollback_target) limited to the 20 newest versions.',
    pagingSort: 'No company scope, search, sort, date filters or paging beyond service limits; selecting one measure from overview loads its version history; explicit Refresh and Retry actions; no export.',
    coverage: 'Sources: snapshots/overview(), snapshots/versions(measure) (SnapshotsService; unit admin-snapshots, publish-history, publish). Controls: DASH_Admin on service and client gate; live reads not expected_version pinned; loading/empty/error states distinct with retry; problem lists group names only, never amounts; rollback server action exists in CDS but the page does not call it. Gaps: rollback UI absent (upcoming, blocked, do not touch); no audit-trail screen (AuditService.Events unwired); no exports; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'admin-rules',
    area: null,
    label: 'Report rules',
    kind: 'admin',
    path: '#/admin/admin-rules',
    aliases: [],
    roles: ['DASH_Admin'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['search', 'area', 'report_or_topic', 'type', 'use', 'editable', 'sort', 'page'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: [],
    snapshot: false,
    grain: 'Read-only rules catalogue rows from rules/catalogue(): id, class, area, group, steward, label, summary, help, editable, consumer_status, consumer_files, consumer_symbols, effective_timing, default_value, current_value, is_default and register notes; no rows copied into the screen.',
    pagingSort: 'One DASH_Admin-only GET rules/catalogue() on mount; client-side search, Area/Report or topic/Type/Use/editable filters, Area then name / Name A–Z / Editable first sorting and 25-row pages; row detail opens a modal drawer; no server query parameters or export.',
    coverage: 'Sources: rules/catalogue() (RulesService, issue #430; server enforces DASH_Admin; typed E/C/G/L/U classes and verified/no_active_consumer/not_implemented/gated consumers). Controls: one in-memory fetch on Admin mount with stale-response cancellation, filter/sort/page in memory, eligibility fails closed to the four named editable settings, technical reference collapsed with register notes marked may be out of date, Admin home search passes a query in memory, Admin Settings handoff is one-use in-memory when available. Gaps: no rule editing in the catalogue, no review/history/coverage workflow, no exports; report values refresh only by reloading the catalogue.',
    drill: { overview: false, chart: false, rowDetail: true },
    exportFormats: [],
  },
  {
    id: 'admin-settings',
    area: null,
    label: 'Admin Settings',
    kind: 'admin',
    path: '#/admin/admin-settings',
    aliases: ['#/admin/settings-admin'],
    roles: ['DASH_Admin'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: [],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: [],
    snapshot: false,
    grain: 'Registered settings rows: name, group, label, help, value JSON text, default_value, is_default, changed_by and changed_at; grouped by group.',
    pagingSort: 'No company/date scope, search, sort or paging; explicit Refresh settings and Retry; one editor per setting; no export.',
    coverage: 'Sources: settings/list(), settings/set, settings/reset (SettingsService; unit admin-settings, run-problems). Controls: DASH_Admin on service and client gate; CSRF required on set/reset via actionWithCsrf; failed validation keeps the draft and shows the service error; successful set/reset refreshes returned values; changes audited server-side. Intercompany account list: intercompany-accounts/list() and upload (whole CSV, confirmed first, audited). Gaps: settings catalogue is global (dashboard scope does not apply); no per-setting history screen; no exports; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
  {
    id: 'users-access',
    area: null,
    label: 'Users & Access',
    kind: 'admin',
    path: '#/admin/users-access',
    aliases: [],
    roles: ['DASH_Admin'],
    readiness: 'ready',
    reason: null,
    owner: 'owner assignment pending',
    filters: ['user_id'],
    dateSemantics: 'none',
    asOf: null,
    currencyModes: [],
    snapshot: false,
    grain: 'Dashboard access directory: AppUsers (user_id, role, enabled and related fields), UserCompanies grants (user_id, company_code); roles viewer/analyst/technical/admin; Add user form and per-user role/enable and company grant editors.',
    pagingSort: 'Users and Companies read with $top=200, $count=true and @odata.nextLink/$skip explicit next-page buttons; client search over loaded user IDs only; no company scope or date filters; no sort controls; no export.',
    coverage: 'Sources: access-admin/Users, access-admin/Companies, access-admin/setUser, access-admin/setCompanies; companies/myCompanies() choices (AccessAdminService; unit access-admin, access, roles, my-access, audit). Controls: DASH_Admin on service and client gate; bounded grant pages required before replacing companies; CSRF required for setUser/setCompanies; every action audited server-side; admins can assign only companies they hold (decisions 26 and 29). Gaps: named admin role only for configured ids; no audit trail view in the UI; no bulk import; search covers loaded rows only; no exports; no Group EUR.',
    drill: { overview: false, chart: false, rowDetail: false },
    exportFormats: [],
  },
];

export const registryById = new Map(entries.map((entry) => [entry.id, entry]));

const byPath = new Map();
const byAlias = new Map();
for (const entry of entries) {
  byPath.set(entry.path, entry);
  for (const alias of entry.aliases) byAlias.set(alias, entry);
}

/** Look up a canonical entry by its page id. Returns null for an unknown id. */
export function entryFor(id) {
  return typeof id === 'string' ? registryById.get(id) ?? null : null;
}

/** Entries in one area id (from areas.js); null or an unknown area returns []. */
export function entriesByArea(area) {
  if (typeof area !== 'string' || area === '') return [];
  return entries.filter((entry) => entry.area === area);
}

// Readiness states as the library and rail present them. A ready entry means the
// report screen exists, not that its data is live: data availability depends on the
// selection and is reported by the report itself, never guessed from this registry.
// A held or upcoming route is never labelled as available.
export const READINESS_STATUS = {
  ready: { key: 'available', label: 'Screen ready' },
  held: { key: 'held', label: 'Held' },
  upcoming: { key: 'upcoming', label: 'Upcoming' },
};

/** Status key and label for a readiness value; anything unknown is Upcoming. */
export function readinessStatus(readiness) {
  return READINESS_STATUS[readiness] ?? READINESS_STATUS.upcoming;
}

/**
 * A page's readiness from the registry, by page object or id. A page with no registry
 * entry is never treated as published: it resolves to 'upcoming'.
 */
export function pageReadiness(pageOrId) {
  const id = typeof pageOrId === 'string' ? pageOrId : pageOrId?.id;
  const readiness = typeof id === 'string' ? registryById.get(id)?.readiness : null;
  return readiness === 'ready' || readiness === 'held' ? readiness : 'upcoming';
}

/**
 * Split registered report pages into available, held and upcoming groups from each page's
 * registry readiness. Non-report entries are ignored. An optional lookup can replace the
 * registry lookup (used by tests with synthetic pages).
 */
export function partitionReports(pages, readinessOf = pageReadiness) {
  const groups = { available: [], held: [], upcoming: [] };
  for (const page of Array.isArray(pages) ? pages : []) {
    if (page?.kind !== 'report') continue;
    const status = readinessStatus(readinessOf(page));
    groups[status.key].push(page);
  }
  return groups;
}

const lookup = (value) => registryById.get(value) ?? byPath.get(value) ?? byAlias.get(value) ?? null;

/**
 * Resolve a page id, canonical route path (#/report/<id> or #/admin/<id>) or alias to its
 * canonical entry. A query string and a trailing /rows or /exports subpath are stripped from
 * ids, paths and aliases alike before matching; a report-only subpath never resolves to an
 * admin entry. Returns null for anything unknown.
 */
export function resolveAlias(pathOrId) {
  if (typeof pathOrId !== 'string' || pathOrId === '') return null;
  const withoutQuery = pathOrId.split('?')[0];
  if (withoutQuery === '') return null;
  const direct = lookup(withoutQuery);
  if (direct) return direct;
  const tabMatch = /^(.+)\/(?:rows|exports)$/.exec(withoutQuery);
  if (!tabMatch) return null;
  const target = lookup(tabMatch[1]);
  return target && target.kind !== 'admin' ? target : null;
}
