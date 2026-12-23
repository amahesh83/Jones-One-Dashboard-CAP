// AUD-04 on the area pages: when the page of periods read for the area does not
// hold a company completely, its whole history is read and drawn; a company that
// is not published is named. Synthetic rows and answers only.
import { expect, test } from '@playwright/test';

const row = (company_code, year, period) => ({
  version: 7, company_code, fiscal_year: String(year), fiscal_period: period,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1,
});
// S001 fills the first page of 200 by itself, so S002 is not on it at all.
const ROWS = Array.from({ length: 250 }, (_, index) => row('S001', 2000 + Math.floor(index / 12), (index % 12) + 1));
// Two fiscal years: the chart draws one of them, the first returned.
const history = ['2025', '2026'].flatMap((fiscal_year) => [1, 2, 3].map((period) => ({
  fiscal_year, fiscal_period: period, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '25.00', lines: 2,
})));

async function open(page, hash, trend) {
  const asked = [];
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => route.fulfill({ json: { value: ROWS.slice(0, 200) } }));
  await page.route(/\/odata\/v4\/fiscal-periods\/trend\(/, (route) => {
    const url = decodeURIComponent(route.request().url());
    asked.push(url);
    const [, company] = /companies='([^']+)'/.exec(url);
    return trend(route, company);
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
  return asked;
}

const answer = (route) => route.fulfill({ json: { version: 7, not_published: [], no_activity: [], rows: history } });

test('the PO trend reads a company the first page does not hold', async ({ page }) => {
  const asked = await open(page, '#/area/payables', answer);
  const trend = page.getByRole('region', { name: 'PO invoice trend', exact: true });
  await trend.getByRole('combobox', { name: 'Invoice trend company' }).selectOption('S002');
  await expect(trend.getByRole('group', { name: 'PO invoice trend periods' })).toContainText('2025 / 03');
  await expect(trend.getByRole('group', { name: 'PO invoice trend periods' })).not.toContainText('2026 /');
  await expect(trend).not.toContainText('Trend not shown');
  await expect(trend).toContainText('Read from the complete history of the charted company; one fiscal year on one basis is charted');
  await expect(trend).toContainText('Only the first returned basis, currency and fiscal-year group');
  await expect(trend).not.toContainText('First 200 returned rows only');
  const button = await trend.getByRole('button', { name: 'View invoice rows' }).boundingBox();
  expect(button.height).toBeLessThan(50);
  expect(asked.at(-1)).toContain("trend(companies='S002',expected_version=7)");
});

test('a company that is not published is named, with no chart', async ({ page }) => {
  await open(page, '#/area/payables', (route) => route.fulfill({
    status: 424, json: { error: { code: 'SourceNotPublished', message: 'Synthetic' } },
  }));
  const trend = page.getByRole('region', { name: 'PO invoice trend', exact: true });
  await trend.getByRole('combobox', { name: 'Invoice trend company' }).selectOption('S002');
  await expect(trend).toContainText('Monthly figures are not published for S002.');
  await expect(trend.locator('svg.area-trend-svg')).toHaveCount(0);
});

test('Group finance draws the complete history of a company the page cut short', async ({ page }) => {
  await open(page, '#/area/group-finance', answer);
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'EUR' }).click();
  const fiscal = page.getByRole('region', { name: 'Fiscal Trend by fiscal period' });
  await expect(fiscal.getByRole('button', { name: /^2025 \/ 03:/ })).toBeVisible();
  await expect(fiscal).not.toContainText('Trend not shown');
});
