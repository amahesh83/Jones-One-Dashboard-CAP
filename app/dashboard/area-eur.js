// Group currency EUR for the business-area dashboards (decision 37). Pure helpers only: URL builders for the
// server's EUR contracts, the measures each area reads in EUR, and display ranking/sorting of server rows.
// No React or DOM, and no amounts are converted, added or totalled here: every figure comes from the service.
import { sortRecords } from './sort-utils.js';

// The server reads that give a total over the chosen companies in EUR, per area. Each call is one of the
// area's existing reads (or the same read with its EUR contract); reportId names its date rule and report link.
export const AREA_EUR_MEASURES = Object.freeze({
  procurement: Object.freeze([
    Object.freeze({ call: 'committed-summary', reportId: 'committed', label: 'Committed' }),
    Object.freeze({ call: 'open-commitment-summary', reportId: 'open-commitment', label: 'Open commitment' }),
    Object.freeze({ call: 'commitment-ageing', reportId: 'commitment-ageing', label: 'Commitment ageing' }),
  ]),
  payables: Object.freeze([
    Object.freeze({ call: 'invoiced-summary', reportId: 'invoiced', label: 'Invoiced' }),
    Object.freeze({ call: 'paid-summary', reportId: 'paid', label: 'Paid' }),
    Object.freeze({ call: 'ageing-buckets', reportId: 'payables-ageing', label: 'Open invoices' }),
    Object.freeze({ call: 'fiscal-periods', reportId: 'fiscal-trend', label: 'Fiscal periods' }),
  ]),
  projects: Object.freeze([
    Object.freeze({ call: 'dpc-groups', reportId: 'down-payment-summary', label: 'Down payment chains' }),
  ]),
  suppliers: Object.freeze([
    Object.freeze({ call: 'supplier-spend', reportId: 'supplier-classes', label: 'Invoiced by supplier class' }),
  ]),
  'group-finance': Object.freeze([
    Object.freeze({ call: 'invoiced-summary', reportId: 'invoiced-by-company', label: 'Invoiced' }),
    Object.freeze({ call: 'fiscal-periods', reportId: 'fiscal-trend', label: 'Fiscal periods' }),
    Object.freeze({ call: 'allocation-summary', reportId: 'allocation', label: 'Allocation' }),
  ]),
});

const enc = (value) => encodeURIComponent(String(value).replaceAll("'", "''"));
const text = (value) => `'${enc(value)}'`;
const dates = (view, from = 'date_from', to = 'date_to') => (
  view?.from && view?.to ? `,${from}=${encodeURIComponent(view.from)},${to}=${encodeURIComponent(view.to)}` : ''
);
const param = (name, value) => (
  value === undefined || value === null || value === '' ? '' : `,${name}=${encodeURIComponent(String(value))}`
);
const query = (name, value) => (
  value === undefined || value === null || value === '' ? '' : `&${name}=${encodeURIComponent(String(value))}`
);

const COMPANY_PARAMS = 'version,company_code,business_date,time_zone,metric_revision,max_lookback_days,categories,included_states,included_lines,lines_outside_window,lines_truncated';
export const COMMITMENT_AGEING_EUR_SELECT = 'version,rate_type,company_code,category,bucket,amount_eur,currency,lines,lines_without_rate,eur_status';
export const PAYABLES_AGEING_EUR_SELECT = 'version,rate_type,company_code,bucket,age_basis,as_of,amount_eur,currency,line_count,lines_without_rate,eur_status';
export const INCOMPLETE_ORIGIN_EUR_SELECT = 'version,rate_type,company_code,currency,metric_revision,expected_origins,missing_origins,po_total,non_po_total,lines,lines_without_rate,eur_status';

export const invoicedSummaryEurUrl = (view) =>
  `odata/v4/invoiced/summary(companies=${text(view.companies)}${dates(view)},currency_view='EUR')`;
export const invoicedMonthlyEurUrl = (view) =>
  `odata/v4/invoiced/monthly(companies=${text(view.companies)}${dates(view)},currency_view='EUR')`;
export const paidSummaryEurUrl = (view) =>
  `odata/v4/paid/summary(companies=${text(view.companies)}${dates(view)},currency_view='EUR')`;
export const committedSummaryEurUrl = (view) =>
  `odata/v4/committed/summary(companies=${text(view.companies)}${dates(view)},currency_view='EUR')`;
export const openCommitmentSummaryEurUrl = (view) =>
  `odata/v4/open-commitment/summary(companies=${text(view.companies)},currency_view='EUR')`;
export const supplierSpendEurUrl = (view, version) =>
  `odata/v4/invoiced/supplierSpend(companies=${text(view.companies)}${dates(view)},expected_version=${encodeURIComponent(String(version))},currency_view='EUR')`;
export const fiscalTrendEurUrl = (view) =>
  `odata/v4/fiscal-periods/trend(companies=${text(view.companies)},currency_view='EUR')`;

export const commitmentAgeingCoverageUrl = (companies) =>
  `odata/v4/commitment-ageing/Coverage?companies=${encodeURIComponent(companies)}&$select=${COMPANY_PARAMS}&$orderby=company_code&$top=200&$skip=0`;
export const commitmentAgeingSummaryEurUrl = (companies, version) =>
  `odata/v4/commitment-ageing/summary(companies=${text(companies)}${param('expected_version', version)},currency_view='EUR')`;
export const commitmentAgeingGroupsEurUrl = (companies, { version, rateType } = {}) =>
  `odata/v4/commitment-ageing/GroupsEur?companies=${encodeURIComponent(companies)}${query('expected_version', version)}`
  + `${query('expected_rate_type', rateType)}&$select=${COMMITMENT_AGEING_EUR_SELECT}`
  + '&$orderby=company_code,category,bucket&$top=200&$skip=0';

export const payablesAgeingCoverageUrl = (companies) =>
  `odata/v4/payables-ageing/Coverage?companies=${encodeURIComponent(companies)}&$select=version&$orderby=company_code,basis,currency&$top=200&$skip=0`;
export const payablesAgeingTotalsEurUrl = (companies) =>
  `odata/v4/payables-ageing/totalsEur(companies=${text(companies)})`;
export const payablesAgeingGroupsEurUrl = (companies, { version, rateType } = {}) =>
  `odata/v4/payables-ageing/GroupsEur?companies=${encodeURIComponent(companies)}${query('expected_version', version)}`
  + `${query('expected_rate_type', rateType)}&$select=${PAYABLES_AGEING_EUR_SELECT}`
  + '&$orderby=company_code,bucket&$top=200&$skip=0';

export const incompleteOriginCoverageUrl = (companies) =>
  `odata/v4/incomplete-origin/Coverage?companies=${encodeURIComponent(companies)}&$select=version,company_code,basis,currency,expected_origins,source_rows,source_total_text&$orderby=company_code,basis,currency&$top=200&$skip=0`;
export const incompleteOriginGroupsEurUrl = (companies, version) =>
  `odata/v4/incomplete-origin/GroupsEur?companies=${encodeURIComponent(companies)}${query('expected_version', version)}`
  + `&$select=${INCOMPLETE_ORIGIN_EUR_SELECT}&$orderby=company_code&$top=200&$skip=0`;

export const dpcCoverageUrl = (companies) =>
  `odata/v4/down-payment-chains/Coverage?companies=${encodeURIComponent(companies)}&$select=version,company_code,period_from,period_through,running_from,running_through,chain_rows,document_rows,segment_rows&$orderby=company_code&$top=200&$skip=0`;
export const dpcTotalsEurUrl = (companies) =>
  `odata/v4/down-payment-chains/totalsEur(companies=${text(companies)})`;

export const allocationSummaryEurUrl = (view) =>
  `odata/v4/allocation/summary(companies=${text(view.companies)},currency_view='EUR')`;

// The server's EUR figures of one area read, when it answered in EUR.
export function eurFiguresOfResult(result) {
  if (!result || result.status !== 'ready') return null;
  const payload = result.payload ?? {};
  return payload.meta?.eur ?? payload.data?.eur ?? payload.summary?.eur ?? null;
}

// The measures of one area whose server answer in EUR is available.
export function areaEurMeasures(areaId, results) {
  return (AREA_EUR_MEASURES[areaId] ?? [])
    .map((measure) => ({ ...measure, eur: eurFiguresOfResult(results?.[measure.call]) }))
    .filter((measure) => Boolean(measure.eur));
}

// A total over more than one company: an explicit list of several codes, or All accessible companies.
export function isSeveralCompanies(view) {
  if (!view?.companies) return false;
  if (view.companies === 'all') return true;
  return String(view.companies).split(',').map((code) => code.trim()).filter(Boolean).length > 1;
}

// A company's EUR figure row as the service returned it; nothing is derived.
export function eurCompanyRows(eur) {
  return (Array.isArray(eur?.companies) ? eur.companies : []).map((row) => ({
    company_code: String(row?.company_code ?? ''),
    state: row?.state ?? 'ready',
    total: row?.total ?? null,
    lines: row?.lines ?? null,
    lines_without_rate: row?.lines_without_rate ?? 0,
  }));
}

export const EUR_COMPANY_SORTS = Object.freeze([
  Object.freeze({ field: 'total', direction: 'desc', label: 'Amount: highest first' }),
  Object.freeze({ field: 'total', direction: 'asc', label: 'Amount: lowest first' }),
  Object.freeze({ field: 'company_code', direction: 'asc', label: 'Company: A–Z' }),
]);
const EUR_COMPANY_SORT_TYPES = Object.freeze({ total: 'decimal', lines: 'integer', company_code: 'text' });

// Display order only: exact decimal ranking of server-returned EUR amounts, missing amounts last.
export function rankEurCompanies(rows, sort = { field: 'total', direction: 'desc' }) {
  return sortRecords(Array.isArray(rows) ? rows : [], sort, EUR_COMPANY_SORT_TYPES, ['company_code']);
}

export const EUR_DPC_FIELDS = Object.freeze([
  'certified_period', 'certified_running_total', 'awaiting_release', 'released',
  'payable', 'retention_held', 'paid', 'still_to_pay',
]);
export const EUR_DPC_SORTS = Object.freeze([
  Object.freeze({ field: 'certified_period', direction: 'desc', label: 'Certified this period: highest first' }),
  Object.freeze({ field: 'certified_period', direction: 'asc', label: 'Certified this period: lowest first' }),
  Object.freeze({ field: 'still_to_pay', direction: 'desc', label: 'Still to pay: highest first' }),
  Object.freeze({ field: 'retention_held', direction: 'desc', label: 'Retention held: highest first' }),
  Object.freeze({ field: 'paid', direction: 'desc', label: 'Paid: highest first' }),
  Object.freeze({ field: 'company_code', direction: 'asc', label: 'Company: A–Z' }),
]);
const EUR_DPC_SORT_TYPES = Object.freeze({
  certified_period: 'decimal', certified_running_total: 'decimal', awaiting_release: 'decimal', released: 'decimal',
  payable: 'decimal', retention_held: 'decimal', paid: 'decimal', still_to_pay: 'decimal', company_code: 'text',
});

// The companies of a DPC EUR answer, ranked by display amount only; the all-company row is kept separate.
export function rankDpcCompanies(figures, sort = { field: 'certified_period', direction: 'desc' }) {
  const rows = (Array.isArray(figures) ? figures : []).filter((row) => row?.company_code);
  return sortRecords(rows, sort, EUR_DPC_SORT_TYPES, ['company_code']);
}
export function dpcAllFigure(figures) {
  return (Array.isArray(figures) ? figures : []).find((row) => !row?.company_code) ?? null;
}

// Supplier class rows of one EUR group, sorted for display only.
const EUR_BUCKET_SORT_TYPES = Object.freeze({ sortAmount: 'decimal', bucket: 'text' });
export function sortEurBuckets(rows, sort = { field: 'sortAmount', direction: 'desc' }) {
  const prepared = (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row, sortAmount: row?.amount ?? null,
  }));
  return sortRecords(prepared, sort, EUR_BUCKET_SORT_TYPES, ['bucket']);
}

// Bar widths for a chart: exact decimal magnitudes as BigInt scaled to the largest bar (presentation only).
export function barWidthsFor(values, longest = 10000) {
  const scaleOf = (value) => (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)
    ? (value.split('.')[1]?.length ?? 0) : null);
  let scale = 0;
  for (const value of values) {
    const places = scaleOf(value);
    if (places !== null && places > scale) scale = places;
  }
  const magnitudes = values.map((value) => {
    if (scaleOf(value) === null) return 0n;
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
    const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
    return match[1] === '-' ? -magnitude : magnitude;
  });
  let largest = 0n;
  for (const value of magnitudes) {
    const magnitude = value < 0n ? -value : value;
    if (magnitude > largest) largest = magnitude;
  }
  return magnitudes.map((value) => {
    const magnitude = value < 0n ? -value : value;
    return largest > 0n ? Number((magnitude * BigInt(longest)) / largest) / 100 : 0;
  });
}
