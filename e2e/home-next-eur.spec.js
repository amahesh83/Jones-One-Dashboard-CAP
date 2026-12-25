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
  await page.goto('/#/home-next');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
}

test('Group EUR shows the server figures with rate type and date rule, and a missing rate is never zero', async ({ page }) => {
  const seen = [];
  await serve(page, {}, seen);
  await open(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(page).toHaveURL(/#\/home-next\?currency=EUR/);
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
