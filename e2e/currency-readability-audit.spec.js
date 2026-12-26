import { expect, test } from '@playwright/test';

// Currency and readability audit for the V3 user brief section 8 and handover
// sections 5/6. Every test uses only the local synthetic e2e server or
// synthetic route payloads; no SAP or real data is involved and the browser is
// never used as a source of currency arithmetic. Tests asserted here cover
// behaviour that works on the current screen; defects found during the audit
// are reported separately instead of being hidden by weakened assertions.
test.describe.configure({ timeout: 120_000 });

const emptySummary = (version) => ({
  readiness: 'no-data', version, covered_from: null, covered_to: null, not_published: [], totals: [],
});

async function jsonRoute(route, body) {
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockOverview(page, {
  companies, summary,
  supplier = { version: summary.version, not_published: [], groups: [] },
  paid = emptySummary(32), committed = emptySummary(33), open = emptySummary(34),
  periods = [], poCompanies = [],
} = {}) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => jsonRoute(route, { value: companies }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => jsonRoute(route, { roles: ['DASH_Viewer'] }));
  await page.route('**/odata/v4/invoiced/summary**', (route) => jsonRoute(route, summary));
  await page.route('**/odata/v4/paid/summary**', (route) => jsonRoute(route, paid));
  await page.route('**/odata/v4/committed/summary**', (route) => jsonRoute(route, committed));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => jsonRoute(route, open));
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => jsonRoute(route, supplier));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => jsonRoute(route, { value: periods }));
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => jsonRoute(route, { value: poCompanies }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Coverage(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
  await page.route(/\/odata\/v4\/incomplete-origin\/Groups(?:\?|$)/, (route) => jsonRoute(route, { value: [] }));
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

test('Home filter keeps company-code currency, offers no Group EUR conversion and explains the limits', async ({ page }) => {
  await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const { bar, dialog } = await openFilters(page);
  await expect(dialog.getByRole('radio', { name: 'Company currency' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Company currency' })).toBeEnabled();
  await expect(dialog.getByRole('radio', { name: 'Group EUR' })).toBeDisabled();
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
  await expect(dialog).toContainText('Group EUR unavailable: no approved server-side conversion contract is available; amounts are never converted or combined.');
  await expect(dialog).toContainText('No amounts are converted or summed in the browser.');
  await expect(bar).toContainText('Group EUR unavailable: no approved server-side conversion contract is available; amounts are never converted or combined.');
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await expect(dialog.getByText('Selected by ISO currency: JPY 1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);

  const home = page.getByRole('region', { name: 'Home' });
  await expect(home).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-button').nth(2))
    .toContainText('Company currency');
  const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(appliedScope).toContainText('S001');
  await expect(appliedScope).toContainText('Company currency · JPY');
  await expect(appliedScope).toContainText('Period');
  await expect(appliedScope).toContainText('All dates');
  await expect(home).toContainText('Period All dates · Project forecast as-of: not published · Company code currency only');
  await expect(appliedScope).toContainText('Group EUR is not shown on this page; amounts stay in each company\'s own currency and are never converted or combined.');
  await expect(appliedScope).not.toContainText('Group EUR unavailable');
  await expect(appliedScope).not.toContainText(/no approved conversion contract/i);

  await financeRegion(page).getByRole('button', { name: 'How totals work' }).click();
  const help = page.getByRole('dialog', { name: 'Which currency am I seeing?' });
  await expect(help).toBeVisible();
  await expect(help).toContainText('Each company reports in its own company code currency.');
  await expect(help).toContainText('Group currency EUR is converted and totalled by the server at the rate type set by an administrator');
  await expect(help).toContainText('the browser never converts or adds amounts.');
  await expect(help).toContainText('Missing rates are shown as Incomplete, never as zero or one.');
  await expect(help).toContainText('Separate amounts by currency and company');
  await expect(help).toContainText('Group EUR');
  await expect(help).toContainText('Available on Compare and the reports that show it.');
  await expect(help).toContainText('Simple sum of the companies; trade between group companies is not removed.');
  await expect(help).not.toContainText('no approved server-side conversion contract');
  await expect(help).toContainText('Document currency');
  await expect(help).toContainText('Available only inside supported reports');
  await help.getByRole('button', { name: 'Done' }).click();
  await expect(help).toHaveCount(0);
});

test('single company shows role-safe identity, ISO currency, exact returned amounts and exact details', async ({ page }) => {
  await applyHomeScope(page, { codes: ['S001'] });
  const finance = financeRegion(page);
  const invoiced = finance.locator('.jo-moneycard').filter({ hasText: 'Invoiced' });
  await expect(invoiced.locator('b')).toHaveText('JPY 0.00 (No PO) · JPY 800.00 (PO)');
  await expect(invoiced.locator('b')).toHaveAttribute('title', 'Exact amounts as returned: 0 JPY · 800 JPY');
  await expect(invoiced).toContainText('Local · JPY · posting dates');
  await expect(finance).toContainText('Invoiced 1 of 1 reporting · Version 1 · Coverage 1 Jan 2026 to 4 Jan 2026');

  const table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table).toContainText('Name withheld for your role');
  await expect(table.getByRole('row', { name: /S001/ })).toContainText('JPY 800.00');
  await expect(table.getByRole('row', { name: /S001/ })).toContainText('JPY 0.00');

  await finance.getByRole('button', { name: 'Exact', exact: true }).click();
  await expect(invoiced.locator('b')).toHaveText('JPY 0.00 (No PO) · JPY 800.00 (PO)');
  await expect(invoiced.locator('b')).toHaveAttribute('title', 'Exact amounts as returned: 0 JPY · 800 JPY');

  const detail = page.getByRole('region', { name: 'Company detail' });
  await expect(detail).toContainText('Name withheld for your role');
  await expect(detail).toContainText('S001 · JPY');
  await expect(detail).toContainText('JPY 0.00 (No PO) · JPY 800.00 (PO)');

  const details = finance.locator('details.jo-details');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  await expect(details).toHaveAttribute('open', '');
  const exact = finance.getByRole('region', { name: 'Invoiced exact totals' });
  await expect(exact).toContainText('S001');
  await expect(exact).toContainText('Document');
  await expect(exact).toContainText('BHD');
  await expect(exact).toContainText('80.000');
  await expect(exact).toContainText('Local');
  await expect(exact).toContainText('JPY');
  await expect(exact).toContainText('800');
  await expect(finance).not.toContainText('Synthetic Company');
});

test('named single company shows a concise summary and exact compact/normal figures without invention', async ({ page }) => {
  const summary = {
    readiness: 'ready', version: 21, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '1200.00', lines: 2 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '25.50', lines: 1 },
    ],
  };
  await mockOverview(page, {
    companies: [{ code: 'S001', name: 'Synthetic Euro Co', currency: 'EUR' }],
    summary,
  });
  await applyHomeScope(page, { codes: ['S001'], from: '2026-01-01', to: '2026-01-31' });

  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toContainText('S001');
  await expect(bar).toContainText('1 Jan 2026 to 31 Jan 2026 (inclusive)');
  await expect(bar.locator('.filter-segment-button').nth(2)).toContainText('Company currency');
  await expect(page.getByRole('region', { name: 'Home' }))
    .toContainText('Period 1 Jan 2026 to 31 Jan 2026 · Project forecast as-of: not published · Company code currency only');
  const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(appliedScope).toContainText('S001');
  await expect(appliedScope).toContainText('Company currency · EUR');
  await expect(appliedScope).toContainText('1 Jan 2026 to 31 Jan 2026');

  const finance = financeRegion(page);
  await expect(finance).toContainText('Synthetic Euro Co · S001 · EUR — Invoiced across all origins');
  const invoiced = finance.locator('.jo-moneycard').filter({ hasText: 'Invoiced' });
  await expect(invoiced.locator('b')).toHaveText('EUR 1.20K (PO) · EUR 25.50 (No PO)');
  await expect(invoiced.locator('b')).toHaveAttribute('title', 'Exact amounts as returned: 1200.00 EUR · 25.50 EUR');
  await expect(invoiced).toContainText('Local · EUR · posting dates');
  await expect(invoiced).toContainText('Open Invoiced report for S001.');
  await expect(finance).not.toContainText('1225');

  await finance.getByRole('button', { name: 'Exact', exact: true }).click();
  await expect(invoiced.locator('b')).toHaveText('EUR 1,200.00 (PO) · EUR 25.50 (No PO)');
  await expect(invoiced.locator('b')).toHaveAttribute('title', 'Exact amounts as returned: 1200.00 EUR · 25.50 EUR');
  const detail = page.getByRole('region', { name: 'Company detail' });
  await expect(detail).toContainText('Synthetic Euro Co');
  await expect(detail).toContainText('S001 · EUR');
  await expect(detail).toContainText('EUR 1,200.00 (PO) · EUR 25.50 (No PO)');

  const details = finance.locator('details.jo-details');
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  const exact = finance.getByRole('region', { name: 'Invoiced exact totals' });
  await expect(exact).toContainText('1200.00');
  await expect(exact).toContainText('25.50');
  await expect(exact).toContainText('Local');
  await expect(exact).toContainText('EUR');
});

test('same-currency companies show common currency, coverage n/N, comparisons and never a browser total', async ({ page }) => {
  const companies = [
    { code: 'EU02', name: 'Synthetic Euro Two', currency: 'EUR' },
    { code: 'EU03', name: 'Synthetic Euro Three', currency: 'EUR' },
    { code: 'EU04', name: 'Synthetic Euro Four', currency: 'EUR' },
  ];
  const summary = {
    readiness: 'partial', version: 21, covered_from: '2026-01-01', covered_to: '2026-02-28', not_published: ['EU04'],
    totals: [
      { company_code: 'EU02', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
      { company_code: 'EU03', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '200.00', lines: 1 },
    ],
  };
  await mockOverview(page, { companies, summary });
  await applyHomeScope(page, { codes: ['EU02', 'EU03', 'EU04'] });

  const finance = financeRegion(page);
  const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(appliedScope).toContainText('3 companies selected · EU02, EU03, EU04');
  await expect(appliedScope).toContainText('Company currency · EUR');
  await expect(finance.getByRole('heading', { name: 'Financials', exact: true })).toBeVisible();
  await expect(finance).toContainText('Selected companies · EUR · same currency · separate reported amounts');
  await expect(finance).toContainText('2 of 3 reporting · Partial coverage · Not published: EU04');
  await expect(finance).toContainText('Invoiced 2 of 3 reporting · Partial coverage · Not published: EU04 · Version 21 · Coverage 1 Jan 2026 to 28 Feb 2026');

  const bars = finance.locator('.jo-rank');
  await expect(bars).toHaveCount(2);
  await expect(bars.nth(0)).toContainText('EU03 · Synthetic Euro Three · No PO');
  await expect(bars.nth(0)).toContainText('EUR 200.00');
  await expect(bars.nth(0)).toHaveAttribute('title', 'Exact amount as returned: 200.00 EUR');
  await expect(bars.nth(1)).toContainText('EU02 · Synthetic Euro Two · PO');
  await expect(bars.nth(1)).toContainText('EUR 100.00');
  await expect(bars.nth(1)).toHaveAttribute('title', 'Exact amount as returned: 100.00 EUR');
  await expect(finance).toContainText('No same-currency total is published by the server for this scope; separate reported companies are shown instead. The server also does not publish each company’s contribution share or percentage, so none is calculated here; the browser never adds company amounts together or averages percentages.');

  const table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table.locator('thead th', { hasText: 'Total' })).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table.getByRole('row', { name: /EU02/ })).toContainText('EUR 100.00');
  await expect(table.getByRole('row', { name: /EU03/ })).toContainText('EUR 200.00');
  const eu04 = table.getByRole('row', { name: /EU04/ });
  await expect(eu04).toContainText('Missing');
  await expect(eu04).not.toContainText('0.00');
  await expect(eu04).not.toContainText('EUR 0');
  await expect(page.getByText('300.00')).toHaveCount(0);
  await expect(page.getByText('EUR 300')).toHaveCount(0);

  const performance = page.getByRole('region', { name: 'Company performance' });
  await expect(performance.locator('tbody tr')).toHaveCount(3);
  await expect(performance).toContainText('showing 3 of 3 companies');
  await expect(performance.getByRole('row', { name: /EU02/ })).toContainText(/0\.0%\s+0 of 1 lines/);
  await expect(performance.getByRole('row', { name: /EU03/ })).toContainText(/100\.0%\s+1 of 1 lines/);
  await expect(performance.getByRole('row', { name: /EU04/ })).not.toContainText(/\d+\.\d%/);
});

test('different currencies stay separate by ISO chip, never total, compare rates and drill into a company', async ({ page }) => {
  const companies = [
    { code: 'S001', name: 'Synthetic Euro Co', currency: 'EUR' },
    { code: 'S002', name: 'Synthetic Dirham Co', currency: 'AED' },
    { code: 'S003', name: 'Synthetic Dirham Two', currency: 'AED' },
  ];
  const summary = {
    readiness: 'ready', version: 22, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '20.22', lines: 3 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'NON_PO', total: '5.00', lines: 1 },
      { company_code: 'S002', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '30.00', lines: 4 },
      { company_code: 'S003', basis: 'LOCAL', currency: 'AED', origin: 'NON_PO', total: '50.00', lines: 2 },
    ],
  };
  await mockOverview(page, { companies, summary });
  await applyHomeScope(page, { codes: ['S001', 'S002', 'S003'] });

  const finance = financeRegion(page);
  const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(appliedScope).toContainText('3 companies selected · S001, S002, S003');
  await expect(appliedScope).toContainText('Company currencies · 2 currencies kept separate');
  await expect(finance.getByRole('heading', { name: 'Financials by currency' })).toBeVisible();
  await expect(finance).toContainText('Select a currency to compare companies on the same scale. Company amounts stay separate.');
  const chips = finance.locator('.jo-moneytabs button');
  await expect(chips).toHaveText(['AED 2', 'EUR 1']);
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');

  const cards = finance.locator('.jo-moneycard');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('EUR 20.22 (PO) · EUR 5.00 (No PO)');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('Local · EUR · posting dates');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('Open Invoiced report for S001.');
  await expect(finance.locator('.jo-rank')).toHaveCount(0);

  const table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table.locator('caption')).toContainText('no total row and no combined total across currencies');
  await expect(table.locator('caption')).toContainText('showing EUR companies selected by the ISO currency chip');
  await expect(table.locator('thead th', { hasText: 'Total' })).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(1);
  const row1 = table.getByRole('row', { name: /S001/ });
  await expect(row1).toContainText('EUR 20.22');
  await expect(row1).toContainText('EUR 5.00');
  await expect(table).not.toContainText('S002');
  await expect(table).not.toContainText('S003');
  await expect(finance).toContainText('Company table shows EUR companies only; select another ISO currency chip above to see its companies.');
  await expect(page.getByText('105.22')).toHaveCount(0);
  await expect(page.getByText('100.22')).toHaveCount(0);
  await expect(finance).toContainText('Amounts stay in each company’s own code currency; there is no total column and no cross-currency sum.');

  const performance = page.getByRole('region', { name: 'Company performance' });
  await expect(performance).toContainText('Compare rates across currencies');
  await expect(performance.locator('tbody tr')).toHaveCount(3);
  await expect(performance.getByRole('row', { name: /S001/ })).toContainText(/25\.0%\s+1 of 4 lines/);
  await expect(performance.getByRole('row', { name: /S002/ })).toContainText(/0\.0%\s+0 of 4 lines/);
  await expect(performance.getByRole('row', { name: /S003/ })).toContainText(/100\.0%\s+2 of 2 lines/);

  await chips.nth(0).click();
  await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'false');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('2 of 2 reporting');
  await expect(table.locator('caption')).toContainText('showing AED companies selected by the ISO currency chip');
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await expect(table).not.toContainText('S001');
  await expect(table.getByRole('row', { name: /S002/ })).toContainText('AED 30.00');
  await expect(table.getByRole('row', { name: /S003/ })).toContainText('AED 50.00');
  const bars = finance.locator('.jo-rank');
  await expect(bars).toHaveCount(2);
  await expect(bars.nth(0)).toContainText('S003 · Synthetic Dirham Two · No PO');
  await expect(bars.nth(0)).toContainText('AED 50.00');
  await expect(bars.nth(0)).toHaveAttribute('title', 'Exact amount as returned: 50.00 AED');
  await expect(bars.nth(1)).toContainText('S002 · Synthetic Dirham Co · PO');
  await expect(bars.nth(1)).toContainText('AED 30.00');
  await expect(bars.nth(1)).toHaveAttribute('title', 'Exact amount as returned: 30.00 AED');
  await expect(finance.locator('.jo-rank').filter({ hasText: 'EUR' })).toHaveCount(0);
  await expect(finance).toContainText('No same-currency total is published by the server for this scope; separate reported companies are shown instead.');

  await bars.nth(0).click();
  const drawer = page.getByRole('dialog', { name: 'Synthetic Dirham Two' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('S003 · AED');
  await expect(drawer).toContainText('50.00 AED');
  await expect(drawer).toContainText('Amounts remain in this company’s own currency; nothing is converted or combined.');
  await drawer.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(drawer).toHaveCount(0);

  await table.getByRole('row', { name: /S002/ }).getByRole('button').first().click();
  const drawer2 = page.getByRole('dialog', { name: 'Synthetic Dirham Co' });
  await expect(drawer2).toBeVisible();
  await expect(drawer2).toContainText('S002 · AED');
  await expect(drawer2).toContainText('30.00 AED');
  await drawer2.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(drawer2).toHaveCount(0);
});

test('All companies groups by ISO currency, reveals companies progressively and links to reports', async ({ page }) => {
  const companies = [
    { code: 'C001', name: 'Synthetic Alpha', currency: 'EUR' },
    { code: 'C002', name: 'Synthetic Beta', currency: 'EUR' },
    { code: 'C003', name: 'Synthetic Gamma', currency: 'BHD' },
    { code: 'C004', name: 'Synthetic Delta', currency: 'BHD' },
    { code: 'C005', name: 'Synthetic Epsilon', currency: 'JPY' },
    { code: 'C006', name: 'Synthetic Zeta', currency: 'USD' },
    { code: 'C007', name: 'Synthetic Eta', currency: 'EUR' },
    { code: 'C008', name: 'Synthetic Theta', currency: 'AED' },
  ];
  const summary = {
    readiness: 'partial', version: 23, covered_from: '2026-04-01', covered_to: '2026-04-30', not_published: ['C008'],
    totals: companies.filter((company) => company.code !== 'C008').flatMap((company, index) => [
      { company_code: company.code, basis: 'LOCAL', currency: company.currency, origin: 'PO', total: `${(index + 1) * 1000}.00`, lines: index + 1 },
      { company_code: company.code, basis: 'LOCAL', currency: company.currency, origin: 'NON_PO', total: `${index * 10}.00`, lines: 1 },
      { company_code: company.code, basis: 'DOCUMENT', currency: 'USD', origin: 'PO', total: `${(index + 1) * 111}.00`, lines: 1 },
    ]),
  };
  await mockOverview(page, { companies, summary });
  await applyHomeScope(page, { all: true });

  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toContainText('All companies I can access');
  let { dialog } = await openFilters(page);
  await expect(dialog.getByText('All 8 accessible companies selected')).toBeVisible();
  await expect(dialog.getByText('Selected by ISO currency: AED 1 · BHD 2 · EUR 3 · JPY 1 · USD 1')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const finance = financeRegion(page);
  const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
  await expect(appliedScope).toContainText('All authorised companies (8)');
  await expect(appliedScope).toContainText('Company currencies · 5 currencies kept separate');
  await expect(finance.getByRole('heading', { name: 'Financials by currency' })).toBeVisible();
  const chips = finance.locator('.jo-moneytabs button');
  await expect(chips).toHaveText(['EUR 3', 'BHD 2', 'AED 1', 'JPY 1', 'USD 1']);
  await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'true');
  const cards = finance.locator('.jo-moneycard');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('3 of 3 reporting · Partial coverage');
  await expect(finance).toContainText('Invoiced 3 of 3 reporting · Partial coverage · Version 23 · Coverage 1 Apr 2026 to 30 Apr 2026');
  let bars = finance.locator('.jo-rank');
  await expect(bars.first()).toContainText('C007 · Synthetic Eta · PO');
  await expect(bars.first()).toContainText('EUR 7.00K');
  await expect(bars.first()).toHaveAttribute('title', 'Exact amount as returned: 7000.00 EUR');

  await chips.nth(1).click();
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.filter({ hasText: 'Invoiced' })).toContainText('2 of 2 reporting · Partial coverage');
  bars = finance.locator('.jo-rank');
  await expect(bars).toHaveCount(4);
  await expect(bars.nth(0)).toContainText('C004 · Synthetic Delta · PO');
  await expect(bars.nth(0)).toContainText('BHD 4.00K');
  await expect(bars.nth(1)).toContainText('C003 · Synthetic Gamma · PO');
  await expect(bars.nth(1)).toContainText('BHD 3.00K');
  await expect(bars.filter({ hasText: 'EUR' })).toHaveCount(0);
  await expect(bars.filter({ hasText: 'USD' })).toHaveCount(0);

  await chips.nth(2).click();
  await expect(chips.nth(2)).toHaveAttribute('aria-pressed', 'true');
  const table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(table.locator('caption')).toContainText('showing AED companies selected by the ISO currency chip');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  const missing = table.getByRole('row', { name: /C008/ });
  await expect(missing).toContainText('Missing');
  await expect(missing.locator('td').nth(0)).toHaveText('—');
  await expect(missing).not.toContainText('0.00');

  const details = finance.locator('details.jo-details');
  await expect(details).toHaveCount(1);
  await expect(details).not.toHaveAttribute('open', '');
  const performance = page.getByRole('region', { name: 'Company performance' });
  await expect(performance.locator('tbody tr')).toHaveCount(5);
  await expect(performance).toContainText('showing 5 of 8 companies');
  await performance.getByRole('button', { name: 'Compare all' }).click();
  const comparison = page.getByRole('region', { name: 'Compare companies' });
  await expect(comparison.locator('tbody tr')).toHaveCount(8);
  await expect(comparison).toContainText('Comparison of all 8 selected companies');
  await comparison.getByRole('button', { name: 'Back to five companies' }).click();
  await expect(page.getByRole('region', { name: 'Company performance' }).locator('tbody tr')).toHaveCount(5);

  const attention = page.getByRole('region', { name: 'Needs attention' });
  await expect(attention).toContainText('Publication gaps');
  await expect(attention).toContainText('1 companies');
  const gapsTask = attention.getByRole('button').filter({ hasText: 'Publication gaps' });
  await expect(gapsTask).toBeVisible();
  await expect(gapsTask).toContainText('1 companies');
  await expect(gapsTask).toContainText('Open publication coverage.');

  const pinned = page.getByRole('region', { name: 'Pinned reports' });
  await expect(pinned.getByRole('button', { name: /Reports/ })).toBeVisible();
  await expect(pinned.getByRole('button', { name: /^Procurement .*Open area overview$/ })).toBeVisible();
  await expect(pinned.getByRole('button', { name: /^Group finance .*Open area overview$/ })).toBeVisible();
  await expect(pinned.locator('.jo-areas .jo-area')).toHaveCount(5);
});

test('role-based scope reads only granted companies and refuses a forbidden company', async ({ page }) => {
  await page.goto('/#/home-classic');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const { dialog } = await openFilters(page);
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  await expect(dialog.getByRole('checkbox', { name: 'S001' })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'S002' })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: 'S003' })).toHaveCount(0);
  await expect(dialog.getByRole('checkbox', { name: 'S004' })).toHaveCount(0);
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();

  const finance = financeRegion(page);
  const chips = finance.locator('.jo-moneytabs button');
  await expect(chips).toHaveText(['BHD 1', 'JPY 1']);
  await expect(page.getByRole('region', { name: 'Applied scope and filters' }))
    .toContainText('Company currencies · 2 currencies kept separate');
  const table = finance.getByRole('region', { name: 'Company amounts by currency' });
  await expect(chips.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('caption')).toContainText('showing JPY companies selected by the ISO currency chip');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('Name withheld for your role');
  await expect(table).toContainText('S001 · JPY');
  await expect(table).not.toContainText('S002');
  await expect(table.locator('thead th', { hasText: 'Total' })).toHaveCount(0);
  await chips.nth(0).click();
  await expect(chips.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(table.locator('caption')).toContainText('showing BHD companies selected by the ISO currency chip');
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('Name withheld for your role');
  await expect(table).toContainText('S002 · BHD');
  await expect(table).not.toContainText('S001');
  await expect(finance).not.toContainText('S003');
  await expect(finance).not.toContainText('S004');

  const access = await page.evaluate(async () => {
    const forbidden = await globalThis.fetch("odata/v4/invoiced/summary(companies='S003')");
    const forbiddenBody = await forbidden.text();
    const allowed = await globalThis.fetch('odata/v4/invoiced/summary(companies=all)');
    return {
      forbiddenStatus: forbidden.status,
      forbiddenBody,
      allowedStatus: allowed.status,
      allowed: await allowed.json(),
    };
  });
  expect(access.forbiddenStatus).toBe(403);
  expect(access.forbiddenBody).toContain('No access to a chosen company');
  expect(access.forbiddenBody).not.toContain('totals');
  expect(access.allowedStatus).toBe(200);
  expect([...new Set(access.allowed.totals.map((row) => row.company_code))].sort()).toEqual(['S001', 'S002']);
});

test('Document currency is offered only inside supported reports and the chosen filter basis is shown', async ({ page }) => {
  await applyHomeScope(page, { codes: ['S001'] });
  let { dialog } = await openFilters(page);
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  let bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Company currency');
  ({ dialog } = await openFilters(page));
  const documentRadio = dialog.getByRole('radio', { name: 'Document currency' });
  await expect(documentRadio).toBeVisible();
  await expect(documentRadio).toBeEnabled();
  await expect(documentRadio).not.toBeChecked();
  await documentRadio.check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('dialog', { name: 'Dashboard filters' })).toHaveCount(0);
  bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Document currency');
  ({ dialog } = await openFilters(page));
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts'; });
  await expect(page.getByRole('heading', { name: 'PO counts', exact: true })).toBeVisible();
  bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value'))
    .toHaveText('Not applied — this report has no currency amounts');
  ({ dialog } = await openFilters(page));
  await expect(dialog.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
  const poGroupEur = dialog.getByRole('radio', { name: 'Group EUR' });
  await expect(poGroupEur).toBeEnabled();
  await expect(poGroupEur).not.toBeChecked();
  await expect(dialog).not.toContainText('no approved server-side conversion contract');
  await poGroupEur.check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('dialog', { name: 'Dashboard filters' })).toHaveCount(0);
  bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar.locator('.filter-segment-button').nth(2).locator('.filter-segment-value')).toHaveText('Group EUR');
  // A counts-only report keeps the Group EUR choice on and says it has no
  // amounts rather than inventing a figure, a rate or another currency.
  const poScope = page.getByRole('region', { name: 'Applied scope' });
  await expect(poScope.getByText('Counts only: no amounts or currency basis.', { exact: true })).toBeVisible();
  await expect(poScope.getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(poScope.getByText('No amounts in this report', { exact: true })).toBeVisible();
  ({ dialog } = await openFilters(page));
  await expect(dialog.getByRole('radio', { name: 'Group EUR' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
});
