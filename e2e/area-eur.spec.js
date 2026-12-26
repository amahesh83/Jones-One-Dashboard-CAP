// Business-area dashboards in group currency EUR (decision 37 / 38). Synthetic route payloads only, shaped as the
// server's EUR contracts (srv/eur-types.cds and the service CDS files). The server alone converts and adds; the page
// only formats and orders what it returns.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { sayOriginPublished, stopRoutes } from './origin-published.js';

test.describe.configure({ timeout: 180_000 });
test.afterEach(stopRoutes);

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function eurNote(rateType, extra = {}) {
  return {
    rate_type: rateType, posting_date_lines: 0, oldest_rate: '2026-01-02', used_types: [], from_eur: [],
    ...extra,
  };
}

function invoicedEur(rateType, { incomplete = false } = {}) {
  const companies = incomplete
    ? [{ company_code: 'S001', ...cell('ready', '1234.50', 2) }, { company_code: 'S002', ...cell('none', null, 1, 1) }]
    : [{ company_code: 'S002', ...cell('ready', '300.00', 1) }, { company_code: 'S001', ...cell('ready', '1200.00', 3) }];
  const totals = incomplete
    ? [
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 },
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'NON_PO', state: 'ready', total: '234.50', lines: 1, lines_without_rate: 0 },
      { company_code: 'S002', basis: 'EUR', currency: 'EUR', origin: 'PO', state: 'none', total: null, lines: 1, lines_without_rate: 1 },
    ]
    : [
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 },
      { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'NON_PO', state: 'ready', total: '200.00', lines: 1, lines_without_rate: 0 },
      { company_code: 'S002', basis: 'EUR', currency: 'EUR', origin: 'PO', state: 'ready', total: '300.00', lines: 1, lines_without_rate: 0 },
    ];
  return {
    readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals,
    eur: eurNote(rateType, {
      date_rule: 'translation date', ...(incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '1500.00', 4)),
      companies,
      not_converted: incomplete ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    }),
  };
}
const invoicedCompany = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '250.00', lines: 1 },
  ],
};

function committedEur(rateType) {
  const companies = [{ company_code: 'S002', ...cell('ready', '300.00', 1) }, { company_code: 'S001', ...cell('ready', '900.00', 3) }];
  return {
    readiness: 'ready', version: 31, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
    totals: companies.map((row) => ({ basis: 'EUR', currency: 'EUR', ...row })),
    eur: eurNote(rateType, { date_rule: 'order date', ...cell('ready', '1200.00', 4), companies, not_converted: [] }),
  };
}
const committedCompany = {
  readiness: 'ready', version: 31, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '900.00', lines: 3 }],
};
function openEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '200.00', 1) }, { company_code: 'S002', ...cell('ready', '300.00', 2) }];
  return {
    readiness: 'ready', version: 32, covered_from: null, covered_to: null, not_published: [],
    totals: companies.map((row) => ({ basis: 'EUR', currency: 'EUR', ...row })),
    eur: eurNote(rateType, { date_rule: 'rate at key date', ...cell('ready', '500.00', 3), companies, not_converted: [] }),
  };
}
const openCompany = {
  readiness: 'ready', version: 32, covered_from: null, covered_to: null, not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '300.00', lines: 2 }],
};
function paidEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '400.00', 1) }];
  return {
    readiness: 'ready', version: 11, covered_from: '2026-03', covered_to: '2026-03', not_published: [],
    totals: companies.map((row) => ({ basis: 'EUR', currency: 'EUR', ...row })),
    eur: eurNote(rateType, { date_rule: 'translation date', ...cell('ready', '400.00', 1), companies, not_converted: [] }),
  };
}
const paidCompany = {
  readiness: 'ready', version: 11, covered_from: '2026-03', covered_to: '2026-03', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '400.00', lines: 1 }],
};

const poCompanies = {
  value: [{
    version: 3, company_code: 'S001', currency: 'BHD', po_headers: 7, po_lines: 21,
    date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01',
  }],
};
const poVendors = {
  value: [
    { version: 3, company_code: 'S001', vendor_code: 'V001', currency: 'BHD', po_count: 4, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
    { version: 3, company_code: 'S002', vendor_code: 'V100', currency: 'AED', po_count: 12, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
  ],
};
const ageingCoverage = {
  value: [{
    version: 61, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'commitment-ageing-v1',
    max_lookback_days: 730, categories: 'PO', included_states: 'ACTIVE', included_lines: 3, lines_outside_window: 0, lines_truncated: false,
  }],
};
function ageingSummaryEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '105.00', 3) }];
  return {
    readiness: 'ready', version: 61, key_date: '2026-12-10', not_published: [], coverage: [], bands: [], totals: [],
    band_totals: [
      { company_code: '', basis: 'EUR', currency: 'EUR', bucket: '0-30', ...cell('ready', '10.00', 1) },
      { company_code: '', basis: 'EUR', currency: 'EUR', bucket: '91+', ...cell('ready', '95.00', 2) },
    ],
    currency_totals: [],
    eur: eurNote(rateType, { date_rule: 'rate at key date', ...cell('ready', '105.00', 3), companies, not_converted: [] }),
  };
}
const ageingGroupsEur = {
  value: [
    { version: 61, rate_type: 'EURX', company_code: 'S001', category: 'PO', bucket: '0-30', amount_eur: '10.00', currency: 'EUR', lines: 1, lines_without_rate: 0, eur_status: 'ready' },
    { version: 61, rate_type: 'EURX', company_code: 'S001', category: 'PO', bucket: '91+', amount_eur: '95.00', currency: 'EUR', lines: 2, lines_without_rate: 0, eur_status: 'ready' },
  ],
};
const ageingGroupsCompany = {
  value: [
    { version: 61, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO', bucket: '0-30', open_commitment: '10.00', lines: 1 },
    { version: 61, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO', bucket: '91+', open_commitment: '95.00', lines: 2 },
  ],
};

const fiscalCompany = {
  value: [
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1000.00', lines: 2 },
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '200.00', lines: 1 },
  ],
};
function fiscalTrendEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '1200.00', 3) }];
  return {
    version: 7, not_published: [], no_activity: [],
    rows: [
      { fiscal_year: '2026', fiscal_period: 1, basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '1000.00', 2) },
      { fiscal_year: '2026', fiscal_period: 2, basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '200.00', 1) },
      { fiscal_year: '2026', fiscal_period: 13, basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '5.00', 1) },
    ],
    eur: eurNote(rateType, { date_rule: 'translation date', ...cell('ready', '1200.00', 3), companies, not_converted: [] }),
  };
}

const incompleteCoverage = {
  value: [{ version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', expected_origins: 'PO,NON_PO', source_rows: 4, source_total_text: '1450.00' }],
};
const incompleteGroupsEur = {
  value: [{
    version: 51, rate_type: 'EURX', company_code: 'S001', currency: 'EUR', metric_revision: 'incomplete-origin-v1',
    expected_origins: 'PO,NON_PO', missing_origins: '', po_total: '1000.00', non_po_total: '200.00', lines: 3, lines_without_rate: 0, eur_status: 'ready',
  }],
};
const incompleteGroupsCompany = {
  value: [{
    version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', metric_revision: 'incomplete-origin-v1',
    expected_origins: 'PO,NON_PO', po_total: '1200.00', non_po_total: '250.00', total_text: '1450.00', missing_origins: '',
  }],
};
const payablesAgeingCoverage = {
  value: [{ version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', age_basis: 'posting_date', as_of: '2026-03-31', source_rows: 4, open_rows: 3, cleared_rows: 1, eligible_rows: 3, zero_open_rows: 0 }],
};
const payablesAgeingCompany = {
  value: [{ version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', bucket: '0-30', age_basis: 'posting_date', as_of: '2026-03-31', total_text: '150.00', line_count: 2 }],
};
function payablesTotalsEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '150.00', 2) }];
  return {
    version: 41, not_published: [],
    totals: [...companies, { company_code: '', ...cell('ready', '150.00', 2) }],
    eur: eurNote(rateType, { date_rule: 'rate at key date', ...cell('ready', '150.00', 2), companies, not_converted: [] }),
  };
}
const payablesGroupsEur = {
  value: [{ version: 41, rate_type: 'EURX', company_code: 'S001', bucket: '0-30', age_basis: 'posting_date', as_of: '2026-03-31', amount_eur: '150.00', currency: 'EUR', line_count: 2, lines_without_rate: 0, eur_status: 'ready' }],
};
const allocationCoverage = { value: [{ version: 5, company_code: 'S001', source_line_count: 5, account_row_count: 9 }] };
const allocationCompany = {
  readiness: 'ready', version: 5, not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', source_line_count: 5, allocated_share_count: 7, unassigned_line_count: 1, source_total: '2.000', allocated_total: '2.000' }],
};
function allocationEur(rateType) {
  const companies = [{ company_code: 'S001', ...cell('ready', '2.00', 2) }];
  return {
    readiness: 'ready', version: 5, not_published: [],
    totals: [{
      company_code: 'S001', basis: 'EUR', currency: 'EUR', source_line_count: 5, allocated_share_count: 7,
      unassigned_line_count: 1, source_total: '2.00', allocated_total: '2.00', state: 'ready', lines_without_rate: 0,
    }],
    eur: eurNote(rateType, { date_rule: 'order date', ...cell('ready', '2.00', 2), companies, not_converted: [] }),
  };
}
const supplierSpendEur = {
  version: 21, not_published: [], no_activity: [],
  groups: [
    {
      company_code: 'S001', basis: 'EUR', currency: 'EUR', invoiced: '1200.00', state: 'ready', lines_without_rate: 0,
      buckets: [
        { bucket: 'CREDITOR', amount: '700.00', lines_without_rate: 0 }, { bucket: 'SUBCONTRACTOR', amount: '200.00', lines_without_rate: 0 },
        { bucket: 'INTERNAL_EMPLOYEE', amount: '50.00', lines_without_rate: 0 }, { bucket: 'INTERCOMPANY', amount: '150.00', lines_without_rate: 0 },
        { bucket: 'PROVISIONAL_OTHER', amount: '0.00', lines_without_rate: 0 }, { bucket: 'UNCLASSIFIED', amount: '100.00', lines_without_rate: 0 },
      ],
    },
    {
      company_code: 'S002', basis: 'EUR', currency: 'EUR', invoiced: '300.00', state: 'ready', lines_without_rate: 0,
      buckets: [
        { bucket: 'CREDITOR', amount: '300.00', lines_without_rate: 0 }, { bucket: 'SUBCONTRACTOR', amount: '0.00', lines_without_rate: 0 },
        { bucket: 'INTERNAL_EMPLOYEE', amount: '0.00', lines_without_rate: 0 }, { bucket: 'INTERCOMPANY', amount: '0.00', lines_without_rate: 0 },
        { bucket: 'PROVISIONAL_OTHER', amount: '0.00', lines_without_rate: 0 }, { bucket: 'UNCLASSIFIED', amount: '0.00', lines_without_rate: 0 },
      ],
    },
  ],
  eur: eurNote('EURX', {
    date_rule: 'translation date', ...cell('ready', '1500.00', 4), not_converted: [],
    companies: [{ company_code: 'S002', ...cell('ready', '300.00', 1) }, { company_code: 'S001', ...cell('ready', '1200.00', 3) }],
  }),
};
const supplierSpendCompany = {
  version: 21, not_published: [],
  groups: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00', buckets: [{ bucket: 'CREDITOR', amount: '700.00' }] }],
};

const dpcCoverage = {
  value: [{ version: 9, company_code: 'S001', period_from: '2026-03-01', period_through: '2026-03-31', running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 2, document_rows: 3, segment_rows: 4 }],
};
const dpcCompany = {
  value: [{ version: 9, company_code: 'S001', currency: 'BHD', certified_period: '500.00', certified_running_total: '1500.00', awaiting_release: '100.00', released: '50.00', payable: '75.00', retention_held: '25.00', paid: '400.00', still_to_pay: '600.00', date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' }],
};
function dpcTotalsEur(rateType) {
  const figures = [
    { company_code: 'S002', ...cell('ready', '200.00', 1), certified_period: '200.00', certified_running_total: '200.00', awaiting_release: null, released: null, payable: null, retention_held: '10.00', paid: '50.00', still_to_pay: '150.00' },
    { company_code: 'S001', ...cell('ready', '500.00', 1), certified_period: '500.00', certified_running_total: '1500.00', awaiting_release: '100.00', released: '50.00', payable: '75.00', retention_held: '25.00', paid: '400.00', still_to_pay: '600.00' },
    { company_code: '', ...cell('ready', '700.00', 2), certified_period: '700.00', certified_running_total: '1700.00', awaiting_release: '100.00', released: '50.00', payable: '75.00', retention_held: '35.00', paid: '450.00', still_to_pay: '750.00' },
  ];
  return {
    version: 9, not_published: [], figures,
    eur: eurNote(rateType, {
      date_rule: 'period end', ...cell('ready', '700.00', 2), not_converted: [],
      companies: [{ company_code: 'S002', ...cell('ready', '200.00', 1) }, { company_code: 'S001', ...cell('ready', '500.00', 1) }],
    }),
  };
}

const timingCoverage = {
  value: [{ version: 5, company_code: 'S001', loaded_at: '2026-03-31', source_invoice_count: 10, pair_rows: 8, ambiguous_invoices: 2 }],
};

function invoicedMonthlyEur(rateType) {
  return {
    readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
    months: [
      { month: '2026-01', company_code: 'S001', basis: 'EUR', currency: 'EUR', ...cell('ready', '600.00', 1) },
      { month: '2026-02', company_code: 'S002', basis: 'EUR', currency: 'EUR', ...cell('ready', '300.00', 1) },
    ],
    month_totals: [],
    eur: eurNote(rateType, {
      date_rule: 'translation date', ...cell('ready', '1500.00', 4), not_converted: [],
      companies: [{ company_code: 'S001', ...cell('ready', '1200.00', 3) }],
      months: [{ month: '2026-01', ...cell('ready', '600.00', 1) }, { month: '2026-02', ...cell('ready', '300.00', 1) }],
    }),
  };
}

async function installRoutes(page, { overrides = {}, refusal = null } = {}) {
  const calls = [];
  const rate = { type: 'EURX' };
  const respond = async (route, key, fallback, url, eur = false) => {
    calls.push(url);
    if (refusal && eur) {
      return route.fulfill({ status: 424, json: { error: { code: refusal.code, message: refusal.message } } });
    }
    // EUR overrides apply only to the EUR contract; the company-currency read keeps its own answer.
    const custom = eur || !key.endsWith('Eur') ? overrides[key] : undefined;
    if (typeof custom === 'function') return custom(route, url, rate);
    if (custom !== undefined) return route.fulfill({ json: custom });
    return route.fulfill({ json: typeof fallback === 'function' ? fallback() : fallback });
  };
  const decoded = (route) => decodeURIComponent(route.request().url());
  await sayOriginPublished(page);
  await page.route('**/odata/v4/invoiced/summary**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'invoicedSummaryEur', () => (eur ? invoicedEur(rate.type) : invoicedCompany), url, eur);
  });
  await page.route('**/odata/v4/invoiced/monthly**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'invoicedMonthlyEur', () => invoicedMonthlyEur(rate.type), url, eur);
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'supplierSpendEur', () => (eur ? supplierSpendEur : supplierSpendCompany), url, eur);
  });
  await page.route('**/odata/v4/paid/summary**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'paidSummaryEur', () => (eur ? paidEur(rate.type) : paidCompany), url, eur);
  });
  await page.route('**/odata/v4/committed/summary**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'committedSummaryEur', () => (eur ? committedEur(rate.type) : committedCompany), url, eur);
  });
  await page.route('**/odata/v4/open-commitment/summary**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'openCommitmentSummaryEur', () => (eur ? openEur(rate.type) : openCompany), url, eur);
  });
  await page.route('**/odata/v4/commitment-ageing/Coverage**', (route) => respond(route, 'ageingCoverage', ageingCoverage, decoded(route), false));
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => {
    const url = decoded(route);
    return respond(route, 'ageingSummaryEur', () => ageingSummaryEur(rate.type), url, url.includes("currency_view='EUR'"));
  });
  await page.route('**/odata/v4/commitment-ageing/Groups**', (route) => respond(route, 'ageingGroupsCompany', ageingGroupsCompany, decoded(route), false));
  await page.route('**/odata/v4/commitment-ageing/GroupsEur**', (route) => {
    const url = decoded(route);
    return respond(route, 'ageingGroupsEur', () => ({ value: ageingGroupsEur.value.map((row) => ({ ...row, rate_type: rate.type })) }), url, true);
  });
  await page.route('**/odata/v4/payables-ageing/Coverage**', (route) => respond(route, 'payablesAgeingCoverage', payablesAgeingCoverage, decoded(route), false));
  await page.route('**/odata/v4/payables-ageing/totalsEur**', (route) => {
    const url = decoded(route);
    return respond(route, 'payablesTotalsEur', () => payablesTotalsEur(rate.type), url, true);
  });
  await page.route('**/odata/v4/payables-ageing/Groups**', (route) => respond(route, 'payablesAgeingCompany', payablesAgeingCompany, decoded(route), false));
  await page.route('**/odata/v4/payables-ageing/GroupsEur**', (route) => {
    const url = decoded(route);
    return respond(route, 'payablesGroupsEur', () => ({ value: payablesGroupsEur.value.map((row) => ({ ...row, rate_type: rate.type })) }), url, true);
  });
  await page.route('**/odata/v4/incomplete-origin/Coverage**', (route) => respond(route, 'incompleteCoverage', incompleteCoverage, decoded(route), false));
  await page.route('**/odata/v4/incomplete-origin/Groups**', (route) => respond(route, 'incompleteGroupsCompany', incompleteGroupsCompany, decoded(route), false));
  await page.route('**/odata/v4/incomplete-origin/GroupsEur**', (route) => respond(route, 'incompleteGroupsEur', incompleteGroupsEur, decoded(route), true));
  await page.route('**/odata/v4/fiscal-periods/trend**', (route) => {
    const url = decoded(route);
    return respond(route, 'fiscalTrendEur', () => fiscalTrendEur(rate.type), url, url.includes("currency_view='EUR'"));
  });
  await page.route('**/odata/v4/fiscal-periods/Periods**', (route) => respond(route, 'fiscalCompany', fiscalCompany, decoded(route), false));
  await page.route('**/odata/v4/down-payment-chains/Coverage**', (route) => respond(route, 'dpcCoverage', dpcCoverage, decoded(route), false));
  await page.route('**/odata/v4/down-payment-chains/totalsEur**', (route) => respond(route, 'dpcTotalsEur', () => dpcTotalsEur(rate.type), decoded(route), true));
  await page.route('**/odata/v4/down-payment-chains/Groups**', (route) => respond(route, 'dpcCompany', dpcCompany, decoded(route), false));
  await page.route('**/odata/v4/po-counts/Companies**', (route) => respond(route, 'poCompanies', poCompanies, decoded(route), false));
  await page.route('**/odata/v4/po-counts/Vendors**', (route) => respond(route, 'poVendors', poVendors, decoded(route), false));
  await page.route('**/odata/v4/invoice-timing/Coverage**', (route) => respond(route, 'timingCoverage', timingCoverage, decoded(route), false));
  await page.route('**/odata/v4/allocation/summary**', (route) => {
    const url = decoded(route);
    const eur = url.includes("currency_view='EUR'");
    return respond(route, 'allocationEur', () => eur ? allocationEur(rate.type) : allocationCompany, url, eur);
  });
  await page.route('**/odata/v4/allocation/Coverage**', (route) => respond(route, 'allocationCoverage', allocationCoverage, decoded(route), false));
  return { calls, rate };
}

async function openScope(page) {
  await page.locator('.scope-summary').click();
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function chooseCompanies(page, codes = ['S001', 'S002']) {
  const first = page.getByRole('checkbox', { name: codes[0] });
  if (!await first.isVisible() && !await page.getByText('Loading company codes…').isVisible()) await openScope(page);
  for (const code of codes) await page.getByRole('checkbox', { name: code }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.scope-summary')).toContainText(codes.join(', '));
}

const eurSwitch = (page) => page.locator('.area-scope-eur').getByRole('group', { name: 'Group EUR choice' });
const chooseEur = (page, name) => eurSwitch(page).getByRole('button', { name }).click();

test('area pages: Group EUR uses server EUR contracts, sums over chosen companies, ranks companies and stays in the address', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { calls } = await installRoutes(page);
  await page.goto('/#/area/procurement');
  await chooseCompanies(page);
  await expect(page.locator('.area-scope-band')).not.toContainText('Group EUR unavailable');
  await expect(eurSwitch(page).getByRole('button', { name: 'Group EUR' })).toBeEnabled();

  // The area page's own filter dialog offers Group EUR without the old unavailable reason.
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Group EUR' })).toBeEnabled();
  await expect(dialog).not.toContainText('Group EUR unavailable');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await chooseEur(page, 'Group EUR');
  await expect(page).toHaveURL(/#\/area\/procurement\?currency=EUR$/);
  await expect(eurSwitch(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.area-scope-band')).toContainText('Group EUR · server-converted totals and rows');
  await expect(page.getByText(/Committed:\s*EUR, rate type EURX, order date/)).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.').first()).toBeVisible();
  expect(calls.some((url) => url.includes('/committed/summary(') && url.includes("currency_view='EUR'"))).toBe(true);
  expect(calls.some((url) => url.includes('/open-commitment/summary(') && url.includes("currency_view='EUR'"))).toBe(true);
  expect(calls.some((url) => url.includes('/commitment-ageing/GroupsEur?') && url.includes('expected_version=61') && url.includes('expected_rate_type=EURX'))).toBe(true);

  // Server totals and states, never a browser sum.
  const committed = page.getByRole('region', { name: 'Committed in EUR', exact: true });
  await expect(committed).toContainText(/EUR\s?1,200\.00/);
  await expect(committed).toContainText('EUR, rate type EURX, order date');
  await expect(committed).not.toContainText('BHD');
  const committedCompanies = committed.getByRole('region', { name: 'Committed in EUR by company' });
  await expect(committedCompanies.getByRole('row', { name: /S001/ })).toContainText(/EUR\s?900\.00/);
  await expect(committedCompanies.getByRole('row', { name: /S002/ })).toContainText(/EUR\s?300\.00/);
  // Companies can be ranked by amount; default is highest first, and lowest first reverses the order.
  const committedOrder = async () => committedCompanies.locator('tbody tr th[scope="row"]').allTextContents();
  expect(await committedOrder()).toEqual(['S001', 'S002']);
  await committed.getByLabel('Sort Committed companies').selectOption('total:asc');
  expect(await committedOrder()).toEqual(['S002', 'S001']);

  const open = page.getByRole('region', { name: 'Open commitment in EUR', exact: true });
  await expect(open).toContainText(/EUR\s?500\.00/);
  await expect(open).toContainText(/rate at key date/);
  await expect(page.getByRole('article', { name: 'Orders placed' })).toContainText('7 orders');
  await expect(page.getByRole('article', { name: 'Orders placed' })).toContainText('21 lines');
  const ageing = page.getByRole('region', { name: 'Open commitments by age in EUR' });
  await expect(ageing).toContainText(/EUR\s?105\.00/);
  await expect(ageing).toContainText('0-30');
  await expect(ageing).toContainText('91+');
  await expect(ageing).toContainText(/EUR\s?95\.00/);
  await expect(ageing.getByRole('region', { name: 'Commitment ageing groups in EUR' })).toContainText(/EUR\s?10\.00/);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.area-page'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`));
  expect(violations).toEqual([]);

  // The choice stays across area pages and is written in the address there.
  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page).toHaveURL(/#\/area\/group-finance\?currency=EUR$/);
  await expect(eurSwitch(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  const invoiced = page.getByRole('region', { name: 'Invoiced in EUR', exact: true });
  await expect(invoiced).toContainText(/EUR\s?1,500\.00/);
  await expect(invoiced).toContainText('EUR, rate type EURX, translation date');
  await expect(page.getByRole('region', { name: 'Invoiced by month in EUR', exact: true })).toContainText(/EUR\s?600\.00/);
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period', exact: true });
  await expect(fiscal).toContainText(/EUR\s?1,200\.00/);
  await expect(fiscal).toContainText('2026 / 01');
  await expect(fiscal).toContainText('special period, no calendar date');
  const allocation = page.getByRole('region', { name: 'Live Allocation in EUR', exact: true });
  await expect(allocation.getByRole('region', { name: 'Allocation in EUR', exact: true })).toContainText(/EUR\s?2\.00/);
  await expect(allocation).toContainText('EUR, rate type EURX, order date');
  await expect(allocation.getByRole('region', { name: 'Allocation summary totals in EUR' })).toContainText(/EUR\s?2\.00/);
  await expect(page.getByRole('group', { name: 'Consolidated Group EUR: Unavailable' })).toHaveCount(0);
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.').first()).toBeVisible();

  // Suppliers and Projects in EUR too.
  await page.evaluate(() => { globalThis.location.hash = '#/area/suppliers'; });
  await expect(page).toHaveURL(/#\/area\/suppliers\?currency=EUR$/);
  const spend = page.getByRole('region', { name: 'Invoiced by supplier class in EUR', exact: true });
  await expect(spend).toContainText(/EUR\s?1,500\.00/);
  await expect(spend).toContainText('EUR, rate type EURX, translation date');
  await expect(page.getByRole('region', { name: 'Supplier classes in EUR for S001' })).toContainText(/EUR\s?700\.00/);
  await expect(page.getByRole('group', { name: 'Top three suppliers: Unavailable' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count by supplier' })).toContainText('12 POs');

  await page.evaluate(() => { globalThis.location.hash = '#/area/projects'; });
  await expect(page).toHaveURL(/#\/area\/projects\?currency=EUR$/);
  await expect(page.getByRole('group', { name: /Certified this period in EUR/ })).toContainText(/EUR\s?700\.00/);
  await expect(page.getByRole('group', { name: /Still to pay in EUR/ })).toContainText(/EUR\s?750\.00/);
  const projects = page.getByRole('region', { name: 'Down payment chain figures in EUR by company' });
  expect(await projects.locator('tbody tr th[scope="row"]').allTextContents()).toEqual(['S001', 'S002']);
  await expect(page.getByRole('group', { name: 'Project margin forecast: Unavailable' })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('an opened link still sets Group EUR on an area page', async ({ page }) => {
  const { calls } = await installRoutes(page);
  await page.goto('/#/area/suppliers?currency=EUR');
  await chooseCompanies(page);
  await expect(eurSwitch(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/#\/area\/suppliers\?currency=EUR$/);
  await expect(page.getByRole('region', { name: 'Invoiced by supplier class in EUR', exact: true })).toContainText(/EUR\s?1,500\.00/);
  expect(calls.some((url) => url.includes('/invoiced/supplierSpend(') && url.includes("currency_view='EUR'"))).toBe(true);
});

test('a total with a missing rate is marked incomplete and never shown as zero', async ({ page }) => {
  await installRoutes(page, {
    overrides: {
      invoicedSummaryEur: (route, _url, box) => route.fulfill({ json: invoicedEur(box.type, { incomplete: true }) }),
    },
  });
  await page.goto('/#/area/payables');
  await chooseCompanies(page);
  await chooseEur(page, 'Group EUR');
  const invoiced = page.getByRole('region', { name: 'Invoiced in EUR', exact: true });
  await expect(invoiced).toContainText('Incomplete');
  await expect(invoiced).toContainText(/EUR\s?1,234\.50/);
  await expect(invoiced).toContainText(/Not converted: NOK\s?900\.00 \(1 line\), no EURX rate/);
  const companies = invoiced.getByRole('region', { name: 'Invoiced in EUR by company' });
  const s002 = companies.getByRole('row', { name: /S002/ });
  await expect(s002).toContainText('Incomplete');
  await expect(s002).toContainText('No EUR amount: no EURX rate');
  await expect(s002).not.toContainText(/EUR\s?0\.00/);
  await expect(companies).not.toContainText(/EUR\s?0\.00/);
});

test('409 RateTypeChanged reads the EUR figures again and says so; M and P are allowed', async ({ page }) => {
  const { rate } = await installRoutes(page, {
    overrides: {
      committedSummaryEur: (route, _url, box) => {
        if (box.type === 'EURX') {
          box.type = 'M';
          return route.fulfill({ status: 409, json: { error: { code: 'RateTypeChanged', message: 'The EUR rate type was changed to M. Figures were refreshed.' } } });
        }
        return route.fulfill({ json: committedEur(box.type) });
      },
    },
  });
  await page.goto('/#/area/procurement');
  await chooseCompanies(page);
  await chooseEur(page, 'Group EUR');
  await expect(page.getByRole('status').filter({ hasText: 'The EUR rate type was changed to M. Figures were refreshed.' })).toBeVisible();
  const committed = page.getByRole('region', { name: 'Committed in EUR', exact: true });
  await expect(committed).toContainText('EUR, rate type M, order date');
  await expect(committed).toContainText(/EUR\s?1,200\.00/);
  expect(rate.type).toBe('M');
});

for (const [code, words] of [
  ['EurNotAvailable', 'EUR is available after the next load'],
  ['EurHeldBack', 'EUR is held back: a check failed'],
]) {
  test(`${code}: the area page shows the reason, no figure in Group EUR, and a way back to company currency`, async ({ page }) => {
    await installRoutes(page, { refusal: { code, message: words } });
    await page.goto('/#/area/payables');
    await chooseCompanies(page);
    await chooseEur(page, 'Group EUR');
    await expect(page.locator('.area-scope-eur .eur-reason')).toHaveText(words);
    await expect(eurSwitch(page).getByRole('button', { name: 'Group EUR' })).toBeDisabled();
    await expect(page.locator('.area-scope-band')).toContainText('Group EUR · not shown for this selection');
    await expect(page.locator('.area-scope-band')).not.toContainText('Group EUR unavailable');
    await expect(page.locator('.area-page')).toContainText('No figure is shown in Group EUR');
    await expect(page.locator('.area-page')).not.toContainText('EUR 1,500.00');
    await expect(page.locator('.area-page')).not.toContainText('EUR 0.00');
    await chooseEur(page, 'Company currency');
    await expect(page).not.toHaveURL(/currency=EUR/);
    await expect(page.getByRole('region', { name: 'Invoice origin' })).toContainText('BHD 1,200.00');
  });
}
