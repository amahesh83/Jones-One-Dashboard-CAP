// The migration note on the two Invoiced screens. Made-up figures, laid over the real answer.
import { expect, test } from '@playwright/test';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const FIGURE = { invoiced: '.invoiced-figure', 'invoiced-by-company': '.invoiced-by-company-figure' };

async function withEntries(page, entries) {
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    // One entry for each company and currency the answer has, so that whichever group a screen opens on has one.
    const rows = new Map(body.totals.filter((row) => row.basis === 'LOCAL')
      .map((row) => [`${row.company_code} ${row.currency}`, row]));
    await route.fulfill({
      response,
      json: {
        ...body,
        migration_entries: entries ? [...rows.values()].map((row) => ({
          company_code: row.company_code, basis: 'LOCAL', currency: row.currency, lines: 2, total: '12.34',
        })) : [],
      },
    });
  });
}

// Choose all companies first, then open the report.
async function open(page, route) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  const answered = page.waitForResponse((response) => response.url().includes('/invoiced/summary'));
  await page.evaluate((value) => { globalThis.location.hash = value; }, `#/report/${route}`);
  await answered;
}

for (const [route, name] of [['invoiced', 'Invoiced'], ['invoiced-by-company', 'Invoiced by company']]) {
  test(`${name} says how much was moved over from the old system, and only when there is some`, async ({ page }) => {
    await withEntries(page, true);
    await open(page, route);
    const note = page.locator('.migration-note');
    await expect(note.first()).toContainText('Includes entries moved over from the old system');
    await expect(note.first()).toContainText('12.34 (2 lines)');
    await expect(note).toHaveCount(1);
  });

  test(`${name} has no note without such entries`, async ({ page }) => {
    await withEntries(page, false);
    await open(page, route);
    // Wait for the figures, so that a note would be there if there were one.
    await expect(page.getByRole('status').filter({ hasText: /Loading/ })).toHaveCount(0);
    await expect(page.locator(FIGURE[route])).toBeVisible();
    await expect(page.locator('.migration-note')).toHaveCount(0);
  });
}
