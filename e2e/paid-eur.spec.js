// Paid in group currency EUR (decision 37). The EUR answers are made up and shaped as srv/paid-service.cds gives them:
// the server alone converts and adds. Company currency figures come from the synthetic test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-01', covered_to: '2025-12', not_published: [], down_payments_only: [] };
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function summary({ rateType = 'EURX', incomplete = false, head = {} } = {}) {
  return {
    ...HEAD, ...head,
    totals: [],
    eur: {
      rate_type: rateType, date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
      ...(incomplete ? cell('incomplete', '1234.50', 2, 1) : cell('ready', '4321.00', 3)),
      companies: [
        { company_code: 'S001', ...cell('ready', '1234.50', 2) },
        { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
      ],
      not_converted: incomplete ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    },
  };
}

const LINE = { version: 3, month: '2025-02', entry_class: 'VENDOR_PAYMENT', source_year: '2025', line_key: '001', rate_type: 'EURX', currency: 'EUR' };
const LINES = [
  { ...LINE, company_code: 'S001', payment_key: 'PAY-TEST-1', event_key: 'EV-1', amount_eur: '1234.50', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-02-02', rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX', rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1 },
  { ...LINE, company_code: 'S002', payment_key: 'PAY-TEST-2', event_key: 'EV-2', amount_eur: null, eur_status: 'missing_rate', original_amount: '900.00', original_currency: 'NOK', eur_date: '2025-02-03' },
];

// Only the reads that ask for EUR are answered here; company currency goes to the test server.
async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/paid/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) {
      seen.push(url);
      return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    }
    if (!url.includes("currency_view='EUR'")) return route.continue();
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: summary(typeof options === 'function' ? options() : options) });
  });
}

async function openAll(page) {
  await page.goto('/#/report/paid');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Paid report', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const companies = (page) => page.getByRole('region', { name: 'Paid in EUR by company' });

test('Group EUR shows the total, the companies and the lines, and no company-currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/paid\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Paid, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(companies(page).getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await expect(rows.getByRole('row', { name: /PAY-TEST-1/ })).toContainText(/EUR\s?1,234\.50.*9,200\.00.*DKK.*EURX/);
  await expect(rows.getByRole('row', { name: /PAY-TEST-2/ })).toContainText('No EUR rate');
  expect(seen.find((url) => url.includes('LinesEur'))).toContain('companies=all&expected_version=3&expected_rate_type=EURX');
  // No company or document figure stands on the EUR page.
  await expect(page.getByRole('list', { name: 'Paid by company and currency' })).toHaveCount(0);
  await expect(page.getByText('Net Paid withheld', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Paid chart' })).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/paid$/);
  await expect(page.getByText('Paid, group currency EUR')).toHaveCount(0);
  await expect(page.getByText('Net Paid withheld', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lines without a rate, down payments alone and unpublished companies are said in words', async ({ page }) => {
  await serve(page, { options: { incomplete: true, head: { down_payments_only: ['S003', 'S004'], not_published: ['S005'], readiness: 'partial' } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  const figure = page.getByText('Paid, group currency EUR').locator('..');
  await expect(figure).toContainText('Incomplete');
  await expect(figure).toContainText(/NOK\s?900\.00/);
  await expect(page.getByRole('note').filter({ hasText: 'Down payments only, so no Paid figure: S003, S004.' }).first()).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'Not published: S005.' }).first()).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'Only part of the selected months is published.' }).first()).toBeVisible();
  const none = companies(page).getByRole('row', { name: /S002/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
});

test('a company with down payments alone, and no other, has no EUR figure at all', async ({ page }) => {
  const nothing = summary({ head: { down_payments_only: ['S001'] } });
  Object.assign(nothing.eur, cell('ready', null, 0), { companies: [] });
  await serve(page, { refuse: () => ({ json: nothing }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('Down payments only, so no Paid figure: S001.')).toBeVisible();
  await expect(page.getByText('Paid, group currency EUR')).toHaveCount(0);
  await expect(report(page)).not.toContainText('0.00 in EUR');
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed'],
  ['SourceNotPublished', 'Nothing is published for this selection, so there is no EUR view.']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/paid?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Paid, group currency EUR')).toHaveCount(0);
    await expect(report(page)).not.toContainText('could not be loaded');
    await expect(report(page)).not.toContainText('EUR could not be checked');
    await expect(report(page).getByRole('alert')).toHaveCount(0);
    await expect(report(page).getByText(/0\.00/)).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Paid by company and currency' })).toHaveCount(0);
    await expect(page.getByText('Net Paid withheld', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/paid$/);
    await expect(page.getByText('Net Paid withheld', { exact: true })).toBeVisible();
  });
}

test('a rate type changed by the administrator reloads the page at the new one and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, { options: () => ({ rateType }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  // A date range for the export, which is by event month.
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByLabel('Period', { exact: true }).selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2025-01-01');
  await dialog.getByLabel('Posted to').fill('2025-12-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  rateType = 'M';
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  const asked = [];
  await page.route('**/odata/v4/paid/exportLinesEur**', (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } });
  });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
  expect(asked[0]).toContain("date_from='2025-01',date_to='2025-12',format='csv',expected_version=3,expected_rate_type='EURX'");
});

test('a refused EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByLabel('Period', { exact: true }).selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2025-01-01');
  await dialog.getByLabel('Posted to').fill('2025-12-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByText('Paid, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  let refuse = true;
  await page.route('**/odata/v4/paid/exportLinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' })));
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(page.getByText('Paid, group currency EUR')).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Paid in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Paid, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Paid in EUR by company' })).toBeVisible();
});
