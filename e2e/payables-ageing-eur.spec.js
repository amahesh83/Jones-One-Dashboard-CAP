// Payables Ageing in group currency EUR (decision 37). Every answer is made up and shaped as
// srv/payables-ageing-service.cds gives it: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 12;
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function totals({ rateType = 'EURX', incomplete = false } = {}) {
  const companies = [
    { company_code: 'S001', ...cell('ready', '1234.50', 2) },
    { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
    // Published with nothing open.
    { company_code: 'S005', ...cell('ready', '0.00', 0) },
  ];
  const overall = incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3);
  return {
    version: VERSION, not_published: ['S006'], totals: [...companies, { company_code: '', ...overall }],
    eur: {
      rate_type: rateType, date_rule: 'rate at key date', oldest_rate: '2026-06-01', used_types: [], from_eur: [], ...overall,
      companies,
      not_converted: incomplete ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    },
  };
}

function groups({ rateType = 'EURX', incomplete = false } = {}) {
  const row = (company_code, bucket, amount_eur, line_count, lines_without_rate = 0) => ({
    version: VERSION, rate_type: rateType, company_code, bucket, age_basis: 'posting_date', as_of: '2026-06-30', amount_eur,
    currency: 'EUR', line_count, lines_without_rate,
    eur_status: !lines_without_rate ? 'ready' : amount_eur === null ? 'none' : 'incomplete',
  });
  return [
    row('S001', '0-30', '1000.00', 1), row('S001', 'MIGRATED', '234.50', 1),
    incomplete ? row('S002', '91+', null, 1, 1) : row('S002', '91+', '3086.50', 1),
  ];
}

const COVERAGE = [{
  version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'NOK', age_basis: 'posting_date', as_of: '2026-06-30',
  source_rows: 2, open_rows: 2, cleared_rows: 0, eligible_rows: 2, zero_open_rows: 0,
}];
const GROUPS = [{
  version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'NOK', bucket: '0-30', age_basis: 'posting_date',
  as_of: '2026-06-30', total_text: '9200.00', line_count: 2,
}];

async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/payables-ageing/**', (route) => {
    const url = decodeURIComponent(route.request().url()).replaceAll('+', ' ');
    const current = typeof options === 'function' ? options() : options;
    if (url.includes('/Coverage?')) return route.fulfill({ json: { value: COVERAGE } });
    if (url.includes('/Groups?')) return route.fulfill({ json: { value: GROUPS } });
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    if (url.includes('/GroupsEur?')) {
      const value = groups(current);
      return route.fulfill({ json: { value, '@odata.count': String(value.length) } });
    }
    if (url.includes('/totalsEur(')) return route.fulfill({ json: totals(current) });
    return route.continue();
  });
}

async function openAll(page) {
  await page.goto('/#/report/payables-ageing');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Payables Ageing report' });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const companies = (page) => page.getByRole('region', { name: 'Open invoices in EUR by company' });
const ageGroups = (page) => page.getByRole('region', { name: 'Age-bucket groups' }).first();
const coverage = (page) => page.getByRole('region', { name: 'Payables Ageing coverage table' });

test('Group EUR shows the total, companies and age groups, and no company-currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await expect(coverage(page)).toBeVisible();
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/payables-ageing\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, rate at key date', { exact: true })).toBeVisible();
  await expect(report(page)).toContainText('As-of snapshot · 30 Jun 2026');
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(report(page)).toContainText('Only documents of the loaded year are included, so unpaid invoices from earlier years are missing.');
  await expect(report(page)).not.toContainText('All age groups.');
  await expect(page.getByText('Not published, so not in these figures: S006.')).toBeVisible();
  await expect(page.getByText('Open invoices, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(companies(page).getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  // Nothing open is a figure: 0.00.
  await expect(companies(page).getByRole('row', { name: /S005/ })).toContainText(/EUR\s?0\.00/);
  await expect(ageGroups(page).getByRole('row', { name: /S001.*0-30/ })).toContainText(/EUR\s?1,000\.00.*posting_date.*30 Jun 2026/);
  await expect(ageGroups(page).getByRole('row', { name: /Migration items/ })).toContainText('not aged: posting date is the upload day');
  await expect(coverage(page)).toHaveCount(0);
  await expect(report(page)).not.toContainText('9,200.00');
  expect(seen.find((url) => url.includes('/GroupsEur?'))).toMatch(/expected_version=12.*expected_rate_type=EURX/);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/payables-ageing$/);
  await expect(page.getByText('Open invoices, group currency EUR')).toHaveCount(0);
  await expect(coverage(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('a total with lines left out is incomplete, and a company or group with none converted never reads zero', async ({ page }) => {
  await serve(page, { options: { incomplete: true } });
  await openAll(page);
  await choose(page, 'Group EUR');
  const figure = page.getByText('Open invoices, group currency EUR').locator('..');
  await expect(figure).toContainText('Incomplete');
  await expect(figure).toContainText(/NOK\s?900\.00/);
  const none = companies(page).getByRole('row', { name: /S002/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
  const group = ageGroups(page).getByRole('row', { name: /S002/ });
  await expect(group).toContainText('1 line has no EUR rate');
  await expect(group).not.toContainText(/EUR\s?0\.00/);
});

test('a company and an age bucket filter apply in EUR too; basis and currency do not', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await page.getByRole('button', { name: /Filter rows by company S001/ }).click();
  seen.length = 0;
  await choose(page, 'Group EUR');
  await expect(ageGroups(page)).toBeVisible();
  await expect.poll(() => seen.find((url) => url.includes('/totalsEur(companies=\'S001\')')) ?? '').not.toBe('');
  await expect.poll(() => seen.find((url) => url.includes('/GroupsEur?')) ?? '').toMatch(/companies=S001.*bucket eq '0-30'/);
  await expect(report(page).getByRole('button', { name: /Remove Company filter/ })).toBeVisible();
  await expect(report(page).getByRole('button', { name: /Remove Age bucket filter/ })).toBeVisible();
  // The total under that chip covers every age group, and says so.
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByText('Open invoices, group currency EUR').locator('..'))
    .toContainText('All age groups. The total and the companies are not narrowed to');
  await expect(report(page).getByRole('button', { name: /Remove (Basis|Currency) filter/ })).toHaveCount(0);
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/payables-ageing?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Open invoices, group currency EUR')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/payables-ageing$/);
    await expect(coverage(page)).toBeVisible();
  });
}

test('a rate type changed by the administrator reloads the figures at the new one and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, {
    options: () => ({ rateType }),
    refuse: (url) => (rateType === 'M' && url.includes('expected_rate_type=EURX')
      ? { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } } : null),
  });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, rate at key date', { exact: true })).toBeVisible();
  rateType = 'M';
  // The next read of the age groups meets the new type.
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByText('EUR, rate type M, rate at key date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
});
