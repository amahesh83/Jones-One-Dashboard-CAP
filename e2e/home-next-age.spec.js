/* global document, window */
// Open Commitment by age on the new Home (step H2). Made-up figures only; the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = [
  { code: 'T001', name: 'Test Company North', currency: 'DKK' },
  { code: 'T002', name: 'Test Company South', currency: 'SEK' },
];
const figuresAnswer = (version) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
  totals: [
    { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 5 },
    { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '4000.00', lines: 5 },
  ],
  currency_totals: [
    { basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 5 },
    { basis: 'LOCAL', currency: 'SEK', total: '4000.00', lines: 5 },
  ],
});
const eurAnswer = (version, rateType) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], totals: [],
  eur: {
    rate_type: rateType, state: 'ready', total: '1234.00', lines: 4, lines_without_rate: 0, used_types: [],
    from_eur: [], posting_date_lines: 0, not_converted: [],
    companies: [
      { company_code: 'T001', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 },
      { company_code: 'T002', state: 'ready', total: '234.00', lines: 2, lines_without_rate: 0 },
    ],
  },
});
const companyAge = (extra = {}) => ({
  readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
  coverage: [
    { company_code: 'T001', included_lines: 12300, lines_outside_window: 40, lines_truncated: false },
    { company_code: 'T002', included_lines: 100, lines_outside_window: 0, lines_truncated: false },
  ],
  currency_totals: [
    { basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 12300 },
    { basis: 'LOCAL', currency: 'SEK', total: '4000.00', lines: 100 },
  ],
  band_totals: [
    { basis: 'LOCAL', currency: 'DKK', bucket: '0-30', total: '900.00', lines: 1000 },
    { basis: 'LOCAL', currency: 'DKK', bucket: '31-60', total: '800.00', lines: 1100 },
    { basis: 'LOCAL', currency: 'DKK', bucket: '61-90', total: '700.00', lines: 1100 },
    { basis: 'LOCAL', currency: 'DKK', bucket: '91+', total: '600.00', lines: 9100 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '0-30', total: '1000.00', lines: 25 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '31-60', total: '1000.00', lines: 25 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '61-90', total: '1000.00', lines: 25 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '91+', total: '1000.00', lines: 25 },
  ],
  ...extra,
});
const eurAge = ({ rateType = 'EURX', state = 'incomplete', total = '900.00' } = {}) => ({
  readiness: 'ready', version: 9, key_date: '2026-12-31', not_published: [], bands: [], totals: [],
  coverage: [{ company_code: 'T001', included_lines: 10, lines_outside_window: 2, lines_truncated: false }],
  currency_totals: [{ basis: 'EUR', currency: 'EUR', state, total, lines: 10, lines_without_rate: state === 'ready' ? 0 : 2 }],
  band_totals: [
    { basis: 'EUR', currency: 'EUR', bucket: '0-30', state: state === 'ready' ? 'ready' : 'incomplete', total: '800.00',
      lines: 8, lines_without_rate: state === 'ready' ? 0 : 1 },
    { basis: 'EUR', currency: 'EUR', bucket: '31-60', state: 'none', total: null, lines: 2, lines_without_rate: 2 },
    { basis: 'EUR', currency: 'EUR', bucket: '61-90', state: 'ready', total: '100.00', lines: 1, lines_without_rate: 0 },
  ],
  eur: {
    rate_type: rateType, date_rule: 'rate at key date', state, total, lines: 10, lines_without_rate: state === 'ready' ? 0 : 2,
    posting_date_lines: 0, used_types: [], from_eur: [],
    not_converted: state === 'ready' ? []
      : [{ company_code: '', currency: 'NOK', amount: '50.00', lines: 2, reason: 'no_rate' }],
  },
});

const PATHS = {
  invoiced: /\/odata\/v4\/invoiced\/headline\(/,
  paid: /\/odata\/v4\/paid\/summary\(/,
  committed: /\/odata\/v4\/committed\/summary\(/,
  open: /\/odata\/v4\/open-commitment\/summary\(/,
};

async function serve(page, {
  age, eurAgeAnswer, ageStatus = null, figureRateType = 'EURX',
} = {}) {
  const calls = { age: [], ageEur: [] };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [key, pattern] of Object.entries(PATHS)) {
    await page.route(pattern, (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes("currency_view='EUR'")) {
        const total = key === 'open' ? '900.00' : '1234.00';
        const answer = eurAnswer({ invoiced: 41, paid: 42, committed: 43, open: 44 }[key], figureRateType);
        answer.eur.total = total;
        if (key === 'open') answer.eur.state = 'incomplete';
        return route.fulfill({ json: answer });
      }
      return route.fulfill({ json: figuresAnswer({ invoiced: 41, paid: 42, committed: 43, open: 44 }[key]) });
    });
  }
  for (const [measure, version] of [['invoiced', 41], ['paid', 42], ['committed', 43]]) {
    await page.route(new RegExp(`/odata/v4/${measure}/monthly\\(`), (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes("currency_view='EUR'")) {
        return route.fulfill({ json: {
          readiness: 'ready', version, not_published: [], months: [], month_totals: [],
          eur: { rate_type: figureRateType, months: [] },
        } });
      }
      return route.fulfill({ json: {
        readiness: 'ready', version, not_published: [], months: [],
        month_totals: [
          { month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '100.00', lines: 1 },
          { month: '2025-01', basis: 'LOCAL', currency: 'SEK', total: '200.00', lines: 1 },
        ],
      } });
    });
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({ json: {
    readiness: 'ready', version: 41, not_published: [], totals: [
      { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '1.00', lines: 9 },
      { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '1.00', lines: 1 },
      { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', origin: 'PO', total: '1.00', lines: 9 },
      { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', origin: 'NON_PO', total: '1.00', lines: 1 },
    ],
  } }));
  await page.route('**/odata/v4/incomplete-origin/**', (route) => route.fulfill({ json: { value: [] } }));
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => {
    const url = decodeURIComponent(route.request().url());
    const isEur = url.includes("currency_view='EUR'");
    if (isEur) calls.ageEur.push(url); else calls.age.push(url);
    if (ageStatus) return route.fulfill(ageStatus);
    const value = isEur
      ? (typeof eurAgeAnswer === 'function' ? eurAgeAnswer(calls.ageEur.length) : eurAgeAnswer ?? eurAge())
      : (typeof age === 'function' ? age(calls.age.length) : age ?? companyAge());
    return route.fulfill(value.status ? { status: value.status, json: value.json } : { json: value });
  });
  return calls;
}

const card = (page) => page.getByRole('region', { name: 'Open Commitment by age' });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const chartCurrencies = (page) => page.getByRole('group', { name: 'Currency of the chart' });

async function openAll(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(card(page)).toBeVisible();
}

test('the card shows the server bands and total, the key date, coverage and the age text; it follows the trend currency', async ({ page }) => {
  const calls = await serve(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAll(page);
  await expect(card(page)).toContainText('DKK, 31 Dec 2025');
  for (const label of ['0 to 30 days', '31 to 60', '61 to 90', '91 and over']) {
    await expect(card(page)).toContainText(label);
  }
  await expect(card(page)).toContainText('3,000.00');
  await expect(card(page)).toContainText('Covers 12,300 of 12,340 lines');
  await expect(card(page)).toContainText('Age counts from the order date. It does not mean late delivery.');
  expect(calls.age[0]).toContain("companies='all'");
  expect(calls.age[0]).not.toContain('date_from');
  expect(calls.age[0]).not.toContain('date_to');
  // Equal company counts: the trend starts with DKK, and pressing SEK changes the card to the server's SEK rows.
  await expect(chartCurrencies(page).getByRole('button', { name: 'DKK' })).toHaveAttribute('aria-pressed', 'true');
  await chartCurrencies(page).getByRole('button', { name: 'SEK' }).click();
  await expect(card(page)).toContainText('SEK, 31 Dec 2025');
  await expect(card(page)).toContainText('4,000.00');
  await expect(card(page)).not.toContainText('Covers');
  await expect(card(page)).not.toContainText('3,000.00');
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
});

test('in EUR only server EUR amounts are shown, and a missing rate is Incomplete, never zero', async ({ page }) => {
  const calls = await serve(page, { eurAgeAnswer: eurAge() });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(card(page)).toContainText('EUR, rate type EURX, rate at 31 Dec 2026');
  await expect(card(page)).toContainText('900.00');
  await expect(card(page)).toContainText('Incomplete');
  await expect(card(page)).toContainText('Not converted: NOK 50.00 (2 lines)');
  const bands = card(page).locator('.hn-age-band');
  await expect(bands.nth(0)).toContainText('800.00');
  await expect(bands.nth(0)).toContainText('Incomplete');
  await expect(bands.nth(1)).toContainText('Incomplete');
  await expect(bands.nth(1)).not.toContainText('0.00');
  await expect(bands.nth(2)).toContainText('100.00');
  await expect(card(page)).not.toContainText('DKK');
  await expect(card(page)).not.toContainText('3,000.00');
  expect(calls.ageEur[0]).toContain("currency_view='EUR'");
  await expect(card(page)).toContainText('Covers 10 of 12 lines');
});

test('a refused EUR read gives its reason and never company currency', async ({ page }) => {
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => route.fulfill({
    status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } },
  }));
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [key, pattern] of Object.entries(PATHS)) {
    await page.route(pattern, (route) => route.fulfill({ json: figuresAnswer({ invoiced: 41, paid: 42, committed: 43, open: 44 }[key]) }));
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({ json: { readiness: 'ready', version: 41, totals: [] } }));
  await page.route('**/odata/v4/incomplete-origin/**', (route) => route.fulfill({ json: { value: [] } }));
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(card(page)).toContainText('EUR is available after the next load');
  await expect(card(page)).not.toContainText('DKK');
  await expect(card(page)).not.toContainText('3,000');
});

test('a failed age read says so, leaves the rest and is retried alone', async ({ page }) => {
  const calls = await serve(page, {
    age: (call) => (call === 1 ? { status: 500, json: { error: { message: 'boom' } } } : companyAge()),
  });
  await openAll(page);
  await expect(card(page)).toContainText('Open Commitment by age could not be loaded');
  await expect(page.getByRole('region', { name: 'Invoices without a PO' })).toContainText('With a PO');
  expect(calls.age).toHaveLength(1);
  await card(page).getByRole('button', { name: 'Try again' }).click();
  await expect(card(page)).toContainText('3,000.00');
  expect(calls.age).toHaveLength(2);
});

test('an unpublished ageing report says Not published', async ({ page }) => {
  await serve(page, { ageStatus: { status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published' } } } });
  await openAll(page);
  await expect(card(page)).toContainText('Not published');
  await expect(card(page)).not.toContainText('0.00');
  await expect(card(page)).toContainText('Age counts from the order date. It does not mean late delivery.');
});

test('EUR answers at two rate types are read again and the age card never mixes them', async ({ page }) => {
  const calls = await serve(page, {
    figureRateType: 'M',
    eurAgeAnswer: (call) => eurAge({ rateType: call === 1 ? 'EURX' : 'M', state: 'ready' }),
  });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(page.getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(card(page)).toContainText('rate type M');
  await expect(page.getByRole('region', { name: 'Home', exact: true })).not.toContainText('rate type EURX');
  expect(calls.ageEur.filter((url) => url.includes("currency_view='EUR'")).length).toBeGreaterThanOrEqual(2);
});

test('on a phone the open commitment card fits without sideways scrolling', async ({ page }) => {
  await serve(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openAll(page);
  await expect(card(page)).toContainText('3,000.00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const small = await card(page).evaluate((element) => [...element.querySelectorAll('*')]
    .filter((node) => [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())
      && node.getClientRects().length && Number.parseFloat(window.getComputedStyle(node).fontSize) < 12)
    .map((node) => node.textContent.trim().slice(0, 40)));
  expect(small).toEqual([]);
});
