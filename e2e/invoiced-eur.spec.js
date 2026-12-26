// Invoiced in group currency EUR (decision 37). The EUR answers are made up and shaped as srv/invoiced-service.cds
// gives them: the server alone converts and adds. Company currency figures come from the synthetic test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const HEAD = { version: 3, readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], migration_entries: [] };
const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });

function eur({ rateType = 'EURX', incomplete = false } = {}) {
  return {
    rate_type: rateType, date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
    ...(incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3)),
    companies: [
      { company_code: 'S001', ...cell('ready', '1234.50', 2) },
      { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
    ],
    not_converted: incomplete ? [
      { company_code: 'S002', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
      { company_code: '', currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' },
    ] : [],
  };
}

function answers(options) {
  return {
    headline: { ...HEAD, totals: [], notes: [], eur: eur(options) },
    summary: {
      ...HEAD,
      totals: [
        { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'PO', ...cell('ready', '1000.00', 1) },
        { company_code: 'S001', basis: 'EUR', currency: 'EUR', origin: 'NON_PO', ...cell('ready', '234.50', 1) },
      ],
      eur: eur(options),
    },
    monthly: {
      ...HEAD,
      months: [],
      eur: { ...eur(options), months: [{ month: '2025-02', ...cell('ready', '1234.50', 2) }, { month: '2025-03', ...cell('none', null, 1, 1) }] },
    },
    supplierSpend: {
      version: 3, not_published: [], eur: eur(options),
      groups: [{
        company_code: 'S001', basis: 'EUR', currency: 'EUR', invoiced: '1234.50', state: 'ready', lines_without_rate: 0,
        buckets: [
          { bucket: 'CREDITOR', amount: '1234.50', lines_without_rate: 0 },
          { bucket: 'SUBCONTRACTOR', amount: null, lines_without_rate: 1 },
          { bucket: 'UNCLASSIFIED', amount: '0.00', lines_without_rate: 0 },
        ],
      }],
    },
  };
}

const LINES = [
  { version: 3, company_code: 'S001', posting_date: '2025-02-02', document_key: 'INV-TEST-1', line_key: '00010', origin: 'PO', event_kind: 'INVOICE', rate_type: 'EURX', amount_eur: '1234.50', currency: 'EUR', eur_status: 'converted', original_amount: '9200.00', original_currency: 'DKK', eur_date: '2025-02-02', rate: '0.13420', rate_valid_from: '2025-02-01', rate_type_used: 'EURX', rate_direction: 'wanted', rate_factor_from: 1, rate_factor_to: 1 },
  { version: 3, company_code: 'S002', posting_date: '2025-03-01', document_key: 'INV-TEST-2', line_key: '00010', origin: 'NON_PO', event_kind: 'INVOICE', rate_type: 'EURX', amount_eur: null, currency: 'EUR', eur_status: 'missing_rate', original_amount: '900.00', original_currency: 'NOK', eur_date: '2025-03-01' },
];

// Only the reads that ask for EUR are answered here; company currency goes to the test server.
async function serve(page, { options, refuse, seen = [] } = {}) {
  await page.route('**/odata/v4/invoiced/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (url.includes('/LinesEur?')) {
      seen.push(url);
      return route.fulfill({ json: { value: LINES, '@odata.count': '2' } });
    }
    if (!url.includes("currency_view='EUR'")) return route.continue();
    seen.push(url);
    const name = url.split('/invoiced/')[1].split('(')[0];
    const refused = refuse?.(name, url);
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: answers(typeof options === 'function' ? options() : options)[name] });
  });
}

async function openAll(page) {
  await page.goto('/#/report/invoiced');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Invoiced', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();

test('Group EUR shows the total, companies, months, supplier classes and lines, and no company-currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/invoiced\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(page.getByText('Invoiced, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(page.getByRole('region', { name: 'Invoiced in EUR by company' }).getByRole('row', { name: /S002/ }))
    .toContainText(/3,086\.50/);
  const sources = page.getByRole('region', { name: 'EUR amounts by source' });
  await expect(sources.getByRole('row', { name: /No PO/ })).toContainText(/234\.50/);
  const months = page.getByRole('region', { name: 'Monthly EUR amounts' });
  await expect(months.getByRole('row', { name: /2025/ }).first()).toContainText(/1,234\.50/);
  // A month with no line converted has no amount: incomplete, never zero.
  await expect(months.getByRole('row', { name: /Mar/ })).toContainText('Incomplete');
  await expect(months.getByRole('row', { name: /Mar/ })).not.toContainText('0.00');
  const classes = page.getByRole('region', { name: 'EUR amounts by supplier class' });
  await expect(classes.getByRole('row', { name: /S001/ })).toContainText(/1,234\.50.*No EUR rate.*0\.00/);
  const rows = page.getByRole('region', { name: 'Rows' }).first();
  await expect(rows.getByRole('row', { name: /INV-TEST-1/ })).toContainText(/EUR\s?1,234\.50.*9,200\.00.*DKK.*EURX/);
  await expect(rows.getByRole('row', { name: /INV-TEST-2/ })).toContainText('No EUR rate');
  // No company or document figure stands on the EUR page.
  await expect(page.getByText('Invoiced totals', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoiced by company bar chart' })).toHaveCount(0);
  for (const name of ['monthly', 'supplierSpend']) {
    expect(seen.find((url) => url.includes(`/${name}(`))).toMatch(/expected_version=3,.*expected_rate_type='EURX'/);
  }
  expect(seen.find((url) => url.includes('LinesEur'))).toContain('expected_rate_type=EURX');

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  // A month opens its lines only.
  seen.length = 0;
  await months.getByRole('button', { name: /Feb/ }).click();
  await expect.poll(() => seen.find((url) => url.includes('LinesEur')) ?? '').toMatch(/posting_date\+ge\+2025-02-01|posting_date ge 2025-02-01/);

  // Back to company currency.
  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/invoiced\/rows\?slice=month%3D2025-02$/);
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByText('Invoiced totals', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a total with lines left out is incomplete, and a company with none converted never reads zero', async ({ page }) => {
  await serve(page, { options: { incomplete: true } });
  await openAll(page);
  await choose(page, 'Group EUR');
  const figure = page.getByText('Invoiced, group currency EUR').locator('..');
  await expect(figure).toContainText('Incomplete');
  await expect(figure).toContainText(/NOK\s?900\.00/);
  const none = page.getByRole('region', { name: 'Invoiced in EUR by company' }).getByRole('row', { name: /S002/ });
  await expect(none).toContainText('Incomplete');
  await expect(none).not.toContainText(/EUR\s?0\.00/);
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced?currency=EUR'; });
    await expect(report(page)).toContainText(reason);
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/invoiced$/);
    await expect(page.getByText('Invoiced totals', { exact: true })).toBeVisible();
  });
}

test('a rate type changed by the administrator reloads the page at the new one and says so', async ({ page }) => {
  let rateType = 'EURX';
  await serve(page, {
    options: () => ({ rateType }),
    refuse: (name, url) => {
      if (name !== 'monthly' && url.includes("expected_rate_type='EURX'") && rateType === 'M') {
        return { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } };
      }
      return null;
    },
  });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  rateType = 'M';
  // The next export meets the new type.
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await page.route('**/odata/v4/invoiced/exportLinesEur**', (route) => route.fulfill({
    status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } },
  }));
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
});

test('a selection with no lines says so and shows no amount', async ({ page }) => {
  const none = {
    ...HEAD, readiness: 'wrong-period', totals: [], groups: [],
    eur: { rate_type: 'EURX', used_types: [], from_eur: [], not_converted: [], companies: [], months: [], posting_date_lines: 0, ...cell('ready', null, 0) },
  };
  await serve(page, { refuse: () => ({ json: none }) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(report(page)).toContainText('No data for these dates');
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  await expect(report(page)).not.toContainText('0.00');
  await expect(report(page).getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
});

test('a refused EUR export with version changed withholds the figures and refreshes', async ({ page }) => {
  await serve(page, {});
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('Invoiced, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Invoiced in EUR by company' })).toBeVisible();
  let refuse = true;
  await page.route('**/odata/v4/invoiced/exportLinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.continue()));
  await report(page).getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures and exports are withheld');
  await expect(report(page).getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(report(page).getByRole('button', { name: 'Export Excel' })).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures and exports are withheld');
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  await expect(report(page).getByRole('region', { name: 'Invoiced in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  await expect(report(page).getByRole('button', { name: 'Export', exact: true })).toHaveCount(0);
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Invoiced, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Invoiced in EUR by company' })).toBeVisible();
});

test('a refused EUR row read with version changed withholds the figures until refreshed', async ({ page }) => {
  await serve(page, {});
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('Invoiced, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('row', { name: /INV-TEST-1/ })).toBeVisible();
  let refuse = true;
  await page.route('**/odata/v4/invoiced/LinesEur**', (route) => (refuse
    ? route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } })
    : route.fallback()));
  await report(page).getByRole('tab', { name: 'Rows' }).click();
  await expect(report(page).getByRole('alert')).toContainText('Previous figures and exports are withheld');
  await expect(report(page).getByRole('region', { name: 'Invoiced rows table' })).toHaveCount(0);
  await expect(page.getByText('Invoiced, group currency EUR')).toHaveCount(0);
  await report(page).getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('region', { name: 'Invoiced in EUR by company' })).toHaveCount(0);
  await expect(report(page)).not.toContainText('4,321.00');
  refuse = false;
  await report(page).getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Invoiced, group currency EUR').locator('..')).toContainText(/EUR\s?4,321\.00/);
  await expect(report(page).getByRole('region', { name: 'Invoiced in EUR by company' })).toBeVisible();
});

test('a second large export in EUR is told to wait, in the words every export uses', async ({ page }) => {
  await serve(page, {});
  await page.route('**/odata/v4/invoiced/exportLinesEur**', (route) => route.fulfill({ status: 429,
    json: { error: { code: 'ExportBusy', message: 'Synthetic raw refusal' } } }));
  await openAll(page);
  await page.getByRole('button', { name: 'Group EUR' }).click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const report = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(report.getByText('Another large export is running', { exact: false })).toBeVisible();
  await expect(report).not.toContainText('Synthetic raw refusal');
});
