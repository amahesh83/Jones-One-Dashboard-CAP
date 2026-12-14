// Smoke test: choose companies, see the card, its explanation and the rows, and export them.
import { expect, test } from '@playwright/test';

test('card, explanation, rows and export', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Invoiced', exact: true }).click();

  // Nothing is chosen until the user chooses.
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();

  const card = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(card.getByRole('cell', { name: 'BHD' }).first()).toBeVisible();
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version 1,/)).toBeVisible();

  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row')).toHaveCount(6); // the heading and five lines

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v1.csv');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
