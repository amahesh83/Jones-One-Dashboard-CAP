// AUD-07: figures loaded from a real extract are not labelled Synthetic.
// The measure list is mocked; every other response is the synthetic test server.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const MEASURES = ['allocation', 'commitment-ageing', 'committed', 'down-payment-chains', 'fiscal-periods', 'invoiced',
  'lifecycle', 'open-commitment', 'paid', 'payables-ageing', 'incomplete-origin', 'people', 'po-counts', 'received', 'invoice-timing'];

const publishedFrom = (page, source) => page.route(/\/odata\/v4\/information\/measures\(\)/, (route) => route.fulfill({
  json: { value: MEASURES.map((measure) => ({ measure, sheet: measure, source, live_version: 1 })) },
}));

async function openReport(page, report) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/report/${report}`);
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

for (const [source, label] of [['qas-extract', 'Not reconciled or certified to SAP'],
  ['synthetic', 'Synthetic calculation · not reconciled or certified to SAP']]) {
  test(`Open Commitment labels a ${source} publication truthfully`, async ({ page }) => {
    await publishedFrom(page, source);
    await openReport(page, 'open-commitment');
    await expect(page.locator('.open-commitment-synthetic')).toHaveText(label);
  });
}

test('the report library does not call a real publication synthetic', async ({ page }) => {
  await publishedFrom(page, 'qas-extract');
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const card = page.getByRole('region', { name: 'Reports library' }).getByRole('button', { name: /^Payables Ageing(?=$|\s)/ });
  await expect(card).toContainText('Open supplier invoice items aged by posting date');
  await expect(card).not.toContainText(/synthetic/i);
});
