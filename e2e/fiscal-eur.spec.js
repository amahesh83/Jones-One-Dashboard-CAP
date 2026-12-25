// Fiscal Trend in group currency EUR (decision 37). The EUR answers are made up and shaped as srv/fiscal-service.cds
// gives them: the server alone converts and adds. Company currency comes from the synthetic test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const period = (year, number, origin, figures) => ({ fiscal_year: year, fiscal_period: number, basis: 'EUR', currency: 'EUR', origin, ...figures });

function trend({ rateType = 'EURX', incomplete = false, head = {} } = {}) {
  const whole = incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3);
  return {
    version: 4, not_published: [], no_activity: [], ...head,
    rows: [
      period('2024', 12, 'PO', cell('ready', '1234.50', 2)),
      period('2025', 1, 'PO', incomplete ? cell('none', null, 1, 1) : cell('ready', '3000.00', 1)),
      period('2025', 13, 'NON_PO', cell('ready', '86.50', 1)),
    ],
    eur: {
      rate_type: rateType, date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
      ...whole,
      companies: [
        { company_code: 'S001', ...cell('ready', '1234.50', 2) },
        { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
      ],
      // As the server gives them: each company's amounts, and the same over all of them under an empty company.
      not_converted: incomplete ? ['S002', ''].map((company_code) => ({ company_code, currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' })) : [],
    },
  };
}

const ROW = { version: 4, fiscal_year: '2025', fiscal_period: 1, rate_type: 'EURX', currency: 'EUR', origin: 'PO', lines: 1 };
const ROWS = [
  { ...ROW, company_code: 'S001', amount_eur: '3000.00', lines_without_rate: 0 },
  { ...ROW, company_code: 'S002', amount_eur: null, lines_without_rate: 1 },
];

// Only the reads that ask for EUR are answered here; the rest goes to the test server.
async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/fiscal-periods/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/PeriodsEur?')) {
      seen.push(url);
      return route.fulfill({ json: { value: ROWS, '@odata.count': '2' } });
    }
    if (!url.includes("currency_view='EUR'")) return route.continue();
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: trend(typeof options === 'function' ? options() : options) });
  });
}

async function openAll(page) {
  await page.goto('/#/report/fiscal-trend');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Fiscal period trend', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const periods = (page) => page.getByRole('region', { name: 'Fiscal periods in EUR' });
const figure = (page) => page.getByText('All fiscal periods, group currency EUR').locator('..');

test('Group EUR shows the total, the companies and the periods, and no other currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/fiscal-trend\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(page.getByRole('region', { name: 'Companies in EUR' })).toContainText(/3,086\.50/);
  await expect(periods(page).getByRole('row', { name: /2025 \/ 13/ })).toContainText(/No PO.*EUR\s?86\.50/);
  await expect(page.getByLabel('Amount basis')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Fiscal period series' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toHaveCount(0);

  await page.getByRole('textbox', { name: 'Fiscal year' }).fill('2024');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await expect(periods(page).getByRole('row', { name: /2024 \/ 12/ })).toContainText(/1,234\.50/);
  await expect(periods(page).getByRole('row', { name: /2025/ })).toHaveCount(0);
  // The total stays over all years, and the page says so.
  await expect(figure(page)).toContainText('not only the chosen year');

  await report(page).getByRole('tab', { name: 'Rows' }).click();
  const rows = report(page).getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: /S001/ })).toContainText(/EUR\s?3,000\.00/);
  // A row is a sum: without a rate it is said to be incomplete, with the lines behind it, and never shown as zero.
  await expect(rows.getByRole('row', { name: /S002/ })).toContainText(/Incomplete.*1 line has no EUR rate/);
  // The values go unquoted in the address of the rows: a quoted one would be read as part of the value.
  expect(seen.filter((url) => url.includes('PeriodsEur')).at(-1)).toContain('companies=all&expected_version=4&expected_rate_type=EURX');
  expect(seen.filter((url) => url.includes('PeriodsEur')).at(-1)).toContain("fiscal_year eq '2024'");

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/fiscal-trend$/);
  await expect(page.getByText('All fiscal periods, group currency EUR')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lines without a rate and unpublished companies are said in words', async ({ page }) => {
  await serve(page, { options: { incomplete: true, head: { not_published: ['S005'], no_activity: ['S003'] } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText('Incomplete');
  await expect(figure(page)).toContainText(/NOK\s?900\.00/);
  await expect(page.getByRole('note').filter({ hasText: 'Not published: S005.' }).first()).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'the load found no invoices for: S003' }).first()).toBeVisible();
  const none = periods(page).getByRole('row', { name: /2025 \/ 01/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed'],
  ['SourceNotPublished', 'Nothing is published for this selection, so there is no EUR view.']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/fiscal-trend?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('All fiscal periods, group currency EUR')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/fiscal-trend$/);
    await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  });
}

test('the export asks for the shown version and rate type, and a changed rate type reloads and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, { options: () => ({ rateType }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  rateType = 'M';
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  const asked = [];
  await page.route('**/odata/v4/fiscal-periods/exportPeriodsEur**', (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } });
  });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
  expect(asked[0]).toContain("companies='all',format='csv',expected_version=4,expected_rate_type='EURX'");
});

test('an export that finds a newer version withholds the EUR figures until the report is refreshed', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await page.route('**/odata/v4/fiscal-periods/exportPeriodsEur**', (route) => route.fulfill({ status: 409,
    json: { error: { code: 'VersionChanged', message: 'The data version changed' } } }));
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page)).toContainText('Previous figures are withheld.');
  await expect(page.getByText('All fiscal periods, group currency EUR')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(currency(page).getByRole('button', { name: 'Company currency', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
});
