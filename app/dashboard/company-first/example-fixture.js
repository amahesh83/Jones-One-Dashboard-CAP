// Synthetic example fixtures for the Company First component library.
//
// TEST / DEMO ONLY. Every company, name, amount and period below is fabricated
// for component tests and integration examples. Nothing here is production
// data, SAP evidence, published measure output or a calculation rule. Do not
// import this file from a production page; wire the real approved service
// contracts through lane F/G instead. Money values are exact decimal strings
// and are never summed or converted by the component library.

export const EXAMPLE_META = Object.freeze({
  metric: 'Invoiced',
  unit: 'company currency',
  population: 'Synthetic companies',
  period: 'FY 2025',
  coverage: '2 of 3 synthetic companies reporting',
});

export const EXAMPLE_FILTER_APPLIED = Object.freeze({
  companies: 'all',
  periodLabel: 'FY 2025',
  currency: 'company',
  currencyCount: 3,
  reporting: { count: 2, total: 3, measure: 'Invoiced', currencyCount: 3 },
  coverage: { partial: true, missingCount: 1, label: '1 synthetic company has missing data' },
});

export const EXAMPLE_FILTER_DRAFT = Object.freeze({
  companies: ['SY01', 'SY02'],
  currency: 'company',
});

export const EXAMPLE_COMPANY_ROWS = Object.freeze([
  {
    code: 'SY01',
    permittedName: 'Synthetic Alpha Ltd',
    iso: 'EUR',
    country: 'IE',
    flagClass: 'cf-flag-ie',
    coverage: { label: 'Reported', tone: 'good' },
    cells: {
      invoiced: { state: 'ready', value: '4307094.84', iso: 'EUR', kind: 'money', source: { coverage: '2025-01-01 to 2025-12-31' } },
      paid: { state: 'ready', value: '28647521.40', iso: 'EUR', kind: 'money' },
      committed: { state: 'ready', value: '42913760.00', iso: 'EUR', kind: 'money' },
      openCommitment: { state: 'ready', value: '7651409.48', iso: 'EUR', kind: 'money', source: { coverage: 'as of 2025-12-31' } },
      poCount: { state: 'ready', value: '727', kind: 'count' },
    },
    detail: {
      periodLabel: 'FY 2025',
      effectivePeriods: '2025-01-01 to 2025-12-31',
      status: 'Synthetic only',
      breakdown: [
        { label: 'PO-linked invoiced (synthetic)', value: '3300000.00', iso: 'EUR' },
        { label: 'No PO invoiced (synthetic)', value: '1007094.84', iso: 'EUR' },
      ],
      trend: { label: 'Invoiced in EUR', value: '4307094.84', iso: 'EUR' },
      note: 'Synthetic example only; no business meaning.',
    },
  },
  {
    code: 'SY02',
    permittedName: 'Synthetic Beta Ltd',
    iso: 'EUR',
    coverage: { label: 'Partial', tone: 'warn' },
    cells: {
      invoiced: {
        state: 'partial', value: '6513502.44', iso: 'EUR', kind: 'money',
        reason: 'December is not published yet.',
        source: { coverage: '2025-01-01 to 2025-11-30' },
      },
      paid: { state: 'empty', reason: 'No synthetic payments in the period.' },
      committed: { state: 'ready', value: '57530.00', iso: 'EUR', kind: 'money' },
      openCommitment: { state: 'ready', value: '3610.00', iso: 'EUR', kind: 'money' },
      poCount: { state: 'ready', value: '49', kind: 'count' },
    },
    detail: {
      periodLabel: 'Jan-Nov 2025',
      effectivePeriods: '2025-01-01 to 2025-11-30',
      status: 'Partial synthetic',
      limitation: 'December pending in this synthetic example.',
      kpis: [
        { label: 'Invoiced (synthetic)', value: '6513502.44', iso: 'EUR' },
        { label: 'Paid (synthetic)', stateLabel: 'No activity' },
      ],
    },
  },
  {
    code: 'SY03',
    permittedName: 'Synthetic Gamma Ltd',
    iso: 'GBP',
    coverage: { label: 'Not published', tone: 'warn' },
    published: false,
    cells: {
      invoiced: { state: 'unpublished', reason: 'No synthetic publication yet.' },
      paid: { state: 'unpublished', reason: 'No synthetic publication yet.' },
      committed: { state: 'unpublished', reason: 'No synthetic publication yet.' },
      openCommitment: { state: 'unpublished', reason: 'No synthetic publication yet.' },
      poCount: { state: 'unpublished', reason: 'No synthetic publication yet.' },
    },
    detail: {
      periodLabel: 'FY 2025',
      effectivePeriods: 'Not published',
      status: 'Not published',
    },
  },
]);

export const EXAMPLE_TREND_MODEL = Object.freeze({
  state: 'ready',
  title: 'Invoice trend',
  meta: {
    metric: 'Invoiced',
    unit: 'EUR (synthetic)',
    population: 'Synthetic company SY01',
    period: 'FY 2025',
    coverage: 'Synthetic monthly example',
  },
  kind: 'money',
  iso: 'EUR',
  company: 'SY01 Synthetic Alpha Ltd',
  summary: { value: '4307094.84', label: 'Synthetic total (supplied, not summed here)', kind: 'money', iso: 'EUR' },
  rows: [
    { key: '2025-01', label: 'Jan', value: '310000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-02', label: 'Feb', value: '280000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-03', label: 'Mar', value: null, iso: 'EUR', status: 'gap' },
    { key: '2025-04', label: 'Apr', value: '0.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-05', label: 'May', value: '412000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-06', label: 'Jun', value: '399000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-07', label: 'Jul', value: '-25000.00', iso: 'EUR', country: 'IE', status: 'synthetic credit' },
    { key: '2025-08', label: 'Aug', value: '365000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-09', label: 'Sep', value: '401000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-10', label: 'Oct', value: '388000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-11', label: 'Nov', value: '442000.00', iso: 'EUR', country: 'IE', status: 'synthetic' },
    { key: '2025-12', label: 'Dec', value: '407094.84', iso: 'EUR', country: 'IE', status: 'synthetic' },
  ],
});

export const EXAMPLE_COMPOSITION_MODEL = Object.freeze({
  state: 'ready',
  title: 'Invoice mix',
  subtitle: 'Share of synthetic invoice lines linked to a PO',
  variant: 'origin',
  originSupported: true,
  meta: {
    metric: 'Invoice lines',
    unit: 'lines',
    population: 'Synthetic reporting companies',
    period: 'FY 2025',
    coverage: '2 of 3 synthetic companies reporting',
  },
  denominator: '6430',
  denominatorLabel: '6,430 synthetic invoice lines',
  centerKey: 'po',
  centerLabel: 'PO linked',
  parts: [
    { key: 'po', label: 'PO linked', value: '4952' },
    { key: 'no-po', label: 'No PO', value: '1478' },
    { key: 'unresolved', label: 'Unresolved origin', value: '40', kind: 'unresolved' },
  ],
  note: 'Synthetic example only; not an approved production composition.',
});

export const EXAMPLE_AGEING_MODEL = Object.freeze({
  state: 'ready',
  title: 'Commitment ageing',
  meta: {
    metric: 'Open commitment',
    unit: 'EUR (synthetic)',
    population: 'Synthetic company SY01',
    period: 'As of 31 Dec 2025',
    coverage: 'Synthetic snapshot',
  },
  kind: 'money',
  iso: 'EUR',
  buckets: [
    { key: 'not-due', label: 'Not due', value: '500000.00' },
    { key: 'd1-30', label: '1–30 days', value: '240000.00' },
    { key: 'd31-60', label: '31–60 days', value: '120000.00' },
    { key: 'd61-90', label: '61–90 days', value: '60000.00' },
    { key: 'over-90', label: 'Over 90 days', value: '45000.00' },
    { key: 'credits', label: 'Credits (synthetic)', value: '-12500.00' },
    { key: 'unknown', label: 'Unknown bucket', value: null, stateLabel: 'No data' },
  ],
  note: 'Ordered buckets exactly as supplied; no re-ordering or aggregation.',
});

export const EXAMPLE_COMPARISON_MODEL = Object.freeze({
  state: 'ready',
  title: 'Purchase orders by company',
  meta: {
    metric: 'Purchase orders',
    unit: 'orders',
    population: 'Synthetic companies',
    period: 'FY 2025',
    coverage: '3 of 3 synthetic companies reporting',
  },
  kind: 'count',
  rows: [
    { key: 'SY02', label: 'SY02 Synthetic Beta Ltd', value: '4952', detail: 'Synthetic order count' },
    { key: 'SY03', label: 'SY03 Synthetic Gamma Ltd', value: '1942', detail: 'Synthetic order count' },
    { key: 'SY01', label: 'SY01 Synthetic Alpha Ltd', value: '727', detail: 'Synthetic order count' },
  ],
  note: 'Named comparison in caller-supplied order; no client ranking.',
});

export const EXAMPLE_KPI_CELL = Object.freeze({
  state: 'partial',
  value: '6513502.44',
  iso: 'EUR',
  kind: 'money',
  reason: 'December is not published yet in this synthetic example.',
  source: { id: 'synthetic-invoiced', version: 'example-1', coverage: '2025-01-01 to 2025-11-30' },
});

export const EXAMPLE_KPI_PROPS = Object.freeze({
  title: 'Invoiced (synthetic)',
  measure: 'Invoiced',
  company: { code: 'SY02', permittedName: 'Synthetic Beta Ltd' },
  effectiveDates: '2025-01-01 to 2025-11-30',
  cell: EXAMPLE_KPI_CELL,
});

// Each panel's `data` is the plain presentation-props object passed to the
// allowlisted renderer by PanelRenderer. This is synthetic demo/test config.
export const EXAMPLE_PANELS = Object.freeze([
  { schema: 1, id: 'cf-example-trend', kind: 'trend', sourceId: 'synthetic-invoiced', data: { model: EXAMPLE_TREND_MODEL } },
  { schema: 1, id: 'cf-example-composition', kind: 'composition', sourceId: 'synthetic-invoiced', data: { model: EXAMPLE_COMPOSITION_MODEL } },
  { schema: 1, id: 'cf-example-ageing', kind: 'ageing', sourceId: 'synthetic-open-commitment', data: { model: EXAMPLE_AGEING_MODEL } },
  { schema: 1, id: 'cf-example-comparison', kind: 'comparison', sourceId: 'synthetic-po-counts', data: { model: EXAMPLE_COMPARISON_MODEL } },
  {
    schema: 1,
    id: 'cf-example-table',
    kind: 'table',
    sourceId: 'synthetic-companies',
    data: { rows: EXAMPLE_COMPANY_ROWS, mode: 'finance', periodLabel: 'FY 2025' },
  },
  { schema: 1, id: 'cf-example-kpi', kind: 'kpi', sourceId: 'synthetic-invoiced', data: EXAMPLE_KPI_PROPS },
]);
