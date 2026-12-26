// UXF-01: Home month drills in Group EUR. A month in the Home month table and in the monthly amounts dialog opens
// Invoiced Rows filtered to the same company, month, EUR view, rate type and version; another version or rate type
// is withheld, never replaced by company currency; Back restores Home. Synthetic values only.
import { expect, test } from '@playwright/test';

const companies = [
  { code: 'T001', name: 'Test Company One', currency: 'DKK' },
  { code: 'T002', name: 'Test Company Two', currency: 'SEK' },
];
const VERSIONS = { invoiced: 41, paid: 42, committed: 43, open: 44 };
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const eurMonths = [
  { month: '2025-02', company_code: 'T001', basis: 'EUR', currency: 'EUR', state: 'ready', total: '1000.00', lines: 2 },
  { month: '2025-03', company_code: 'T001', basis: 'EUR', currency: 'EUR', state: 'ready', total: '2000.00', lines: 1 },
];
const localMonths = [
  { month: '2025-02', company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '7500.00', lines: 2 },
];
const eurMonthsBlock = () => ({
  rate_type: 'EURX', date_rule: 'translation date', posting_date_lines: 0, used_types: [], from_eur: [],
  ...cell('ready', '3000.00', 3), companies: [], not_converted: [],
  months: [
    { month: '2025-02', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 },
    { month: '2025-03', state: 'ready', total: '2000.00', lines: 1, lines_without_rate: 0 },
  ],
});

function homeEurFigure(key, version) {
  return {
    readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    ...(key === 'open' ? { key_date: '2025-12-31' } : {}),
    totals: [],
    eur: {
      rate_type: 'EURX', date_rule: key === 'open' ? 'rate at key date' : 'translation date', posting_date_lines: 0,
      used_types: [], from_eur: [], ...cell('ready', key === 'open' ? '40.00' : '3000.00', 3),
      companies: [
        { company_code: 'T001', ...cell('ready', key === 'open' ? '40.00' : '3000.00', 3) },
        { company_code: 'T002', ...cell('ready', '500.00', 1) },
      ],
      not_converted: [],
    },
  };
}

const homeLocalFigure = (key, version) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
  totals: [
    { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '7500.00', lines: 2 },
    { company_code: 'T002', basis: 'LOCAL', currency: 'SEK', total: '8000.00', lines: 2 },
  ],
  currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: '7500.00', lines: 2 }],
});

function homeMonthly(key, version, eur) {
  return {
    readiness: 'ready', version, not_published: [],
    months: eur ? eurMonths : localMonths, month_totals: [],
    ...(eur ? { eur: { ...eurMonthsBlock(), date_rule: key === 'committed' ? 'order date' : 'translation date' } } : {}),
  };
}

const invoicedSummary = (version, rateType) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
  migration_entries: [],
  totals: [{ company_code: 'T001', basis: 'EUR', currency: 'EUR', origin: 'PO', state: 'ready', total: '1000.00', lines: 2, lines_without_rate: 0 }],
  eur: {
    rate_type: rateType, date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-02-01',
    used_types: [], from_eur: [], ...cell('ready', '1000.00', 2),
    companies: [{ company_code: 'T001', ...cell('ready', '1000.00', 2) }],
    not_converted: [], months: [],
  },
});

const LINE = {
  version: 41, company_code: 'T001', posting_date: '2025-02-10', document_key: 'INV-TEST-1', line_key: '00010',
  origin: 'PO', event_kind: 'INVOICE', rate_type: 'EURX', amount_eur: '1000.00', currency: 'EUR', eur_status: 'converted',
  original_amount: '7500.00', original_currency: 'DKK', rate: '0.13333', rate_valid_from: '2025-02-01',
  rate_type_used: 'EURX', rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1, eur_date: '2025-02-10',
};

async function serve(page, options = {}) {
  const state = { summaryVersion: 41, summaryRateType: 'EURX', refuseEur: false, ...options };
  const seen = [];
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  await page.route('**/odata/v4/information/measures()', (route) => route.fulfill({
    json: { value: [{ measure: 'incomplete-origin', live_version: 1, source: 'synthetic' }] },
  }));
  await page.route('**/odata/v4/incomplete-origin/**', (route) => route.fulfill({ json: { value: [] } }));
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => {
    const url = decodeURIComponent(route.request().url());
    const eur = url.includes("currency_view='EUR'");
    return route.fulfill({ json: {
      readiness: 'ready', version: 45, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
      coverage: companies.map((company) => ({ company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false })),
      currency_totals: eur ? [{ basis: 'EUR', currency: 'EUR', state: 'ready', total: '40.00', lines: 2, lines_without_rate: 0 }]
        : [{ basis: 'LOCAL', currency: 'DKK', total: '40.00', lines: 2 }],
      band_totals: eur ? [] : [],
      ...(eur ? { eur: { rate_type: 'EURX', date_rule: 'rate at key date', state: 'ready', total: '40.00', lines: 2, lines_without_rate: 0, posting_date_lines: 0, used_types: [], from_eur: [], companies: [], not_converted: [] } } : {}),
    } });
  });
  for (const [service, key] of [['paid', 'paid'], ['committed', 'committed']]) {
    await page.route(`**/odata/v4/${service}/summary**`, (route) => {
      const url = decodeURIComponent(route.request().url());
      return route.fulfill({ json: url.includes("currency_view='EUR'") ? homeEurFigure(key, VERSIONS[key]) : homeLocalFigure(key, VERSIONS[key]) });
    });
    await page.route(`**/odata/v4/${service}/monthly**`, (route) => {
      const url = decodeURIComponent(route.request().url());
      return route.fulfill({ json: homeMonthly(key, VERSIONS[key], url.includes("currency_view='EUR'")) });
    });
  }
  await page.route('**/odata/v4/open-commitment/summary**', (route) => {
    const url = decodeURIComponent(route.request().url());
    return route.fulfill({ json: url.includes("currency_view='EUR'") ? homeEurFigure('open', 44) : homeLocalFigure('open', 44) });
  });
  await page.route('**/odata/v4/invoiced/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    seen.push(url);
    if (url.includes('/LinesEur?')) {
      return route.fulfill({ json: { value: [LINE], '@odata.count': '1' } });
    }
    if (url.includes('/Lines?')) {
      return route.fulfill({ json: { value: [], '@odata.count': '0' } });
    }
    const name = url.split('/invoiced/')[1].split(/[(?]/)[0];
    const eur = url.includes("currency_view='EUR'");
    const askVersion = Number(/expected_version=(\d+)/.exec(url)?.[1]) || null;
    const askRate = /expected_rate_type='?([A-Z]+)'?/.exec(url)?.[1] || null;
    if (name === 'headline') {
      return route.fulfill({ json: eur ? homeEurFigure('invoiced', 41) : homeLocalFigure('invoiced', 41) });
    }
    if (name === 'monthly') {
      if (askVersion) {
        return route.fulfill({ json: {
          ...homeMonthly('invoiced', askVersion, true), eur: { ...eurMonthsBlock(), rate_type: askRate ?? 'EURX' },
        } });
      }
      return route.fulfill({ json: homeMonthly('invoiced', 41, eur) });
    }
    if (name === 'supplierSpend') {
      return route.fulfill({ json: { version: askVersion ?? state.summaryVersion, not_published: [], groups: [],
        eur: { ...eurMonthsBlock(), rate_type: askRate ?? state.summaryRateType } } });
    }
    if (name === 'summary') {
      if (!eur) {
        return route.fulfill({ json: { readiness: 'ready', version: 41, not_published: [], totals: [
          { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '100.00', lines: 2 },
          { company_code: 'T001', basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '20.00', lines: 1 },
        ] } });
      }
      if (state.refuseEur) {
        return route.fulfill({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is available after the next load' } } });
      }
      return route.fulfill({ json: invoicedSummary(state.summaryVersion, state.summaryRateType) });
    }
    return route.fulfill({ json: { value: [] } });
  });
  return { state, seen };
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const byMonth = (page) => page.getByRole('region', { name: 'Month by month' });

async function openOneCompany(page) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await home(page).getByRole('button', { name: /Test Company One/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
}

test('a Group EUR month in the Home table opens the Invoiced Rows EUR slice and Back restores Home', async ({ page }) => {
  const { seen } = await serve(page);
  await openOneCompany(page);
  await expect(byMonth(page).getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  const link = byMonth(page).getByRole('link', { name: 'February 2025' });
  await expect(link).toHaveAttribute('href',
    /#\/report\/invoiced\/rows\?slice=month%3D2025-02%3Bcompany%3DT001%3BrateType%3DEURX%3Bversion%3D41&currency=EUR$/);
  const before = seen.length;
  await link.click();

  await expect(page).toHaveURL(/#\/report\/invoiced\/rows\?slice=month%3D2025-02%3Bcompany%3DT001%3BrateType%3DEURX%3Bversion%3D41&currency=EUR$/);
  const report = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(report).toBeVisible();
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear month' })).toBeVisible();
  await expect(page.locator('.invoiced-month-chip')).toContainText('February 2025');
  await expect(report.getByText('Company: T001')).toBeVisible();
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await expect(rows.getByRole('row', { name: /INV-TEST-1/ })).toContainText(/EUR\s?1,000\.00.*7,500\.00.*DKK.*EURX/);

  await expect.poll(() => {
    const url = seen.find((item) => item.includes('/invoiced/LinesEur?')) ?? '';
    return url.includes('expected_version=41')
      && url.includes('expected_rate_type=EURX')
      && /company_code eq 'T001'/.test(url)
      && /posting_date ge 2025-02-01/.test(url)
      && /posting_date le 2025-02-28/.test(url);
  }).toBe(true);
  const during = seen.slice(before);
  expect(during.some((url) => /\/invoiced\/Lines\?/.test(url))).toBe(false);
  // Invoiced never asks for company-currency figures on this drill.
  expect(during.some((url) => url.includes('/invoiced/summary(') && !url.includes("currency_view='EUR'"))).toBe(false);

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
  await expect(home(page).getByText('Group currency EUR', { exact: true })).toBeVisible();
  await expect(byMonth(page).getByRole('columnheader', { name: 'Invoiced, EUR' })).toBeVisible();
  await expect(byMonth(page).getByRole('link', { name: 'February 2025' })).toBeVisible();
});

test('the monthly amounts dialog in Group EUR links the same month and EUR view without a company', async ({ page }) => {
  const { seen } = await serve(page);
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  const trend = home(page).getByRole('region', { name: 'Monthly trend' });
  await expect(trend.getByRole('heading')).toHaveText('Invoiced and Paid by month');
  await trend.getByRole('button', { name: 'See the monthly amounts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invoiced and Paid by month' });
  const link = dialog.getByRole('link', { name: 'February 2025' });
  await expect(link).toHaveAttribute('href',
    /#\/report\/invoiced\/rows\?slice=month%3D2025-02%3BrateType%3DEURX%3Bversion%3D41&currency=EUR$/);
  await link.click();
  await expect(page).toHaveURL(/#\/report\/invoiced\/rows\?slice=month%3D2025-02%3BrateType%3DEURX%3Bversion%3D41&currency=EUR$/);
  await expect.poll(() => {
    const url = seen.find((item) => item.includes('/invoiced/LinesEur?')) ?? '';
    return url.includes('expected_version=41')
      && url.includes('expected_rate_type=EURX')
      && /posting_date ge 2025-02-01/.test(url)
      && /posting_date le 2025-02-28/.test(url)
      && !/company_code eq/.test(url);
  }).toBe(true);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(home(page).getByText('Group currency EUR', { exact: true })).toBeVisible();
  await expect(home(page).getByRole('region', { name: 'Monthly trend' })).toBeVisible();
  await expect(home(page).getByRole('region', { name: 'Companies', exact: true })).toBeVisible();
});

test('a stale version in the Home link withholds the Invoiced EUR slice until Refresh report loads the live one', async ({ page }) => {
  const { state, seen } = await serve(page);
  await openOneCompany(page);
  state.summaryVersion = 42;
  await byMonth(page).getByRole('link', { name: 'February 2025' }).click();
  const report = page.getByRole('region', { name: 'Invoiced', exact: true });
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await expect(report).toContainText('Version changed');
  await expect(report).toContainText('Previous figures and exports are withheld');
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  expect(seen.some((url) => url.includes('/invoiced/LinesEur?'))).toBe(false);
  expect(seen.some((url) => /\/invoiced\/Lines\?/.test(url))).toBe(false);
  expect(seen.some((url) => url.includes('expected_version='))).toBe(false);

  await page.getByRole('button', { name: 'Refresh report' }).click();
  await expect(rows.getByRole('row', { name: /INV-TEST-1/ })).toBeVisible();
  await expect.poll(() => seen.find((url) => url.includes('/invoiced/LinesEur?')) ?? '').toContain('expected_version=42');
  await expect(page).not.toHaveURL(/version%3D41/);
  await expect(page).toHaveURL(/#\/report\/invoiced\/rows\?slice=month%3D2025-02%3Bcompany%3DT001&currency=EUR$/);
});

test('another rate type in the server answer is withheld for the Home EUR link, never shown under its rate type', async ({ page }) => {
  const { state, seen } = await serve(page);
  await openOneCompany(page);
  state.summaryRateType = 'M';
  await byMonth(page).getByRole('link', { name: 'February 2025' }).click();
  const report = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(report).toContainText('Version changed');
  await expect(report).toContainText('Previous figures and exports are withheld');
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toHaveCount(0);
  expect(seen.some((url) => url.includes('/invoiced/LinesEur?'))).toBe(false);
  expect(seen.some((url) => /\/invoiced\/Lines\?/.test(url))).toBe(false);
});

test('a refused EUR view on the Home link shows the reason and never falls back to local amounts', async ({ page }) => {
  const { state, seen } = await serve(page);
  await openOneCompany(page);
  state.refuseEur = true;
  const before = seen.length;
  await byMonth(page).getByRole('link', { name: 'February 2025' }).click();
  const report = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(report).toContainText('EUR is available after the next load');
  await expect(report).toContainText('No figure is shown in Group EUR');
  await expect(page.getByText('Invoiced totals', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  const during = seen.slice(before);
  expect(during.some((url) => /\/invoiced\/Lines\?/.test(url))).toBe(false);
  expect(during.some((url) => url.includes('/invoiced/summary(') && !url.includes("currency_view='EUR'"))).toBe(false);
});
