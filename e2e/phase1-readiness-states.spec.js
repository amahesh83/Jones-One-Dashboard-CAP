// Phase 1 readiness-state regressions for the area dashboards and Invoiced.
// All fixtures are synthetic mocked responses; no SAP, real data or real counts.
import { expect, test } from '@playwright/test';

const IE01 = { code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR', local_currency: 'EUR' };
const S001 = { code: 'S001', name: 'Synthetic Company One', currency: 'EUR', local_currency: 'EUR' };

const invoicedSummary = {
  readiness: 'ready', version: 7, covered_from: '2025-01-01', covered_to: '2025-12-31',
  not_published: [],
  totals: [
    { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
    { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '50.00', lines: 1 },
  ],
};

const poVendors = {
  value: [{
    version: 7, company_code: 'IE01', vendor_code: 'V001', currency: 'EUR', po_count: 4,
    date_from: '2025-01-01', date_to: '2025-12-31', loaded_at: '2026-01-01',
  }],
};

async function mockCompanies(page, companies) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: companies },
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: ['DASH_Viewer'] },
  }));
}

async function chooseScope(page, { code, from, to }) {
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  if (!(await dialog.isVisible())) {
    await page.locator('.scope-summary').click();
  }
  await expect(dialog).toBeVisible();
  const box = dialog.getByRole('checkbox', { name: new RegExp(code) });
  await expect(box).toBeVisible();
  if (!(await box.isChecked())) await box.check();
  if (from !== undefined) await page.getByLabel('Posted from').fill(from);
  if (to !== undefined) await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(dialog).toHaveCount(0);
}

test('Suppliers area shows the approved supplier-class limit state instead of raw TooManyRows text', async ({ page }) => {
  const summaryUrls = [];
  await mockCompanies(page, [IE01]);
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    summaryUrls.push(route.request().url());
    await route.fulfill({ json: invoicedSummary });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    status: 422,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } }),
  }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors\?/, (route) => route.fulfill({ json: poVendors }));

  await page.goto('/#/area/suppliers');
  await expect(page.getByRole('heading', { level: 1, name: 'Suppliers' })).toBeVisible();
  await chooseScope(page, { code: 'IE01', from: '2025-01-01', to: '2025-12-31' });

  const headline = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  const chart = page.getByRole('region', { name: 'Spend by supplier class', exact: true });
  for (const panel of [headline, chart]) {
    await expect(panel.getByText('— Supplier-class limit reached.')).toBeVisible();
    await expect(panel).toContainText("The supplier-class breakdown exceeds the server's 100,000-row limit for these dates. Invoiced totals are unchanged. Open Spend by supplier class to narrow the supplier-class dates; the dashboard scope is not changed.");
    await expect(panel).not.toContainText('Narrow the filter: more than');
    await expect(panel).not.toContainText('Unknown error');
  }

  const coverage = page.getByRole('region', { name: 'Suppliers coverage' });
  const spendRow = coverage.locator('.area-coverage-row').filter({ hasText: 'Supplier spend' });
  await expect(spendRow.locator('.area-badge')).toHaveText('Limit reached');
  await expect(spendRow).toContainText('Supplier-class breakdown exceeds the 100,000-row source limit; open Spend by supplier class to narrow dates.');

  // The Invoiced summary read still ran and the report links/PO count panel stay available.
  expect(summaryUrls[0]).toContain("companies='IE01'");
  expect(summaryUrls[0]).toContain('date_from=2025-01-01');
  expect(summaryUrls[0]).toContain('date_to=2025-12-31');
  await expect(headline.getByRole('button', { name: /Open report — the Spend by supplier class report/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count by supplier (first returned rows)' })
    .getByRole('button', { name: 'IE01 · V001: 4 EUR. Open the Suppliers by PO count report.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Suppliers reports' })
    .getByRole('button', { name: 'Open Spend by supplier class report' })).toBeVisible();
});

test('area panel shows safe failure copy for an HTML 200 response', async ({ page }) => {
  await mockCompanies(page, [IE01]);
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><html><body>Synthetic gateway page</body></html>',
  }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 7, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors\?/, (route) => route.fulfill({ json: poVendors }));

  await page.goto('/#/area/suppliers');
  await expect(page.getByRole('heading', { level: 1, name: 'Suppliers' })).toBeVisible();
  await chooseScope(page, { code: 'IE01', from: '2025-01-01', to: '2025-12-31' });

  const headline = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  const alert = headline.getByRole('alert');
  await expect(alert).toContainText('Invoiced by supplier class could not be loaded: the service returned an unexpected response instead of JSON');
  await expect(alert).toContainText('No values are shown from an unreadable response.');
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(alert).not.toContainText('Unexpected token');
  await expect(alert).not.toContainText('doctype');
  await expect(alert).not.toContainText('<html');
  const rendered = (await alert.innerText()).replace(/\s+/g, ' ');
  expect(rendered).toContain('unreadable response. Retry');
});

test('Invoiced no-data selection shows a settled line count instead of endless loading', async ({ page }) => {
  const linesUrls = [];
  await mockCompanies(page, [S001]);
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    json: {
      readiness: 'no-data', version: 12, covered_from: '2026-01-01', covered_to: '2026-03-31',
      not_published: [], totals: [],
    },
  }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 12, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    linesUrls.push(route.request().url());
    return route.fulfill({ json: { '@odata.count': 0, value: [] } });
  });

  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await chooseScope(page, { code: 'S001' });

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(page.locator('.report-frame-result-count')).toHaveText('No invoice lines in this selection.');
  await expect(card).not.toContainText('Invoice line count loading…');
  await expect(page.getByRole('region', { name: 'Invoiced by company' })
    .getByText('No invoiced totals in this selection. Clear the basis filter or change the scope.')).toBeVisible();
  await expect(card).toContainText('No invoiced totals for this basis in the current selection.');
  expect(linesUrls).toEqual([]);
});

test('Invoiced shows the shared unpublished wording on 424 without old loading copy', async ({ page }) => {
  await mockCompanies(page, [S001]);
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
  }));

  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await chooseScope(page, { code: 'S001' });

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
  await expect(card).toContainText('Choose a different company scope or posting dates, then choose Show again.');
  await expect(card).not.toContainText('Not loaded yet');
  await expect(card).not.toContainText('No published data is available');
  await expect(card.getByRole('table')).toHaveCount(0);
});
