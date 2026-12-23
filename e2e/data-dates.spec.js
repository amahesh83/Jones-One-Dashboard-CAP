// AUD-08: a report says what dates its figures, and says so when the measures on
// it are not from one load. The dating answer is synthetic and mocked.
import { expect, test } from '@playwright/test';

const row = (measure, loaded_at, extra = {}) => ({
  measure, version: 3, date_basis: 'order date', effective_date: null,
  covered_from: '2026-01-05', covered_to: '2026-12-01',
  published_at: '2026-12-20T09:00:00.000Z', loaded_at, source: 'synthetic', ...extra,
});

async function open(page, report, measures) {
  const asked = [];
  await page.route(/\/odata\/v4\/information\/dating\(/, (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return measures ? route.fulfill({ json: { mixed_loads: false, measures } }) : route.fulfill({ status: 500, body: '' });
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((id) => { globalThis.location.hash = `#/report/${id}`; }, report);
  return { asked, dates: page.locator('.data-dates') };
}

test('a report shows the date basis, coverage, publication, load and source of its own measure', async ({ page }) => {
  const { asked, dates } = await open(page, 'committed', [
    row('committed', '2026-12-19T08:00:00.000Z'), row('paid', '2026-12-18T08:00:00.000Z'),
  ]);

  await expect(dates.locator('summary')).toHaveText('Data dates: order date 2026-01-05 to 2026-12-01, published 2026-12-20');
  await dates.locator('summary').click();
  await expect(dates.locator('li')).toHaveCount(1);
  await expect(dates.locator('li')).toContainText('loaded 2026-12-19; source synthetic practice data');
  expect(asked.at(-1)).toContain("dating(companies='all')");
});

test('a report on several loads says so, and invents no date where none is stored', async ({ page }) => {
  const { dates } = await open(page, 'po-overview', [
    row('po-counts', '2026-12-19T08:00:00.000Z'),
    row('open-commitment', '2026-12-18T08:00:00.000Z', {
      date_basis: 'no date is stored with this measure', covered_from: null, covered_to: null, source: 'qas-extract',
    }),
    row('commitment-ageing', '2026-12-19T08:00:00.000Z', {
      date_basis: 'as-of date', effective_date: '2026-12-10', covered_from: null, covered_to: null,
    }),
  ]);

  await expect(dates.locator('summary')).toHaveText('Data dates: these figures come from different loads');
  await dates.locator('summary').click();
  await expect(dates.locator('li')).toHaveCount(3);
  await expect(dates.locator('li').nth(1)).toContainText('Open commitment: no date stored; published 2026-12-20; loaded 2026-12-18; source qas-extract.');
  await expect(dates.locator('li').nth(2)).toContainText('Commitment ageing: as of 2026-12-10;');
});

test('a failed read says the dates are not available', async ({ page }) => {
  const { dates } = await open(page, 'paid', null);
  await expect(dates).toHaveText('Data dates are not available.');
});
