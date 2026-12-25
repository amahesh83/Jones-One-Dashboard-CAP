// Business-area dashboards (#/area/<id>): the dedicated Procurement, Finance & Payables,
// Projects & Margins, Suppliers and Group finance screens in app/dashboard/area-page.jsx,
// driven by the descriptors in areas.js. These tests mock the published service contracts
// (summary, entity, coverage and ageing-detail reads) and write no business data.

import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { sayOriginPublished, stopRoutes } from './origin-published.js';

test.afterEach(stopRoutes);

const invoicedSummary = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '250.00', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '-125.2500', lines: 1 },
  ],
};
const paidSummary = {
  readiness: 'ready', version: 11, covered_from: '2026-03', covered_to: '2026-03', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '400.00', lines: 1 }],
};
const timingCoverage = {
  value: [{ version: 5, company_code: 'S001', loaded_at: '2026-03-31', source_invoice_count: 10, pair_rows: 8, ambiguous_invoices: 2 }],
};
const fiscalPeriods = {
  value: [
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1000.00', lines: 2 },
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '200.00', lines: 1 },
  ],
};
const committedSummary = {
  readiness: 'ready', version: 31, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '900.00', lines: 3 }],
};
const openCommitmentSummary = {
  readiness: 'ready', version: 32, covered_from: null, covered_to: null, not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '300.00', lines: 2 }],
};
const poCompanies = {
  value: [{ version: 3, company_code: 'S001', currency: 'BHD', po_headers: 7, po_lines: 21, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' }],
};
const poVendors = {
  value: [
    { version: 3, company_code: 'S001', vendor_code: 'V001', currency: 'BHD', po_count: 4, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
    { version: 3, company_code: 'S001', vendor_code: 'V002', currency: 'BHD', po_count: 9, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
    { version: 3, company_code: 'S002', vendor_code: 'V100', currency: 'AED', po_count: 12, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
  ],
};
const commitmentAgeingCoverage = {
  value: [{
    version: 61, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'commitment-ageing-v1',
    max_lookback_days: 730, categories: 'PO', included_states: 'ACTIVE', included_lines: 3, lines_outside_window: 0, lines_truncated: false,
  }],
};
const commitmentAgeingGroups = {
  value: [
    { version: 61, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO', bucket: '0-30', open_commitment: '10.00', lines: 1 },
    { version: 61, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO', bucket: '91+', open_commitment: '95.00', lines: 2 },
  ],
};
const poAgeingDetail = {
  version: 61, as_of: '2026-12-10', company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO', bucket: '91+',
  open_commitment: '95.00', lines: 2, total_lines: 2, truncated: false,
  coverage: {
    business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'commitment-ageing-v1', max_lookback_days: 730,
    categories: 'PO', included_states: 'ACTIVE', included_lines: 3, lines_outside_window: 0, lines_truncated: false,
  },
  rows: [
    { document_key: '4500000010', line_key: '10', document_date: '2026-06-01', age_days: 192, open_document: '60.00', currency_document: 'BHD', open_local: '60.00', currency_local: 'BHD' },
    { document_key: '4500000011', line_key: '20', document_date: '2026-12-01', age_days: 9, open_document: '35.00', currency_document: 'BHD', open_local: '35.00', currency_local: 'BHD' },
  ],
};
const incompleteOriginCoverage = {
  value: [{ version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', expected_origins: 'PO,NON_PO', source_rows: 4, source_total_text: '1450.00' }],
};
const incompleteOriginGroups = {
  value: [{
    version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', metric_revision: 'incomplete-origin-v1',
    expected_origins: 'PO,NON_PO', po_total: '1200.00', non_po_total: '250.00', total_text: '1450.00', missing_origins: '',
  }],
};
const dpcCoverage = {
  value: [{
    version: 9, company_code: 'S001', period_from: '2026-03-01', period_through: '2026-03-31',
    running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 2, document_rows: 3, segment_rows: 4,
  }],
};
const dpcGroups = {
  value: [{
    version: 9, company_code: 'S001', currency: 'BHD', certified_period: '500.00', certified_running_total: '1500.00',
    awaiting_release: '100.00', released: '50.00', payable: '75.00', retention_held: '25.00', paid: '400.00', still_to_pay: '600.00',
    date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01',
  }],
};
const supplierSpend = {
  version: 21, not_published: [],
  groups: [{
    company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00',
    buckets: [
      { bucket: 'CREDITOR', amount: '700.00' },
      { bucket: 'SUBCONTRACTOR', amount: '200.00' },
      { bucket: 'INTERNAL_EMPLOYEE', amount: '50.00' },
      { bucket: 'INTERCOMPANY', amount: '150.00' },
      { bucket: 'PROVISIONAL_OTHER', amount: '0.00' },
      { bucket: 'UNCLASSIFIED', amount: '100.00' },
    ],
  }],
};
const payablesAgeingCoverage = {
  value: [{
    version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD',
    age_basis: 'posting_date', as_of: '2026-03-31',
    source_rows: 4, open_rows: 3, cleared_rows: 1, eligible_rows: 3, zero_open_rows: 0,
  }],
};
const payablesAgeingGroups = {
  value: [
    { version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', bucket: '0-30',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '150.00', line_count: 2 },
    { version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', bucket: '31-60',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '75.50', line_count: 1 },
    { version: 41, company_code: 'S001', basis: 'LOCAL', currency: 'JPY', bucket: '91+',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '-20.00', line_count: 1 },
  ],
};
const allocationSummary = {
  readiness: 'ready', version: 5, not_published: [],
  totals: [{
    company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD',
    source_line_count: 5, allocated_share_count: 7, unassigned_line_count: 1,
    source_total: '2.000', allocated_total: '2.000',
  }],
};
const allocationCoverage = {
  value: [{ version: 5, company_code: 'S001', source_line_count: 5, account_row_count: 9 }],
};

async function routes(page, overrides = {}) {
  const record = {};
  const json = (name, key, fallback) => async (route) => {
    record[key] = route.request().url();
    if (typeof overrides[name] === 'function') return overrides[name](route, record);
    if (overrides[name] !== undefined) {
      if (overrides[name] === null) return route.fulfill({ status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }) });
      return route.fulfill({ json: overrides[name] });
    }
    return route.fulfill({ json: fallback });
  };
  // AUD-48: a chart opens on the company's own currency. S001's is BHD, as its PO counts below say.
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, value: body.value.map((company) => (
      company.code === 'S001' ? { ...company, currency: 'BHD' } : company)) } });
  });
  await page.route('**/odata/v4/invoiced/summary**', json('invoiced', 'invoicedUrl', invoicedSummary));
  await page.route('**/odata/v4/invoiced/supplierSpend**', json('supplierSpend', 'supplierSpendUrl', supplierSpend));
  await page.route('**/odata/v4/paid/summary**', json('paid', 'paidUrl', paidSummary));
  await page.route('**/odata/v4/invoice-timing/Coverage**', json('timingCoverage', 'coverageUrl', timingCoverage));
  await page.route('**/odata/v4/fiscal-periods/Periods**', json('fiscalPeriods', 'periodsUrl', fiscalPeriods));
  await page.route('**/odata/v4/committed/summary**', json('committed', 'committedUrl', committedSummary));
  await page.route('**/odata/v4/open-commitment/summary**', json('openCommitment', 'openCommitmentUrl', openCommitmentSummary));
  await page.route('**/odata/v4/po-counts/Companies**', json('poCompanies', 'poCompaniesUrl', poCompanies));
  await page.route('**/odata/v4/po-counts/Vendors**', json('poVendors', 'poVendorsUrl', poVendors));
  await page.route('**/odata/v4/commitment-ageing/Coverage**', json('ageingCoverage', 'ageingCoverageUrl', commitmentAgeingCoverage));
  await page.route('**/odata/v4/commitment-ageing/Groups**', json('ageingGroups', 'ageingGroupsUrl', commitmentAgeingGroups));
  await page.route('**/odata/v4/po-ageing/detail**', json('poAgeingDetail', 'poAgeingDetailUrl', poAgeingDetail));
  await sayOriginPublished(page);
  await page.route('**/odata/v4/incomplete-origin/Coverage**', json('incompleteCoverage', 'incompleteCoverageUrl', incompleteOriginCoverage));
  await page.route('**/odata/v4/incomplete-origin/Groups**', json('incompleteGroups', 'incompleteGroupsUrl', incompleteOriginGroups));
  await page.route('**/odata/v4/down-payment-chains/Coverage**', json('dpcCoverage', 'dpcCoverageUrl', dpcCoverage));
  await page.route('**/odata/v4/down-payment-chains/Groups**', json('dpcGroups', 'dpcGroupsUrl', dpcGroups));
  await page.route('**/odata/v4/payables-ageing/Coverage**', json('ageingBucketCoverage', 'ageingCoverageUrl', payablesAgeingCoverage));
  await page.route('**/odata/v4/payables-ageing/Groups**', json('ageingBuckets', 'ageingGroupsUrl', payablesAgeingGroups));
  await page.route('**/odata/v4/allocation/summary**', json('allocationSummary', 'allocationSummaryUrl', allocationSummary));
  await page.route('**/odata/v4/allocation/Coverage**', json('allocationCoverage', 'allocationCoverageUrl', allocationCoverage));
  await page.route('**/odata/v4/invoiced/Lines**', async (route) => route.fulfill({ json: { value: [] } }));
  return record;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function chooseScope(page) {
  const checkbox = page.getByRole('checkbox', { name: 'S001' });
  if (!await checkbox.isVisible()
    && !await page.getByText('Loading company codes…').isVisible()) {
    await openScope(page);
  }
  await checkbox.check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.scope-summary')).toContainText('S001');
}

async function openArea(page, id) {
  await page.goto(`/#/area/${id}`);
  await chooseScope(page);
  await expect(page.locator('.area-page')).toBeVisible();
}

test('Procurement dashboard: real figures, honest unavailable visuals, aged line drawer and report links', async ({ page }) => {
  const record = await routes(page);
  await page.goto('/#/area/procurement');
  await expect(page.getByRole('heading', { level: 1, name: 'Procurement' })).toBeVisible();
  await expect(page.locator('.area-question')).toContainText('Where are orders getting stuck');
  await chooseScope(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('.area-scope-band')).toContainText('S001');
  await expect(page.locator('.area-scope-band')).toContainText('Date basis');
  await expect(page.locator('.area-scope-band')).toContainText('Group EUR unavailable');
  await expect(page.locator('.area-page-note')).toContainText('Dashboard dates are not applied');

  const cards = page.getByRole('region', { name: 'Procurement indicators' });
  await expect(cards.getByRole('article', { name: 'Orders placed' })).toContainText('7 orders');
  await expect(cards.getByRole('article', { name: 'Orders placed' })).toContainText('21 lines');
  await expect(cards.getByRole('article', { name: 'Still open' })).toContainText('—');
  await expect(cards.getByRole('article', { name: 'Still open' })).toContainText('Open-order counts are not published. Their value is in the Open Commitment report.');
  await expect(cards.getByRole('article', { name: 'Overdue orders' })).toContainText('No published overdue-order count');
  await expect(cards.getByRole('article', { name: 'Over 90 days' })).toContainText('2 lines');
  await expect(cards.getByRole('article', { name: 'Over 90 days' })).toContainText('BHD 95.00');
  await expect(cards.getByRole('article', { name: 'Over 90 days' })).toContainText('Business-date snapshot 10 Dec 2026');

  // Company First Procurement reference table: Company, Currency, PO count, Committed, Open commitment and Coverage.
  await expect(page.getByRole('heading', { level: 2, name: 'Purchase commitments' })).toBeVisible();
  const commitments = page.getByRole('region', { name: 'Purchase commitments table' });
  await expect(commitments.getByRole('columnheader', { name: /^Company$/ })).toBeVisible();
  await expect(commitments.getByRole('columnheader', { name: /^Currency$/ })).toBeVisible();
  await expect(commitments.getByRole('columnheader', { name: /PO count/ })).toBeVisible();
  await expect(commitments.getByRole('columnheader', { name: /Committed/ })).toBeVisible();
  await expect(commitments.getByRole('columnheader', { name: /Open commitment/ })).toBeVisible();
  await expect(commitments.getByRole('columnheader', { name: /^Coverage$/ })).toBeVisible();
  const commitmentRow = commitments.getByRole('row', { name: /S001/ });
  await expect(commitmentRow).toContainText('BHD');
  await expect(commitmentRow).toContainText('7');
  await expect(commitmentRow).toContainText('BHD 900.00');
  await expect(commitmentRow).toContainText('BHD 300.00');
  await expect(commitmentRow).toContainText('Reported · 1 Mar 2026 to 31 Mar 2026');
  await expect(commitmentRow.getByRole('button', { name: /Expand details for S001/ })).toHaveAttribute('aria-expanded', 'false');
  await commitmentRow.getByRole('button', { name: /Expand details for S001/ }).click();
  await expect(commitments.getByRole('button', { name: /Collapse details for S001/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(commitments.getByRole('region', { name: /Details for S001/ })).toContainText('PO counts coverage 1 Mar 2026 to 31 Mar 2026');
  await expect(commitments.getByRole('region', { name: /Details for S001/ })).toContainText('PO lines');
  await expect(page.getByText(/No cross-currency total or ranking/)).toBeVisible();

  await expect(page.getByRole('group', { name: 'Monthly PO activity: Unavailable' })).toContainText('No monthly purchase-order series is published');
  await expect(page.getByRole('group', { name: 'PO status mix: Unavailable' })).toContainText('Mutually exclusive Closed, Open on track and Overdue');
  await expect(page.getByRole('region', { name: 'Committed headline' })).toContainText('900.00');
  await expect(page.getByRole('region', { name: 'Committed headline' })).toContainText('Data version 31');
  await expect(page.getByRole('region', { name: 'Open commitment headline' })).toContainText('300.00');
  await expect(page.getByRole('region', { name: 'Open commitment headline' })).toContainText('Data version 32');

  const poChart = page.getByRole('region', { name: 'PO headers by company' });
  await expect(poChart.getByText('Count', { exact: true })).toBeVisible();
  const poBar = poChart.getByRole('button', { name: 'S001: 7. Open the PO counts report.' });
  await expect(poBar).toBeVisible();
  await expect(poBar).not.toContainText('BHD');
  await poBar.focus();
  await expect(poBar).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/report\/po-counts/);
  await expect(page.getByRole('heading', { level: 1, name: 'PO counts' })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Procurement' })).toBeVisible();

  // Commitment ageing: published buckets are listed and a group opens its paged line list.
  const ageing = page.getByRole('region', { name: 'Open commitments by age' });
  await expect(ageing.getByText(/an old PO is not inherently overdue/i)).toBeVisible();
  await expect(ageing.getByText(/91–180 and 181\+ paths are not published/i)).toBeVisible();
  await expect(ageing.getByRole('row', { name: /S001 DOCUMENT BHD PO 91\+ BHD 95\.00 2/ })).toBeVisible();
  await ageing.getByRole('button', { name: 'View lines for S001 DOCUMENT BHD PO 91+' }).click();
  await expect(page.locator('dialog.area-drawer')).toBeVisible();
  await expect(page.locator('dialog.area-drawer')).toContainText('4500000010');
  await expect(page.locator('dialog.area-drawer')).toContainText('PO item text, supplier, status, quantities, ordered value');
  await expect(page.locator('dialog.area-drawer').getByText(/Page 1 of 1/)).toBeVisible();
  expect(record.poAgeingDetailUrl).toContain('expected_version=61');
  expect(record.poAgeingDetailUrl).toContain('top=50');
  await page.locator('dialog.area-drawer').getByRole('button', { name: 'Back to commitments' }).click();
  await expect(page.locator('dialog.area-drawer')).toHaveCount(0);

  const reports = page.getByRole('region', { name: 'Procurement reports' });
  for (const title of ['PO Overview', 'PO counts', 'Committed', 'Open Commitment', 'Commitment Ageing', 'Received', 'People']) {
    await expect(reports.getByRole('button', { name: `Open ${title} report` })).toBeVisible();
  }
  const pin = reports.getByRole('button', { name: 'Pin Committed' });
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(reports.getByRole('button', { name: 'Unpin Committed' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => globalThis.localStorage.getItem('jod-pinned-reports'))).toContain('committed');
  await reports.getByRole('button', { name: 'Open Committed report' }).click();
  await expect(page).toHaveURL(/#\/report\/committed/);

  await openArea(page, 'procurement');
  const coverage = page.getByRole('region', { name: 'Procurement coverage' });
  await expect(coverage).toContainText('Committed summary');
  await expect(coverage).toContainText('Data version 31');
  await expect(coverage).toContainText('PO counts by company');
  await expect(coverage).toContainText('Business date 10 Dec 2026');
  expect(record.committedUrl).toContain("companies='S001'");
  expect(record.openCommitmentUrl).toContain("companies='S001'");
  expect(record.poCompaniesUrl).toContain('top=200');
  expect(record.ageingCoverageUrl).toContain('companies=S001');
  expect(record.ageingGroupsUrl).toContain('expected_version=61');
  expect(record.ageingGroupsUrl).toContain('top=200');
});

test('Finance & Payables dashboard: origin panel, payment controls, PO trend, ageing and timing', async ({ page }) => {
  const record = await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Finance & Payables' })).toBeVisible();
  await expect(page.locator('.area-question')).toContainText('Which invoices came through without a PO');
  await chooseScope(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  // AUD-78: document-currency rows are on this page, so the count says it covers both.
  await expect(page.locator('.area-scope-band')).toContainText(/Currencies: \d+ company and document currencies kept separate/);

  const origin = page.getByRole('region', { name: 'Invoice origin' });
  await expect(origin.getByRole('group', { name: 'Invoice origin proportion for S001 · Document · BHD' })).toBeVisible();
  await expect(origin.getByRole('button', { name: /With a PO · BHD 1,200\.00/ })).toBeVisible();
  await expect(origin.getByRole('button', { name: /Without a PO · BHD 250\.00/ })).toBeVisible();
  // Document basis default states the omitted Local row rather than silently dropping it.
  await expect(origin.getByText(/Local-basis rows are omitted/)).toBeVisible();
  await expect(origin.getByText('1,450.00', { exact: true })).toHaveCount(0);
  await expect(origin.getByText('225.50', { exact: true })).toHaveCount(0);
  await expect(origin.getByText('No unresolved origin groups were returned for this scope.')).toBeVisible();
  await expect(origin.getByText('Data version 21')).toBeVisible();
  const originHow = origin.locator('details.area-how');
  await originHow.locator('summary').click();
  await expect(originHow.getByText(/Supplier invoices signed and net of tax/)).toBeVisible();
  await expect(origin.getByRole('button', { name: /Open report — the Invoiced report/ })).toBeVisible();

  // Selecting an origin opens the supported Invoiced rows slice (no browser aggregation).
  await origin.getByRole('button', { name: /Without a PO · BHD 250\.00/ }).first().click();
  await expect(page).toHaveURL(/#\/report\/invoiced\/rows\?slice=/);
  expect(decodeURIComponent(page.url())).toContain('origin=NON_PO');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Finance & Payables' })).toBeVisible();

  const controls = page.getByRole('region', { name: 'Payment controls' });
  await expect(controls.getByRole('button', { name: /Open report — the Payables Ageing report/ })).toBeVisible();
  await expect(controls.getByRole('button', { name: /Open report — the Invoice Timing report/ })).toBeVisible();
  const paid = page.getByRole('region', { name: 'Paid headline' });
  await expect(paid.getByText('400.00')).toBeVisible();
  await expect(paid.getByText(/Data version 11/)).toBeVisible();
  await expect(paid.getByText('How this is calculated')).toBeVisible();

  // PO invoice trend: one company, PO only, fiscal periods (never calendar months), gaps preserved.
  const trend = page.getByRole('region', { name: 'PO invoice trend' });
  await expect(trend.getByLabel('Invoice trend company')).toHaveValue('S001');
  await expect(trend.getByText('S001 · Document · PO · amount in BHD · fiscal year 2026')).toBeVisible();
  await expect(trend.getByRole('button', { name: 'Bars' })).toHaveAttribute('aria-pressed', 'true');
  await trend.getByRole('button', { name: 'Line' }).click();
  await expect(trend.getByRole('button', { name: 'Line' })).toHaveAttribute('aria-pressed', 'true');
  await expect(trend.getByRole('button', { name: '2026 / 01: BHD 1,000.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(trend.getByRole('button', { name: '2026 / 02: BHD 200.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(trend.getByRole('button', { name: /View invoice rows/ })).toBeVisible();
  await expect(trend.getByText(/View invoice rows opens the Invoiced report under the dashboard posting-date range 1 Jan 2026 to 31 Mar 2026/)).toBeVisible();
  await trend.getByRole('button', { name: '2026 / 01: BHD 1,000.00. Open the Fiscal Trend report.' }).click();
  await expect(page).toHaveURL(/#\/report\/fiscal-trend/);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Finance & Payables' })).toBeVisible();

  const ageing = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(ageing.getByRole('row', { name: 'S001 DOCUMENT BHD 0-30 BHD 150.00 Invoice age · posting_date 31 Mar 2026 2' })).toBeVisible();
  await expect(ageing.getByRole('row', { name: 'S001 DOCUMENT BHD 31-60 BHD 75.50 Invoice age · posting_date 31 Mar 2026 1' })).toBeVisible();
  await expect(ageing.getByRole('row', { name: 'S001 LOCAL JPY 91+ JPY (20.00) Invoice age · posting_date 31 Mar 2026 1' })).toBeVisible();
  await expect(ageing.getByText(/no combined total is calculated/i)).toBeVisible();
  await expect(ageing.getByText(/due|overdue/i)).toHaveCount(0);
  await expect(ageing.getByText('225.50')).toHaveCount(0);
  await expect(ageing.getByText('-18.00')).toHaveCount(0);
  await expect(ageing.getByRole('button', { name: 'Open ageing report — the Payables Ageing report' })).toBeVisible();
  await expect(ageing.locator('.area-footnote')).toContainText('first 200 returned rows only');
  await expect(ageing.locator('.area-footnote')).toContainText('buckets are partial when more exist');

  const timing = page.getByRole('region', { name: 'Invoice timing coverage' });
  await expect(timing.locator('[data-field="source_invoice_count"]')).toContainText('10');
  await expect(timing.locator('[data-field="pair_rows"]')).toContainText('8');
  await expect(timing.locator('[data-field="ambiguous_invoices"]')).toContainText('2');
  await expect(timing.getByText(/As of 31 Mar 2026/)).toBeVisible();
  await expect(timing.getByText('How this is calculated')).toBeVisible();
  await expect(timing.getByRole('button', { name: /Open report — the Invoice Timing report/ })).toBeVisible();

  const reports = page.getByRole('region', { name: 'Finance & Payables reports' });
  for (const title of ['Invoiced', 'Payables Ageing', 'Invoice Timing', 'Paid']) {
    await expect(reports.getByRole('button', { name: `Open ${title} report` })).toBeVisible();
  }
  const needsYou = page.getByRole('region', { name: 'Needs you' });
  await expect(needsYou).toContainText('1');
  await expect(needsYou).toContainText('items need attention across all companies in scope');
  await expect(needsYou.getByRole('button', { name: /Action centre/ })).toBeVisible();
  await reports.getByRole('button', { name: 'Open Paid report' }).click();
  await expect(page).toHaveURL(/#\/report\/paid/);

  expect(record.invoicedUrl).toContain("companies='S001'");
  expect(record.invoicedUrl).toContain('date_from=2026-01-01');
  expect(record.paidUrl).toContain("companies='S001'");
  expect(record.coverageUrl).toContain('companies=S001');
  expect(record.coverageUrl).toContain('source_invoice_count');
  expect(record.coverageUrl).not.toContain('date_from');
  expect(record.periodsUrl).toContain('companies=S001');
  expect(record.ageingGroupsUrl).toContain('companies=S001');
  expect(record.ageingGroupsUrl).toContain('expected_version=41');
  expect(record.ageingGroupsUrl).toContain('top=200');
  expect(record.incompleteGroupsUrl).toContain('expected_version=51');
});

test('Finance & Payables unresolved origin comes from incomplete-origin independently', async ({ page }) => {
  await routes(page, {
    incompleteGroups: {
      value: [{
        version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', metric_revision: 'incomplete-origin-v1',
        expected_origins: 'PO,NON_PO', po_total: '1200.00', non_po_total: null, total_text: null, missing_origins: 'NON_PO',
      }],
    },
  });
  await openArea(page, 'payables');
  const origin = page.getByRole('region', { name: 'Invoice origin' });
  await expect(origin.getByText('Unresolved', { exact: true })).toBeVisible();
  await expect(origin).toContainText('missing required origin: No PO');
  await expect(origin).toContainText('No invoice share is published for an unresolved group.');
  await expect(origin.getByRole('button', { name: /Review unresolved origins in Action centre/ })).toBeVisible();
  // The published origins still show; unresolved is not given a fabricated amount or share.
  await expect(origin.getByRole('button', { name: /With a PO · BHD 1,200\.00/ })).toBeVisible();
  await expect(origin.getByText('1,450.00')).toHaveCount(0);

  // Incomplete-origin unavailable leaves the origin panel usable and states it honestly.
  await page.unroute('**/odata/v4/incomplete-origin/Coverage**');
  await page.route('**/odata/v4/incomplete-origin/Coverage**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Incomplete origin has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const reloaded = page.getByRole('region', { name: 'Invoice origin' });
  await expect(reloaded.getByText('— Not published yet.').first()).toBeVisible();
  await expect(reloaded.getByRole('button', { name: /With a PO · BHD 1,200\.00/ })).toBeVisible();
});

test('Finance & Payables keeps honest empty, date-range, not-published and version states per panel', async ({ page }) => {
  await routes(page, {
    invoiced: { readiness: 'no-data', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  });
  await openArea(page, 'payables');
  const origin = page.getByRole('region', { name: 'Invoice origin' });
  await expect(origin.getByText('— No matching rows.')).toBeVisible();
  await expect(origin.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(origin.getByText('— Not published yet.')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Paid headline' }).getByText('400.00')).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  const narrow = page.getByRole('region', { name: 'Invoice origin' });
  await expect(narrow.getByText('— No rows for this date range.')).toBeVisible();
  await expect(narrow.getByText(/The published data covers 1 Mar 2026 to 31 Mar 2026/)).toBeVisible();
  await expect(narrow.getByText('— Not published yet.')).toHaveCount(0);

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Invoiced has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Invoice origin' });
  await expect(unpublished.getByText('— Not published yet.').first()).toBeVisible();
  await expect(unpublished.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(unpublished.getByText('1,200.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Paid headline' }).getByText('400.00')).toBeVisible();

  // Paid unavailable stays inside its own panel.
  await page.unroute('**/odata/v4/paid/summary**');
  await page.route('**/odata/v4/paid/summary**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Paid has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  await expect(page.getByRole('region', { name: 'Paid headline' }).getByText('— Not published yet.')).toBeVisible();
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({ json: invoicedSummary }));
  await page.reload();
  await chooseScope(page);
  await expect(page.getByRole('region', { name: 'Paid headline' }).getByText('— Not published yet.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invoice origin' }).getByRole('button', { name: /With a PO · BHD 1,200\.00/ })).toBeVisible();
});

test('Finance & Payables ageing panel shows empty, unpublished and version-change states independently', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => route.fulfill({ json: { value: [] } }));
  await openArea(page, 'payables');
  let summary = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(summary.getByText('— No matching rows.')).toBeVisible();
  await expect(summary.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(summary.locator('table')).toHaveCount(0);
  await expect(summary.locator('.area-ageing-note')).toHaveCount(0);
  await expect(summary.getByText('0.00')).toHaveCount(0);

  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Payables Ageing has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  summary = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(summary.getByText('— Not published yet.')).toBeVisible();
  await expect(summary.getByText(/Missing publication is not an empty result and does not mean zero/)).toBeVisible();
  await expect(summary.locator('table')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoice origin' }).getByRole('button', { name: /With a PO · BHD 1,200\.00/ })).toBeVisible();

  const record = await routes(page, {
    ageingBuckets: (route) => route.fulfill({
      status: 409, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
    }),
  });
  await page.reload();
  await chooseScope(page);
  const conflict = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(conflict.getByRole('alert')).toContainText('The data version changed while this panel was loading, so its previous values are withheld.');
  await expect(conflict.locator('table')).toHaveCount(0);
  await expect(conflict.getByText('0.00')).toHaveCount(0);
  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => {
    record.ageingGroupsUrl = route.request().url();
    return route.fulfill({ json: payablesAgeingGroups });
  });
  await conflict.getByRole('button', { name: 'Refresh' }).click();
  await expect(conflict.getByRole('row', { name: 'S001 DOCUMENT BHD 0-30 BHD 150.00 Invoice age · posting_date 31 Mar 2026 2' })).toBeVisible();
  await expect(conflict.locator('.area-footnote')).toContainText('buckets are partial when more exist');
  expect(record.ageingGroupsUrl).toContain('expected_version=41');
});

test('without a scope every area asks for one and keeps report links available', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByRole('heading', { level: 1, name: 'Finance & Payables' })).toBeVisible();
  await expect(page.locator('.area-scope-notice')).toHaveCount(1);
  await expect(page.locator('.area-scope-notice').locator('strong')).toHaveText('Choose a scope to continue.');
  await expect(page.getByRole('region', { name: 'Finance & Payables reports' })
    .getByRole('button', { name: 'Open Invoiced report' })).toBeVisible();
});

test('Projects & Margins keeps margin unavailable while subcontract chain figures work', async ({ page }) => {
  const record = await routes(page);
  await openArea(page, 'projects');
  await expect(page.getByRole('heading', { level: 1, name: 'Projects & Margins' })).toBeVisible();
  await expect(page.locator('.area-question')).toContainText('Which projects are losing margin');
  await expect(page.getByRole('group', { name: 'Project margin forecast: Unavailable' })).toContainText('Project mapping, versioned budgets, WBS, approved revenue and forecasts');
  await expect(page.getByRole('group', { name: 'Projects to review: Unavailable' })).toContainText('no project rows, risk counts or changes are invented');

  const payments = page.getByRole('region', { name: 'Subcontract payments' });
  await expect(payments.getByRole('heading', { level: 2, name: 'Subcontract payments' })).toBeVisible();
  const certified = payments.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText('500.00')).toBeVisible();
  await expect(certified.getByText(/Data version 9/)).toBeVisible();
  await expect(certified.getByText('How this is calculated')).toBeVisible();
  await certified.locator('details.area-how summary').click();
  await expect(certified.locator('details.area-how').getByText(/certified running total shown separately/)).toBeVisible();

  const running = payments.getByRole('region', { name: 'Certified running total (separate from period measures) headline' });
  await expect(running.getByText('1,500.00')).toBeVisible();
  await running.locator('details.area-how summary').click();
  await expect(running.getByText(/never added to Certified this period/)).toBeVisible();
  await expect(payments.getByRole('region', { name: 'Still to pay headline' }).getByText('600.00')).toBeVisible();
  await expect(payments.getByRole('region', { name: 'Retention held headline' }).getByText('25.00')).toBeVisible();
  await expect(payments.getByRole('region', { name: 'Certified this period by company' })
    .getByRole('button', { name: /^S001: BHD 500\.00\. Open the Down Payment Chains/ })).toBeVisible();
  await expect(payments.getByRole('region', { name: 'Still to pay by company' })
    .getByRole('button', { name: /^S001: BHD 600\.00\. Open the Down Payment Chains/ })).toBeVisible();
  await expect(payments.getByRole('region', { name: 'Paid by company (posted money)' })
    .getByRole('button', { name: /^S001: BHD 400\.00\. Open the Down Payment Chains/ })).toBeVisible();
  const coverage = payments.getByRole('region', { name: 'Down payment chains coverage' });
  await expect(coverage).toContainText('1 Mar 2026');
  await expect(coverage).toContainText('1 Jan 2026');

  await expect(payments.getByRole('button', { name: /Open report — the Down Payment Chain List report/ })).toHaveCount(0);
  await payments.getByRole('button', { name: 'View chains — the Down Payment Chain List report' }).click();
  await expect(page).toHaveURL(/#\/report\/dpc-chain-list/);
  await expect(page.locator('.scope-summary')).toContainText('S001');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects & Margins' })).toBeVisible();

  const reports = page.getByRole('region', { name: 'Projects & Margins reports' });
  await expect(reports.getByRole('button', { name: /Open Down Payment Chains/ })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Down Payment Chain List report' })).toBeVisible();
  await reports.locator('details.area-coming-later summary').click();
  await expect(reports.getByRole('button', { name: 'Open upcoming destination — Project and WBS costs' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open upcoming destination — WBS margin' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open upcoming destination — Cost centre analysis' })).toBeVisible();
  expect(record.dpcCoverageUrl).toContain('companies=S001');
  expect(record.dpcGroupsUrl).toContain('certified_period');
  expect(record.dpcGroupsUrl).toContain('expected_version=9');
});

test('Projects & Margins distinguishes no matching rows, unpublished and upcoming independently', async ({ page }) => {
  await routes(page, { dpcGroups: { value: [] }, dpcCoverage: { value: [] } });
  await openArea(page, 'projects');
  let certified = page.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText('— No matching rows.')).toBeVisible();
  await expect(certified.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(certified.getByText('— Not published yet.')).toHaveCount(0);
  await expect(certified.getByText('0.00')).toHaveCount(0);

  await page.unroute('**/odata/v4/down-payment-chains/Groups**');
  await page.route('**/odata/v4/down-payment-chains/Groups**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Down payment chains have not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  certified = page.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText('— Not published yet.')).toBeVisible();
  await expect(certified.getByText(/Missing publication is not an empty result and does not mean zero/)).toBeVisible();
  await expect(certified.getByText('0.00')).toHaveCount(0);
  const reports = page.getByRole('region', { name: 'Projects & Margins reports' });
  await reports.locator('details.area-coming-later summary').click();
  await reports.getByRole('button', { name: 'Open upcoming destination — Project and WBS costs' }).click();
  await expect(page).toHaveURL(/#\/upcoming\/upcoming-project-cost/);
  await expect(page.getByRole('heading', { name: 'Project and WBS costs' })).toBeVisible();
});

test('Suppliers shows the honest PO-count sample, unavailable concentration and spend by class', async ({ page }) => {
  const record = await routes(page);
  await openArea(page, 'suppliers');
  await expect(page.getByRole('heading', { level: 1, name: 'Suppliers' })).toBeVisible();
  await expect(page.locator('.area-question')).toContainText('Which suppliers receive the most orders');

  const poChart = page.getByRole('region', { name: 'PO count by supplier' });
  await expect(poChart.getByText('PO count (not spend)')).toBeVisible();
  const poButtons = poChart.locator('.area-bar-row');
  await expect(poButtons).toHaveCount(2);
  await expect(poButtons.nth(0)).toHaveAttribute('aria-label', 'S001 · V002: 9 POs. Open the Suppliers by PO count report.');
  await expect(poButtons.nth(1)).toHaveAttribute('aria-label', 'S001 · V001: 4 POs. Open the Suppliers by PO count report.');
  await expect(poButtons.nth(0)).not.toContainText('BHD');
  await expect(poButtons.nth(1)).not.toContainText('BHD');
  const poNote = poChart.locator('.area-chart-note');
  await expect(poNote).toContainText('Top returned supplier groups ranked by PO count descending (top rows)');
  await expect(poNote).toContainText('first 200 returned rows');
  await expect(poNote).toContainText('Purchase order counts are not spend');
  await expect(poNote).toContainText('other currencies are in the report if multiple');
  await expect(poChart.getByText('How this is calculated')).toBeVisible();
  await expect(poChart.getByText(/Loaded 1 Apr 2026/)).toBeVisible();
  await expect(poChart.getByText(/As of/)).toHaveCount(0);

  const poSort = poChart.getByLabel('Sort supplier PO chart by');
  await expect(poSort).toHaveValue('po_count:desc');
  await expect(poSort.locator('option:checked')).toHaveText('PO count: highest first');
  await poSort.selectOption('vendor_code:asc');
  await expect(poButtons.nth(0)).toHaveAttribute('aria-label', 'S001 · V001: 4 POs. Open the Suppliers by PO count report.');
  await expect(poButtons.nth(1)).toHaveAttribute('aria-label', 'S001 · V002: 9 POs. Open the Suppliers by PO count report.');
  await poSort.selectOption('po_count:desc');

  const top = page.getByRole('group', { name: 'Top three suppliers: Unavailable' });
  await expect(top.getByRole('heading', { name: 'Top three suppliers' })).toBeVisible();
  await expect(top).toContainText('Ranked supplier-spend and supplier-concentration measures are not published.');
  await expect(top).toContainText(/supplier profile/i);
  await expect(top.locator('.area-card-big, .big')).toHaveCount(0);

  const spend = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(spend.getByText('1,200.00')).toBeVisible();
  await expect(spend.getByText(/Data version 21/)).toBeVisible();
  const spendHow = spend.locator('details.area-how');
  await spendHow.locator('summary').click();
  await expect(spendHow.getByText(/Invoiced spend split into exclusive supplier classes/)).toBeVisible();

  const byClass = page.getByRole('region', { name: 'Spend by supplier class' });
  const classButtons = byClass.locator('.area-bar-row');
  await expect(classButtons.nth(0)).toHaveAttribute('aria-label', 'Creditor: BHD 700.00. Open the Spend by supplier class report.');
  await expect(byClass.getByRole('button', { name: 'Creditor: BHD 700.00. Open the Spend by supplier class report.' })).toBeVisible();
  const classSort = byClass.getByLabel('Sort supplier classes by');
  await expect(classSort).toHaveValue('amount:desc');
  await expect(page.getByLabel('Sort by', { exact: true })).toHaveCount(0);
  await classSort.selectOption('amount:asc');
  await expect(classButtons.nth(0)).toHaveAttribute('aria-label', 'Provisional other: BHD 0.00. Open the Spend by supplier class report.');
  await expect(classButtons.nth(5)).toHaveAttribute('aria-label', 'Creditor: BHD 700.00. Open the Spend by supplier class report.');
  await classSort.selectOption('bucket:asc');
  await expect(classButtons.nth(0)).toHaveAttribute('aria-label', 'Creditor: BHD 700.00. Open the Spend by supplier class report.');
  await expect(classButtons.nth(1)).toHaveAttribute('aria-label', 'Intercompany: BHD 150.00. Open the Spend by supplier class report.');
  await classSort.selectOption('amount:desc');
  await expect(byClass.getByText('How this is calculated')).toBeVisible();
  await expect(spend.getByRole('button', { name: /Open report — the Spend by supplier class report/ })).toBeVisible();

  const reports = page.getByRole('region', { name: 'Suppliers reports' });
  await expect(reports.getByRole('button', { name: 'Open Spend by supplier class report' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Suppliers by PO count report' })).toBeVisible();
  await reports.locator('details.area-coming-later summary').click();
  await expect(reports.getByRole('button', { name: 'Open upcoming destination — Suppliers 360' })).toBeVisible();
  await reports.getByRole('button', { name: 'Open upcoming destination — Suppliers 360' }).click();
  await expect(page).toHaveURL(/#\/upcoming\/upcoming-vendors-360$/);
  await expect(page.getByRole('heading', { name: 'Suppliers 360' })).toBeVisible();

  expect(record.supplierSpendUrl).toContain('expected_version=21');
  expect(record.poVendorsUrl).toContain('top=200');
  expect(decodeURIComponent(record.poVendorsUrl)).toContain('$orderby=po_count desc,company_code,vendor_code,currency');
});

test('Suppliers distinguishes no matching rows, a narrow date range and unpublished independently', async ({ page }) => {
  await routes(page, { supplierSpend: { version: 21, not_published: [], groups: [] } });
  await openArea(page, 'suppliers');
  let spend = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(spend.getByText('— No matching rows.')).toBeVisible();
  await expect(spend.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count by supplier' })
    .getByRole('button', { name: 'S001 · V001: 4 POs. Open the Suppliers by PO count report.' })).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  spend = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(spend.getByText('— No rows for this date range.')).toBeVisible();
  await expect(spend.getByText(/The published data covers 1 Mar 2026 to 31 Mar 2026/)).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/supplierSpend**');
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Supplier spend has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(unpublished.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublished.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count by supplier' })
    .getByRole('button', { name: 'S001 · V001: 4 POs. Open the Suppliers by PO count report.' })).toBeVisible();
});

test('Group finance shows currency chips, separated basis charts, fiscal trend, Group EUR unavailable and the Allocation report link', async ({ page }) => {
  const record = await routes(page);
  await openArea(page, 'group-finance');
  await expect(page.getByRole('heading', { level: 1, name: 'Group finance' })).toBeVisible();
  await expect(page.locator('.area-question')).toContainText('How much was invoiced in each company');
  await expect(page.locator('.area-page-note')).toContainText('Dashboard dates are not applied');

  const currency = page.getByRole('region', { name: 'Invoiced by currency' });
  const chips = currency.getByRole('group', { name: 'Currency' });
  await expect(chips.getByRole('button', { name: 'BHD' })).toHaveAttribute('aria-pressed', 'true');
  await expect(currency).toContainText('Document basis · BHD');
  await expect(currency).toContainText('BHD 1,200.00');
  await expect(currency).toContainText('BHD 250.00');
  await expect(currency).toContainText('S001 · PO · 2 lines');
  await expect(currency.getByText('1,450.00')).toHaveCount(0);
  await expect(currency.getByText('Data version 21')).toBeVisible();
  const how = currency.locator('details.area-how');
  await how.locator('summary').click();
  await expect(how.getByText(/Invoiced totals for each company from the invoiced summary/)).toBeVisible();

  // Currency chips narrow only this ISO's monetary view; they never change the shell company scope.
  await chips.getByRole('button', { name: 'JPY' }).click();
  await expect(chips.getByRole('button', { name: 'JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(currency).toContainText('Local basis · JPY');
  await expect(currency).toContainText('JPY (125.25)');
  await expect(currency.locator('.area-money[title="JPY (125.2500)"]')).toHaveCount(1);
  await expect(currency.getByText('BHD 1,200.00')).toHaveCount(0);
  await expect(page.locator('.scope-summary')).toContainText('S001');
  await chips.getByRole('button', { name: 'BHD' }).click();

  const documentChart = page.getByRole('region', { name: 'Invoiced by company · Document', exact: true });
  await expect(documentChart.getByText(/Document basis · amount in BHD/)).toBeVisible();
  await expect(documentChart.getByText(/Source: published invoices/)).toBeVisible();
  await expect(documentChart.getByRole('button', { name: 'S001 · PO: BHD 1,200.00. Open the Invoiced by company report.' })).toBeVisible();
  await expect(documentChart.getByRole('button', { name: 'S001 · No PO: BHD 250.00. Open the Invoiced by company report.' })).toBeVisible();
  const localChart = page.getByRole('region', { name: 'Invoiced by company · Local', exact: true });
  await expect(localChart.getByText('— No matching rows.')).toBeVisible();
  await chips.getByRole('button', { name: 'JPY' }).click();
  await expect(localChart.getByRole('button', { name: 'S001 · No PO: JPY (125.25). Open the Invoiced by company report.' })).toBeVisible();
  await chips.getByRole('button', { name: 'BHD' }).click();

  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByText(/periods 1–12 follow the company fiscal calendar/)).toBeVisible();
  await expect(fiscal.getByRole('button', { name: '2026 / 01: BHD 1,000.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscal.getByRole('button', { name: '2026 / 02: BHD 200.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscal.getByText(/Source: published fiscal periods/)).toBeVisible();
  await expect(fiscal.getByText(/Data version 7/)).toBeVisible();
  await expect(fiscal.getByText('How this is calculated')).toBeVisible();
  await fiscal.locator('details.area-how summary').click();
  await expect(fiscal.locator('details.area-how').getByText(/never added to Invoiced by company figures/)).toBeVisible();
  await expect(page.getByText('1,450.00', { exact: true })).toHaveCount(0);
  await expect(page.getByText('2,200.00', { exact: true })).toHaveCount(0);

  const fiscalLinks = page.getByRole('region', { name: 'Fiscal trends by currency' });
  await expect(fiscalLinks.getByRole('button', { name: 'Open report for BHD — the Fiscal Trend report' })).toBeVisible();
  await expect(fiscalLinks).toContainText('Unavailable');
  await expect(fiscalLinks).toContainText(/contract-approved monthly average/i);
  await expect(fiscalLinks).toContainText('never drawn as calendar months');

  const eur = page.getByRole('group', { name: 'Consolidated Group EUR: Unavailable' });
  await expect(eur.getByRole('heading', { name: 'Consolidated Group EUR' })).toBeVisible();
  await expect(eur.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(eur).toContainText('no approved server-side conversion contract');
  await expect(eur).toContainText('decision 10');
  await expect(eur).toContainText('No local-currency amount is shown under an EUR label');
  await expect(eur.getByText('1,200.00')).toHaveCount(0);
  await expect(eur.getByText(/EUR\s*-?\d/)).toHaveCount(0);

  await expect(page.getByRole('group', { name: 'Allocation: Upcoming' })).toHaveCount(0);

  // Live Allocation reads the real AllocationService summary and Coverage; no synthetic consolidation.
  const allocation = page.getByRole('region', { name: 'Live Allocation' });
  await expect(allocation.getByRole('heading', { name: 'Live Allocation' })).toBeVisible();
  await expect(allocation).toContainText('Synthetic calculation, not reconciled to SAP');
  await expect(allocation.getByRole('region', { name: 'Allocation summary totals' })).toContainText('BHD 2.00');
  await expect(allocation).toContainText('Data version 5');
  await expect(allocation).toContainText('Source: published allocation ·');
  await expect(allocation.getByRole('region', { name: 'Allocation coverage' })).toContainText('S001');
  await expect(allocation).toContainText('Source: published allocation coverage');
  await expect(allocation.getByRole('region', { name: 'Allocation coverage' })).toContainText('9');
  await expect(allocation.getByRole('button', { name: 'Open report — the Allocation report' })).toBeVisible();
  expect(record.allocationSummaryUrl).toContain("companies='S001'");
  expect(record.allocationCoverageUrl).toContain('companies=S001');
  expect(record.allocationCoverageUrl).toContain('top=200');

  const reports = page.getByRole('region', { name: 'Group finance reports' });
  await expect(reports.getByRole('button', { name: 'Open Invoiced by company report' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Fiscal Trend report' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Allocation report' })).toBeVisible();
  await documentChart.getByRole('button', { name: 'S001 · PO: BHD 1,200.00. Open the Invoiced by company report.' }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced-by-company/);
  await expect(page.locator('.scope-summary')).toContainText('S001');

  expect(record.invoicedUrl).toContain("companies='S001'");
  expect(record.periodsUrl).toContain('companies=S001');
  expect(record.periodsUrl).toContain('top=200');
});

test('Group finance Live Allocation keeps summary and coverage states independent', async ({ page }) => {
  await routes(page, {
    allocationSummary: null,
    allocationCoverage: { value: [] },
  });
  await openArea(page, 'group-finance');
  let allocation = page.getByRole('region', { name: 'Live Allocation' });
  await expect(allocation).toContainText('— Not published yet.');
  await expect(allocation).toContainText('— No matching rows.');
  await expect(allocation).not.toContainText('BHD 2.00');

  await page.unroute('**/odata/v4/allocation/summary**');
  await page.route('**/odata/v4/allocation/summary**', async (route) => route.fulfill({
    json: { readiness: 'no-data', version: 5, not_published: [], totals: [] },
  }));
  await page.unroute('**/odata/v4/allocation/Coverage**');
  await page.route('**/odata/v4/allocation/Coverage**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Allocation coverage has not been published' } }),
  }));
  await page.reload();
  await chooseScope(page);
  allocation = page.getByRole('region', { name: 'Live Allocation' });
  await expect(allocation).toContainText('— No matching rows.');
  await expect(allocation).toContainText('— Not published yet.');
  await expect(allocation.getByRole('button', { name: 'Open report — the Allocation report' })).toBeVisible();
});

test('Group finance keeps no-rows, narrow date, unpublished and fiscal states independent', async ({ page }) => {
  await routes(page, {
    invoiced: { readiness: 'no-data', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  });
  await openArea(page, 'group-finance');
  let currency = page.getByRole('region', { name: 'Invoiced by currency' });
  await expect(currency.getByText('— No matching rows.')).toBeVisible();
  await expect(currency.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Fiscal Trend by fiscal period' })
    .getByRole('button', { name: '2026 / 01: BHD 1,000.00. Open the Fiscal Trend report.' })).toBeVisible();

  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({ json: { value: [] } }));
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({ json: invoicedSummary }));
  await page.reload();
  await chooseScope(page);
  currency = page.getByRole('region', { name: 'Invoiced by currency' });
  await expect(currency).toContainText('BHD 1,200.00');
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByText('— No matching rows.')).toBeVisible();
  await expect(fiscal.getByText(/No rows were returned for this selection/)).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({ json: fiscalPeriods }));
  await page.reload();
  await chooseScope(page);
  const narrow = page.getByRole('region', { name: 'Invoiced by currency' });
  await expect(narrow.getByText('— No rows for this date range.')).toBeVisible();
  await expect(narrow.getByText(/The published data covers 1 Mar 2026 to 31 Mar 2026/)).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Invoiced has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Invoiced by currency' });
  await expect(unpublished.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublished.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Fiscal Trend by fiscal period' })
    .getByRole('button', { name: '2026 / 01: BHD 1,000.00. Open the Fiscal Trend report.' })).toBeVisible();

  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Fiscal periods have not been published for this selection' } }),
  }));
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({ json: invoicedSummary }));
  await page.reload();
  await chooseScope(page);
  const unpublishedFiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(unpublishedFiscal.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublishedFiscal.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invoiced by currency' })).toContainText('BHD 1,200.00');
});

test('Group finance shows a missing fiscal period as a gap and special periods separately', async ({ page }) => {
  await routes(page, {
    fiscalPeriods: {
      value: [
        { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '100.00', lines: 1 },
        { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 3, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '300.00', lines: 1 },
        { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 13, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '40.00', lines: 1 },
      ],
    },
  });
  await openArea(page, 'group-finance');
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByRole('button', { name: '2026 / 01: BHD 100.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscal.getByRole('button', { name: '2026 / 03: BHD 300.00. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscal.locator('.area-column-gap')).toContainText('Period 02: no published period (gap, not zero).');
  await expect(fiscal.getByRole('button', { name: /2026 \/ 03/ })).toHaveCount(1);
  await expect(fiscal.getByRole('button', { name: /2026 \/ 02/ })).toHaveCount(0);
  await expect(fiscal.getByText(/2026 \/ 13 \(special period\)/)).toBeVisible();
  await expect(fiscal.getByText(/Special periods 13–16 have no calendar dates/)).toBeVisible();
});

test('entity footnotes qualify mixed row coverage instead of treating the first row as the whole dataset', async ({ page }) => {
  await routes(page, {
    poCompanies: {
      value: [
        { version: 3, company_code: 'S001', currency: 'BHD', po_headers: 7, po_lines: 21, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' },
        { version: 3, company_code: 'S002', currency: 'AED', po_headers: 2, po_lines: 4, date_from: '2026-04-01', date_to: '2026-04-30', loaded_at: '2026-05-01' },
      ],
    },
  });
  await openArea(page, 'procurement');
  const chart = page.getByRole('region', { name: 'PO headers by company' });
  await expect(chart.getByText(/Coverage dates vary by returned row; first returned row covers 1 Mar 2026 to 31 Mar 2026 only, not the whole selection/)).toBeVisible();
  await expect(chart.getByText(/Loaded dates vary by returned row; first returned row loaded 1 Apr 2026 only/)).toBeVisible();
  await expect(chart.getByText(/Coverage 1 Mar 2026 to 31 Mar 2026/)).toHaveCount(0);
});

test('Commitment ageing drawer keeps page labels on the loaded page and recovers from a version change through group refresh', async ({ page }) => {
  const firstPageRows = Array.from({ length: 50 }, (_, index) => ({
    document_key: String(4500000100 + index), line_key: String(10 + index), document_date: '2026-06-01',
    age_days: 192, open_document: '1.00', currency_document: 'BHD', open_local: '1.00', currency_local: 'BHD',
  }));
  const lastRow = {
    document_key: '4500000150', line_key: '70', document_date: '2026-12-01',
    age_days: 9, open_document: '35.00', currency_document: 'BHD', open_local: '35.00', currency_local: 'BHD',
  };
  let version = 61;
  let conflict = false;
  const detailUrls = [];
  const groupUrls = [];
  await routes(page, {
    ageingCoverage: (route) => route.fulfill({
      json: { value: [{ ...commitmentAgeingCoverage.value[0], version }] },
    }),
    ageingGroups: (route) => {
      groupUrls.push(route.request().url());
      return route.fulfill({ json: { value: commitmentAgeingGroups.value.map((row) => ({ ...row, version })) } });
    },
    poAgeingDetail: async (route) => {
      const url = route.request().url();
      detailUrls.push(url);
      if (conflict) {
        conflict = false;
        version = 62;
        return route.fulfill({
          status: 409, contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }),
        });
      }
      if (url.includes('skip=0')) {
        return route.fulfill({ json: { ...poAgeingDetail, version, total_lines: 51, rows: firstPageRows } });
      }
      await new Promise((resolve) => globalThis.setTimeout(resolve, 300));
      return route.fulfill({ json: { ...poAgeingDetail, version, total_lines: 51, rows: [lastRow] } });
    },
  });
  await openArea(page, 'procurement');
  const ageing = page.getByRole('region', { name: 'Open commitments by age' });
  await ageing.getByRole('button', { name: 'View lines for S001 DOCUMENT BHD PO 91+' }).click();
  const drawer = page.locator('dialog.area-drawer');
  await expect(drawer.getByText(/Page 1 of 2 · lines 1–50 of 51/)).toBeVisible();
  await drawer.getByRole('button', { name: 'Next page' }).click();
  await expect(drawer.getByText(/Loading ageing lines/)).toBeVisible();
  await expect(drawer.getByText(/Page 1 of 2 · lines 1–50 of 51/)).toBeVisible();
  await expect(drawer.getByText('4500000100')).toBeVisible();
  await expect(drawer.getByText('4500000150')).toHaveCount(0);
  await expect(drawer.getByText(/Page 2 of 2 · lines 51–51 of 51/)).toBeVisible();
  await expect(drawer.getByText('4500000150')).toBeVisible();
  await drawer.getByRole('button', { name: 'Back to commitments' }).click();
  await expect(drawer).toHaveCount(0);

  conflict = true;
  await ageing.getByRole('button', { name: 'View lines for S001 DOCUMENT BHD PO 91+' }).click();
  await expect(drawer.getByRole('alert')).toContainText('A newer snapshot is available');
  await expect(drawer.getByRole('button', { name: 'Retry lines' })).toHaveCount(0);
  await drawer.getByRole('button', { name: 'Refresh groups' }).click();
  await expect(drawer).toHaveCount(0);
  await expect.poll(() => groupUrls.some((url) => url.includes('expected_version=62'))).toBe(true);
  await ageing.getByRole('button', { name: 'View lines for S001 DOCUMENT BHD PO 91+' }).click();
  await expect(drawer.getByText('4500000100')).toBeVisible();
  expect(detailUrls.at(-1)).toContain('expected_version=62');
  expect(detailUrls.at(-1)).toContain('skip=0');
});

test('unresolved origin remains available when the Invoiced summary is not published', async ({ page }) => {
  await routes(page, {
    invoiced: null,
    incompleteGroups: {
      value: [{
        version: 51, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', metric_revision: 'incomplete-origin-v1',
        expected_origins: 'PO,NON_PO', po_total: null, non_po_total: null, total_text: null, missing_origins: 'NON_PO',
      }],
    },
  });
  await openArea(page, 'payables');
  const origin = page.getByRole('region', { name: 'Invoice origin' });
  await expect(origin.getByText('— Not published yet.').first()).toBeVisible();
  await expect(origin.getByText('Origin unresolved')).toBeVisible();
  await expect(origin.getByText(/missing required origin: No PO/)).toBeVisible();
  await expect(origin.getByRole('button', { name: /Review unresolved origins in Action centre/ })).toBeVisible();
  await expect(origin.getByText('1,200.00')).toHaveCount(0);
});

test('coverage badges reflect wrong-period and no-data readiness instead of Ready', async ({ page }) => {
  await routes(page, {
    invoiced: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  });
  await openArea(page, 'payables');
  let row = page.getByRole('region', { name: 'Finance & Payables coverage' })
    .locator('.area-coverage-row').filter({ hasText: 'Invoiced summary' });
  await expect(row.locator('.area-badge')).toHaveText('Outside coverage');
  await expect(row).toContainText('Coverage 1 Mar 2026 to 31 Mar 2026');
  await expect(row.locator('.area-badge')).not.toHaveText('Ready');

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'no-data', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  row = page.getByRole('region', { name: 'Finance & Payables coverage' })
    .locator('.area-coverage-row').filter({ hasText: 'Invoiced summary' });
  await expect(row.locator('.area-badge')).toHaveText('No data');
  await expect(row.locator('.area-badge')).not.toHaveText('Ready');
});

test('negative fiscal-period totals stay signed and marked in the PO trend and Fiscal Trend', async ({ page }) => {
  await routes(page, {
    fiscalPeriods: {
      value: [
        { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1000.00', lines: 2 },
        { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '-200.00', lines: 1 },
      ],
    },
  });
  await openArea(page, 'payables');
  const trend = page.getByRole('region', { name: 'PO invoice trend' });
  await expect(trend.getByRole('button', { name: '2026 / 02: BHD (200.00). Open the Fiscal Trend report.' })).toBeVisible();
  await expect(trend.locator('svg rect.negative')).toHaveCount(1);
  await expect(trend.locator('svg rect.negative')).toHaveAttribute('data-period', '02');
  await expect(trend.getByText(/Negative period totals are drawn in amber below the zero line/)).toBeVisible();
  await trend.getByRole('button', { name: 'Line' }).click();
  await expect(trend.locator('svg circle.negative')).toHaveCount(1);

  await page.evaluate(() => { globalThis.location.hash = '#/area/group-finance'; });
  await expect(page.getByRole('heading', { level: 1, name: 'Group finance' })).toBeVisible();
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByRole('button', { name: '2026 / 02: BHD (200.00). Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscal.locator('.area-column.negative')).toHaveCount(1);
  await expect(fiscal.locator('.area-column.negative')).toContainText('BHD (200.00)');
  await expect(fiscal.getByText(/Negative period totals are marked amber with their signed exact value/)).toBeVisible();
});

test('multi-company and all-company scopes keep company rows separate with no combined total', async ({ page }) => {
  await routes(page, {
    invoiced: {
      readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
      totals: [
        { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
        { company_code: 'S002', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '300.00', lines: 1 },
      ],
    },
  });
  await page.goto('/#/area/group-finance');
  await openScope(page);
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByRole('checkbox', { name: 'S002' }).check();
  await dialog.getByLabel('Posted from').fill('2026-01-01');
  await dialog.getByLabel('Posted to').fill('2026-03-31');
  await dialog.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.scope-summary')).toContainText('S001');
  const currency = page.getByRole('region', { name: 'Invoiced by currency' });
  await expect(currency).toContainText('BHD 1,200.00');
  await expect(currency).toContainText('BHD 300.00');
  await expect(currency.getByText('1,500.00')).toHaveCount(0);
  const docChart = page.getByRole('region', { name: 'Invoiced by company · Document', exact: true });
  await expect(docChart.getByRole('button', { name: /S001 · PO: BHD 1,200\.00/ })).toBeVisible();
  await expect(docChart.getByRole('button', { name: /S002 · PO: BHD 300\.00/ })).toBeVisible();
  await expect(docChart.getByText('1,500.00')).toHaveCount(0);

  await openScope(page);
  const allDialog = page.getByRole('dialog', { name: 'Report scope' });
  await allDialog.getByRole('checkbox', { name: 'All companies I can access' }).check();
  await allDialog.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.area-scope-band')).toContainText('All accessible companies');
  await expect(docChart.getByRole('button', { name: /S001 · PO: BHD 1,200\.00/ })).toBeVisible();
  await expect(docChart.getByRole('button', { name: /S002 · PO: BHD 300\.00/ })).toBeVisible();
  await expect(docChart.getByText('1,500.00')).toHaveCount(0);
});

test('all five area dashboards fit 1440/390/320 without overflow and pass axe', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const areas = [
    ['payables', 'Finance & Payables'],
    ['procurement', 'Procurement'],
    ['projects', 'Projects & Margins'],
    ['suppliers', 'Suppliers'],
    ['group-finance', 'Group finance'],
  ];
  for (const [id, title] of areas) {
    await page.evaluate((areaId) => { globalThis.location.hash = `#/area/${areaId}`; }, id);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.locator('.area-page')).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      const overflow = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
      expect(overflow, `${id} page overflow at ${width}px`).toBeLessThanOrEqual(0);
      const panelWidths = await page.evaluate(() => {
        const root = globalThis.document.querySelector('.area-page');
        if (!root) return [];
        return [...root.querySelectorAll('.area-panel, .area-card')].map((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
          .filter(({ sw, cw }) => sw > cw + 1).length;
      });
      expect(panelWidths, `${id} panel overflow at ${width}px`).toBe(0);
      if (width !== 390) {
        const violations = await page.locator('.area-page').evaluate(async (el) => {
          const axeLocal = globalThis.axe;
          return (await axeLocal.run(el)).violations.flatMap((violation) => violation.nodes
            .map((node) => `${violation.id}: ${node.target.join(' ')} — ${node.failureSummary}`));
        });
        expect(violations, `${id} axe at ${width}px`).toEqual([]);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  for (const [id, title] of areas) {
    await page.evaluate((areaId) => { globalThis.location.hash = `#/area/${areaId}`; }, id);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(page.locator('.area-page')).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    const violations = await page.locator('.area-page').evaluate(async (el) => {
      const axeLocal = globalThis.axe;
      return (await axeLocal.run(el)).violations.flatMap((violation) => violation.nodes
        .map((node) => `${violation.id}: ${node.target.join(' ')} — ${node.failureSummary}`));
    });
    expect(violations, `${id} axe dark at 1440px`).toEqual([]);
  }
});

test('AUD-48: Group finance opens on the company currency and its newest year, not the first returned', async ({ page }) => {
  const period = (fiscal_year, fiscal_period, currency, total) => ({
    version: 7, company_code: 'S001', fiscal_year, fiscal_period, basis: 'DOCUMENT', currency, origin: 'PO', total, lines: 1,
  });
  await routes(page, {
    fiscalPeriods: (route) => route.fulfill({ json: { value: [
      period('2025', 1, 'AED', '11.00'), period('2025', 1, 'EUR', '22.00'), period('2026', 2, 'EUR', '33.00'),
    ] } }),
  });
  // Registered after routes(), so this company's own currency is the one answered.
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({ json: { value: [{ code: 'S001', name: null, currency: 'EUR' }] } }));
  await openArea(page, 'group-finance');
  const trend = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(trend).toContainText('amount in EUR · fiscal year 2026');
  await expect(trend).toContainText('EUR 33.00');
  await expect(trend).not.toContainText('AED 11.00');
});

const bigPeriods = (company) => Array.from({ length: 12 }, (_, index) => ({
  version: 7, company_code: company, fiscal_year: '2026', fiscal_period: index + 1, basis: 'DOCUMENT', currency: 'BHD',
  origin: 'PO', total: '123456789012.345', lines: 1,
}));

test('AUD-63: long amounts under the fiscal columns do not overlap, at wide and narrow widths', async ({ page }) => {
  await routes(page, { fiscalPeriods: { value: bigPeriods('S001') } });
  await openArea(page, 'group-finance');
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.locator('.area-column')).toHaveCount(12);
  for (const width of [1920, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const overflowing = await fiscal.locator('.area-column').evaluateAll((columns) => columns.filter((column) => {
      const box = column.getBoundingClientRect();
      const value = column.querySelector('.area-column-value').getBoundingClientRect();
      return value.left < box.left - 0.5 || value.right > box.right + 0.5;
    }).length);
    expect(overflowing, `amounts wider than their column at ${width}px`).toBe(0);
  }
});

test('AUD-65: the invoice trend opens on a company with data, lists each amount once and keeps its labels inside', async ({ page }) => {
  const rows = [{ version: 7, company_code: 'S002', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '200.00', lines: 1 }];
  await routes(page, {
    fiscalPeriods: { value: [{ ...rows[0], company_code: 'S001', origin: 'NON_PO' }, ...rows] },
  });
  await page.goto('/#/area/payables');
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByRole('checkbox', { name: 'S002' }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  const trend = page.getByRole('region', { name: 'PO invoice trend', exact: true });
  await expect(trend.getByRole('combobox', { name: 'Invoice trend company' })).toHaveValue('S002');
  await expect(trend.getByRole('button', { name: '2026 / 02: BHD 200.00. Open the Fiscal Trend report.' })).toHaveText('2026 / 02');
  await expect(trend).not.toContainText('Exact values below');
  await expect(trend.getByRole('table')).toContainText('BHD 200.00');
});

for (const width of [1440, 768, 390]) {
  test(`AUD-82: chart tracks have one length, the longest bar fills it and Total stands over its amounts, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await routes(page);
    await openArea(page, 'group-finance');
    const chart = page.getByRole('region', { name: 'Invoiced by company · Document', exact: true });
    await expect(chart.locator('.area-bar-row')).toHaveCount(2);
    const bars = await chart.locator('.area-bar-row').evaluateAll((rows) => rows.map((row) => ({
      track: Math.round(row.querySelector('.area-bar-track').getBoundingClientRect().width),
      fill: Math.round(row.querySelector('.area-bar-fill').getBoundingClientRect().width),
    })));
    expect(bars[1].track).toBe(bars[0].track);
    expect(Math.max(...bars.map((bar) => bar.fill))).toBe(bars[0].track);
    const title = page.locator('.area-table thead th', { hasText: /^Total$/ }).first();
    await expect(title).toHaveCSS('text-align', 'right');
  });
}
