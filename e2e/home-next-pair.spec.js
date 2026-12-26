// UXF-02: the Home month table in Group EUR shows a books-currency Invoiced column beside the EUR columns from the
// server's paired series at the same company, dates, Invoiced version and rate type. Synthetic values only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const companies = [
  { code: 'T001', name: 'Test Company Books', currency: 'GBP' },
  { code: 'T002', name: 'Test Company Euro', currency: 'EUR' },
];
const VERSIONS = { invoiced: 41, paid: 42, committed: 43, open: 44 };
const EUR_TOTALS = { invoiced: '3000.00', paid: '1200.00', committed: '800.00', open: '40.00' };
const LOCAL_TOTALS = { invoiced: '3000.00', paid: '1200.00', committed: '800.00', open: '40.00' };
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

const MONTHS = ['2025-02', '2025-03', '2025-04', '2025-05'];
const days = (month) => {
  const [year, mm] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  return [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`];
};

function eurFigure(key) {
  return {
    readiness: 'ready', version: VERSIONS[key], covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    totals: [], ...(key === 'open' ? { key_date: '2025-12-31' } : {}),
    eur: {
      rate_type: 'EURX', date_rule: key === 'open' ? 'rate at key date' : 'translation date', posting_date_lines: 0,
      used_types: [], from_eur: [], ...cell('ready', EUR_TOTALS[key], 4),
      companies: companies.map((item) => ({ company_code: item.code, ...cell('ready', EUR_TOTALS[key], 4, key === 'invoiced' ? 1 : 0) })),
      not_converted: [],
    },
  };
}

function localFigure(key) {
  return {
    readiness: 'ready', version: VERSIONS[key], covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    ...(key === 'open' ? { key_date: '2025-12-31' } : {}),
    totals: companies.map((company) => ({
      company_code: company.code, basis: 'LOCAL', currency: company.currency, total: LOCAL_TOTALS[key], lines: 4,
    })),
    currency_totals: companies.map((company) => ({
      basis: 'LOCAL', currency: company.currency, total: LOCAL_TOTALS[key], lines: 4,
    })),
  };
}

const EUR_MONTH_TOTALS = {
  invoiced: [['ready', '1000.00', 2, 0], ['incomplete', '1500.00', 2, 1], ['none', null, 1, 1], ['ready', '500.00', 1, 0]],
  paid: [['ready', '100.00', 1, 0], ['ready', '200.00', 1, 0], ['ready', '300.00', 1, 0], ['ready', '400.00', 1, 0]],
  committed: [['ready', '200.00', 1, 0], ['ready', '200.00', 1, 0], ['ready', '200.00', 1, 0], ['ready', '200.00', 1, 0]],
};
const LOCAL_MONTH_TOTALS = {
  invoiced: ['7500.00', '11250.00', '50.00', '500.00'],
  paid: ['100.00', '200.00', '300.00', '400.00'],
  committed: ['200.00', '200.00', '200.00', '200.00'],
};

function monthly(key, company, eur) {
  const version = VERSIONS[key];
  if (!eur) {
    const currency = companies.find((item) => item.code === company)?.currency ?? 'EUR';
    return {
      readiness: 'ready', version, not_published: [], month_totals: [],
      months: MONTHS.map((month, index) => ({
        month, company_code: company, basis: 'LOCAL', currency,
        total: LOCAL_MONTH_TOTALS[key][index], lines: 1,
      })),
    };
  }
  const rows = MONTHS.map((month, index) => {
    const [state, total, lines, missing] = EUR_MONTH_TOTALS[key][index];
    return {
      month, company_code: company, basis: 'EUR', currency: 'EUR', state, total, lines, lines_without_rate: missing,
    };
  });
  return {
    readiness: 'ready', version, not_published: [], months: rows, month_totals: [],
    eur: {
      rate_type: 'EURX', date_rule: key === 'committed' ? 'order date' : 'translation date', posting_date_lines: 0,
      used_types: [], from_eur: [], ...cell('ready', EUR_TOTALS[key], 8, 0), companies: [], not_converted: [],
      months: rows.map((row) => ({
        month: row.month, state: row.state, total: row.total, lines: row.lines, lines_without_rate: row.lines_without_rate,
      })),
    },
  };
}

function pairResponse(company, overrides = {}) {
  if (company === 'T002') {
    return {
      company_code: 'T002', version: 41, books_currency: 'EUR', distinct_books_column: false, rate_type: 'EURX',
      date_rule: 'translation date', readiness: 'ready', covered_from: '2025-02-01', covered_to: '2025-05-31',
      months: [{
        month: '2025-02', date_from: '2025-02-01', date_to: '2025-02-28', company_code: 'T002',
        books: '1000.00', books_lines: 2, eur: '1000.00', eur_lines: 2, eur_state: 'ready', eur_lines_without_rate: 0,
      }],
      eur: { rate_type: 'EURX', date_rule: 'translation date', state: 'ready', total: '3000.00', lines: 4 },
      ...overrides,
    };
  }
  const pairRows = [
    ['2025-02', '7500.00', 2, '1000.00', 2, 'ready', 0],
    ['2025-03', '11250.00', 2, '1500.00', 2, 'incomplete', 1],
    ['2025-04', '50.00', 1, null, 1, 'none', 1],
    ['2025-05', null, 0, '500.00', 1, 'ready', 0],
  ];
  return {
    company_code: 'T001', version: 41, books_currency: 'GBP', distinct_books_column: true, rate_type: 'EURX',
    date_rule: 'translation date', readiness: 'ready', covered_from: '2025-02-01', covered_to: '2025-05-31',
    months: pairRows.map(([month, books, books_lines, eur, eur_lines, eur_state, eur_lines_without_rate]) => {
      const [date_from, date_to] = days(month);
      return {
        month, date_from, date_to, company_code: 'T001',
        books, books_lines, eur, eur_lines, eur_state, eur_lines_without_rate,
      };
    }),
    eur: { rate_type: 'EURX', date_rule: 'translation date', state: 'ready', total: '3000.00', lines: 4 },
    ...overrides,
  };
}

async function serve(page, options = {}) {
  const state = { pair: null, ...options };
  const seen = { pair: [], urls: [] };
  const companyOf = (url) => /companies='([^']+)'/.exec(url)?.[1] ?? 'T001';
  await page.route('**/odata/v4/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    seen.urls.push(url);
    if (url.includes('/companies/myCompanies()')) return route.fulfill({ json: { value: companies } });
    if (url.includes('/companies/myAccess()')) return route.fulfill({ json: { roles: ['DASH_Viewer'] } });
    if (url.includes('/information/measures()')) {
      return route.fulfill({ json: { value: [{ measure: 'incomplete-origin', live_version: 1, source: 'synthetic' }] } });
    }
    if (url.includes('/incomplete-origin/')) return route.fulfill({ json: { value: [] } });
    if (url.includes('/commitment-ageing/summary')) {
      const eur = url.includes("currency_view='EUR'");
      return route.fulfill({ json: {
        readiness: 'ready', version: 45, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
        coverage: companies.map((company) => ({ company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false })),
        currency_totals: eur ? [{ basis: 'EUR', currency: 'EUR', state: 'ready', total: '40.00', lines: 2, lines_without_rate: 0 }]
          : [{ basis: 'LOCAL', currency: 'GBP', total: '40.00', lines: 2 }],
        band_totals: [],
        ...(eur ? { eur: { rate_type: 'EURX', date_rule: 'rate at key date', state: 'ready', total: '40.00', lines: 2,
          lines_without_rate: 0, posting_date_lines: 0, used_types: [], from_eur: [], companies: [], not_converted: [] } } : {}),
      } });
    }
    if (url.includes('/home-series/invoicedPair')) {
      seen.pair.push(url);
      const company = /company='([^']+)'/.exec(url)?.[1] ?? '';
      const answer = state.pair
        ? (typeof state.pair === 'function' ? state.pair(company, url) : state.pair)
        : pairResponse(company);
      return route.fulfill(answer.status ? answer : { json: answer });
    }
    if (url.includes('/invoiced/summary(')) {
      return route.fulfill({ json: { readiness: 'ready', version: 41, not_published: [], totals: [] } });
    }
    const match = /\/odata\/v4\/(invoiced|paid|committed|open-commitment)\/(summary|headline|monthly)\(/.exec(url);
    if (match) {
      const [, service, name] = match;
      const key = service === 'open-commitment' ? 'open' : service;
      const eur = url.includes("currency_view='EUR'");
      const company = companyOf(url);
      if (name === 'monthly') return route.fulfill({ json: monthly(key, company, eur) });
      return route.fulfill({ json: eur ? eurFigure(key) : localFigure(key) });
    }
    return route.fulfill({ json: { value: [] } });
  });
  return { state, seen };
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const byMonth = (page) => page.getByRole('region', { name: 'Month by month' });
const row = (page, monthName) => byMonth(page).getByRole('row', { name: new RegExp(monthName) });

async function openCompany(page, company) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await home(page).getByRole('button', { name: new RegExp(company.name) }).click();
  await expect(page.getByRole('heading', { level: 1, name: company.name })).toBeVisible();
}

test('a non-EUR company in Group EUR shows the books-currency Invoiced column beside EUR from the paired server series', async ({ page }) => {
  const { seen } = await serve(page);
  await openCompany(page, companies[0]);
  const table = byMonth(page);
  await expect(table.getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Invoiced (GBP)' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Paid, EUR' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Committed, EUR' })).toBeVisible();
  // The paired URL is the same company, Invoiced version and shown rate type as the figure above.
  expect(seen.pair.some((url) => url.includes('/home-series/invoicedPair(')
    && url.includes("company='T001'") && url.includes('expected_version=41')
    && url.includes("expected_rate_type='EURX'"))).toBe(true);

  const february = row(page, 'February 2025');
  await expect(february.locator('td')).toHaveCount(4);
  await expect(february.locator('td').nth(0)).toHaveText('EUR 1,000.00');
  await expect(february.locator('td').nth(1)).toHaveText('GBP 7,500.00');
  await expect(february.locator('td').nth(2)).toHaveText('EUR 100.00');
  await expect(february.locator('td').nth(3)).toHaveText('EUR 200.00');
  // An incomplete EUR month stays incomplete, while the labelled books column shows its own amount.
  const march = row(page, 'March 2025');
  await expect(march.locator('td').nth(0)).toHaveText('EUR 1,500.00 incomplete');
  await expect(march.locator('td').nth(1)).toHaveText('GBP 11,250.00');
  const april = row(page, 'April 2025');
  await expect(april.locator('td').nth(0)).toHaveText('Incomplete');
  await expect(april.locator('td').nth(1)).toHaveText('GBP 50.00');
  // A month with no books amount is a dash, never zero money.
  const may = row(page, 'May 2025');
  await expect(may.locator('td').nth(0)).toHaveText('EUR 500.00');
  await expect(may.locator('td').nth(1).locator('span[aria-hidden="true"]')).toHaveText('–');
  await expect(may.locator('td').nth(1)).not.toContainText('GBP 0');
  // No total is added in the browser for the books column; the footer says so.
  const footer = table.locator('tfoot tr');
  await expect(footer.locator('td').nth(0)).toHaveText('EUR 3,000.00');
  await expect(footer.locator('td').nth(1).locator('span[aria-hidden="true"]')).toHaveText('–');
  await expect(table).toContainText('the server does not provide a books-currency total');
  await expect(table).not.toContainText('18,800');

  await page.addScriptTag({ content: axe.source });
  const violations = await home(page).evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);
});

test('an EUR-books company in Group EUR shows no duplicate Invoiced column', async ({ page }) => {
  const { seen } = await serve(page);
  await openCompany(page, companies[1]);
  const table = byMonth(page);
  await expect(table.getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /^Invoiced/ })).toHaveCount(1);
  await expect(table.getByRole('columnheader', { name: 'Invoiced (EUR)' })).toHaveCount(0);
  await expect(table.locator('.hn-pair-note')).toHaveCount(0);
  expect(seen.pair.some((url) => url.includes("company='T002'") && url.includes('expected_version=41'))).toBe(true);
  const february = row(page, 'February 2025');
  await expect(february.locator('td')).toHaveCount(3);
  await expect(february.locator('td').nth(0)).toHaveText('EUR 1,000.00');
  await expect(february.locator('td').nth(2)).toHaveText('EUR 200.00');
});

test('a refused paired endpoint shows an accessible non-blocking note and keeps the EUR table working', async ({ page }) => {
  await serve(page, {
    pair: () => ({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } }),
  });
  await openCompany(page, companies[0]);
  const table = byMonth(page);
  const note = table.locator('.hn-pair-note');
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute('role', 'status');
  await expect(note).toContainText('Books-currency Invoiced column unavailable');
  await expect(note).toContainText('EUR is available after the next load');
  await expect(table.getByRole('columnheader', { name: 'Invoiced (GBP)' })).toHaveCount(0);
  await expect(table.getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Paid, EUR' })).toBeVisible();
  const february = row(page, 'February 2025');
  await expect(february.locator('td')).toHaveCount(3);
  await expect(february.locator('td').nth(0)).toHaveText('EUR 1,000.00');
});

test('a paired answer at another version is withheld, never shown as the EUR figure version', async ({ page }) => {
  await serve(page, { pair: (company) => pairResponse(company, { version: 42 }) });
  await openCompany(page, companies[0]);
  const table = byMonth(page);
  await expect(table.locator('.hn-pair-note')).toContainText('Data was updated.');
  await expect(table.getByRole('columnheader', { name: 'Invoiced (GBP)' })).toHaveCount(0);
  await expect(table.getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(row(page, 'February 2025').locator('td').nth(0)).toHaveText('EUR 1,000.00');
});

test('company currency mode keeps its single local column and never calls the paired endpoint', async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
  const { seen } = await serve(page);
  await openCompany(page, companies[0]);
  const table = byMonth(page);
  await expect(table.getByRole('columnheader', { name: 'Invoiced, GBP' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Invoiced (GBP)' })).toHaveCount(0);
  expect(seen.pair.length).toBe(0);
});
