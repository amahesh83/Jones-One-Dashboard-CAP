import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Focused regression tests for the reviewed currency and readability fixes.
// Every test uses only synthetic route payloads; no SAP or real data is used and
// no browser arithmetic is performed on money.
test.describe.configure({ timeout: 120_000 });

const emptySummary = (version = 30, overrides = {}) => ({
  readiness: 'no-data', version, covered_from: null, covered_to: null, not_published: [], totals: [], ...overrides,
});

async function jsonRoute(route, body) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockRoutes(page, {
  companies, summary,
  supplier = { version: summary.version, not_published: [], groups: [] },
  paid = emptySummary(32), committed = emptySummary(33), open = emptySummary(34),
  poCompanies = [], periods = [], lines = [], requiredVersion = summary.version,
} = {}) {
  const record = { summaryUrls: [], linesUrls: [], supplierUrls: [] };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => jsonRoute(route, { value: companies }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => jsonRoute(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/invoiced/summary**', (route) => {
    record.summaryUrls.push(route.request().url());
    return jsonRoute(route, summary);
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => {
    record.supplierUrls.push(route.request().url());
    return jsonRoute(route, supplier);
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    record.linesUrls.push(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ '@odata.count': lines.length, value: lines }),
    });
  });
  await page.route('**/odata/v4/paid/summary**', (route) => jsonRoute(route, paid));
  await page.route('**/odata/v4/committed/summary**', (route) => jsonRoute(route, committed));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => jsonRoute(route, open));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => jsonRoute(route, { value: periods }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => jsonRoute(route, { value: poCompanies }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Coverage(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Groups(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
  expect(requiredVersion).toBe(summary.version);
  return record;
}

async function openFilters(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return { bar, dialog };
}

async function applyHomeScope(page, { codes = [], all = false, from = '', to = '' } = {}) {
  await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const { dialog } = await openFilters(page);
  if (all) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    for (const code of codes) await dialog.getByRole('checkbox', { name: code }).check();
  }
  if (from || to) {
    await dialog.getByLabel('Period').selectOption('Custom');
    if (from) await dialog.getByLabel('Posted from').fill(from);
    if (to) await dialog.getByLabel('Posted to').fill(to);
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
}

function financeRegion(page) {
  return page.getByRole('region', { name: 'Financials', exact: true });
}

test('single-company Financials shows the role-safe name once with code and ISO currency once', async ({ page }) => {
  const companies = [{ code: 'S001', name: null, currency: 'JPY' }];
  const summary = {
    readiness: 'ready', version: 51, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '1000.00', lines: 1 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '0.00', lines: 0 },
    ],
  };
  await mockRoutes(page, { companies, summary });
  await applyHomeScope(page, { codes: ['S001'], from: '2026-01-01', to: '2026-01-31' });

  const finance = financeRegion(page);
  await expect(finance).toContainText('Name withheld for your role · S001 · JPY');
  await expect(finance).not.toContainText('S001 · S001');
  const subtitle = await finance.locator('.jo-panel-head .jo-muted').first().innerText();
  expect(subtitle.match(/S001/g) ?? []).toHaveLength(1);
  expect(subtitle.match(/JPY/g) ?? []).toHaveLength(1);
});

test('View only S002 from the Home company drawer narrows scope, keeps period and moves focus accessibly', async ({ page }) => {
  const companies = [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' },
    { code: 'S002', name: 'Synthetic Dirham Co', currency: 'BHD' },
    { code: 'S003', name: 'Synthetic Dirham Two', currency: 'BHD' },
  ];
  const summary = {
    readiness: 'ready', version: 61, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '10.00', lines: 1 },
      { company_code: 'S002', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '20.00', lines: 1 },
      { company_code: 'S003', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '30.00', lines: 1 },
    ],
  };
  const record = await mockRoutes(page, {
    companies, summary,
    poCompanies: companies.map((company) => ({
      version: 8, company_code: company.code, date_from: '2026-01-01', date_to: '2026-01-31', po_headers: 1, po_lines: 2,
    })),
  });
  await applyHomeScope(page, { codes: ['S001', 'S002', 'S003'], from: '2026-01-01', to: '2026-01-31' });

  const performance = page.getByRole('region', { name: 'Company performance' });
  await performance.getByRole('row', { name: /S002/ }).getByRole('button').first().click();
  const drawer = page.getByRole('dialog', { name: 'Synthetic Dirham Co' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: 'View only S002' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Dashboard filters' })).toHaveCount(0);

  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(0).locator('.filter-segment-value')).toHaveText('S002');
  await expect(bar.locator('.filter-segment-button').nth(1).locator('.filter-segment-value'))
    .toHaveText('1 Jan 2026 to 31 Jan 2026 (inclusive)');
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Company currency');
  await expect(page.getByRole('region', { name: 'Applied scope and filters' }))
    .toContainText('S002');
  await expect(page.getByRole('region', { name: 'Applied scope and filters' }))
    .toContainText('Company currency · BHD');
  await expect(page.getByRole('region', { name: 'Company detail' })).toContainText('S002 · BHD');
  await expect.poll(() => record.summaryUrls.some((url) => url.includes("companies='S002'")
    && url.includes('date_from=2026-01-01') && url.includes('date_to=2026-01-31'))).toBe(true);
  await expect(page.locator('#main-content')).toBeFocused();
});

test('Invoiced Document currency applies to totals, chart, supplier classes, row columns, applied scope and export disclosure', async ({ page }) => {
  const companies = [{ code: 'S001', name: 'Synthetic Company 01', currency: 'BHD' }];
  const summary = {
    readiness: 'ready', version: 71, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '20.00', lines: 1 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '2000', lines: 1 },
    ],
  };
  const supplier = {
    version: 71, not_published: [],
    groups: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '120.00', buckets: [{ bucket: 'CREDITOR', amount: '120.00' }] },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '2000', buckets: [{ bucket: 'CREDITOR', amount: '2000' }] },
    ],
  };
  await mockRoutes(page, {
    companies, summary, supplier,
    lines: [{
      company_code: 'S001', posting_date: '2026-01-10', document_key: 'DOC-1', line_key: '1', origin: 'PO',
      net_document: '100.00', currency_document: 'BHD', net_local: '2000', currency_local: 'JPY',
    }],
  });
  await applyHomeScope(page, { codes: ['S001'], from: '2026-01-01', to: '2026-01-31' });
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();

  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Company currency');
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'Document currency' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Document currency');

  const scope = page.getByRole('region', { name: 'Applied scope' });
  await expect(scope).toContainText('Currency basis: Document currency only');
  await expect(scope).not.toContainText('Document and local, shown separately per currency.');

  const chart = page.getByRole('region', { name: 'Invoiced by company' });
  await expect(chart.getByRole('heading', { name: 'Document · BHD' })).toBeVisible();
  await expect(chart.getByRole('heading', { name: 'Local · JPY' })).toHaveCount(0);
  await expect(chart.locator('.company-bars-table tbody tr')).toHaveCount(2);
  await expect(chart).not.toContainText('JPY');

  const classes = page.getByRole('region', { name: 'Supplier classes' });
  await expect(classes).toContainText('S001 · Document · BHD');
  await expect(classes).not.toContainText('Local');
  await expect(classes).not.toContainText('JPY');

  const rows = page.getByRole('region', { name: 'Rows' });
  const table = rows.locator('table').first();
  await expect(table.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveCount(1);
  await expect(table.getByRole('columnheader', { name: 'Local amount', exact: true })).toHaveCount(0);
  await expect(table.getByRole('columnheader', { name: 'Local', exact: true })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('region', { name: 'Exports' })).toContainText('does not accept a currency basis filter');
  await expect(page.getByRole('region', { name: 'Exports' })).toContainText('Document currency view does not narrow');
});

test('Home uses company/local-basis counts for Invoices without PO and names the basis in the drawer', async ({ page }) => {
  const companies = [{ code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' }];
  const summary = {
    readiness: 'ready', version: 81, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '500.00', lines: 5 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '3000', lines: 3 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '100', lines: 1 },
    ],
  };
  await mockRoutes(page, { companies, summary });
  await applyHomeScope(page, { codes: ['S001'], from: '2026-01-01', to: '2026-01-31' });

  const indicator = page.locator('[data-indicator="no-po"]');
  await expect(indicator).toContainText('25.0%');
  await expect(indicator).toContainText('1 of 4 invoice lines · basis Local');
  await expect(indicator).not.toContainText('0 of 5');

  await financeRegion(page).getByRole('row', { name: /S001/ }).getByRole('button').first().click();
  const drawer = page.getByRole('dialog', { name: 'Synthetic Company 01' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('Invoice lines without PO');
  await expect(drawer).toContainText('1 of 4 lines · 25.0% · basis Local');
});

test('All-companies Home table follows the ISO chip and shows top business exceptions with coverage counts and axe', async ({ page }) => {
  const companies = [
    { code: 'C001', name: 'Synthetic Alpha', currency: 'EUR' },
    { code: 'C002', name: 'Synthetic Beta', currency: 'EUR' },
    { code: 'C003', name: 'Synthetic Gamma', currency: 'EUR' },
    { code: 'C004', name: 'Synthetic Delta', currency: 'BHD' },
    { code: 'C005', name: 'Synthetic Epsilon', currency: 'BHD' },
  ];
  const summary = {
    readiness: 'partial', version: 91, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: ['C005'],
    totals: [
      { company_code: 'C001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 7 },
      { company_code: 'C001', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '10.00', lines: 3 },
      { company_code: 'C002', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '50.00', lines: 4 },
      { company_code: 'C002', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '5.00', lines: 1 },
      { company_code: 'C003', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '25.00', lines: 2 },
      { company_code: 'C004', basis: 'LOCAL', currency: 'BHD', origin: 'PO', total: '3.00', lines: 1 },
      { company_code: 'C004', basis: 'LOCAL', currency: 'BHD', origin: 'NON_PO', total: '2.00', lines: 2 },
    ],
  };
  await mockRoutes(page, {
    companies, summary,
    paid: emptySummary(32, { readiness: 'partial', not_published: [] }),
    committed: emptySummary(33, { readiness: 'partial', not_published: [] }),
    open: emptySummary(34, { readiness: 'partial', not_published: [] }),
  });
  await applyHomeScope(page, { all: true });

  const finance = financeRegion(page);
  const chips = finance.locator('.jo-moneytabs button');
  await expect(chips).toHaveText(['EUR 3', 'BHD 2']);
  await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'true');
  let table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table).toContainText('C001');
  await expect(table).toContainText('C002');
  await expect(table).toContainText('C003');
  await expect(table).not.toContainText('C004');
  await expect(finance).toContainText('3 of 3 reporting');
  await expect(finance).toContainText('Company table shows EUR companies only');

  let exceptions = page.getByRole('region', { name: 'Top business exceptions' });
  await expect(exceptions).toBeVisible();
  await expect(exceptions).toContainText('Publication gaps');
  await expect(exceptions).toContainText('1 company missing at least one published measure: C005');
  await expect(exceptions).toContainText('C001');
  await expect(exceptions).toContainText('3 of 10 invoice lines without PO · basis Local');
  await expect(exceptions).toContainText('C002');
  await expect(exceptions).toContainText('1 of 5 invoice lines without PO · basis Local');
  await expect(exceptions).not.toContainText('C004');
  await expect(exceptions).toContainText('no rate, threshold or policy is invented');

  await chips.nth(1).click();
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
  table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table).toContainText('C004');
  await expect(table.getByRole('row', { name: /C005/ })).toContainText('Missing');
  await expect(table).toContainText('3.00');
  await expect(table).not.toContainText('C001');
  await expect(finance).toContainText('1 of 2 reporting · Partial coverage');
  await expect(finance).toContainText('Not published: C005');

  exceptions = page.getByRole('region', { name: 'Top business exceptions' });
  await expect(exceptions).toContainText('C004');
  await expect(exceptions).toContainText('2 of 3 invoice lines without PO · basis Local');
  await expect(exceptions).not.toContainText('C001');

  await page.addScriptTag({ content: axe.source });
  const violations = await exceptions.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id, impact, help }) => ({ id, impact, help })));
  expect(violations).toEqual([]);
});

test('single-company Home explains once that Group EUR is not on this page and amounts stay in company currency', async ({ page }) => {
  const companies = [{ code: 'S001', name: 'Synthetic Company 01', currency: 'JPY' }];
  const summary = {
    readiness: 'ready', version: 101, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [{ company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO', total: '1000', lines: 1 }],
  };
  await mockRoutes(page, { companies, summary });
  await applyHomeScope(page, { codes: ['S001'], from: '2026-01-01', to: '2026-01-31' });

  const homeText = await page.locator('.home').innerText();
  expect((homeText.match(/Group EUR is not shown on this page/gi) ?? [])).toHaveLength(1);
  expect(homeText).not.toMatch(/Group EUR unavailable/i);
  const band = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(band).toContainText('Group EUR is not shown on this page');
  await expect(band).toContainText("amounts stay in each company's own currency");
  await expect(band).toContainText('never converted or combined');
  await expect(band).not.toContainText('no approved conversion contract');
  await expect(page.getByRole('region', { name: 'Report filters' })).not.toContainText('Group EUR unavailable');
  await expect(page.getByRole('region', { name: 'Report filters' })).not.toContainText('Group EUR is not shown on this page');
});

test('same-currency Home wording does not promise or calculate unavailable contribution shares', async ({ page }) => {
  const companies = [
    { code: 'EU02', name: 'Synthetic Euro Two', currency: 'EUR' },
    { code: 'EU03', name: 'Synthetic Euro Three', currency: 'EUR' },
    { code: 'EU04', name: 'Synthetic Euro Four', currency: 'EUR' },
  ];
  const summary = {
    readiness: 'partial', version: 111, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: ['EU04'],
    totals: [
      { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'EU03', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '200.00', lines: 1 },
    ],
  };
  await mockRoutes(page, {
    companies, summary,
    paid: emptySummary(32, { readiness: 'partial', not_published: ['EU04'] }),
    committed: emptySummary(33, { readiness: 'partial', not_published: ['EU04'] }),
    open: emptySummary(34, { readiness: 'partial', not_published: ['EU04'] }),
  });
  await applyHomeScope(page, { codes: ['EU02', 'EU03', 'EU04'], from: '2026-01-01', to: '2026-01-31' });

  const finance = financeRegion(page);
  await expect(finance).toContainText('does not publish each company’s contribution share or percentage, so none is calculated here');
  await expect(finance).toContainText('the browser never adds company amounts together or averages percentages');
  await expect(page.getByText('33.3')).toHaveCount(0);
  await expect(page.getByText('66.7')).toHaveCount(0);
  await expect(page.getByText('300.00')).toHaveCount(0);
  await expect(page.getByText('300')).toHaveCount(0);

  await finance.getByRole('button', { name: 'How totals work' }).click();
  const help = page.getByRole('dialog', { name: 'Which currency am I seeing?' });
  await expect(help).toContainText('no group total or contribution share is published, so none is calculated here');
  await help.getByRole('button', { name: 'Done' }).click();
});
