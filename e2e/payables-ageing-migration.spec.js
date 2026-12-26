// The migration items group of Payables Ageing is named, not shown as its raw value. Made-up figures.
import { expect, test } from '@playwright/test';

const group = (bucket, total_text) => ({
  version: 12, company_code: 'S001', basis: 'LOCAL', currency: 'EUR', bucket,
  age_basis: 'posting_date', as_of: '2026-06-30', total_text, line_count: 1,
});

test('the migration items are named, explained and listed after 91+', async ({ page }) => {
  await page.route(/\/odata\/v4\/payables-ageing\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/Groups')) return route.fulfill({ json: { value: [group('91+', '40.00'), group('MIGRATED', '7.00')] } });
    if (path.endsWith('/Coverage')) {
      return route.fulfill({
        json: {
          value: [{
            version: 12, company_code: 'S001', basis: 'LOCAL', currency: 'EUR', age_basis: 'posting_date',
            as_of: '2026-06-30', source_rows: 2, open_rows: 2, cleared_rows: 0, eligible_rows: 2, zero_open_rows: 0,
          }],
        },
      });
    }
    return route.continue();
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/payables-ageing'; });

  const chart = page.getByRole('region', { name: 'Open amount by age bucket chart' });
  await expect(chart).toContainText('Migration items: not aged: posting date is the upload day.');
  await expect(chart.locator('.report-chart-bar > span:first-child')).toHaveText(['91+ ', 'Migration items ']);
  await expect(page.locator('body')).not.toContainText('MIGRATED');
  await expect(page.getByRole('button', { name: /^Migration items .*7\.00/ })).toBeEnabled();
});
