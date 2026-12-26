// The intercompany report in Group EUR and what the group partner list left out. The answers are made up and shaped as
// srv/intercompany-service.cds gives them: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const part = (total, lines = 1) => ({ state: 'ready', total, lines, lines_without_rate: 0, not_converted: [] });
const partly = (total, lines, currency, amount) => ({
  state: total === null ? 'none' : 'incomplete', total, lines, lines_without_rate: 1,
  not_converted: [{ company_code: '', currency, reason: 'no_rate', amount, lines: 1 }],
});
const head = (rate_type = 'EURX') => ({
  rate_type, eur_status: 'incomplete', date_rule: 'translation date', posting_date_lines: 0, used_types: [], from_eur: [],
  oldest_rate: '2025-01-02',
});

const row = (extra) => ({
  seller: 'ZB01', buyer: 'ZA01', currency: 'GBP', state: 'CONFIRMED', access: 'BOTH', compared: true,
  bought: '2000.00', sold: '2000.00', difference: '0.00', outcome: 'AGREES', outcome_reason: null, paid: '1500.00',
  migration_count: 0, ...extra,
});
const PAIR_GBP = row({
  eur: [{ name: 'bought', eur: part('2400.00') }, { name: 'sold', eur: part('2410.00') }, { name: 'paid', eur: part('1800.00') }],
  eur_difference: '-10.00',
});
const PAIR_JPY = row({
  currency: 'JPY', bought: '5000', sold: '5000', difference: '0', paid: null,
  eur: [{ name: 'bought', eur: part('31.00') }, { name: 'sold', eur: partly(null, 1, 'JPY', '5000') }], eur_difference: null,
});

const PLAIN = {
  state: 'READY', version: 1, published_at: '2026-01-05T08:00:00Z', account_list_changed: false, account_groups_set: true,
  partner_list_changed: true, companies: ['ZA01', 'ZB01'], points: [{ name: 'OUTSIDE_BY_LIST', lines: 1 }],
  outside: [{ currency: 'CHF', amount: '41.00', lines: 2 }, { currency: 'SEK', amount: '7.00', lines: 1 }],
  totals: [{ currency: 'CHF', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'ALL', reason: '', amount: '2000.00', lines: 1 }],
  pairs: [row({}), row({ currency: 'JPY', bought: '5000', sold: '5000', difference: '0', paid: null })],
};
const overview = (rateType) => ({
  ...PLAIN, group_eur: head(rateType), pairs: [PAIR_GBP, PAIR_JPY],
  eur_totals: [{ state: 'CONFIRMED', figure: 'BOUGHT', nature: 'ALL', reason: '', eur: partly('2431.00', 3, 'JPY', '5000') }],
  outside_eur: partly('35.50', 2, 'JPY', '700'),
});
const AT = { version: 1, state: 'READY', published_at: PLAIN.published_at };
const LINE = {
  line_no: 7, company_code: 'ZA01', document_number: '5100000001', fiscal_year: '2025', item: '001', posting_date: '2025-03-04',
  month: '2025-03', document_type: 'RE', route: 'PURCHASE_ORDER', figure: 'BOUGHT', nature: 'GOODS_SERVICES',
  nature_from: 'ACCOUNTS', nature_proposed: false, currency: 'GBP', amount: '2000.00', order_number: '4500000001',
  match_label: null, clearing_document: null, accounts: [{ kind: 'LINE', account: '0000400000', amount: '2000.00' }],
  amount_eur: '2400.00', missing_reason: null, rate: '1.20000', rate_valid_from: '2025-03-01', rate_type_used: 'M',
  rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1, eur_date: '2025-03-04', eur_date_source: 'translation',
};
const NO_RATE = {
  ...LINE, line_no: 8, document_number: '5100000002', currency: 'JPY', amount: '5000', amount_eur: null,
  missing_reason: 'no_rate', rate: null, rate_valid_from: null, rate_type_used: null,
};

// A payment whose payment document is not in the load: no date, so no rate is looked for.
const NO_PAYMENT = {
  ...NO_RATE, line_no: 9, document_number: '5100000003', figure: 'PAID', currency: 'GBP', amount: '100.00',
  missing_reason: 'no_payment', eur_date: null, eur_date_source: 'no_payment',
};
const UNCONVERTED = {
  state: 'incomplete', total: '2400.00', lines: 3, lines_without_rate: 2,
  not_converted: [
    { company_code: '', currency: 'GBP', reason: 'no_payment', amount: '100.00', lines: 1 },
    { company_code: '', currency: 'JPY', reason: 'no_rate', amount: '5000', lines: 1 },
  ],
};

const answers = (rateType = 'EURX') => ({
  overview: overview(rateType),
  pair: {
    ...AT, group_eur: head(rateType), pairs: [PAIR_GBP], matches: [], held_back: [],
    blocks: [{ currency: 'GBP', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'GOODS_SERVICES', direction: '', reason: '',
      amount: '2000.00', lines: 1, eur: part('2400.00') }],
  },
  lines: { ...AT, group_eur: head(rateType), total: '2000.00', total_lines: 3, eur: UNCONVERTED,
    rows: [LINE, NO_RATE, NO_PAYMENT], next_marker: '' },
  document: { ...AT, group_eur: head(rateType), partner_book: false, lines: [LINE], chain: [], partner_lines: [] },
});

// What a request without a currency gets.
const PLAIN_ANSWERS = {
  overview: PLAIN,
  pair: {
    ...AT, pairs: [row({})], matches: [], held_back: [],
    blocks: [{ currency: 'GBP', state: 'CONFIRMED', figure: 'BOUGHT', nature: 'GOODS_SERVICES', direction: '', reason: '',
      amount: '2000.00', lines: 1 }],
  },
};

// `eur` may replace the reply to a EUR request of an action.
async function open(page, { eur = () => null, address = '/#/report/intercompany' } = {}) {
  await page.route(/\/odata\/v4\/intercompany\/$/, (route) => route.fulfill({ headers: { 'x-csrf-token': 'MADE-UP' }, json: {} }));
  const asked = [];
  await page.route(/\/odata\/v4\/intercompany\/(overview|pair|lines|document)$/, (route) => {
    const name = route.request().url().split('/').pop();
    const body = route.request().postDataJSON();
    asked.push({ name, body });
    if (body.currency_view !== 'EUR') return route.fulfill({ json: PLAIN_ANSWERS[name] });
    return route.fulfill(eur(name, body) ?? { json: answers()[name] });
  });
  await page.goto(address);
  await page.locator('.scope-summary').click();
  for (const company of ['S001', 'S002']) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  return asked;
}

const choose = (page, name) => page.getByRole('group', { name: 'Currency' }).getByRole('button', { name }).click();

test('Group EUR shows the service’s figures, says what is incomplete, and what the partner list left out', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  const left = page.getByRole('region', { name: 'Left out by the group partner list' });
  await expect(left).toContainText(/CHF\s?41\.00 in company currency, 2 lines/);
  await expect(left).toContainText(/SEK\s?7\.00 in company currency, 1 line(?!s)/);
  await expect(page.getByText('The group partner list has changed since this report was built.')).toBeVisible();
  await expect(page.getByText('Numbers the group partner list leaves out: 1')).toBeVisible();

  await choose(page, 'Group EUR');
  await expect(page).toHaveURL(/#\/report\/intercompany\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  const pairs = page.getByRole('region', { name: 'Pairs compared' });
  const pounds = pairs.getByRole('row').filter({ hasText: 'GBP' });
  await expect(pounds).toContainText(/EUR\s?2,410\.00/);
  await expect(pounds).toContainText(/EUR\s?\(10\.00\)/);
  await expect(pounds).toContainText('Agrees');
  const yen = pairs.getByRole('row').filter({ hasText: 'JPY' });
  await expect(yen).toContainText('Incomplete');
  await expect(yen).toContainText(/No EUR amount: no EURX rate\. Not converted: JPY\s?5,000\.00 \(1 line\)/);
  const booked = page.getByRole('region', { name: 'Booked invoices EUR Confirmed' });
  await expect(booked).toContainText(/EUR\s?2,431\.00 converted\. Not converted: JPY\s?5,000/);
  await expect(left).toContainText('Incomplete');
  await expect(left).toContainText(/JPY\s?700/);
  // No amount of the company currency is left on the screen.
  await expect(page.locator('.intercompany-page')).not.toContainText('CHF');

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.intercompany-page'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`));
  expect(violations).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});

test('pair, lines and document ask for the rate type on screen and show each line’s rate', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const asked = await open(page);
  await choose(page, 'Group EUR');
  await page.getByRole('region', { name: 'Pairs compared' }).getByRole('row').filter({ hasText: 'GBP' })
    .getByRole('button', { name: 'ZB01 to ZA01' }).click();
  await expect(page.getByRole('region', { name: 'Booked invoices of this pair' })).toContainText(/EUR\s?2,400\.00/);
  await page.getByRole('button', { name: 'Bought: show the lines' }).click();
  const lines = page.getByRole('region', { name: 'Lines', exact: true });
  await expect(lines).toContainText(/EUR\s?2,400\.00 converted\. Not converted: JPY\s?5,000\.00 \(1 line\), no EURX rate for this date\./);
  await expect(lines).toContainText(/Not converted: GBP\s?100\.00 \(1 line\), the payment is not in this load, so there is no rate date\./);
  const unpaid = lines.getByRole('row').filter({ hasText: '5100000003' });
  await expect(unpaid).toContainText('the payment is not in this load, so there is no rate date');
  await expect(unpaid).not.toContainText('No EUR rate');
  await expect(unpaid).not.toContainText('EURX');
  await expect(lines.getByRole('row').filter({ hasText: '5100000001' })).toContainText(/EUR\s?2,400\.00.*1\.20000/);
  await expect(lines.getByRole('row').filter({ hasText: '5100000001' })).toContainText('taken from M');
  await expect(lines.getByRole('row').filter({ hasText: '5100000002' })).toContainText('No EUR rate');
  await lines.getByRole('button', { name: /Open document: 5100000001/ }).click();
  await expect(page.getByRole('region', { name: 'Document', exact: true })).toContainText(/EUR\s?2,400\.00/);
  for (const name of ['pair', 'lines', 'document']) {
    expect(asked.find((one) => one.name === name).body).toMatchObject({ currency_view: 'EUR', expected_rate_type: 'EURX' });
  }
  // Back to company and document currency: nothing of EUR stays.
  await choose(page, 'Company and document currency');
  await expect(page.getByRole('heading', { name: 'ZB01 sells to ZA01' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Booked invoices of this pair' })).not.toContainText('EUR');
  expect(errors).toEqual([]);
});

test('after another rate type, Refresh reads again and says so', async ({ page }) => {
  let type = 'EURX';
  await open(page, {
    eur: (name, body) => {
      if (name === 'overview') return { json: overview(type) };
      return body.expected_rate_type === type ? null
        : { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } };
    },
  });
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  type = 'M';
  await page.getByRole('region', { name: 'Pairs compared' }).getByRole('button', { name: 'ZB01 to ZA01' }).first().click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(page.getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
});

test('without EUR figures the choice is off, and a EUR address shows no other currency', async ({ page }) => {
  const refused = () => ({ status: 424, json: { error: { code: 'EurNotAvailable', message: 'EUR is not available' } } });
  await open(page, { eur: refused });
  const eur = page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Group EUR' });
  await expect(eur).toBeDisabled();
  await expect(page.getByText('EUR is available after the next load').first()).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/intercompany?currency=EUR'; });
  await expect(page.getByText('No figure is shown in Group EUR.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pairs of companies' })).toHaveCount(0);
});

test('the pair table is exported in the currency on screen, and a changed version is told', async ({ page }) => {
  const files = [];
  let changed = false;
  await page.route(/\/intercompany\/exportPairs\(/, (route) => {
    files.push(decodeURIComponent(route.request().url().split('/').pop()));
    return changed ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'changed' } } })
      : route.fulfill({ contentType: 'text/csv', body: 'seller,buyer\r\n' });
  });
  await open(page);
  const buttons = page.getByRole('group', { name: 'Export the pairs' });
  const download = async (name) => (await Promise.all([page.waitForEvent('download'), buttons.getByRole('button', { name }).click()]))[0];
  expect((await download('Export pairs CSV')).suggestedFilename()).toBe('jod_intercompany-pairs_v1.csv');
  await choose(page, 'Group EUR');
  expect((await download('Export pairs Excel')).suggestedFilename()).toBe('jod_intercompany-pairs-eur_v1.xlsx');
  expect(files[0]).toContain("companies='S001,S002',format='csv',expected_version=1,currency_view='',expected_rate_type=''");
  expect(files[1]).toContain("format='xlsx',expected_version=1,currency_view='EUR',expected_rate_type='EURX'");

  changed = true;
  await buttons.getByRole('button', { name: 'Export pairs CSV' }).click();
  await expect(buttons.getByRole('alert')).toContainText('The data has changed. Refresh.');
  await buttons.getByRole('button', { name: 'Refresh' }).click();
  await expect(buttons.getByRole('button', { name: 'Export pairs CSV' })).toBeVisible();
  await expect(buttons.getByRole('alert')).toHaveCount(0);
});
