// AUD-08 on the area pages and Compare: the figures say what dates they are from,
// only for the version on screen. The dating answer is synthetic and mocked.
import { expect, test } from '@playwright/test';

async function open(page, hash, other) {
  let onScreen;
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    const response = await route.fetch();
    onScreen = (await response.json()).version;
    await route.fulfill({ response });
  });
  await page.route(/\/odata\/v4\/information\/dating\(/, (route) => route.fulfill({ json: { mixed_loads: false, measures: [{
    measure: 'invoiced', version: other ?? onScreen, date_basis: 'posting date', effective_date: null,
    covered_from: '2026-01-05', covered_to: '2026-12-01', published_at: '2026-12-20T09:00:00.000Z',
    loaded_at: '2026-12-19T08:00:00.000Z', source: 'synthetic',
  }] } }));
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  // Home dates the same measures: leave it only once it is gone.
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
  return page.locator('.data-dates');
}

const LINE = 'Data dates: Invoiced, posting date 5 Jan 2026 to 1 Dec 2026, published 20 Dec 2026';

for (const [name, hash, heading] of [
  ['Finance & Payables', '#/area/payables', 'Finance & Payables'],
  ['Group finance', '#/area/group-finance', 'Group Finance'],
  ['Compare companies', '#/compare', 'Compare companies'],
]) {
  test(`${name} says the dates of the figures it shows`, async ({ page }) => {
    const dates = await open(page, hash);
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(heading, 'i') })).toBeVisible();
    await expect(dates.locator('summary')).toHaveText(LINE);
  });

  test(`${name} gives no dates for another version than the one it shows`, async ({ page }) => {
    const dates = await open(page, hash, 999);
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(heading, 'i') })).toBeVisible();
    await expect(dates).toHaveText('Data dates are not available.');
  });
}
