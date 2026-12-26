// Reports without amounts in group currency EUR: the EUR choice stays on and the report says
// 'No amounts in this report'. All data is synthetic and shaped as the services return it.
import { expect, test } from '@playwright/test';

const COMPANY_ROWS = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 23, po_lines: 145 },
];
const VENDOR_ROWS = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'EUR', po_count: 4 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'USD', po_count: 2 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V200', currency: 'EUR', po_count: 12 },
];
const TIMING_COVERAGE = [
  { version: 11, company_code: 'S001', loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 8, pair_rows: 5, ambiguous_invoices: 3 },
];
const TIMING_GROUPS = [
  {
    version: 11, company_code: 'S001', metric_revision: 'invoice-timing-v1',
    definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.',
    status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '12.0',
    exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1,
  },
];

async function mockNoAmountServices(page) {
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/Companies') || path.endsWith('/Vendors')) {
      let rows = path.endsWith('/Companies') ? COMPANY_ROWS : VENDOR_ROWS;
      const filter = url.searchParams.get('$filter');
      const company = filter && /company_code eq '([^']*)'/.exec(filter);
      if (company) rows = rows.filter((row) => row.company_code === company[1]);
      const body = { value: rows };
      if (url.searchParams.get('$count') === 'true') body['@odata.count'] = rows.length;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    await route.continue();
  });
  await page.route(/\/odata\/v4\/invoice-timing\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/Coverage') || path.endsWith('/Groups')) {
      const rows = path.endsWith('/Coverage') ? TIMING_COVERAGE : TIMING_GROUPS;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
      return;
    }
    await route.continue();
  });
}

async function applyScope(page) {
  await page.locator('.scope-summary').click();
  const popover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(popover).toBeVisible();
  await popover.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await popover.getByRole('button', { name: 'Show' }).click();
}

const currencyButton = (panel, name) => panel.getByRole('group', { name: 'Currency', exact: true })
  .getByRole('button', { name, exact: true });

async function expectNoAmountsReport(page, regionName, countText) {
  const panel = page.getByRole('region', { name: regionName });
  await expect(panel).toBeVisible();
  await expect(currencyButton(panel, 'Group EUR')).toHaveAttribute('aria-pressed', 'true');
  await expect(currencyButton(panel, 'Group EUR')).toBeEnabled();
  await expect(panel.getByText('No amounts in this report', { exact: true })).toBeVisible();
  await expect(panel).toContainText(countText);
  const text = await panel.innerText();
  expect(text).not.toMatch(/Group EUR unavailable|Group EUR is not on this page yet|no approved server-side conversion contract/i);
  expect(text).not.toMatch(/rate type|rate date|no EUR rate/i);
  expect(text).not.toMatch(/\bEUR\s?-?\d[\d,]*\.\d{2}\b/);
  expect(text).not.toContain('0.00');
  return panel;
}

test('reports without amounts keep Group EUR on, say no amounts, and leave counts unchanged', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockNoAmountServices(page);

  await page.goto('/#/report/po-counts');
  await expect(page.getByRole('heading', { level: 1, name: 'PO counts' })).toBeVisible();
  await applyScope(page);
  let panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel).toBeVisible();
  await expect(currencyButton(panel, 'Company currency')).toHaveAttribute('aria-pressed', 'true');
  await expect(currencyButton(panel, 'Group EUR')).toBeEnabled();
  await currencyButton(panel, 'Group EUR').click();
  await expect(page).toHaveURL(/#\/report\/po-counts\?currency=EUR$/);
  await expect(page.getByRole('region', { name: 'Report filters' })).toContainText('Group EUR');
  panel = await expectNoAmountsReport(page, 'Purchase order counts', '145');
  await expect(panel).toContainText('23');

  // The choice stays on from page to page for every report without amounts.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoice-timing'; });
  await expect(page).toHaveURL(/#\/report\/invoice-timing\?currency=EUR$/);
  panel = await expectNoAmountsReport(page, 'Invoice Timing report', '8');
  await expect(panel).toContainText('Source invoices');

  await page.evaluate(() => { globalThis.location.hash = '#/report/supplier-po-counts'; });
  await expect(page).toHaveURL(/#\/report\/supplier-po-counts\?currency=EUR$/);
  panel = await expectNoAmountsReport(page, 'Suppliers by PO count', 'V100');
  await expect(panel).toContainText('12');

  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts'; });
  await expect(page).toHaveURL(/#\/report\/po-counts\?currency=EUR$/);
  panel = await expectNoAmountsReport(page, 'Purchase order counts', '23');

  // Choosing Company currency turns the choice off everywhere again.
  await currencyButton(panel, 'Company currency').click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(panel.getByText('No amounts in this report', { exact: true })).toHaveCount(0);
  await expect(currencyButton(panel, 'Company currency')).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoice-timing'; });
  await expect(page).not.toHaveURL(/currency=EUR/);
  const timingPanel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(currencyButton(timingPanel, 'Company currency')).toHaveAttribute('aria-pressed', 'true');
  await expect(timingPanel.getByText('No amounts in this report', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});
