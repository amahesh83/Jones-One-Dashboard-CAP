// Commitment Ageing in group currency EUR (decision 37). Every answer is made up and shaped as
// srv/commitment-ageing-service.cds gives it: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 12;
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const EUR = { basis: 'EUR', currency: 'EUR' };

const COVERAGE = [{
  version: VERSION, company_code: 'S001', business_date: '2026-12-10', time_zone: 'Europe/London',
  metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'NB', included_states: 'OPEN', included_lines: 2,
  lines_outside_window: 5, lines_truncated: false,
}];
const GROUPS = [{
  version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'NOK', category: 'NB', bucket: '0-30',
  open_commitment: '9200.00', lines: 2,
}];

function summary(companies, { rateType = 'EURX', incomplete = false } = {}) {
  const all = [
    { company_code: 'S001', ...cell('ready', '1234.50', 2) },
    { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
  ];
  const chosen = companies === 'S001' ? all.slice(0, 1) : all;
  const overall = companies === 'S001' ? cell('ready', '1234.50', 2)
    : incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3);
  return {
    readiness: 'ready', version: VERSION, key_date: '2026-12-10', not_published: ['S006'],
    coverage: chosen.map(({ company_code }) => ({
      company_code, included_lines: 2, lines_outside_window: company_code === 'S001' ? 5 : 0, lines_truncated: false,
    })),
    band_totals: [
      { ...EUR, bucket: '0-30', ...cell('ready', '1111.00', 2) },
      { ...EUR, bucket: '91+', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3210.00', 1)) },
    ],
    totals: chosen.map((row) => ({ ...EUR, ...row })),
    bands: [], currency_totals: [{ ...EUR, ...overall }],
    eur: {
      rate_type: rateType, date_rule: 'rate at key date', oldest_rate: '2026-06-01', used_types: [], from_eur: [],
      ...overall, companies: chosen,
      not_converted: incomplete && companies !== 'S001' ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    },
  };
}

function groups({ rateType = 'EURX', incomplete = false } = {}) {
  const row = (company_code, category, bucket, amount_eur, lines, lines_without_rate = 0) => ({
    version: VERSION, rate_type: rateType, company_code, category, bucket, amount_eur, lines, lines_without_rate,
    eur_status: !lines_without_rate ? 'ready' : amount_eur === null ? 'none' : 'incomplete',
  });
  return [
    row('S001', 'NB', '0-30', '1111.00', 1),
    row('S001', 'NB', '31-60', '123.50', 1),
    incomplete ? row('S002', 'ZB', '91+', null, 1, 1) : row('S002', 'ZB', '91+', '3086.50', 1),
  ];
}

async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/commitment-ageing/**', (route) => {
    const url = decodeURIComponent(route.request().url()).replaceAll('+', ' ');
    const current = typeof options === 'function' ? options() : options;
    const rows = (value) => route.fulfill({ json: { value, '@odata.count': String(value.length) } });
    if (url.includes('/Coverage?')) return rows(COVERAGE);
    if (url.includes('/Groups?')) return rows(GROUPS);
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    if (url.includes('/GroupsEur?')) return rows(groups(current));
    if (url.includes('/summary(')) return route.fulfill({ json: summary(/companies='([^']*)'/.exec(url)?.[1], current) });
    if (url.includes('/export')) return route.fulfill({ contentType: 'application/octet-stream', body: 'made-up' });
    return route.continue();
  });
}

async function openAll(page) {
  await page.goto('/#/report/commitment-ageing');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Commitment Ageing report' });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const companies = (page) => page.getByRole('region', { name: 'Open commitment in EUR by company' });
const bands = (page) => page.getByRole('region', { name: 'Open commitment in EUR by age band' });
const eurGroups = (page) => page.getByRole('region', { name: 'Commitment Ageing EUR groups table' });
const figure = (page) => page.getByText('Open commitment, group currency EUR').locator('..');
const openInEur = async (page) => {
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(eurGroups(page)).toBeVisible();
};

test('Group EUR shows the total, companies, age bands and groups, and no company-currency amount', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await expect(report(page)).toContainText('9,200.00');
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/commitment-ageing\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, rate at key date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Not published, so not in these figures: S006.')).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(companies(page).getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  await expect(bands(page).getByRole('row', { name: /91\+/ })).toContainText(/EUR\s?3,210\.00/);
  await expect(page.getByRole('region', { name: 'Lines counted by company' }).getByRole('row', { name: /S001/ })).toContainText('5');
  await expect(eurGroups(page).getByRole('row', { name: /S001.*31-60/ })).toContainText(/EUR\s?123\.50/);
  await expect(report(page)).not.toContainText('9,200.00');
  await expect(report(page).getByRole('combobox', { name: 'Currency' })).toHaveCount(0);
  expect(seen.find((url) => url.includes('/GroupsEur?'))).toMatch(/expected_version=12.*expected_rate_type=EURX/);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/commitment-ageing$/);
  await expect(page.getByText('Open commitment, group currency EUR')).toHaveCount(0);
  await expect(report(page)).toContainText('9,200.00');
  expect(errors).toEqual([]);
});

test('lines left out make the total incomplete, and a company, band or group with none converted never reads zero', async ({ page }) => {
  await serve(page, { options: { incomplete: true } });
  await openInEur(page);
  await expect(figure(page)).toContainText('Incomplete');
  await expect(figure(page)).toContainText(/NOK\s?900\.00/);
  for (const row of [
    companies(page).getByRole('row', { name: /S002/ }),
    bands(page).getByRole('row', { name: /91\+/ }),
    eurGroups(page).getByRole('row', { name: /S002/ }),
  ]) {
    await expect(row).toContainText('Incomplete');
    await expect(row).not.toContainText(/EUR\s?0\.00/);
  }
});

test('a company filter narrows the figures; an age bucket filter narrows the group rows and says so', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openInEur(page);
  await report(page).getByRole('combobox', { name: 'Age bucket' }).selectOption({ label: '0-30' });
  await expect.poll(() => seen.some((url) => url.includes('/GroupsEur?') && url.includes("bucket eq '0-30'"))).toBe(true);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(figure(page)).toContainText('All categories and age bands. The total, the companies and the age bands are not narrowed to 0-30');
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await report(page).getByRole('combobox', { name: 'Company' }).selectOption('S001');
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(figure(page)).toContainText(/EUR\s?1,234\.50/);
  expect(seen.some((url) => url.includes("/summary(companies='S001',currency_view='EUR')"))).toBe(true);
});

async function exportFile(page, name, button) {
  const download = page.waitForEvent('download');
  await report(page).getByRole('group', { name: `Export Commitment Ageing ${name}`, exact: true })
    .getByRole('button', { name: button }).click();
  return (await download).suggestedFilename();
}

test('EUR exports name their version, and the groups ask for the rate type on screen', async ({ page }) => {
  const seen = [];
  await serve(page, { seen });
  await openInEur(page);
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  expect(await exportFile(page, 'groups in EUR', 'CSV')).toBe('jod_commitment-ageing-groups-eur_v12.csv');
  expect(await exportFile(page, 'coverage', 'Excel')).toBe('jod_commitment-ageing-coverage_v12.xlsx');
  expect(seen.find((url) => url.includes('/exportGroupsEur('))).toMatch(/expected_version=12,expected_rate_type='EURX'\)/);
  expect(seen.find((url) => url.includes('/exportCoverage('))).toMatch(/expected_version=12\)/);
});

test('a version changed while exporting in EUR says so, withholds the figures and refreshes', async ({ page }) => {
  let changed = true;
  await serve(page, {
    refuse: (url) => (changed && url.includes('/exportGroupsEur(')
      ? { status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } } : null),
  });
  await openInEur(page);
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await report(page).getByRole('group', { name: 'Export Commitment Ageing groups in EUR', exact: true })
    .getByRole('button', { name: 'CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('data version changed');
  await expect(report(page).getByRole('group', { name: /^Export Commitment Ageing/ })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(eurGroups(page)).toHaveCount(0);
  await expect(page.getByText('Open commitment, group currency EUR')).toHaveCount(0);
  changed = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(eurGroups(page)).toBeVisible();
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/commitment-ageing?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Open commitment, group currency EUR')).toHaveCount(0);
    await choose(page, 'Company currency');
    await expect(page).toHaveURL(/#\/report\/commitment-ageing$/);
    await expect(report(page)).toContainText('9,200.00');
  });
}

test('AUD-201: Commitment Ageing fits a 390px phone in company currency and Group EUR, with wide EUR tables scrolling inside their regions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page);
  await openAll(page);
  await expect(report(page)).toContainText('9,200.00');
  const overflow = () => page.evaluate(() => ({
    viewport: globalThis.innerWidth,
    document: globalThis.document.documentElement.scrollWidth,
    body: globalThis.document.body.scrollWidth,
  }));
  const company = await overflow();
  expect(company.document, 'company currency fits 390px').toBeLessThanOrEqual(company.viewport);
  expect(company.body, 'company currency body fits 390px').toBeLessThanOrEqual(company.viewport);

  await choose(page, 'Group EUR');
  await expect(eurGroups(page)).toBeVisible();
  const eur = await overflow();
  expect(eur.document, 'Group EUR fits 390px').toBeLessThanOrEqual(eur.viewport);
  expect(eur.body, 'Group EUR body fits 390px').toBeLessThanOrEqual(eur.viewport);

  for (const name of ['Open commitment in EUR by company', 'Open commitment in EUR by age band', 'Lines counted by company']) {
    const region = page.getByRole('region', { name });
    await expect(region).toBeVisible();
    await expect(region).toHaveAttribute('tabindex', '0');
    const style = await region.evaluate((el) => globalThis.getComputedStyle(el).overflowX);
    expect(['auto', 'scroll'], `${name} scrolls sideways`).toContain(style);
  }
  const coverage = page.getByRole('region', { name: 'Lines counted by company' });
  const dims = await coverage.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  expect(dims.scrollWidth, 'wide EUR table overflows its region, not the page').toBeGreaterThan(dims.clientWidth);
  await coverage.evaluate((el) => { el.scrollLeft = 0; });
  await coverage.focus();
  await expect(coverage).toBeFocused();
  await coverage.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  expect(await coverage.evaluate((el) => el.scrollLeft), 'table can be scrolled into view').toBeGreaterThan(0);
  expect((await overflow()).document, 'scrolling the table does not widen the page').toBeLessThanOrEqual(390);
  await page.getByRole('region', { name: 'Open commitment in EUR by age band' }).scrollIntoViewIfNeeded();
  await expect(report(page)).toBeVisible();
});

test('a rate type changed by the administrator reloads the figures at the new one and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, {
    options: () => ({ rateType }),
    refuse: (url) => (rateType === 'M' && url.includes('expected_rate_type=EURX')
      ? { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } } : null),
  });
  await openInEur(page);
  rateType = 'M';
  // The next read of the groups meets the new type.
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByText('EUR, rate type M, rate at key date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
});
