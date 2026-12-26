// AUD-08 on Home: the figures say what dates they are from, only for the version
// on screen. The dating answer is synthetic and mocked.
import { expect, test } from '@playwright/test';

async function openHome(page, other) {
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
  await page.goto('/#/home-classic');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  return page.locator('.data-dates');
}

test('Home says the dates of the figures it shows', async ({ page }) => {
  const dates = await openHome(page);
  await expect(dates.locator('summary')).toHaveText('Data dates: Invoiced, posting date 5 Jan 2026 to 1 Dec 2026, published 20 Dec 2026');
  await dates.locator('summary').click();
  await expect(dates.locator('li')).toContainText('loaded 19 Dec 2026; source synthetic practice data');
});

test('Home gives no dates for another version than the one it shows', async ({ page }) => {
  const dates = await openHome(page, 999);
  await expect(dates).toHaveText('Data dates are not available.');
});
