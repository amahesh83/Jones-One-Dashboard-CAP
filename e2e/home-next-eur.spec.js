/* global document */
// The new Home in group currency EUR (decision 37). The answers are made up and shaped as the four services give them:
// the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const companies = [
  { code: 'T001', name: 'Test Company North', currency: 'DKK' },
  { code: 'T002', name: 'Test Company South', currency: 'SEK' },
];
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function answer(version, { total, state = 'ready', missing = 0, rateType = 'EURX' }) {
  return {
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], totals: [], down_payments_only: [],
    eur: {
      rate_type: rateType, ...cell(state, total, 4, missing), used_types: [], from_eur: [],
      companies: [{ company_code: 'T001', ...cell('ready', '1000.00', 2) }, { company_code: 'T002', ...cell(state, total, 2, missing) }],
      not_converted: missing ? [{ company_code: '', currency: 'NOK', amount: '900.00', lines: missing, reason: 'no_rate' }] : [],
    },
  };
}

const PATHS = {
  invoiced: /\/odata\/v4\/invoiced\/headline\(/, paid: /\/odata\/v4\/paid\/summary\(/,
  committed: /\/odata\/v4\/committed\/summary\(/, open: /\/odata\/v4\/open-commitment\/summary\(/,
};
const EUR = {
  invoiced: () => answer(41, { total: '1234567.50' }),
  paid: () => answer(42, { total: '7654321.00', state: 'incomplete', missing: 1 }),
  committed: () => answer(43, { total: null, state: 'none', missing: 2 }),
  open: () => ({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } }),
};

async function serve(page, eur = {}, seen = []) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [key, path] of Object.entries(PATHS)) {
    await page.route(path, (route) => {
      const url = decodeURIComponent(route.request().url());
      if (!url.includes("currency_view='EUR'")) {
        return route.fulfill({ json: { readiness: 'ready', version: 1, not_published: [],
          totals: [{ company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '9200.00', lines: 2 }, { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '9300.00', lines: 2 }] } });
      }
      seen.push(url);
      const body = (eur[key] ?? EUR[key])(seen.filter((item) => path.test(item)).length);
      return route.fulfill(body.status ? body : { json: body });
    });
  }
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const figure = (page, key) => page.locator(`[data-figure="${key}"]`);
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });

async function open(page) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
}

test('the default #/home keeps the Group EUR choice in its address', async ({ page }) => {
  await serve(page);
  await page.goto('/#/home?currency=EUR');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await expect(page).toHaveURL(/#\/home\?currency=EUR$/);
  await expect(home(page).getByText('Group currency EUR', { exact: true })).toBeVisible();
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await currency(page).getByRole('button', { name: 'Company currency' }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(page).toHaveURL(/#\/home$/);
});

test('Group EUR shows the server figures with rate type and date rule, and a missing rate is never zero', async ({ page }) => {
  const seen = [];
  await serve(page, {}, seen);
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(page).toHaveURL(/#\/home\?currency=EUR/);
  await expect(home(page).getByText('Group currency EUR', { exact: true })).toBeVisible();
  await expect(home(page).getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await expect(figure(page, 'invoiced')).toContainText('EUR, rate type EURX, translation date');
  await expect(figure(page, 'invoiced')).not.toContainText('Incomplete');
  await expect(figure(page, 'paid')).toContainText('Incomplete');
  await expect(figure(page, 'paid')).toContainText('Not converted: NOK 900.00 (1 line)');
  await expect(figure(page, 'committed')).toContainText('Incomplete');
  await expect(figure(page, 'committed')).toContainText('No EUR amount: no EURX rate');
  await expect(figure(page, 'committed').locator('.hn-big')).toHaveCount(0);
  await expect(figure(page, 'open')).toContainText('EUR is available after the next load');
  await expect(figure(page, 'open').locator('.hn-big')).toHaveCount(0);
  // No company-currency amount stands on the page in EUR.
  await expect(home(page)).not.toContainText('DKK 9');
  await expect(home(page)).not.toContainText('9,200');
  await expect(home(page)).not.toContainText('9,300');
  expect(seen.some((url) => url.includes("headline(companies='all'") && url.includes("currency_view='EUR'"))).toBe(true);

  await page.addScriptTag({ content: axe.source });
  const violations = await home(page).evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await figure(page, 'invoiced').getByRole('button', { name: /Open the Invoiced report/ }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced\?currency=EUR/);
});

test('figures at two rate types are read again and never shown together', async ({ page }) => {
  const seen = [];
  await serve(page, {
    invoiced: (call) => answer(41, { total: '100.00', rateType: call > 1 ? 'M' : 'EURX' }),
    paid: () => answer(42, { total: '200.00', rateType: 'M' }),
    committed: () => answer(43, { total: '300.00', rateType: 'M' }),
    open: () => answer(44, { total: '400.00', rateType: 'M' }),
  }, seen);
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(home(page).getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(figure(page, 'invoiced')).toContainText('EUR, rate type M, translation date');
  await expect(home(page)).not.toContainText('rate type EURX');
  // The sentence is about that refresh: it does not come back after another choice.
  await currency(page).getByRole('button', { name: 'Company currency' }).click();
  await expect(figure(page, 'invoiced')).toContainText('2 currencies');
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(figure(page, 'invoiced')).toContainText('EUR, rate type M, translation date');
  await expect(home(page)).not.toContainText('The EUR rate type was changed');
});

test('choosing company currency again brings the company figures back', async ({ page }) => {
  await serve(page);
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await currency(page).getByRole('button', { name: 'Company currency' }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(figure(page, 'invoiced')).toContainText('2 currencies. Different currencies are not added');
  await expect(home(page).getByRole('region', { name: 'Companies' })).toBeVisible();
});

// Months at the versions of the figures: March has a line without a rate, April none with one.
const month = (key, state, total, company_code) => ({ month: key, ...(company_code ? { company_code, basis: 'EUR', currency: 'EUR' } : null), state, total, lines: 2 });
const MONTHS = [['2025-02', 'ready', '1000.00'], ['2025-03', 'incomplete', '9000.00'], ['2025-04', 'none', null]];

async function serveMonths(page, { rateType = 'EURX' } = {}) {
  for (const [key, version] of [['invoiced', 41], ['paid', 42], ['committed', 43]]) {
    await page.route(new RegExp(`/odata/v4/${key}/monthly\\(`), (route) => {
      const url = decodeURIComponent(route.request().url());
      if (!url.includes("currency_view='EUR'")) return route.fulfill({ json: { readiness: 'ready', version: 1, not_published: [], months: [], month_totals: [] } });
      return route.fulfill({ json: {
        readiness: 'ready', version, not_published: [],
        months: MONTHS.map(([name, state, total]) => month(name, state, total, 'T001')), month_totals: [],
        eur: { rate_type: rateType, months: MONTHS.map(([name, state, total]) => month(name, state, total)) },
      } });
    });
  }
}

const ranked = () => ({
  ...answer(41, { total: '6000.00', state: 'incomplete', missing: 1 }),
  eur: {
    ...answer(41, { total: '6000.00', state: 'incomplete', missing: 1 }).eur,
    companies: [{ company_code: 'T001', ...cell('ready', '1000.00', 2) }, { company_code: 'T002', ...cell('incomplete', '5000.00', 2, 1) }],
    not_converted: [{ company_code: 'T002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' }],
  },
});

test('the trend and the companies are in EUR; an incomplete month or company is said and not ranked', async ({ page }) => {
  await serve(page, { invoiced: ranked });
  await serveMonths(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  const trend = home(page).getByRole('region', { name: 'Monthly trend' });
  await expect(trend.getByText('Group currency EUR')).toBeVisible();
  await expect(trend.getByText('Incomplete: March 2025, April 2025.', { exact: false })).toBeVisible();
  // March is the larger amount, but it is not complete.
  await expect(trend.getByText(/^Highest: February 2025/)).toBeVisible();
  await expect(trend.getByRole('button', { name: 'Apr 2025: incomplete invoiced, incomplete paid' })).toBeVisible();
  const table = home(page).getByRole('region', { name: 'Companies' });
  const rows = table.locator('tbody tr');
  // T002 has the larger converted part and still comes after the complete company.
  await expect(rows.first()).toHaveAttribute('data-company', 'T001');
  await expect(rows.nth(1)).toContainText('Incomplete');
  await expect(rows.nth(1)).toContainText('Not converted: NOK 900.00 (1 line)');
  await expect(rows.first()).not.toContainText('DKK');
  await expect(table.getByRole('columnheader', { name: 'Share of Invoiced' })).toBeVisible();
  // The overall Invoiced figure is incomplete, so no share and no 100% last line are invented.
  await expect(table.locator('tbody .hn-share-wrap')).toHaveCount(0);
  const footer = table.locator('tfoot');
  await expect(footer).toContainText('All 2 companies in EUR');
  await expect(footer).toContainText('Incomplete');
  await expect(footer).not.toContainText('100.0%');
  await page.addScriptTag({ content: axe.source });
  const violations = await home(page).evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);
});

test('the companies table in EUR shows shares from server totals and an all-companies last line; the share hides on a small screen', async ({ page }) => {
  const complete = (version, total, a, b) => ({
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], totals: [], down_payments_only: [],
    eur: {
      rate_type: 'EURX', ...cell('ready', total, 4), used_types: [], from_eur: [], not_converted: [],
      companies: [{ company_code: 'T001', ...cell('ready', a, 2) }, { company_code: 'T002', ...cell('ready', b, 2) }],
    },
  });
  await serve(page, {
    invoiced: () => complete(41, '400.00', '100.00', '300.00'),
    paid: () => complete(42, '200.00', '50.00', '150.00'),
    committed: () => complete(43, '100.00', '40.00', '60.00'),
    open: () => complete(44, '80.00', '30.00', '50.00'),
  });
  await serveMonths(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  const table = home(page).getByRole('region', { name: 'Companies' });
  const rows = table.locator('tbody tr');
  await expect(table.getByRole('columnheader', { name: 'Share of Invoiced' })).toBeVisible();
  await expect(rows.first()).toHaveAttribute('data-company', 'T002');
  await expect(rows.first()).toContainText('75.0%');
  await expect(rows.nth(1)).toContainText('25.0%');
  await expect(rows.first().locator('.hn-share-track i')).toHaveAttribute('style', /width: 75/);
  const footer = table.locator('tfoot');
  await expect(footer).toContainText('All 2 companies in EUR');
  await expect(footer).toContainText('400.00');
  await expect(footer).toContainText('200.00');
  await expect(footer).toContainText('100.00');
  await expect(footer).toContainText('80.00');
  await expect(footer).toContainText('100.0%');
  // 768: the table stays, without its share column, and the page does not scroll sideways.
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(table.getByRole('columnheader', { name: 'Share of Invoiced' })).toBeHidden();
  await expect(table.locator('tbody .hn-share-wrap').first()).toBeHidden();
  await expect(footer).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
  // 390: cards and a total card, still without the share column or sideways scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.first()).toBeVisible();
  await expect(table.locator('tbody .hn-share-wrap').first()).toBeHidden();
  await expect(footer).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('one company month by month in EUR reads Incomplete, never zero', async ({ page }) => {
  await serve(page);
  await serveMonths(page);
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await home(page).getByRole('region', { name: 'Companies' }).getByRole('button', { name: /Test Company North/ }).click();
  const byMonth = home(page).getByRole('region', { name: 'Month by month' });
  await expect(byMonth.getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(byMonth.getByRole('row', { name: /Mar 2025|March 2025/ })).toContainText('incomplete');
  const april = byMonth.getByRole('row', { name: /Apr 2025|April 2025/ });
  await expect(april).toContainText('Incomplete');
  await expect(april).not.toContainText('0.00');
  await expect(byMonth.getByRole('row', { name: /^Total/ })).toContainText('EUR 1,000.00');
});

test('months at another rate type than the figures are not drawn', async ({ page }) => {
  await serve(page);
  await serveMonths(page, { rateType: 'M' });
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  const trend = home(page).getByRole('region', { name: 'Monthly trend' });
  await expect(trend).toContainText('Data was updated.');
  await expect(trend.locator('.hn-month')).toHaveCount(0);
});
