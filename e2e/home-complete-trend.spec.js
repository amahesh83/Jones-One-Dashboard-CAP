// AUD-04: with more than one page of fiscal periods, Home draws the server's
// complete answer. Both fiscal answers are synthetic and mocked.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const PAGED = Array.from({ length: 253 }, (_, index) => ({
  version: 7, company_code: index < 3 ? 'S001' : 'S002', fiscal_year: String(2000 + Math.floor(index / 12)),
  fiscal_period: (index % 12) + 1, basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: 1,
}));
const WHOLE = [1, 2, 3].map((fiscal_period) => ({
  fiscal_year: '2026', fiscal_period, basis: 'LOCAL', currency: 'EUR', origin: 'PO',
  total: `${fiscal_period * 100}.00`, lines: fiscal_period * 111,
}));

test('Home charts the whole history when the periods run past one page', async ({ page }) => {
  const asked = [];
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, (route) => {
    const url = new URL(route.request().url());
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    return route.fulfill({ json: { value: PAGED.slice(skip, skip + 200) } });
  });
  await page.route(/\/odata\/v4\/fiscal-periods\/trend\(/, (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ json: { version: 7, not_published: [], rows: WHOLE } });
  });
  await page.goto('/#/home-classic');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();

  const trend = page.getByRole('region', { name: 'Invoice trend', exact: true });
  await expect(trend.locator('[data-cf-point]')).toHaveCount(3);
  await expect(trend).not.toContainText('Trend not shown');
  // 111 + 222 + 333 lines, the complete population and not the first page.
  await expect(trend).toContainText('666');
  expect(asked.at(-1)).toContain('expected_version=7');
});

async function allCompanies(page) {
  await page.goto('/#/home-classic');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  return page.getByRole('region', { name: 'Invoice trend', exact: true });
}

const periods = (rows) => (route) => {
  const skip = Number(new URL(route.request().url()).searchParams.get('$skip') ?? 0);
  return route.fulfill({ json: { value: rows.slice(skip, skip + 200) } });
};

for (const [name, rows] of [
  ['past one page', PAGED.map((row) => ({ ...row, company_code: 'S001' }))],
  ['on one page', PAGED.slice(0, 3)],
]) {
  test(`Home draws no combined trend while a chosen company is not published, periods ${name}`, async ({ page }) => {
    await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, periods(rows));
    await page.route(/\/odata\/v4\/fiscal-periods\/trend\(/, (route) => route.fulfill({
      json: { version: 7, not_published: ['S002'], rows: WHOLE },
    }));
    const trend = await allCompanies(page);

    await expect(trend).toContainText('Monthly figures are not published for S002');
    await expect(trend.locator('[data-cf-point]')).toHaveCount(0);
    await expect(trend).not.toContainText('666');
    await expect(trend).not.toContainText('Load more periods');
  });
}

const OWN_EUR = (route) => route.fulfill({ json: { value: ['S001', 'S002'].map((code) => ({ code, name: null, currency: 'EUR' })) } });
const MONTHS = Array.from({ length: 30 }, (_, index) => ({
  fiscal_year: String(2024 + Math.floor(index / 12)), fiscal_period: (index % 12) + 1,
  basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '10.00', lines: index + 1,
}));

async function activityWith(page, answer) {
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, OWN_EUR);
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, periods(PAGED));
  await page.route(/\/odata\/v4\/fiscal-periods\/trend\(/, (route) => route.fulfill({ json: { version: 7, ...answer } }));
  await allCompanies(page);
  return page.getByRole('region', { name: 'Business activity' });
}

test('AUD-71: Business activity reads the whole history itself, and its month labels do not overlap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const activity = await activityWith(page, { not_published: [], rows: MONTHS });

  await expect(activity.getByRole('button', { name: /June 2026 · 30 Invoice lines/ })).toBeVisible();
  await expect(activity).not.toContainText('Trend not shown');
  await expect(activity.getByRole('button', { name: 'Load more periods' })).toHaveCount(0);
  const labels = await activity.locator('.jo-ghit em').evaluateAll((list) => list.map((label) => {
    const box = label.getBoundingClientRect();
    return { left: box.left, right: box.right };
  }));
  expect(labels.length).toBeGreaterThan(1);
  expect(labels.length).toBeLessThanOrEqual(12);
  labels.slice(1).forEach((box, index) => expect(box.left).toBeGreaterThanOrEqual(labels[index].right));
});

test('AUD-71: Business activity names a company the complete answer lacks and draws no combined trend', async ({ page }) => {
  const activity = await activityWith(page, { not_published: ['S002'], rows: MONTHS });

  await expect(activity).toContainText('Monthly figures are not published for S002, so no combined trend is drawn.');
  await expect(activity.locator('svg')).toHaveCount(0);
});

test('AUD-73: the charts keep their height while they load, so what is below does not jump', async ({ page }) => {
  const rows = ['S001', 'S002'].flatMap((company_code) => MONTHS.map((month) => ({ version: 7, company_code, ...month })));
  let held;
  let release;
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, OWN_EUR);
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods(?:\?|$)/, async (route) => { await held; await periods(rows)(route); });
  for (const width of [1400, 1100, 390]) {
    held = new Promise((resolve) => { release = resolve; });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('about:blank');
    const trend = await allCompanies(page);
    const panels = page.locator('.cf-panels');
    await expect(trend.locator('[aria-busy="true"]')).toBeVisible();
    const waiting = (await panels.boundingBox()).height;
    release();
    await expect(trend.locator('[data-cf-point]').first()).toBeVisible();
    expect(Math.abs((await panels.boundingBox()).height - waiting), `height change at ${width}px`).toBeLessThanOrEqual(24);
  }
});
