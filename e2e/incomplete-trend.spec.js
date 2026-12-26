import { expect, test } from '@playwright/test';

// AUD-04: a trend drawn from one page of fiscal periods is the wrong shape, so no
// screen draws it. Synthetic rows only; every other service is the test server's.
const row = (company, year, period) => ({
  version: 7, company_code: company, fiscal_year: String(year), fiscal_period: period,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1,
});
// S001 fits on the first page of 200. S002 does not.
const ROWS = [
  ...[1, 2, 3].map((period) => row('S001', 2026, period)),
  ...Array.from({ length: 250 }, (_, index) => row('S002', 2000 + Math.floor(index / 12), (index % 12) + 1)),
];

async function fiscalPages(page) {
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    const top = Number(url.searchParams.get('$top') ?? 200);
    await route.fulfill({ json: { value: ROWS.slice(skip, skip + top) } });
  });
}

test('Home draws no trend until every page of fiscal periods is loaded', async ({ page }) => {
  await fiscalPages(page);
  await page.goto('/#/home-classic');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();

  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend).toContainText('Trend not shown');
  await expect(trend.locator('[data-cf-point]')).toHaveCount(0);
  const activity = page.getByRole('region', { name: 'Business activity' });
  await expect(activity).toContainText('Trend not shown');
  await expect(activity.locator('svg')).toHaveCount(0);

  await activity.getByRole('button', { name: 'Load more periods' }).click();
  await expect(activity).not.toContainText('Trend not shown');
  await expect(trend).not.toContainText('Trend not shown');
  await expect(trend.locator('[data-cf-point]').first()).toBeVisible();
});

async function chooseBoth(page) {
  const checkbox = page.getByRole('checkbox', { name: 'S001' });
  if (!await checkbox.isVisible() && !await page.getByText('Loading company codes…').isVisible()) {
    await page.locator('.scope-summary').click();
  }
  await checkbox.check();
  await page.getByRole('checkbox', { name: 'S002' }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

test('Area pages chart only a company whose periods are all loaded', async ({ page }) => {
  await fiscalPages(page);
  await page.goto('/#/area/payables');
  await chooseBoth(page);
  const trend = page.getByRole('region', { name: 'PO invoice trend', exact: true });
  await expect(trend.getByRole('group', { name: 'PO invoice trend periods' })).toBeVisible();
  await trend.getByRole('combobox', { name: 'Invoice trend company' }).selectOption('S002');
  await expect(trend).toContainText('Trend not shown');
  await expect(trend.locator('svg.area-trend-svg')).toHaveCount(0);

  // Group finance charts the first company of the currency, which is complete here.
  await page.goto('/#/area/group-finance');
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR' }).click();
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByRole('button', { name: /^2026 \/ 01:/ })).toBeVisible();
});

test('Fiscal Trend charts complete companies and says which trend is missing', async ({ page }) => {
  await fiscalPages(page);
  await page.goto('/#/report/fiscal-trend');
  await chooseBoth(page);
  const series = page.getByRole('region', { name: 'Fiscal period series' });
  await expect(series).toContainText('Trend not shown for every company');
  await expect(series.locator('article.fiscal-trend-series')).toHaveCount(1);
  await expect(series.locator('article.fiscal-trend-series')).toContainText('S001');
});
