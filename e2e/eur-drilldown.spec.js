// Row drill-down in group currency EUR: the line detail keeps the EUR contract (EUR amount, original amount, rate,
// valid-from date) and returns to the same row, and never shows a missing rate as zero. Synthetic values only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const eurBlock = (rateType, dateRule) => ({
  rate_type: rateType, date_rule: dateRule, posting_date_lines: 0, oldest_rate: '2025-02-01', used_types: [], from_eur: [],
  ...cell('incomplete', '1234.50', 3, 1),
  companies: [
    { company_code: 'S001', ...cell('ready', '1234.50', 2) },
    { company_code: 'S002', ...cell('none', null, 1, 1) },
  ],
  not_converted: [{ company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' }],
});

async function openAll(page, hash) {
  await page.goto(hash);
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const chooseEur = (page) => page.getByRole('group', { name: 'Currency', exact: true })
  .getByRole('button', { name: 'Group EUR', exact: true }).click();
const fact = (dialog, label) => dialog.locator('.facts > div')
  .filter({ has: dialog.page().locator('span', { hasText: new RegExp(`^${label}$`) }) }).locator('b');

test('Invoiced EUR row details show the original amount and rate, and closing returns to the same row', async ({ page }) => {
  const LINES = [
    { version: 3, company_code: 'S001', posting_date: '2025-02-02', document_key: 'INV-TEST-1', line_key: '00010',
      origin: 'PO', event_kind: 'INVOICE', rate_type: 'EURX', amount_eur: '1234.50', currency: 'EUR',
      eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-02-02',
      rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'M', rate_direction: 'opposite',
      rate_factor_from: 100, rate_factor_to: 1 },
    { version: 3, company_code: 'S002', posting_date: '2025-03-01', document_key: 'INV-TEST-2', line_key: '00010',
      origin: 'NON_PO', event_kind: 'INVOICE', rate_type: 'EURX', amount_eur: null, currency: 'EUR',
      eur_status: 'missing_rate', original_amount: '900.00', original_currency: 'NOK', eur_date: '2025-03-01' },
  ];
  const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
    migration_entries: [], totals: [], months: [], groups: [] };
  const seen = [];
  await page.route('**/odata/v4/invoiced/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) {
      seen.push(url);
      return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    }
    if (!url.includes("currency_view='EUR'")) return route.continue();
    const name = url.split('/invoiced/')[1].split('(')[0];
    if (name === 'summary') return route.fulfill({ json: { ...HEAD, eur: eurBlock('EURX', 'translation date') } });
    if (name === 'monthly') return route.fulfill({ json: { ...HEAD, eur: { ...eurBlock('EURX', 'translation date'), months: [] } } });
    if (name === 'supplierSpend') return route.fulfill({ json: { version: 3, not_published: [], eur: eurBlock('EURX', 'translation date'), groups: [] } });
    return route.fulfill({ json: { ...HEAD, eur: eurBlock('EURX', 'translation date') } });
  });
  await openAll(page, '/#/report/invoiced');
  await chooseEur(page);
  await expect(page).toHaveURL(/#\/report\/invoiced\?currency=EUR$/);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await rows.getByRole('button', { name: 'View details for document INV-TEST-1 line 00010' }).click();
  const drawer = page.getByRole('dialog', { name: 'Invoice line details in EUR' });
  await expect(drawer).toBeVisible();
  await expect(fact(drawer, 'EUR amount')).toContainText(/EUR\s?1,234\.50/);
  await expect(fact(drawer, 'Original amount')).toContainText(/DKK\s?9,200\.00/);
  await expect(fact(drawer, 'Original currency')).toHaveText('DKK');
  await expect(fact(drawer, 'Rate type')).toContainText('EURX, taken from M, rate from EUR to DKK');
  await expect(fact(drawer, 'Rate')).toContainText('0.13420, factors 100 to 1');
  await expect(fact(drawer, 'Rate valid from')).toHaveText('1 Feb 2025');
  await expect(fact(drawer, 'Rate date')).toHaveText('2 Feb 2025');
  await expect(drawer).not.toContainText('Net document');
  await expect(page).toHaveURL(/currency=EUR/);
  const opener = page.getByRole('button', { name: 'View details for document INV-TEST-1 line 00010' });
  await drawer.getByRole('button', { name: 'Close row details' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(rows.getByRole('row', { name: /INV-TEST-1/ })).toBeVisible();

  await rows.getByRole('button', { name: 'View details for document INV-TEST-2 line 00010' }).click();
  const missing = page.getByRole('dialog', { name: 'Invoice line details in EUR' });
  await expect(missing).toContainText('No EUR rate');
  await expect(missing).not.toContainText(/EUR\s?0\.00/);
  await expect(fact(missing, 'Original amount')).toContainText(/NOK\s?900\.00/);
  await expect(fact(missing, 'Rate')).toHaveText('—');
  await expect(fact(missing, 'Rate valid from')).toHaveText('—');
  await missing.getByRole('button', { name: 'Close row details' }).click();

  expect(seen.every((url) => url.includes('expected_rate_type=EURX'))).toBe(true);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame')))
    .violations.map((item) => item.id));
  expect(violations).toEqual([]);
});

test('Paid EUR row details show the rate beside the EUR amount, and a missing rate is never zero', async ({ page }) => {
  const LINE = { version: 3, month: '2025-02', entry_class: 'VENDOR_PAYMENT', source_year: '2025', line_key: '001',
    rate_type: 'EURX', currency: 'EUR' };
  const LINES = [
    { ...LINE, company_code: 'S001', payment_key: 'PAY-TEST-1', event_key: 'EV-1', amount_eur: '1234.50',
      eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-02-02',
      rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX', rate_direction: 'wanted',
      rate_factor_from: 1, rate_factor_to: 1 },
    { ...LINE, company_code: 'S002', payment_key: 'PAY-TEST-2', event_key: 'EV-2', amount_eur: null,
      eur_status: 'missing_rate', original_amount: '900.00', original_currency: 'NOK', eur_date: '2025-02-03' },
  ];
  const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-02', covered_to: '2025-12', not_published: [],
    down_payments_only: [], totals: [], eur: eurBlock('EURX', 'translation date') };
  await page.route('**/odata/v4/paid/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    if (url.includes("currency_view='EUR'")) return route.fulfill({ json: HEAD });
    return route.continue();
  });
  await openAll(page, '/#/report/paid');
  await chooseEur(page);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await rows.getByRole('button', { name: 'View details for payment PAY-TEST-1 line 001' }).click();
  const drawer = page.getByRole('dialog', { name: 'Paid line details in EUR' });
  await expect(fact(drawer, 'EUR amount')).toContainText(/EUR\s?1,234\.50/);
  await expect(fact(drawer, 'Original amount')).toContainText(/DKK\s?9,200\.00/);
  await expect(fact(drawer, 'Rate')).toContainText('0.13420');
  await expect(fact(drawer, 'Rate valid from')).toHaveText('1 Feb 2025');
  await expect(page).toHaveURL(/currency=EUR/);
  await drawer.getByRole('button', { name: 'Close row details' }).click();

  await rows.getByRole('button', { name: 'View details for payment PAY-TEST-2 line 001' }).click();
  const missing = page.getByRole('dialog', { name: 'Paid line details in EUR' });
  await expect(missing).toContainText('No EUR rate');
  await expect(missing).not.toContainText(/EUR\s?0\.00/);
  await expect(fact(missing, 'Original amount')).toContainText(/NOK\s?900\.00/);
});

test('a refused export with version changed closes an open line detail and withholds the figures', async ({ page }) => {
  const LINE = { version: 3, month: '2025-02', entry_class: 'VENDOR_PAYMENT', source_year: '2025', line_key: '001',
    rate_type: 'EURX', currency: 'EUR', company_code: 'S001', payment_key: 'PAY-TEST-1', event_key: 'EV-1',
    amount_eur: '1234.50', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK',
    eur_date: '2025-02-02', rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX',
    rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1 };
  const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-02', covered_to: '2025-12', not_published: [],
    down_payments_only: [], totals: [], eur: eurBlock('EURX', 'translation date') };
  await page.route('**/odata/v4/paid/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) return route.fulfill({ json: { value: [LINE], '@odata.count': '1' } });
    if (url.includes("currency_view='EUR'")) return route.fulfill({ json: HEAD });
    return route.continue();
  });
  await openAll(page, '/#/report/paid');
  await chooseEur(page);
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const filters = page.getByRole('dialog', { name: 'Dashboard filters' });
  await filters.getByLabel('Period', { exact: true }).selectOption('Custom');
  await filters.getByLabel('Posted from').fill('2025-01-01');
  await filters.getByLabel('Posted to').fill('2025-12-31');
  await filters.getByRole('button', { name: 'Apply filters' }).click();
  let exportAsked;
  const asked = new Promise((resolve) => { exportAsked = resolve; });
  let releaseExport;
  const refused = new Promise((resolve) => { releaseExport = resolve; });
  await page.route('**/odata/v4/paid/exportLinesEur**', async (route) => {
    exportAsked();
    await refused;
    return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } });
  });
  const report = page.getByRole('region', { name: 'Paid report', exact: true });
  await report.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await asked;
  await report.getByRole('tab', { name: 'Overview' }).click();
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await rows.getByRole('button', { name: 'View details for payment PAY-TEST-1 line 001' }).click();
  const drawer = page.getByRole('dialog', { name: 'Paid line details in EUR' });
  await expect(drawer).toBeVisible();
  releaseExport();
  await expect(drawer).toHaveCount(0);
  await expect(report.getByRole('alert')).toContainText('Previous figures are withheld');
  await expect(report.getByRole('region', { name: 'Paid in EUR by company' })).toHaveCount(0);
  await expect(page.getByText('Paid, group currency EUR')).toHaveCount(0);
  await report.getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Paid, group currency EUR')).toBeVisible();
  await expect(report.getByRole('region', { name: 'Paid in EUR by company' })).toBeVisible();
  await expect(drawer).toHaveCount(0);
});

test('Received EUR row details keep the event facts and rate, and close back to the same row', async ({ page }) => {
  const LINE = { version: 3, line_key: '00010', year_key: '2025', receipt_line: '000001', account_assignment: '00',
    rate_type: 'EURX', currency: 'EUR' };
  const LINES = [
    { ...LINE, company_code: 'S001', posting_date: '2025-02-02', document_key: 'PO-TEST-1', receipt_key: 'GR-TEST-1',
      amount_eur: '1234.50', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK',
      eur_date: '2025-02-02', rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX',
      rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1 },
    { ...LINE, company_code: 'S002', posting_date: '2025-02-03', document_key: 'PO-TEST-2', receipt_key: 'GR-TEST-2',
      amount_eur: null, eur_status: 'missing_rate', original_amount: '-900.00', original_currency: 'NOK',
      eur_date: '2025-02-03' },
  ];
  const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-01-02', covered_to: '2025-12-30',
    not_published: [], totals: [], eur: eurBlock('EURX', 'posting date') };
  await page.route('**/odata/v4/received/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    if (url.includes('/totalsEur(')) return route.fulfill({ json: HEAD });
    return route.continue();
  });
  await openAll(page, '/#/report/received');
  await chooseEur(page);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await rows.getByRole('button', { name: 'View details for PO document PO-TEST-1 receipt GR-TEST-1' }).click();
  const drawer = page.getByRole('dialog', { name: 'Received event details in EUR' });
  await expect(drawer).toContainText('Receipt movement');
  await expect(fact(drawer, 'EUR amount')).toContainText(/EUR\s?1,234\.50/);
  await expect(fact(drawer, 'Original amount')).toContainText(/DKK\s?9,200\.00/);
  await expect(fact(drawer, 'Rate valid from')).toHaveText('1 Feb 2025');
  await expect(page).toHaveURL(/currency=EUR/);
  const opener = page.getByRole('button', { name: 'View details for PO document PO-TEST-1 receipt GR-TEST-1' });
  await drawer.getByRole('button', { name: 'Close row details' }).click();
  await expect(opener).toBeFocused();

  await rows.getByRole('button', { name: 'View details for PO document PO-TEST-2 receipt GR-TEST-2' }).click();
  const missing = page.getByRole('dialog', { name: 'Received event details in EUR' });
  await expect(missing).toContainText('Reversal / credit');
  await expect(missing).toContainText('No EUR rate');
  await expect(missing).not.toContainText(/EUR\s?0\.00/);
  await expect(fact(missing, 'Original amount')).toContainText(/NOK\s?\(900\.00\)/);
});
