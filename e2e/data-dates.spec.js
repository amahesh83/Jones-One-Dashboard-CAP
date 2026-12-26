// AUD-08: a report says what dates its figures, and says so when the measures on
// it are not from one load. The dating answer is synthetic and mocked.
import { expect, test } from '@playwright/test';

const row = (measure, loaded_at, extra = {}) => ({
  measure, version: 3, date_basis: 'order date', effective_date: null,
  covered_from: '2026-01-05', covered_to: '2026-12-01',
  published_at: '2026-12-20T09:00:00.000Z', loaded_at, source: 'synthetic', ...extra,
});

// The synthetic server publishes Invoiced, and its real answer is used. A measure
// named in `published` has its figures mocked, only as far as their version. A row
// is given the version on screen unless the test names another one.
async function open(page, report, measures, published = []) {
  const asked = [];
  const onScreen = {};
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    const response = await route.fetch();
    onScreen.invoiced = (await response.json()).version;
    await route.fulfill({ response });
  });
  for (const measure of published) {
    onScreen[measure] = 3;
    await page.route(new RegExp(`/odata/v4/${measure}/`), (route) => route.fulfill({ json: { value: [{ version: 3 }] } }));
  }
  await page.route(/\/odata\/v4\/information\/dating\(/, (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    if (!measures) return route.fulfill({ status: 500, body: '' });
    const rows = measures.map((entry) => ({ ...entry, version: entry.other ?? onScreen[entry.measure] ?? 3 }));
    return route.fulfill({ json: { mixed_loads: false, measures: rows } });
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((id) => { globalThis.location.hash = `#/report/${id}`; }, report);
  return { asked, dates: page.locator('.data-dates') };
}

test('a report shows the date basis, coverage, publication, load and source of its own measure', async ({ page }) => {
  const { asked, dates } = await open(page, 'invoiced', [
    row('invoiced', '2026-12-19T08:00:00.000Z'), row('paid', '2026-12-18T08:00:00.000Z'),
  ]);

  await expect(dates.locator('summary')).toHaveText('Data dates: order date 5 Jan 2026 to 1 Dec 2026, published 20 Dec 2026');
  await dates.locator('summary').click();
  await expect(dates.locator('li')).toHaveCount(1);
  await expect(dates.locator('li')).toContainText('loaded 19 Dec 2026; source synthetic practice data');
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
  ], ['po-counts', 'open-commitment', 'commitment-ageing']);

  await expect(dates.locator('summary')).toHaveText('Data dates: these figures come from different loads');
  await dates.locator('summary').click();
  await expect(dates.locator('li')).toHaveCount(3);
  await expect(dates.locator('li').nth(1)).toContainText('Open commitment: no date stored; published 20 Dec 2026; loaded 18 Dec 2026; source qas-extract.');
  await expect(dates.locator('li').nth(2)).toContainText('Commitment ageing: as of 10 Dec 2026;');
});

test('a failed read says the dates are not available', async ({ page }) => {
  const { dates } = await open(page, 'invoiced', null);
  await expect(dates).toHaveText('Data dates are not available.');
});

test('figures of another version than the dates get no dates', async ({ page }) => {
  const { dates } = await open(page, 'invoiced', [row('invoiced', '2026-12-19T08:00:00.000Z', { other: 999 })]);
  await expect(dates).toHaveText('Data dates are not available.');
});

test('a refresh to a new version reads the dates again', async ({ page }) => {
  let version = 3;
  const periods = { 3: ['2026-06-30', '2026-07-01'], 4: ['2026-11-30', '2026-12-20'] };
  const chain = (index) => ({ company_code: 'S001', currency: 'EUR', chain_id: `C${index}`, flags: '[]',
    purchase_order: '1', purchase_order_item: '10', vendor_code: 'V1', contributing_row_keys: '[]' });
  await page.route(/\/odata\/v4\/down-payment-chains\/Chains\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (Number(query.get('$skip') ?? 0) > 0 && version === 3) {
      version = 4;
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic change' } } });
    }
    return route.fulfill({ json: { value: Array.from({ length: 200 }, (_, index) => ({ ...chain(index), version })) } });
  });
  await page.route(/\/odata\/v4\/information\/dating\(/, (route) => route.fulfill({ json: { mixed_loads: false, measures: [
    row('down-payment-chains', '2026-12-19T08:00:00.000Z', { version, date_basis: 'certified period',
      covered_from: '2026-01-01', covered_to: periods[version][0], published_at: `${periods[version][1]}T09:00:00.000Z` }),
  ] } }));
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/dpc-chain-list'; });
  // 200 rows take a while to draw on a busy machine (AUD-25).
  await page.locator('.dpcl-version', { hasText: 'Data version 3' }).waitFor({ timeout: 20000 });
  const summary = page.locator('.data-dates summary');
  // Wait by selector first: a missed text check reads all 200 rows for its
  // failure message and uses up its own time (AUD-25).
  await summary.filter({ hasText: 'Data dates: certified period 1 Jan 2026 to 30 Jun 2026, published 1 Jul 2026' }).waitFor({ timeout: 20000 });
  await expect(summary).toHaveText('Data dates: certified period 1 Jan 2026 to 30 Jun 2026, published 1 Jul 2026');

  const panel = page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More chains' }).click();
  await panel.getByRole('button', { name: 'Refresh list' }).click();
  await page.locator('.dpcl-version', { hasText: 'Data version 4' }).waitFor({ timeout: 20000 });
  await summary.filter({ hasText: 'Data dates: certified period 1 Jan 2026 to 30 Nov 2026, published 20 Dec 2026' }).waitFor({ timeout: 20000 });
  await expect(summary).toHaveText('Data dates: certified period 1 Jan 2026 to 30 Nov 2026, published 20 Dec 2026');
});
