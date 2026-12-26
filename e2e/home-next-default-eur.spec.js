// UXF-03 and UXF-04 on the new Home: a fresh browser opens in Group EUR by default, while an explicit Company
// currency choice and explicit URL/saved choices are preserved; #/home-classic stays company currency. The Open
// Commitment card shows the server's key date and version. Synthetic values only.
import { expect, test } from '@playwright/test';

const companies = [
  { code: 'T001', name: 'Test Company One', currency: 'DKK' },
  { code: 'T002', name: 'Test Company Two', currency: 'SEK' },
];
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const VERSIONS = { invoiced: 41, paid: 42, committed: 43, open: 44 };

function eurAnswer(key, total, { keyDate = '2025-12-31' } = {}) {
  return {
    readiness: 'ready', version: VERSIONS[key], covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals: [], ...(keyDate ? { key_date: keyDate } : {}),
    eur: {
      rate_type: 'EURX', date_rule: key === 'open' ? 'rate at key date' : 'translation date', posting_date_lines: 0,
      used_types: [], from_eur: [], ...cell('ready', total, 2),
      companies: [
        { company_code: 'T001', ...cell('ready', total, 2) },
        { company_code: 'T002', ...cell('ready', '10.00', 1) },
      ],
      not_converted: [],
    },
  };
}

function localAnswer(key) {
  return {
    readiness: 'ready', version: VERSIONS[key], covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    ...(key === 'open' ? { key_date: '2025-12-31' } : {}),
    totals: [
      { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '9200.00', lines: 2 },
      { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '9300.00', lines: 2 },
    ],
    currency_totals: [
      { basis: 'LOCAL', currency: 'DKK', total: '9200.00', lines: 2 },
      { basis: 'LOCAL', currency: 'SEK', total: '9300.00', lines: 2 },
    ],
  };
}

const emptyMonthly = (version, eur) => ({
  readiness: 'ready', version, not_published: [], months: [], month_totals: [],
  ...(eur ? { eur: { rate_type: 'EURX', date_rule: 'translation date', state: 'ready', total: '0.00', lines: 0, lines_without_rate: 0, posting_date_lines: 0, used_types: [], from_eur: [], companies: [], not_converted: [], months: [] } } : {}),
});

const EUR_TOTALS = { invoiced: '1234567.50', paid: '7654321.00', committed: '5000000.00', open: '42.00' };

async function serve(page, { openKeyDate = '2025-12-31' } = {}) {
  const calls = { eur: [], local: [], eurRequests: [] };
  page.on('request', (request) => {
    if (decodeURIComponent(request.url()).includes("currency_view='EUR'")) calls.eurRequests.push(request.url());
  });
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  await page.route('**/odata/v4/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/companies/myCompanies()')) return route.fulfill({ json: { value: companies } });
    if (url.includes('/companies/myAccess()')) return route.fulfill({ json: { roles: ['DASH_Viewer'] } });
    const eur = url.includes("currency_view='EUR'");
    if (url.includes('/information/measures()')) {
      return route.fulfill({ json: { value: [{ measure: 'incomplete-origin', live_version: 1, source: 'synthetic' }] } });
    }
    if (url.includes('/incomplete-origin/')) return route.fulfill({ json: { value: [] } });
    if (url.includes('/invoiced/summary(')) {
      return route.fulfill({ json: { readiness: 'ready', version: 41, not_published: [], totals: [
        { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '100.00', lines: 2 },
        { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '20.00', lines: 1 },
      ] } });
    }
    if (url.includes('/commitment-ageing/summary')) {
      const ageEur = { rate_type: 'EURX', date_rule: 'rate at key date', state: 'ready', total: '100.00', lines: 2,
        lines_without_rate: 0, posting_date_lines: 0, used_types: [], from_eur: [], companies: [], not_converted: [] };
      return route.fulfill({ json: {
        readiness: 'ready', version: 45, key_date: openKeyDate, not_published: [], bands: [], totals: [],
        coverage: companies.map((company) => ({ company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false })),
        currency_totals: eur ? [{ basis: 'EUR', currency: 'EUR', state: 'ready', total: '100.00', lines: 2, lines_without_rate: 0 }]
          : [{ basis: 'LOCAL', currency: 'DKK', total: '100.00', lines: 2 }],
        band_totals: ['0-30', '31-60', '61-90', '91+'].map((bucket) => (eur
          ? { basis: 'EUR', currency: 'EUR', bucket, state: 'ready', total: '25.00', lines: 1, lines_without_rate: 0 }
          : { basis: 'LOCAL', currency: 'DKK', bucket, total: '25.00', lines: 1 })),
        ...(eur ? { eur: ageEur } : {}),
      } });
    }
    const match = /\/odata\/v4\/(invoiced|paid|committed|open-commitment)\/(summary|headline|monthly)\(/.exec(url);
    if (match) {
      const [, service, name] = match;
      const key = service === 'open-commitment' ? 'open' : service;
      if (name === 'monthly') {
        return route.fulfill({ json: emptyMonthly(VERSIONS[key], eur) });
      }
      if (eur) {
        calls.eur.push({ key, url });
        const keyDate = key === 'open' ? openKeyDate : undefined;
        return route.fulfill({ json: eurAnswer(key, EUR_TOTALS[key], { keyDate }) });
      }
      calls.local.push({ key, url });
      return route.fulfill({ json: localAnswer(key) });
    }
    return route.fulfill({ json: { value: [] } });
  });
  return calls;
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const figure = (page, key) => page.locator(`[data-figure="${key}"]`);
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });

async function showAll(page) {
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
}

test('a fresh browser opens Home in Group EUR by default, without saving an explicit choice', async ({ page }) => {
  const calls = await serve(page);
  await page.goto('/#/home');
  await expect(home(page).getByText('Group currency EUR', { exact: true })).toBeVisible();
  await showAll(page);
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await expect(figure(page, 'invoiced')).toContainText('EUR, rate type EURX, translation date');
  await expect(currency(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(currency(page).getByRole('button', { name: 'Company currency' })).toHaveAttribute('aria-pressed', 'false');
  // The header names the rate type and its administrator setting, and each measure keeps its own date semantics.
  const header = home(page).locator('.hn-head');
  await expect(header).toContainText('EUR, rate type EURX');
  await expect(header).toContainText('currency.eur_rate_type');
  await expect(header).toContainText('administrator');
  for (const [key, label, rule] of [
    ['invoiced', 'Invoiced', 'Posting dates'],
    ['paid', 'Paid', 'Event month'],
    ['committed', 'Committed', 'PO document date'],
    ['open', 'Open Commitment', 'Key date'],
  ]) {
    await figure(page, key).getByRole('button', { name: `About ${label}` }).click();
    const about = page.getByRole('dialog', { name: label });
    await expect(about).toContainText(rule);
    await about.getByRole('button', { name: 'Close' }).click();
  }
  // The Open Commitment card shows the server's real key date and version, not a guessed date.
  await expect(figure(page, 'open')).toContainText('Key date 31 Dec 2025, version 44');
  expect(calls.eur.map((call) => call.key).sort()).toEqual(['committed', 'invoiced', 'open', 'paid']);
  expect(calls.local).toEqual([]);
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-group-eur'))).toBeNull();
  await expect(page).not.toHaveURL(/currency=EUR/);
});

test('Open Commitment says the key date is not available when the server does not supply one', async ({ page }) => {
  await serve(page, { openKeyDate: null });
  await page.goto('/#/home');
  await showAll(page);
  await expect(figure(page, 'open')).toContainText('Key date not available');
  await expect(figure(page, 'open')).not.toContainText('No date range applies');
  await expect(figure(page, 'open')).not.toContainText('Dec 2025');
});

test('an explicit Company currency choice persists across reload, and an explicit URL currency=EUR overrides it', async ({ page }) => {
  await serve(page);
  await page.goto('/#/home');
  await showAll(page);
  await home(page).getByRole('button', { name: /Test Company One/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await currency(page).getByRole('button', { name: 'Company currency' }).click();
  await expect(figure(page, 'invoiced')).toContainText(/9,200\.00/);
  await expect(figure(page, 'invoiced')).not.toContainText('1,234,567.50');
  await expect(page).not.toHaveURL(/currency=EUR/);
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-group-eur'))).toBe('0');

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
  await expect(currency(page).getByRole('button', { name: 'Company currency' })).toHaveAttribute('aria-pressed', 'true');
  await expect(figure(page, 'invoiced')).toContainText(/9,200\.00/);
  await expect(page).not.toHaveURL(/currency=EUR/);

  await page.goto('/#/home?currency=EUR');
  await expect(currency(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await expect(home(page).locator('.hn-head')).toContainText('Group currency EUR');
  await expect(page).toHaveURL(/#\/home\?currency=EUR$/);
});

test('an explicit Group EUR choice is saved and stays in the address on reload', async ({ page }) => {
  await serve(page);
  await page.goto('/#/home');
  await showAll(page);
  await currency(page).getByRole('button', { name: 'Group EUR' }).click();
  await expect(page).toHaveURL(/#\/home\?currency=EUR$/);
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-group-eur'))).toBe('1');
  await page.reload();
  await expect(currency(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/#\/home\?currency=EUR$/);
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
});

test('#/home-classic stays on company currency even in a fresh browser', async ({ page }) => {
  const calls = await serve(page);
  await page.goto('/#/home-classic');
  await expect(page.getByRole('note', { name: 'Old Home notice' })).toBeVisible();
  await expect(page).not.toHaveURL(/currency=EUR/);
  expect(calls.eurRequests).toEqual([]);
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-group-eur'))).toBeNull();
});
