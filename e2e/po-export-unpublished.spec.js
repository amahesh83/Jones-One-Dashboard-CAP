// AUD-40: when an export finds the publication gone, the rows are removed, so
// the card must not say they remain or offer a plain retry.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

test('an export of a withdrawn publication says the values are withheld', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/Companies/, (route) => route.fulfill({
    json: { value: [{ version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 3, po_lines: 8 }] },
  }));
  await page.route(/\/odata\/v4\/po-counts\/exportCompanies/, (route) => route.fulfill({
    status: 424, contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
  }));
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog.locator('.filter-dialog-form')).toHaveCount(1);
  await dialog.getByRole('checkbox', { name: 'S001' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-overview'; });
  const overview = page.getByRole('region', { name: 'PO count coverage', exact: true });
  await expect(overview.getByRole('table')).toBeVisible();

  await page.getByRole('tab', { name: 'Exports' }).click();
  const card = page.getByRole('region', { name: 'PO count coverage exports', exact: true });
  await card.getByRole('button', { name: 'Export PO count coverage CSV' }).click();

  const alert = card.getByRole('alert');
  await expect(alert).toContainText('The publication is no longer available. Previous values and exports are withheld.');
  await expect(alert).not.toContainText('Current rows remain displayed');
  await expect(card.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Retry report' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(overview.getByRole('alert')).toContainText('Previous values and exports are withheld');
  await expect(overview.getByRole('table')).toHaveCount(0);
});
