// Down Payment Chains and their list in group currency EUR (decision 37). The EUR answers are made up and shaped as
// srv/dpc-service.cds gives them: the server alone converts and adds. Document currency comes from the test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const FIGURES = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay'];
const row = (company_code, state, amount, lines, missing = 0) => ({
  company_code, state, lines, lines_without_rate: missing, ...Object.fromEntries(FIGURES.map((field) => [field, amount])),
});
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function totals({ rateType = 'EURX', incomplete = false, head = {} } = {}) {
  const figures = [
    row('S001', 'ready', '1234.50', 2),
    incomplete ? row('S002', 'none', null, 1, 1) : row('S002', 'ready', '3086.50', 1),
    incomplete ? row('', 'incomplete', '1234.50', 3, 1) : row('', 'ready', '4321.00', 3),
  ];
  const open = (company_code) => ({ company_code, currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' });
  return {
    version: 6, not_published: [], ...head, figures,
    eur: {
      rate_type: rateType, date_rule: 'period end', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
      not_converted: incomplete ? [open('S002'), open('')] : [],
      ...(incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3)),
      companies: [
        { company_code: 'S001', ...cell('ready', '1234.50', 2) },
        { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
      ],
    },
  };
}

// Only the reads that ask for EUR are answered here; the rest goes to the test server.
async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/down-payment-chains/totalsEur**', (route) => {
    seen.push(decodeURIComponent(route.request().url()));
    const refused = refuse?.();
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: totals(typeof options === 'function' ? options() : options) });
  });
}

async function openAll(page) {
  await page.goto('/#/report/down-payment-summary');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Down Payment Chains summary', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const figures = (page) => page.getByRole('region', { name: 'Chain figures in EUR' });
const figure = (page) => page.getByText('Certified this period, group currency EUR', { exact: true }).locator('..');

test('Group EUR shows the figures of each company and of all, and no document currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/down-payment-summary\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, rate at period end', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(figures(page).getByRole('row', { name: /^All chosen companies/ })).toContainText(/EUR\s?4,321\.00/);
  await expect(figures(page).getByRole('row', { name: /^S002/ })).toContainText(/EUR\s?3,086\.50/);
  await expect(figures(page).getByRole('columnheader', { name: 'Still to pay, EUR' })).toBeVisible();
  // Function parameters are quoted; the company choice is one of them.
  expect(seen[0]).toContain("totalsEur(companies='all')");
  await expect(page.getByRole('region', { name: 'Applied scope' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Down Payment Chains amounts table' })).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Document currency');
  await expect(page).toHaveURL(/#\/report\/down-payment-summary$/);
  await expect(page.getByText('Certified this period, group currency EUR', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('chains without a rate and unpublished companies are said in words', async ({ page }) => {
  await serve(page, { options: { incomplete: true, head: { not_published: ['S005'] } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText('Incomplete');
  await expect(figure(page)).toContainText(/NOK\s?900\.00/);
  await expect(page.getByRole('note').filter({ hasText: 'Not published: S005.' }).first()).toBeVisible();
  const none = figures(page).getByRole('row', { name: /^S002/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
  await expect(figures(page).getByRole('row', { name: /^All chosen companies/ })).toContainText('Incomplete');
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed'],
  ['SourceNotPublished', 'Nothing is published for this selection, so there is no EUR view.']]) {
  test(`${code} shows no figure and leaves a way back to document currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/down-payment-summary?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Certified this period, group currency EUR', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show document currency' }).click();
    await expect(page).toHaveURL(/#\/report\/down-payment-summary$/);
    await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  });
}

test('the export asks for the shown version and rate type; a newer version withholds the figures', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  const asked = [];
  await page.route('**/odata/v4/down-payment-chains/exportGroupsEur**', (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } });
  });
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('group', { name: 'Company totals in EUR' }).getByRole('button', { name: 'CSV' }).click();
  await expect(report(page)).toContainText('Previous figures are withheld.');
  expect(asked[0]).toContain("companies='all',format='csv',expected_version=6,expected_rate_type='EURX'");
  await expect(page.getByText('Certified this period, group currency EUR', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
});

const chain = (company_code, chain_id, amount, more = {}) => ({
  version: 6, company_code, chain_id, original_currency: 'NOK', rate_type: 'EURX', purchase_order: '4500000001',
  purchase_order_item: '00010', vendor_code: '900001', ...Object.fromEntries(FIGURES.map((field) => [field, amount])),
  amount_eur: amount, currency: 'EUR', original_amount: '900.00', eur_status: 'converted', eur_date: '2025-12-31',
  rate: '0.085000', rate_valid_from: '2025-12-01', rate_type_used: 'EURX', rate_direction: 'direct', rate_factor_from: 1,
  rate_factor_to: 1, ...more,
});

async function serveRows(page, { seen = [], refuse } = {}) {
  await page.route('**/odata/v4/down-payment-chains/ChainsEur**', (route) => {
    seen.push(decodeURIComponent(route.request().url()));
    if (refuse) return route.fulfill(refuse);
    return route.fulfill({ json: { '@odata.count': 2, value: [
      chain('S001', 'CH-1', '1234.50'),
      chain('S002', 'CH-2', null, { eur_status: 'missing_rate', rate: null, rate_valid_from: null }),
    ] } });
  });
}

async function openList(page) {
  await page.goto('/#/report/dpc-chain-list');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const list = (page) => page.getByRole('region', { name: 'Down Payment Chain List', exact: true });
const chains = (page) => page.getByRole('table', { name: 'Down Payment Chain rows in EUR' });

test('the chain list shows each chain in EUR with its original amount, and a chain without a rate has none', async ({ page }) => {
  const seen = [];
  await serve(page);
  await serveRows(page, { seen });
  await openList(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/dpc-chain-list\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, rate at period end', { exact: true })).toBeVisible();
  const converted = chains(page).getByRole('row', { name: /CH-1/ });
  await expect(converted).toContainText(/EUR\s?1,234\.50/);
  await expect(converted).toContainText(/NOK\s?900\.00/);
  const open = chains(page).getByRole('row', { name: /CH-2/ });
  await expect(open).toContainText('No EUR rate');
  await expect(open).not.toContainText(/EUR\s?0\.00/);
  // The rows are pinned to the version and rate type of the totals; their parameters are not quoted.
  // Names are not shown on this list, so the read does not ask for them.
  expect(seen[0]).toContain('companies=all&$select=version,company_code,chain_id,original_currency');
  expect(seen[0]).toContain('rate_type_used');
  expect(seen[0]).not.toContain('vendor_name');
  expect(seen[0]).not.toContain('company_name');
  expect(seen[0]).toContain('expected_version=6&expected_rate_type=EURX&$orderby=still_to_pay desc');
  await expect(page.getByRole('region', { name: 'Applied scope' })).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Document currency');
  await expect(chains(page)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
});

test('rows of a newer version withhold the list until it is refreshed', async ({ page }) => {
  await serve(page);
  await serveRows(page, { refuse: { status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } } });
  await openList(page);
  await choose(page, 'Group EUR');
  await expect(list(page)).toContainText('Previous rows are withheld.');
  await expect(page.getByText('Certified this period, group currency EUR', { exact: true })).toHaveCount(0);
  await page.unroute('**/odata/v4/down-payment-chains/ChainsEur**');
  await serveRows(page);
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await expect(chains(page).getByRole('row', { name: /CH-1/ })).toBeVisible();
});

test('the chain list exports the EUR file of the shown version and rate type', async ({ page }) => {
  await serve(page);
  await serveRows(page);
  const asked = [];
  await page.route('**/odata/v4/down-payment-chains/exportChainsEur**', (route) => {
    asked.push(decodeURIComponent(route.request().url()));
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'made up' });
  });
  await openList(page);
  await choose(page, 'Group EUR');
  await expect(chains(page)).toBeVisible();
  await list(page).getByRole('tab', { name: 'Exports' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('group', { name: 'Export Down Payment Chain List in EUR' }).getByRole('button', { name: 'CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('jod_down-payment-chains-eur_v6.csv');
  expect(asked[0]).toContain("companies='all',format='csv',expected_version=6,expected_rate_type='EURX'");
});
