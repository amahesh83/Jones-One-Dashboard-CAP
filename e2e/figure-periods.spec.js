// AUD-47: every amount on Home and Compare says the dates it covers, so figures
// published over different periods are not read as one.
import { expect, test } from '@playwright/test';

// The synthetic server publishes only Invoiced; answer for Paid over its own, longer period, as DEV does,
// and for the open balance snapshot.
async function longerPaid(page) {
  await page.route(/\/odata\/v4\/paid\/summary/, (route) => route.fulfill({
    json: { version: 1, covered_from: '2025-01', covered_to: '2026-10', not_published: [], readiness: 'ready', totals: [] },
  }));
  await page.route(/\/odata\/v4\/open-commitment\/summary/, (route) => route.fulfill({
    json: { version: 1, covered_from: null, covered_to: null, not_published: [], readiness: 'ready', totals: [] },
  }));
}

const NOTE = 'Dates run from the first to the last entry of all chosen companies together. One company can start later or end earlier.';

async function allCompanies(page) {
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

test('Home and Compare put each measure’s own dates beside its figures', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/');
  await allCompanies(page);
  const overview = page.getByRole('region', { name: 'Company overview' });
  const paid = overview.getByRole('columnheader', { name: /^Sort by Paid|^Paid/ });
  await expect(paid.locator('.cf-period')).toHaveText('Jan 2025 to Oct 2026');
  const invoiced = overview.getByRole('columnheader', { name: /Invoiced/ }).locator('.cf-period');
  await expect(invoiced).toHaveText('1 Jan 2026 to 5 Jan 2026');

  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  const table = page.getByRole('region', { name: 'Company financials' });
  await expect(table.getByRole('columnheader', { name: /^Paid/ }).locator('.jo-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(table.getByRole('columnheader', { name: /Invoiced · PO/ }).locator('.jo-period')).toHaveText('1 Jan 2026 to 5 Jan 2026');
  await expect(table.getByRole('columnheader', { name: /Open balance/ }).locator('.jo-period')).toHaveText('Snapshot, no date range');
});

test('several chosen companies are told the dates are the group’s', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/');
  await allCompanies(page);
  await expect(page.getByRole('region', { name: 'Company overview' }).getByText(NOTE)).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('region', { name: 'Financials' }).getByText(NOTE)).toBeVisible();
});

test('one chosen company is not told about a group', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  const overview = page.getByRole('region', { name: 'Company overview' });
  await expect(overview.getByRole('columnheader', { name: /Paid/ }).locator('.cf-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(page.getByText(NOTE)).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('region', { name: 'Company financials' }).getByRole('columnheader', { name: /^Paid/ }).locator('.jo-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(page.getByText(NOTE)).toHaveCount(0);
});
