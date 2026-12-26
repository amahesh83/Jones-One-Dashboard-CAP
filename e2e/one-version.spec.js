// A publish while a view is open: the old view cannot export the new data, and Refresh brings it up to date.
import { expect, test } from '@playwright/test';

async function openScope(page) {
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  await expect(page.getByRole('dialog', { name: 'Dashboard filters' })).toBeVisible();
}

test('a newer version asks for a refresh, and Refresh shows it', async ({ page, request }) => {
  await page.goto('/');
  await openScope(page);
  await page.getByRole('radio', { name: 'All companies' }).check();
  await page.getByRole('button', { name: 'Apply filters' }).click();
  // Show stays on Home (auto-nav excludes the home route); the version note
  // lives on the Invoiced report page, so navigate there by hash as the
  // other report specs do.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  const card = page.getByRole('region', { name: 'Invoiced' });
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version \d+,/)).toBeVisible();
  const shown = Number((await card.getByText(/Data version \d+,/).textContent()).match(/Data version (\d+)/)[1]);

  // The publish helper e2e/server.js starts: 4322 by default, 100 above a custom port.
  const port = Number(process.env.JOD_E2E_PORT || 4321);
  await request.post(`http://localhost:${process.env.JOD_E2E_HELPER_PORT || (port === 4321 ? 4322 : port + 100)}/`);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect(exportDialog).toHaveCount(0);
  // The shared state panel reports a stale view as a status, with its own Refresh.
  const stale = page.getByRole('status').filter({ hasText: 'The data has changed since this view was loaded' });
  await expect(stale).toBeVisible();
  await page.getByRole('region', { name: 'Invoiced' }).getByRole('button', { name: 'Refresh', exact: true }).first().click();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('region', { name: 'Invoiced' }).getByText('How is this calculated?').click();
  await expect(page.getByText(`Data version ${shown + 1},`)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('The data has changed since this view was loaded')).toHaveCount(0);
});