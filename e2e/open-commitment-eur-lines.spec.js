// Open Commitment in group currency EUR: the chart and the order lines (U8). The EUR answers are made up and shaped as
// srv/open-commitment-service.cds and srv/open-commitment-detail-service.cds give them: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

const summary = (rateType) => ({
  readiness: 'ready', version: 5, ledger_year: '2025', key_date: '2025-12-31', not_published: [], totals: [], currency_totals: [],
  eur: {
    rate_type: rateType, date_rule: 'rate at key date', ...cell('incomplete', '150.00', 4, 1), used_types: [], from_eur: [],
    companies: [{ company_code: 'S001', ...cell('ready', '100.00', 2) }, { company_code: 'S002', ...cell('incomplete', '50.00', 2, 1) }],
    not_converted: [],
  },
});

const group = (company_code, category, amount_eur, lines, missing = 0, eur_status = 'ready') => ({
  version: 5, company_code, category, rate_type: 'EURX', amount_eur, currency: 'EUR', lines, lines_without_rate: missing, eur_status,
});
const GROUPS = [
  group('S001', 'PO', '100.000000', 2),
  group('S002', 'PO', '50.000000', 1, 1, 'incomplete'),
  group('S002', 'SCHEDULING_AGREEMENT', null, 1, 1, 'none'),
];

const line = (key, extra) => ({
  row_key: `S001/${key}/00010`, document_key: key, line_key: '00010', document_date: '2025-11-01', age_days: 60,
  bucket: '31-60', currency: 'EUR', open: '50.00', ordered: '60.00', received: '10.00', invoiced: '10.00',
  original_open: '100.00', original_currency: 'USD', rate: '0.5', rate_valid_from: '2025-01-01', rate_type_used: 'EURX',
  rate_direction: 'direct', rate_factor_from: '1', rate_factor_to: '1', delivery_completed: false, final_invoice: false,
  invoice_expected: true, return_item: false, row_check: true, ...extra,
});
const NO_RATE = {
  open: null, ordered: null, received: null, invoiced: null, original_open: '900.00', original_currency: 'NOK',
  rate: null, rate_valid_from: null, rate_type_used: null, rate_direction: null, rate_factor_from: null, rate_factor_to: null,
};

const explored = (rateType) => ({
  state: 'READY', version: 5, detail_version: 3, published_at: '2026-01-06T10:00:00Z', rate_type: rateType,
  key_date: '2025-12-31', parent_total: '50.00', population_total: '50.00', population_rows: 2, filtered_total: '50.00',
  filtered_rows: 2, ties: true, lines_without_rate: 1, filtered_without_rate: 1,
  rows: [line('SYNORDER1'), line('SYNORDER2', NO_RATE)], next_marker: '',
});

// `reply(body)` gives the next answer of `explore`: an object for 200, or [status, code] for a refusal. `chart` answers
// the chart's own read of the groups.
async function serve(page, { rateType = () => 'EURX', reply = () => explored(rateType()), chart } = {}) {
  const asked = [];
  await page.route('**/odata/v4/open-commitment/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/GroupsEur?')) {
      if (chart && url.includes('$top=200')) return route.fulfill(chart());
      return route.fulfill({ json: { value: GROUPS, '@odata.count': String(GROUPS.length) } });
    }
    if (url.includes('/Groups?')) return route.fulfill({ json: { value: [], '@odata.count': '0' } });
    if (url.includes("currency_view='EUR'")) return route.fulfill({ json: summary(rateType()) });
    return route.fulfill({ json: { readiness: 'ready', version: 5, not_published: [], totals: [], currency_totals: [] } });
  });
  await page.route(/\/odata\/v4\/open-commitment-detail\//, (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: {}, headers: { 'x-csrf-token': 'synthetic-token' } });
    const body = request.postDataJSON();
    asked.push(body);
    const given = reply(body);
    if (!Array.isArray(given)) return route.fulfill({ json: given });
    return route.fulfill({ status: given[0], json: { error: { code: given[1], message: 'SYNTHETIC SERVER TEXT' } } });
  });
  return asked;
}

const report = (page) => page.getByRole('region', { name: 'Open Commitment report', exact: true });
const chartOf = (page) => report(page).getByRole('region', { name: 'Open commitment chart in EUR', exact: true });
const list = (page) => page.getByRole('region', { name: 'Order lines', exact: true });
const viewItems = (page) => report(page).getByRole('button', { name: 'View items: S001, EUR', exact: true });

async function openEur(page) {
  await page.goto('/#/report/open-commitment');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByRole('group', { name: 'Currency', exact: true }).getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(page).toHaveURL(/currency=EUR/);
}

test('the chart in EUR draws every company on one scale, and a missing rate has no bar and no zero', async ({ page }) => {
  await serve(page);
  await openEur(page);
  const chart = chartOf(page);
  await expect(chart.locator('figcaption')).toHaveText(['S001 · EUR', 'S002 · EUR']);
  const bars = chart.locator('.open-commitment-chart-bar');
  await expect(bars).toHaveCount(2);
  expect(await bars.evaluateAll((nodes) => nodes.map((node) => node.style.width))).toEqual(['100%', '50%']);
  const incomplete = chart.locator('.open-commitment-chart-row').nth(1);
  await expect(incomplete).toContainText('EUR 50.00');
  await expect(incomplete).toContainText('Incomplete');
  const without = chart.locator('.open-commitment-chart-row').nth(2);
  await expect(without).toContainText('1 line has no EUR rate');
  await expect(chart).not.toContainText('EUR 0.00');

  await page.addScriptTag({ content: axe.source });
  const violations = await chart.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await chart.getByRole('button', { name: 'Show rows: S001, category PO' }).click();
  await expect(report(page).getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(list(page).getByRole('heading', { name: 'Order lines · S001 · EUR' })).toBeVisible();
});

test('View items lists a company\'s order lines in EUR, with the original amount and the rate of each', async ({ page }) => {
  const asked = await serve(page);
  await openEur(page);
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await viewItems(page).click();
  const table = list(page).getByRole('table', { name: 'Order lines S001 · EUR' });
  const converted = table.getByRole('row', { name: /SYNORDER1/ });
  await expect(converted).toContainText('EUR 50.00');
  await expect(converted).toContainText('USD 100.00');
  await expect(converted).toContainText('EURX');
  await expect(converted).toContainText('0.5');
  const without = table.getByRole('row', { name: /SYNORDER2/ });
  await expect(without).toContainText('No EUR rate');
  await expect(without).toContainText('NOK 900.00');
  await expect(without).not.toContainText('EUR 0.00');
  await expect(list(page)).toContainText('EUR 50.00 converted, incomplete: 1 line with no EURX rate');
  await expect(list(page).getByLabel('Open from, EUR')).toBeVisible();

  expect(asked[0]).toMatchObject({ company_code: 'S001', category: 'PO', currency_view: 'EUR', expected_rate_type: 'EURX', expected_version: 5 });
  expect(asked[0]).not.toHaveProperty('basis');
  expect(asked[0]).not.toHaveProperty('currency');
  await expect(page).toHaveURL(/slice=company%3DS001&currency=EUR$/);

  await list(page).getByRole('button', { name: 'Back to totals' }).click();
  await expect(list(page)).toHaveCount(0);
});

test('another rate type reads the EUR figures and the order lines again', async ({ page }) => {
  let rateType = 'EURX';
  const asked = await serve(page, {
    rateType: () => rateType,
    reply: (body) => (body.expected_rate_type === rateType ? explored(rateType) : [409, 'RateTypeChanged']),
  });
  await openEur(page);
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(viewItems(page)).toBeVisible();
  rateType = 'M';
  await viewItems(page).click();
  await expect(report(page).getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(list(page).getByRole('row', { name: /SYNORDER1/ })).toBeVisible();
  expect(asked.map((body) => body.expected_rate_type)).toEqual(['EURX', 'M']);
  await expect(report(page)).not.toContainText('SYNTHETIC SERVER TEXT');
});

test('a version change under the order lines withholds the EUR figures and offers Refresh report', async ({ page }) => {
  let refuse = true;
  await serve(page, { reply: () => (refuse ? [409, 'VersionChanged'] : explored('EURX')) });
  await openEur(page);
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await viewItems(page).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(list(page)).toHaveCount(0);
  await expect(report(page).getByRole('table', { name: 'Open Commitment groups in EUR table' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('150.00');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(list(page).getByRole('table', { name: 'Order lines S001 · EUR' })).toBeVisible();
  await expect(list(page).getByRole('row', { name: /SYNORDER1/ })).toBeVisible();
});

test('a chart that finds a newer version withholds the figures and offers Refresh report', async ({ page }) => {
  await serve(page, { chart: () => ({ json: { value: [{ ...GROUPS[0], version: 6 }] } }) });
  await openEur(page);
  await expect(report(page).getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(chartOf(page)).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Open commitment in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('150.00');
  await expect(report(page).getByRole('button', { name: 'Refresh report' })).toBeVisible();
});
