/* global document, window */
// Needs attention on the new Home, section 4.4: items 1 to 4, the EUR explanation panel and honest states.
// All figures are made up; the server alone converts and adds.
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
const localFigure = (version) => ({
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
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
function eurFigure(version, {
  rateType = 'EURX', state = 'ready', total = '1234.00', missing = 0, notConverted = [],
} = {}) {
  return {
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals: [], down_payments_only: [],
    eur: {
      rate_type: rateType, ...cell(state, total, 4, missing), used_types: [], from_eur: [],
      posting_date_lines: 0,
      companies: [
        { company_code: 'T001', ...cell('ready', '1000.00', 2) },
        { company_code: 'T002', ...cell(state, total, 2, missing) },
      ],
      not_converted: notConverted.length ? notConverted
        : (missing ? [{ company_code: '', currency: 'NOK', amount: '900.00', lines: missing, reason: 'no_rate' }] : []),
    },
  };
}
const companyAge = ({ bands = null } = {}) => ({
  readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], bands: [], totals: [], coverage: [
    { company_code: 'T001', included_lines: 100, lines_outside_window: 0, lines_truncated: false },
    { company_code: 'T002', included_lines: 100, lines_outside_window: 0, lines_truncated: false },
  ],
  currency_totals: [
    { basis: 'LOCAL', currency: 'DKK', total: '3000.00', lines: 100 },
    { basis: 'LOCAL', currency: 'SEK', total: '4000.00', lines: 100 },
  ],
  band_totals: bands ?? [
    { basis: 'LOCAL', currency: 'DKK', bucket: '0-30', total: '2400.00', lines: 90 },
    { basis: 'LOCAL', currency: 'DKK', bucket: '91+', total: '600.00', lines: 10 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '0-30', total: '2000.00', lines: 50 },
    { basis: 'LOCAL', currency: 'SEK', bucket: '91+', total: '2000.00', lines: 50 },
  ],
});
const eurAge = ({
  rateType = 'EURX', state = 'ready', total = '900.00', bandState = 'ready', bandTotal = '300.00',
} = {}) => ({
  readiness: 'ready', version: 9, key_date: '2026-12-31', not_published: [], bands: [], totals: [],
  coverage: [{ company_code: 'T001', included_lines: 10, lines_outside_window: 0, lines_truncated: false }],
  currency_totals: [{ basis: 'EUR', currency: 'EUR', state, total, lines: 10, lines_without_rate: state === 'ready' ? 0 : 2 }],
  band_totals: [
    { basis: 'EUR', currency: 'EUR', bucket: '0-30', state: 'ready', total: '600.00', lines: 8 },
    { basis: 'EUR', currency: 'EUR', bucket: '91+', state: bandState, total: bandTotal, lines: 2,
      lines_without_rate: bandState === 'ready' ? 0 : 2 },
  ],
  eur: {
    rate_type: rateType, date_rule: 'rate at key date', state, total, lines: 10,
    lines_without_rate: state === 'ready' ? 0 : 2, posting_date_lines: 0, used_types: [], from_eur: [], companies: [],
    not_converted: state === 'ready' ? []
      : [{ company_code: '', currency: 'NOK', amount: '50.00', lines: 2, reason: 'no_rate' }],
  },
});

const FIGURE_PATHS = {
  invoiced: /\/odata\/v4\/invoiced\/headline\(/,
  paid: /\/odata\/v4\/paid\/summary\(/,
  committed: /\/odata\/v4\/committed\/summary\(/,
  open: /\/odata\/v4\/open-commitment\/summary\(/,
};
const VERSIONS = { invoiced: 41, paid: 42, committed: 43, open: 44 };

// Options: age, eurAge (body, failure, or a function of the call number), eurFigures (per measure),
// origins (rows of invoiced/summary), needs (incomplete-origin Groups rows).
async function serve(page, options = {}) {
  const calls = { age: [], ageEur: [], report: [], eur: [] };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  // The incomplete-origin check is published for this synthetic choice.
  await page.route(/\/odata\/v4\/information\/measures\(\)/, (route) => route.fulfill({
    json: { value: [{ measure: 'incomplete-origin', live_version: 1, source: 'synthetic' }] },
  }));
  for (const [key, pattern] of Object.entries(FIGURE_PATHS)) {
    await page.route(pattern, (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes("currency_view='EUR'")) {
        calls.eur.push(url);
        const answer = options.eurFigures?.[key] ?? (() => eurFigure(VERSIONS[key]));
        const body = typeof answer === 'function' ? answer(calls.eur.filter((item) => pattern.test(item)).length) : answer;
        return route.fulfill(body.status ? body : { json: body });
      }
      return route.fulfill({ json: localFigure(VERSIONS[key]) });
    });
  }
  for (const [key, version] of [['invoiced', 41], ['paid', 42], ['committed', 43]]) {
    await page.route(new RegExp(`/odata/v4/${key}/monthly\\(`), (route) => {
      const url = decodeURIComponent(route.request().url());
      if (url.includes("currency_view='EUR'")) {
        return route.fulfill({ json: {
          readiness: 'ready', version, not_published: [], months: [], month_totals: [],
          eur: { rate_type: 'EURX', months: [] },
        } });
      }
      return route.fulfill({ json: {
        readiness: 'ready', version, not_published: [], months: [],
        month_totals: [
          { month: '2025-01', company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '100.00', lines: 1 },
          { month: '2025-01', company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '200.00', lines: 1 },
        ],
      } });
    });
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({ json: {
    readiness: 'ready', version: 41, not_published: [], totals: options.origins ?? [],
  } }));
  await page.route(/\/odata\/v4\/incomplete-origin\//, (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/Groups?')) return route.fulfill({ json: { value: options.needs ?? [] } });
    if (url.includes('/GroupsEur?')) return route.fulfill({ json: { value: options.needsEur ?? [] } });
    return route.fulfill({ json: { value: [{
      version: 1, company_code: 'T001', basis: 'LOCAL', currency: 'DKK',
      expected_origins: 'PO,NON_PO', source_rows: 2, source_total_text: '2',
    }] } });
  });
  await page.route(/\/odata\/v4\/commitment-ageing\//, (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/summary(')) {
      const isEur = url.includes("currency_view='EUR'");
      if (isEur) calls.ageEur.push(url); else calls.age.push(url);
      const answer = isEur
        ? (typeof options.eurAge === 'function' ? options.eurAge(calls.ageEur.length) : options.eurAge ?? eurAge())
        : (typeof options.age === 'function' ? options.age(calls.age.length) : options.age ?? companyAge());
      if (answer.status) return route.fulfill(answer);
      return route.fulfill({ json: answer });
    }
    calls.report.push(url);
    if (url.includes('/export')) return route.fulfill({ contentType: 'application/octet-stream', body: 'made-up' });
    return route.fulfill({ json: { value: [], '@odata.count': '0' } });
  });
  return calls;
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const attention = (page) => page.getByRole('region', { name: 'Needs attention' });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const chartCurrencies = (page) => page.getByRole('group', { name: 'Currency of the chart' });

async function openAll(page) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await expect(attention(page)).toBeVisible();
}

async function openChosen(page, codes) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: /^Companies:/ }).click();
  const filters = page.getByRole('dialog', { name: 'Dashboard filters' });
  await filters.getByRole('radio', { name: 'Selected companies' }).check();
  for (const code of codes) await filters.getByRole('checkbox', { name: code }).check();
  await filters.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filters).toHaveCount(0);
  await expect(attention(page)).toBeVisible();
}

const itemTitles = (page) => attention(page).locator('ul > li > :is(button, a) b');

test('share over 90 days comes from H2, follows the item order and opens Commitment Ageing with the same choice', async ({ page }) => {
  const calls = await serve(page, {
    origins: [
      { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '1.00', lines: 9 },
      { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '1.00', lines: 1 },
      { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', origin: 'PO', total: '1.00', lines: 3 },
      { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', origin: 'NON_PO', total: '1.00', lines: 1 },
    ],
  });
  await openChosen(page, ['T001', 'T002']);
  // Default company currency with equal counts is DKK: 600 of 3000 = 20.0%.
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: 20.0%');
  await expect(attention(page)).toContainText('DKK, 31 Dec 2025');
  await expect(itemTitles(page)).toHaveText([
    'Share of Open Commitment over 90 days old: 20.0%',
    'Test Company South: 25.0% of invoice lines have no PO',
  ]);
  await expect(attention(page)).not.toContainText('Nothing needs attention');
  expect(calls.age[0]).toContain("companies='T001,T002'");
  await attention(page).getByRole('button', { name: /Share of Open Commitment over 90 days old: 20\.0%/ }).click();
  await expect(page).toHaveURL(/#\/report\/commitment-ageing$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Commitment Ageing' })).toBeVisible();
  // The report keeps the chosen companies of the Home scope.
  expect(calls.report.some((url) => /\/Coverage\?/.test(url) && url.includes('T001') && url.includes('T002'))).toBe(true);
});

test('the share follows the trend currency, never the other currency rows', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: 20.0%');
  await expect(attention(page)).toContainText('DKK, 31 Dec 2025');
  await chartCurrencies(page).getByRole('button', { name: 'SEK' }).click();
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: 50.0%');
  await expect(attention(page)).toContainText('SEK, 31 Dec 2025');
  await expect(attention(page)).not.toContainText('20.0%');
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('in EUR, missing rates are item 3 and open Why EUR is incomplete; the share is item 4', async ({ page }) => {
  await serve(page, {
    eurFigures: {
      invoiced: eurFigure(41, { total: '1000.00' }),
      paid: eurFigure(42, {
        state: 'incomplete', total: '900.00', missing: 1,
        notConverted: [
          { company_code: 'T001', currency: 'NOK', amount: '100.00', lines: 1, reason: 'no_rate' },
          { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        ],
      }),
      committed: eurFigure(43, {
        state: 'none', total: null, missing: 2,
        notConverted: [{ company_code: '', currency: 'GBP', amount: '40.00', lines: 2, reason: 'no_rate' }],
      }),
      open: eurFigure(44, { total: '500.00' }),
    },
    eurAge: eurAge({ state: 'ready', total: '900.00', bandState: 'ready', bandTotal: '300.00' }),
  });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(attention(page)).toContainText('EUR rate missing for 2 figures');
  await expect(attention(page)).toContainText('Paid, Committed');
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: 33.3%');
  await expect(attention(page)).toContainText('EUR, rate type EURX, 31 Dec 2026');
  await expect(itemTitles(page)).toHaveText([
    'EUR rate missing for 2 figures',
    'Share of Open Commitment over 90 days old: 33.3%',
  ]);
  await attention(page).getByRole('button', { name: /EUR rate missing for 2 figures/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Why EUR is incomplete' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Paid' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Committed' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Invoiced' })).toHaveCount(0);
  await expect(dialog).toContainText('NOK 900.00 (1 line)');
  await expect(dialog).toContainText('GBP 40.00 (2 lines)');
  await expect(dialog).toContainText('The rate is added in SAP by Finance and arrives with the next load.');
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(dialog).toHaveCount(0);
});

test('in EUR a missing rate makes the share Incomplete, never 0% or 100%, and the link opens EUR Commitment Ageing', async ({ page }) => {
  const calls = await serve(page, {
    eurAge: eurAge({ state: 'incomplete', total: '900.00', bandState: 'none', bandTotal: null }),
  });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: Incomplete');
  await expect(attention(page)).not.toContainText('0.0%');
  await expect(attention(page)).not.toContainText('100.0%');
  await expect(attention(page)).not.toContainText('Nothing needs attention');
  await attention(page).getByRole('button', { name: /Share of Open Commitment over 90 days old: Incomplete/ }).click();
  await expect(page).toHaveURL(/#\/report\/commitment-ageing\?currency=EUR$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Commitment Ageing' })).toBeVisible();
  expect(calls.report.some((url) => /\/Coverage\?/.test(url))).toBe(true);
});

test('a failed age check says Some checks are not available, never Nothing', async ({ page }) => {
  await serve(page, { age: { status: 500, json: { error: { message: 'boom' } } } });
  await openAll(page);
  await expect(attention(page)).toContainText('Some checks are not available');
  await expect(attention(page)).not.toContainText('Nothing needs attention');
  await expect(attention(page)).not.toContainText('Share of Open Commitment');
});

test('Nothing needs attention is said only when every check finished and none has an item', async ({ page }) => {
  await serve(page, {
    age: companyAge({ bands: [
      { basis: 'LOCAL', currency: 'DKK', bucket: '0-30', total: '3000.00', lines: 100 },
      { basis: 'LOCAL', currency: 'SEK', bucket: '0-30', total: '4000.00', lines: 100 },
    ] }),
  });
  await openAll(page);
  await expect(attention(page)).toContainText('Nothing needs attention for this choice');
  await expect(attention(page)).not.toContainText('Some checks are not available');
  await expect(attention(page)).not.toContainText('Share of Open Commitment');
});

test('EUR answers at two rate types reload and the share is never taken from the old rate type', async ({ page }) => {
  const calls = await serve(page, {
    eurFigures: {
      invoiced: eurFigure(41, { rateType: 'M', total: '1000.00' }),
      paid: eurFigure(42, { rateType: 'M', total: '1000.00' }),
      committed: eurFigure(43, { rateType: 'M', total: '1000.00' }),
      open: eurFigure(44, { rateType: 'M', total: '1000.00' }),
    },
    eurAge: (call) => eurAge(call === 1
      ? { rateType: 'EURX', state: 'ready', total: '900.00', bandState: 'ready', bandTotal: '300.00' }
      : { rateType: 'M', state: 'ready', total: '900.00', bandState: 'ready', bandTotal: '450.00' }),
  });
  await openAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(page.getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(attention(page)).toContainText('Share of Open Commitment over 90 days old: 50.0%');
  await expect(attention(page)).toContainText('EUR, rate type M, 31 Dec 2026');
  await expect(attention(page)).not.toContainText('33.3%');
  await expect(attention(page)).not.toContainText('rate type EURX');
  expect(calls.ageEur.length).toBeGreaterThanOrEqual(2);
});
