// Company First report contract for the two Down Payment Chains screens:
// direct slice links + reload, typed exact values and distinct states,
// responsive 320/1440 with no overflow, and keyboard use. Synthetic mocks only.
import { expect, test } from '@playwright/test';

const VERSION = 21;
const coverage = [{ version: VERSION, company_code: 'S001', period_from: '2025-01-01', period_through: '2025-12-31', running_from: '2025-01-01', running_through: '2025-12-31', chain_rows: 2, document_rows: 3, segment_rows: 4 }];
const group = (currency, amount) => ({
  version: VERSION, company_code: 'S001', currency,
  certified_period: amount, certified_running_total: amount, awaiting_release: '-1.250000', released: '0.000000',
  payable: '2.000000', retention_held: '0.000000', paid: '0.500000', still_to_pay: '1.500000',
  reconciliation_verdict: 'matched', awaiting_ledger: '-1.250000', awaiting_control: null, awaiting_difference: null,
  awaiting_verdict: 'not_available', retention_ledger: '0.000000', retention_control: '0.000000',
  retention_difference: '0.000000', retention_verdict: 'matched', contributing_row_keys: '["D1"]',
});
const chain = (currency, chainId, amount) => ({
  version: VERSION, company_code: 'S001', currency, chain_id: chainId, purchase_order: '0004500001', purchase_order_item: '10',
  vendor_code: '000100', flags: '["retention"]', certified_period: amount, certified_running_total: amount,
  awaiting_release: '-1.250000', released: '0.000000', payable: '2.000000', retention_held: '0.000000',
  paid: '0.500000', still_to_pay: '1.500000', contributing_row_keys: '["D1"]',
});

async function mockDpc(page) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [{ code: 'S001', name: null }, { code: 'S002', name: null }] }),
  }));
  await page.route(/\/odata\/v4\/down-payment-chains\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/Coverage')) return route.fulfill({ json: { value: coverage } });
    if (path.endsWith('/Groups')) {
      const rows = [group('EUR', '100.000000'), group('USD', '0.000000')];
      const filter = url.searchParams.get('$filter') ?? '';
      const filtered = filter.includes("currency eq 'EUR'") ? rows.filter((row) => row.currency === 'EUR') : rows;
      return route.fulfill({ json: { value: filtered } });
    }
    if (path.endsWith('/Chains')) {
      const rows = [chain('EUR', 'C100', '100.000000'), chain('USD', 'C200', '0.000000')];
      const filter = url.searchParams.get('$filter') ?? '';
      const filtered = filter.includes("currency eq 'EUR'") ? rows.filter((row) => row.currency === 'EUR') : rows;
      return route.fulfill({ json: { value: filtered } });
    }
    if (path.includes('/export')) return route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' });
    return route.continue();
  });
}

async function applyScope(page) {
  await page.locator('.scope-summary').click();
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(dialog).toHaveCount(0);
}

const pageOverflow = (page) => page.evaluate(() => Math.max(
  globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
  globalThis.document.body.scrollWidth - globalThis.document.body.clientWidth,
));

test('DPC summary direct slice link survives reload, uses the shared exact renderer and keeps states distinct', async ({ page }) => {
  await mockDpc(page);
  await page.goto('/#/report/down-payment-summary/rows?slice=company%3DS001%3Bcurrency%3DEUR');
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · EUR');
  const amounts = panel.getByRole('region', { name: 'Down Payment Chains amounts table' });
  await expect(amounts.getByRole('row', { name: /^S001 EUR .*Certified this period: EUR 100\.00;.*exact source 100\.000000/ })).toBeVisible();
  await expect(amounts.getByRole('row', { name: /^S001 USD/ })).toHaveCount(0);
  await expect(panel.getByText('FY2025 activity: 1 January to 31 December 2025. This is activity in that window, not a balance at 31 December 2025 and not a forecast.')).toBeVisible();
  await expect(panel.getByText('Certified running total', { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · EUR');
  await expect(amounts.getByRole('row', { name: /^S001 EUR/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(amounts.getByRole('row', { name: /^S001 USD .*Certified this period: USD 0\.00;.*status Published zero/ })).toBeVisible();
});

test('DPC chain list shows one row per chain at the approved grain with typed values and keeps the funnel state', async ({ page }) => {
  await mockDpc(page);
  await page.goto('/#/report/dpc-chain-list');
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  const table = panel.getByRole('region', { name: 'Down Payment Chain List table' });
  await expect(table.getByRole('row', { name: /^S001 EUR C100 0004500001 10 000100 .*Certified this period: EUR 100\.00;.*exact source 100\.000000/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 USD C200 .*Certified this period: USD 0\.00;.*status Published zero;.*exact source 0\.000000/ })).toBeVisible();
  await expect(table.locator('tbody tr')).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await table.focus();
  await table.press('ArrowRight');
  expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test('DPC reports fit 320 and 1440 with no page overflow, one h1 and a keyboard-operable chart', async ({ page }) => {
  await mockDpc(page);
  await page.goto('/#/report/down-payment-summary');
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `overflow at ${width}` }).toBeLessThanOrEqual(1);
    await expect(panel).toBeVisible();
  }
  const bar = panel.getByRole('button', { name: /^S001 · EUR 100\.00, Certified this period\./ });
  await bar.focus();
  await expect(bar).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · EUR');
});

test('DPC unpublished state is honest, offers no values or exports and has no refused result', async ({ page }) => {
  await mockDpc(page);
  await page.route(/\/odata\/v4\/down-payment-chains\/Coverage/, (route) => route.fulfill({
    status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not loaded yet' } },
  }));
  await page.goto('/#/report/down-payment-summary');
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  // AUD-72: the sentence under the heading does not repeat the heading.
  await expect(panel.getByText(/Not published for this selection\. Missing/)).toHaveCount(0);
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Missing publication is not an empty result and does not mean zero\./)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText(/EUR 0\.00/)).toHaveCount(0);
});
