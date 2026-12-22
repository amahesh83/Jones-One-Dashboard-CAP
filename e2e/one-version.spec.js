// A publish while a view is open: the old view cannot export the new data, and Refresh brings it up to date.
import { expect, test } from '@playwright/test';

// Home uses the inline Report filters bar; the top-bar scope summary is hidden there.
const appPort = Number(process.env.JOD_E2E_PORT || 4321);
const helperPort = Number(process.env.JOD_E2E_HELPER_PORT || (appPort === 4321 ? 4322 : appPort + 100));

async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
}

test('a newer version asks for a refresh, and Refresh shows it', async ({ page, request }) => {
  await page.goto('/');
  await openScope(page);
  // Apply filters stays on Home (auto-nav excludes the home route); the version
  // note lives on the Invoiced report page, so navigate there by hash as the
  // other report specs do.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  const card = page.getByRole('region', { name: 'Invoiced' });
  await card.getByText('How is this calculated?').click();
  await expect(card.getByText(/Data version \d+,/)).toBeVisible();
  const shown = Number((await card.getByText(/Data version \d+,/).textContent()).match(/Data version (\d+)/)[1]);

  await request.post(`http://localhost:${helperPort}/`);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect(exportDialog).toHaveCount(0);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('The data has changed since this view was loaded');
  await alert.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('region', { name: 'Invoiced' }).getByText('How is this calculated?').click();
  await expect(page.getByText(`Data version ${shown + 1},`)).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});