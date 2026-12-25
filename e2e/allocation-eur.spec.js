// Allocation in group currency EUR (decision 37). Every answer is made up and shaped as srv/allocation-service.cds
// gives it: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 7;
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

const COVERAGE = [{ version: VERSION, company_code: 'S001', source_line_count: 2, account_row_count: 3 }];
const COMPANY_SUMMARY = {
  readiness: 'ready', version: VERSION, not_published: [],
  totals: [{
    company_code: 'S001', basis: 'DOCUMENT', currency: 'NOK', source_line_count: 2, allocated_share_count: 3,
    unassigned_line_count: 0, source_total: '9200.000000000', allocated_total: '9200.000000000',
  }],
};
const GROUPS = [{
  version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'NOK', category: 'K', source_line_count: 2,
  allocated_share_count: 3, unassigned_line_count: 0, source_total: '9200.00', allocated_total: '9200.00',
}];
const OPTIONS = { version: VERSION, companies: ['S001', 'S002'], bases: ['DOCUMENT'], currencies: ['NOK'], categories: ['K'] };

function summary({ rateType = 'EURX', incomplete = false } = {}) {
  const companies = [
    { company_code: 'S001', ...cell('ready', '1234.50', 2) },
    { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
  ];
  const overall = incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3);
  return {
    readiness: 'ready', version: VERSION, not_published: ['S006'], totals: [],
    eur: {
      rate_type: rateType, date_rule: 'order date', oldest_rate: '2026-06-01', used_types: [], from_eur: [], ...overall,
      companies,
      not_converted: incomplete ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    },
  };
}

function groups({ rateType = 'EURX', incomplete = false } = {}) {
  const row = (company_code, amount_eur, source_line_count, lines_without_rate = 0) => ({
    version: VERSION, rate_type: rateType, company_code, category: 'K', amount_eur, source_line_count,
    allocated_share_count: source_line_count, unassigned_line_count: 0, lines_without_rate,
    eur_status: !lines_without_rate ? 'ready' : amount_eur === null ? 'none' : 'incomplete',
  });
  return [row('S001', '1234.50', 2), incomplete ? row('S002', null, 1, 1) : row('S002', '3086.50', 1)];
}

function lines({ rateType = 'EURX', incomplete = false } = {}) {
  const row = (company_code, document_key, amount_eur, original_amount) => ({
    version: VERSION, rate_type: rateType, company_code, document_key, line_key: '00010', account_line: '01',
    category: 'K', cost_center: 'CC-1', eur_status: amount_eur === null ? 'missing_rate' : 'converted', amount_eur,
    original_amount, original_currency: 'NOK', rate: amount_eur === null ? null : '11.5', rate_valid_from: '2026-05-01',
    rate_type_used: rateType, rate_direction: 'normal', rate_factor_from: 1, rate_factor_to: 1, eur_date: '2026-05-04',
  });
  return [
    row('S001', '4500000001', '1234.50', '14196.75'),
    row('S002', '4500000002', incomplete ? null : '3086.50', '900.00'),
  ];
}

async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/allocation/**', (route) => {
    const url = decodeURIComponent(route.request().url()).replaceAll('+', ' ');
    const current = typeof options === 'function' ? options() : options;
    const rows = (value) => route.fulfill({ json: { value, '@odata.count': String(value.length) } });
    if (url.includes('/Coverage?')) return rows(COVERAGE);
    if (url.includes('/Groups?')) return rows(GROUPS);
    if (url.includes('/Lines?')) return rows([]);
    if (url.includes('/filterOptions(')) return route.fulfill({ json: OPTIONS });
    if (url.includes('/summary(') && !url.includes("currency_view='EUR'")) return route.fulfill({ json: COMPANY_SUMMARY });
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    if (url.includes('/GroupsEur?')) return rows(groups(current));
    if (url.includes('/LinesEur?')) return rows(lines(current));
    if (url.includes('/summary(')) return route.fulfill({ json: summary(current) });
    if (url.includes('Eur(')) return route.fulfill({ contentType: 'application/octet-stream', body: 'made-up' });
    return route.continue();
  });
}

async function openAll(page) {
  await page.goto('/#/report/allocation');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Allocation report' });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const companies = (page) => page.getByRole('region', { name: 'Allocated in EUR by company' });
const eurGroups = (page) => page.getByRole('region', { name: 'Allocation EUR groups table' });
const eurLines = (page) => page.getByRole('region', { name: 'Allocation EUR share lines table' });
const figure = (page) => page.getByText('Allocated, group currency EUR').locator('..');

test('Group EUR shows the total, companies, groups and share lines, and no company-currency amount', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await expect(report(page)).toContainText(/NOK\s?9,200\.00/);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/allocation\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, order date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Not published, so not in these figures: S006.')).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(companies(page).getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  await expect(eurGroups(page).getByRole('row', { name: /S001.*K/ })).toContainText(/EUR\s?1,234\.50/);
  await expect(report(page)).not.toContainText('9,200.00');

  await report(page).getByRole('tab', { name: 'Rows' }).click();
  const line = eurLines(page).getByRole('row', { name: /4500000001/ });
  await expect(line).toContainText(/EUR\s?1,234\.50/);
  await expect(line).toContainText('14,196.75');
  await expect(line).toContainText('11.5');
  expect(seen.find((url) => url.includes('/GroupsEur?'))).toMatch(/expected_version=7.*expected_rate_type=EURX/);
  expect(seen.find((url) => url.includes('/LinesEur?'))).toMatch(/expected_version=7.*expected_rate_type=EURX/);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/allocation\/rows$/);
  await expect(page.getByText('Allocated, group currency EUR')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Allocation groups rows table' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lines left out make the total incomplete, and a company, group or line with none converted never reads zero', async ({ page }) => {
  await serve(page, { options: { incomplete: true } });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText('Incomplete');
  await expect(figure(page)).toContainText(/NOK\s?900\.00/);
  const company = companies(page).getByRole('row', { name: /S002/ });
  await expect(company).toContainText('Incomplete');
  await expect(company).not.toContainText(/EUR\s?0\.00/);
  const group = eurGroups(page).getByRole('row', { name: /S002/ });
  await expect(group).toContainText('1 line has no EUR rate');
  await expect(group).not.toContainText(/EUR\s?0\.00/);
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  const line = eurLines(page).getByRole('row', { name: /4500000002/ });
  await expect(line).toContainText('No EUR rate');
  await expect(line).not.toContainText(/EUR\s?0\.00/);
});

test('the EUR export names its version and asks for the rate type on screen', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(eurGroups(page)).toBeVisible();
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  const group = report(page).getByRole('group', { name: 'Export Allocation share lines in eur' });
  await group.getByRole('button', { name: 'Export CSV' }).click();
  const dialog = page.getByRole('dialog', { name: /Export Share lines in EUR/ });
  await expect(dialog).toContainText('Version 7');
  await expect(dialog).toContainText('jod_allocation-lines-eur_v7.csv');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_allocation-lines-eur_v7.csv');
  expect(seen.find((url) => url.includes('/exportLinesEur('))).toMatch(/expected_version=7,expected_rate_type='EURX'\)/);
});

test('a version changed while exporting in EUR says so, withholds the figures and refreshes', async ({ page }) => {
  let changed = true;
  await serve(page, {
    refuse: (url) => (changed && url.includes('/exportLinesEur(')
      ? { status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } } : null),
  });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(eurGroups(page)).toBeVisible();
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await report(page).getByRole('group', { name: 'Export Allocation share lines in eur' })
    .getByRole('button', { name: 'Export CSV' }).click();
  await page.getByRole('dialog', { name: /Export Share lines in EUR/ }).getByRole('button', { name: 'Download CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('The publication version changed');
  await expect(report(page).getByRole('group', { name: /^Export Allocation/ })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(eurGroups(page)).toHaveCount(0);
  await expect(page.getByText('Allocated, group currency EUR')).toHaveCount(0);
  changed = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Allocated, group currency EUR')).toBeVisible();
  await expect(eurGroups(page)).toBeVisible();
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/allocation?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Allocated, group currency EUR')).toHaveCount(0);
    await choose(page, 'Company currency');
    await expect(page).toHaveURL(/#\/report\/allocation$/);
    await expect(report(page)).toContainText(/NOK\s?9,200\.00/);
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
  await expect(page.getByText('EUR, rate type EURX, order date', { exact: true })).toBeVisible();
  rateType = 'M';
  // The next read of the groups meets the new type.
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByText('EUR, rate type M, order date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
});
