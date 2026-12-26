// Committed in group currency EUR (decision 37). The answers are made up and shaped as srv/committed-service.cds gives
// them: the server alone converts and adds.
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { buildSync } from 'esbuild';

const COMPANY = { version: 3, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', totals: [], not_published: [] };

function eurAnswer({ rateType = 'EURX', incomplete = false } = {}) {
  const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
  return {
    ...COMPANY,
    eur: {
      rate_type: rateType, date_rule: 'order date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
      ...(incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3)),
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

const LINES = [
  { version: 3, company_code: 'S001', document_date: '2025-03-02', document_key: 'PO-TEST-1', line_key: '00010', category: 'order', rate_type: 'EURX', amount_eur: '1234.50', currency: 'EUR', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-03-02', rate: '0.13420', rate_valid_from: '2025-03-01', rate_type_used: 'M', rate_direction: 'opposite', rate_factor_from: 100, rate_factor_to: 1 },
  { version: 3, company_code: 'S002', document_date: '2025-03-01', document_key: 'PO-TEST-2', line_key: '00010', category: 'order', rate_type: 'EURX', amount_eur: null, currency: 'EUR', eur_status: 'missing_rate', original_amount: '900.00', original_currency: 'NOK', eur_date: '2025-03-01' },
  { version: 3, company_code: 'S001', document_date: '2025-02-01', document_key: 'PO-TEST-3', line_key: '00010', category: 'order', rate_type: 'EURX', amount_eur: '0.00', currency: 'EUR', eur_status: 'no_rate_needed', original_amount: '0.00', original_currency: 'NOK', eur_date: '2025-02-01' },
  // A state this screen does not know yet keeps its row and its amount.
  { version: 3, company_code: 'S001', document_date: '2025-01-05', document_key: 'PO-TEST-4', line_key: '00010', category: 'order', rate_type: 'EURX', amount_eur: '12.00', currency: 'EUR', eur_status: 'something_new', original_amount: '12.00', original_currency: 'EUR', eur_date: '2025-01-05' },
];

// The first rows of Committed in company currency, and the EUR answers.
async function serve(page, { eur = () => ({ json: eurAnswer() }), lines = () => ({ json: { value: LINES, '@odata.count': '4' } }), seen = [] } = {}) {
  await page.route('**/odata/v4/committed/Lines?**', (route) => route.fulfill({
    json: { value: [{ version: 3, company_code: 'S001', document_date: '2025-03-02', document_key: 'PO-TEST-1', line_key: '00010', category: 'order', amount_document: '9200.00', currency_document: 'DKK', amount_local: '9200.00', currency_local: 'DKK' }] },
  }));
  await page.route('**/odata/v4/committed/summary**', (route) => {
    seen.push(decodeURIComponent(route.request().url()));
    return route.fulfill(eur());
  });
  await page.route('**/odata/v4/committed/LinesEur**', (route) => {
    seen.push(decodeURIComponent(route.request().url()));
    return route.fulfill(lines());
  });
}

async function openAll(page, { dates = false } = {}) {
  await page.goto('/#/report/committed');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  if (dates) {
    await dialog.getByLabel('Period', { exact: true }).selectOption('Custom');
    await dialog.getByLabel('Posted from').fill('2025-01-01');
    await dialog.getByLabel('Posted to').fill('2025-12-31');
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Committed report' });
const choose = (page, name) => page.getByRole('group', { name: 'Currency' }).getByRole('button', { name }).click();

test('Group EUR shows the server’s figures with their rate, and the choice is in the address and stays', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/committed\?currency=EUR$/);
  await expect(page.getByRole('region', { name: 'Report filters' })).toContainText('Group EUR');
  await expect(page.getByText('EUR, rate type EURX, order date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Committed, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  const companies = page.getByRole('region', { name: 'Committed in EUR by company' });
  await expect(companies.getByRole('row', { name: /S002/ })).toContainText(/3,086\.50/);
  // The column names stand above the rows, not on them.
  const [head, first] = await Promise.all([companies.locator('thead th').first().boundingBox(),
    companies.locator('tbody tr').first().boundingBox()]);
  expect(head.y + head.height).toBeLessThanOrEqual(first.y + 1);
  const rows = page.getByRole('region', { name: 'Committed rows' }).first();
  await expect(rows.getByRole('row', { name: /PO-TEST-1/ })).toContainText(/EUR\s?1,234\.50.*9,200\.00.*DKK.*EURX/);
  // A line without a rate has no EUR amount: not zero, and not the original amount under a EUR heading.
  await expect(rows.getByRole('row', { name: /PO-TEST-2/ })).toContainText('No EUR rate');
  // Each line names its rate as the server does, with the type really used.
  await expect(rows.getByRole('row', { name: /PO-TEST-1/ }))
    .toContainText(/EURX, taken from M, rate from EUR to DKK.*0\.13420, factors 100 to 1/);
  await expect(rows.getByRole('row', { name: /PO-TEST-3/ })).toContainText(/EUR\s?0\.00.*No rate needed/);
  await expect(rows.getByRole('row', { name: /PO-TEST-3/ })).not.toContainText('No EUR rate');
  await expect(rows.getByRole('row', { name: /PO-TEST-4/ })).toContainText(/EUR\s?12\.00.*already EUR/);
  expect(seen.find((url) => url.includes('LinesEur'))).toContain('expected_rate_type=EURX');
  await expect(page.getByRole('columnheader', { name: /Document amount/ })).toHaveCount(0);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.committed-report'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`));
  expect(violations).toEqual([]);

  // A report without amounts keeps the EUR choice on and says there are no amounts.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoice-timing'; });
  await expect(page).toHaveURL(/#\/report\/invoice-timing\?currency=EUR$/);
  await expect(page.getByRole('region', { name: 'Invoice Timing report' })).toContainText('No amounts in this report');
  await expect(page.getByRole('note').filter({ hasText: 'Group EUR is not on this page yet' })).toHaveCount(0);
  // Another report with amounts that has no EUR yet says so and drops it from the address; coming back, the choice is still there.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced-by-company'; });
  await expect(page.getByRole('note').filter({ hasText: 'Group EUR is not on this page yet' })).toBeVisible();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await page.evaluate(() => { globalThis.location.hash = '#/report/committed'; });
  await expect(page).toHaveURL(/currency=EUR/);
  await choose(page, 'Company currency');
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(page.getByRole('columnheader', { name: /Document amount/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a total with a missing rate is marked incomplete and names what is not converted', async ({ page }) => {
  await serve(page, { eur: () => ({ json: eurAnswer({ incomplete: true }) }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  const figure = page.getByText('Committed, group currency EUR').locator('..');
  await expect(figure).toContainText('Incomplete');
  await expect(figure).toContainText(/Not converted: NOK\s?900\.00 \(1 line\), no EURX rate/);
  const row = page.getByRole('region', { name: 'Committed in EUR by company' }).getByRole('row', { name: /S002/ });
  await expect(row).toContainText('Incomplete');
  await expect(row).toContainText(/No EUR amount: no EURX rate/);
  await expect(row).not.toContainText('0.00 EUR');
  await expect(row).not.toContainText(/EUR\s?0\.00/);
});

for (const [code, words] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed']]) {
  test(`${code}: Group EUR cannot be chosen, and an address that asks for it shows the reason and no figure`, async ({ page }) => {
    await serve(page, { eur: () => ({ status: 424, json: { error: { code, message: words } } }) });
    await openAll(page);
    const button = page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Group EUR' });
    await expect(button).toBeDisabled();
    await expect(page.locator('.eur-reason')).toHaveText(words);
    await page.evaluate(() => { globalThis.location.hash = '#/report/committed?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByRole('columnheader', { name: /amount/ })).toHaveCount(0);
    await expect(page.getByText('PO-TEST-1')).toHaveCount(0);
    await choose(page, 'Company currency');
    await expect(page.getByRole('columnheader', { name: /Document amount/ })).toBeVisible();
  });
}

test('when the rate type has been changed the report is read again and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, {
    eur: () => ({ json: eurAnswer({ rateType }) }),
    lines: () => {
      if (rateType === 'M') return { json: { value: LINES.map((row) => ({ ...row, rate_type: 'M' })), '@odata.count': '2' } };
      rateType = 'M';
      return { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The EUR rate type was changed to M. Figures were refreshed.' } } };
    },
  });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByRole('status').filter({ hasText: 'The EUR rate type was changed to M' })).toBeVisible();
  await expect(page.getByText('EUR, rate type M, order date', { exact: true })).toBeVisible();
});

test('Back keeps the reader’s last choice, and an opened link still sets Group EUR', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page).toHaveURL(/#\/report\/committed\?currency=EUR$/);
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await choose(page, 'Company currency');
  await expect(page).not.toHaveURL(/currency=EUR/);

  // The entry behind was written while EUR was chosen.
  await page.goBack();
  await expect(page).toHaveURL(/#\/report\/committed$/);
  await expect(page.getByRole('columnheader', { name: /Document amount/ })).toBeVisible();
  await expect(page.getByText('Committed, group currency EUR')).toHaveCount(0);
  await page.goForward();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await expect(page.getByText('Committed, group currency EUR')).toHaveCount(0);

  await page.evaluate(() => { globalThis.location.hash = '#/report/committed?currency=EUR'; });
  await expect(page.getByText('Committed, group currency EUR')).toBeVisible();
});

test('a refused EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await serve(page);
  await openAll(page, { dates: true });
  await choose(page, 'Group EUR');
  await expect(page.getByText('Committed, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Committed in EUR by company' })).toBeVisible();
  let refuse = true;
  await page.route('**/odata/v4/committed/exportLinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.continue()));
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await report(page).getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures, rows and actions are withheld');
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures, rows and actions are withheld');
  await expect(report(page)).not.toContainText('4,321.00');
  await expect(report(page).getByRole('region', { name: 'Committed in EUR by company' })).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Committed rows' })).toHaveCount(0);
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Committed, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Committed in EUR by company' })).toBeVisible();
});

test('a refused EUR row read with version changed withholds the figures until refreshed', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('Committed, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Committed rows' }).first().getByRole('row', { name: /PO-TEST-1/ })).toBeVisible();
  let refuse = true;
  await page.route('**/odata/v4/committed/LinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fallback()));
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures, rows and actions are withheld');
  await expect(report(page).getByRole('region', { name: 'Committed rows table' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('region', { name: 'Committed in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Committed, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Committed in EUR by company' })).toBeVisible();
});

// The filter dialog never applies such a range, so the page is mounted on its own with one.
test('a date range with one end only says so in Group EUR too, and does not load for ever', async ({ page }) => {
  const built = buildSync({
    stdin: {
      contents: `import { createRoot } from 'react-dom/client';
        import committed from './app/dashboard/pages/committed/index.jsx';
        const view = { companies: 'all', from: '2025-01-01', to: '', currency: 'company' };
        createRoot(document.getElementById('root')).render(<committed.Page view={view} groupEur onGroupEurChange={() => {}} />);`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)),
      loader: 'jsx',
    },
    bundle: true, format: 'iife', jsx: 'automatic', write: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  await page.route('**/range-harness', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Range</title><div id="root"></div>' }));
  await page.goto('/range-harness');
  await page.addScriptTag({ content: built.outputFiles[0].text });
  await expect(page.locator('#root')).toContainText('Choose a complete, forward-moving dashboard date range');
});
