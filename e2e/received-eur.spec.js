// Received in group currency EUR (decision 37). The EUR answers are made up and shaped as srv/received-service.cds gives
// them: the server alone converts and adds. Company and document currency come from the synthetic test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-01-02', covered_to: '2025-12-30', not_published: [] };
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function totals({ rateType = 'EURX', incomplete = false, head = {} } = {}) {
  const whole = incomplete ? cell('incomplete', '1234.50', 2, 1) : cell('ready', '4321.00', 3);
  const companies = [
    { company_code: 'S001', ...cell('ready', '1234.50', 2) },
    { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
  ];
  return {
    ...HEAD, ...head,
    totals: [...companies, { company_code: '', ...whole }],
    eur: {
      rate_type: rateType, date_rule: 'posting date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
      ...whole, companies,
      not_converted: incomplete ? [
        { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
        { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      ] : [],
    },
  };
}

const LINE = { version: 3, line_key: '00010', year_key: '2025', receipt_line: '000001', account_assignment: '00', rate_type: 'EURX', currency: 'EUR' };
const LINES = [
  { ...LINE, company_code: 'S001', posting_date: '2025-02-02', document_key: 'PO-TEST-1', receipt_key: 'GR-TEST-1', amount_eur: '1234.50', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-02-02', rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX', rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1 },
  { ...LINE, company_code: 'S002', posting_date: '2025-02-03', document_key: 'PO-TEST-2', receipt_key: 'GR-TEST-2', amount_eur: null, eur_status: 'missing_rate', original_amount: '-900.00', original_currency: 'NOK', eur_date: '2025-02-03' },
];

// Only the reads that ask for EUR are answered here; the rest goes to the test server.
async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/received/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) {
      seen.push(url);
      return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    }
    if (!url.includes('/totalsEur(')) return route.continue();
    seen.push(url);
    const refused = refuse?.(url);
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: totals(typeof options === 'function' ? options() : options) });
  });
}

async function openAll(page) {
  await page.goto('/#/report/received');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Received report', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const companies = (page) => page.getByRole('region', { name: 'Received in EUR by company' });

test('Group EUR shows the total, the companies and the lines, and no other currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/received\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, posting date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Received, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(companies(page).getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await expect(rows.getByRole('row', { name: /PO-TEST-1/ })).toContainText(/Receipt movement.*EUR\s?1,234\.50.*9,200\.00.*DKK.*EURX/);
  await expect(rows.getByRole('row', { name: /PO-TEST-2/ })).toContainText(/Reversal \/ credit.*No EUR rate/);
  // The values go unquoted in the address of the lines: a quoted one would be read as part of the value.
  expect(seen.find((url) => url.includes('LinesEur'))).toContain('companies=all&expected_version=3&expected_rate_type=EURX');
  await expect(page.getByRole('region', { name: 'Applied scope' })).toHaveCount(0);
  await expect(page.getByText('Individual receipt events as returned')).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/received$/);
  await expect(page.getByText('Received, group currency EUR')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lines without a rate and unpublished companies are said in words', async ({ page }) => {
  await serve(page, { options: { incomplete: true, head: { not_published: ['S005'], readiness: 'partial' } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  const figure = page.getByText('Received, group currency EUR').locator('..');
  await expect(figure).toContainText('Incomplete');
  await expect(figure).toContainText(/NOK\s?900\.00/);
  await expect(page.getByRole('note').filter({ hasText: 'Not published: S005.' }).first()).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'Only part of the selected dates is published.' }).first()).toBeVisible();
  const none = companies(page).getByRole('row', { name: /S002/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
});

test('dates outside the published ones show no figure', async ({ page }) => {
  const outside = totals({ head: { readiness: 'wrong-period', totals: [] } });
  Object.assign(outside.eur, cell('ready', null, 0), { companies: [] });
  outside.totals = [];
  await serve(page, { refuse: () => ({ json: outside }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(report(page)).toContainText('No data for these dates');
  await expect(page.getByText('Received, group currency EUR')).toHaveCount(0);
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed'],
  ['SourceNotPublished', 'Nothing is published for this selection, so there is no EUR view.']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/received?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Received, group currency EUR')).toHaveCount(0);
    await expect(report(page)).not.toContainText('could not be loaded');
    await expect(report(page)).not.toContainText('EUR could not be checked');
    await expect(report(page).getByRole('alert')).toHaveCount(0);
    await expect(report(page).getByText(/0\.00/)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Received in EUR by company' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/received$/);
    await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  });
}

test('a rate type changed by the administrator reloads the page at the new one and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, { options: () => ({ rateType }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, posting date', { exact: true })).toBeVisible();
  rateType = 'M';
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  const asked = [];
  await page.route('**/odata/v4/received/exportLinesEur**', (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } });
  });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText('EUR, rate type M, posting date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
  expect(asked[0]).toContain("companies='all',format='csv',expected_version=3,expected_rate_type='EURX'");
});

test('a refused EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('Received, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  let refuse = true;
  await page.route('**/odata/v4/received/exportLinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' })));
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(page.getByText('Received, group currency EUR')).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Received in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Received, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Received in EUR by company' })).toBeVisible();
});
