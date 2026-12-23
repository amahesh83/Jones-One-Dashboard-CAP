// AUD-16: one company gets its open commitment as the main answer, not a dash.
// Groups and summary are synthetic and mocked.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const group = (company_code, basis, currency, open_commitment) => ({
  version: 3, company_code, category: 'PO', basis, currency, open_commitment, line_count: 2,
});

async function open(page, companies, totals) {
  await page.route(/\/odata\/v4\/open-commitment\/Groups\?/, (route) => route.fulfill({ json: { value: totals.map((row) =>
    group(row.company_code, row.basis, row.currency, row.total)) } }));
  await page.route(/\/odata\/v4\/open-commitment\/summary\(/, (route) => route.fulfill({ json: {
    readiness: 'ready', version: 3, not_published: [], totals } }));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/open-commitment'; });
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  for (const code of companies) await page.getByRole('checkbox', { name: code, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  return page.locator('.report-frame-headline');
}

const total = (company_code, basis, currency, amount) => ({ company_code, basis, currency, total: amount, lines: 2 });

test('one company shows its local-currency open commitment', async ({ page }) => {
  const headline = await open(page, ['S001'], [
    total('S001', 'DOCUMENT', 'DKK', '900.00'), total('S001', 'DOCUMENT', 'EUR', '30.00'), total('S001', 'LOCAL', 'EUR', '150.00'),
  ]);
  await expect(headline.locator('.big')).toHaveText(['EUR 150.00']);
  await expect(headline).toContainText('S001 · local currency');
});

test('several companies are never added into one headline', async ({ page }) => {
  const headline = await open(page, ['S001', 'S002'], [
    total('S001', 'LOCAL', 'EUR', '150.00'), total('S002', 'LOCAL', 'EUR', '70.00'),
  ]);
  await expect(page.locator('.open-commitment-version')).toHaveText('Data version 3');
  await expect(headline.locator('.big')).toHaveText(['—']);
});
