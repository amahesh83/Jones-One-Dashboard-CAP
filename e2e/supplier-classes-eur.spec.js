// Spend by supplier class in group currency EUR (decision 37). The EUR answers are made up and shaped as
// srv/invoiced-service.cds gives them: the server alone converts and adds. Company currency comes from the test server.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const cell = (state, total, lines, missing = 0) => ({ state, total, lines, lines_without_rate: missing });
const bucket = (name, amount, missing = 0) => ({ bucket: name, amount, lines_without_rate: missing });
const note = (rateType, notConverted = []) => ({
  rate_type: rateType, date_rule: 'translation date', posting_date_lines: 0, oldest_rate: '2025-01-02', used_types: [], from_eur: [],
  not_converted: notConverted,
});
const companiesOf = (incomplete) => [
  { company_code: 'S001', ...cell('ready', '1234.50', 2) },
  { company_code: 'S002', ...(incomplete ? cell('none', null, 1, 1) : cell('ready', '3086.50', 1)) },
];

function summary({ rateType = 'EURX', head = {} } = {}) {
  return {
    version: 8, readiness: 'ready', covered_from: '2025-01-02', covered_to: '2025-12-30', not_published: [], no_activity: [],
    totals: [], ...head,
    eur: { ...note(rateType), ...cell('ready', '4321.00', 3), companies: companiesOf(false) },
  };
}

function spend({ rateType = 'EURX', incomplete = false, head = {} } = {}) {
  const whole = incomplete ? cell('incomplete', '1234.50', 3, 1) : cell('ready', '4321.00', 3);
  const row = { basis: 'EUR', currency: 'EUR' };
  return {
    version: 8, not_published: [], no_activity: [], ...head,
    groups: [
      { company_code: 'S001', ...row, invoiced: '1234.50', state: 'ready', lines_without_rate: 0,
        buckets: [bucket('CREDITOR', '1000.00'), bucket('SUBCONTRACTOR', '234.50'), bucket('UNCLASSIFIED', '0.00')] },
      { company_code: 'S002', ...row, invoiced: incomplete ? null : '3086.50', state: incomplete ? 'none' : 'ready',
        lines_without_rate: incomplete ? 1 : 0,
        buckets: [bucket('CREDITOR', incomplete ? null : '3086.50', incomplete ? 1 : 0), bucket('SUBCONTRACTOR', '0.00')] },
    ],
    eur: {
      ...note(rateType, incomplete ? ['S002', ''].map((company_code) => ({ company_code, currency: 'NOK', amount: '900.00', lines: 1, reason: 'no_rate' })) : []),
      ...whole, companies: companiesOf(incomplete),
    },
  };
}

// Only the reads that ask for EUR are answered here; the rest goes to the test server.
async function serve(page, { options, refuse, refuseSpend, seen = [] } = {}) {
  await page.route('**/odata/v4/invoiced/**', (route) => {
    const url = decodeURIComponent(route.request().url());
    if (!url.includes("currency_view='EUR'")) return route.continue();
    seen.push(url);
    const chosen = typeof options === 'function' ? options() : options;
    const part = url.includes('/supplierSpend(') ? 'spend' : 'summary';
    const refused = part === 'spend' ? refuseSpend?.() : refuse?.();
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: part === 'spend' ? spend(chosen) : summary(chosen) });
  });
}

async function openAll(page) {
  await page.goto('/#/report/supplier-classes');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

const report = (page) => page.getByRole('region', { name: 'Spend by supplier class', exact: true });
const currency = (page) => page.getByRole('group', { name: 'Currency', exact: true });
const choose = (page, name) => currency(page).getByRole('button', { name, exact: true }).click();
const classes = (page, code) => page.getByRole('region', { name: `EUR amounts by supplier class, ${code}` });
const figure = (page) => page.getByText('Invoiced, group currency EUR', { exact: true }).locator('..');

test('Group EUR shows the total, the companies and their classes, and no other currency figure', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const seen = [];
  await serve(page, { seen });
  await openAll(page);
  await choose(page, 'Group EUR');

  await expect(page).toHaveURL(/#\/report\/supplier-classes\?currency=EUR$/);
  await expect(page.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(page.getByText('Simple sum of the companies. Trade between group companies is not removed.')).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
  await expect(page.getByRole('region', { name: 'Companies in EUR' })).toContainText(/3,086\.50/);
  await expect(classes(page, 'S001').getByRole('row', { name: /Creditor/ })).toContainText(/EUR\s?1,000\.00/);
  await expect(classes(page, 'S001').getByRole('row', { name: /All classes/ })).toContainText(/EUR\s?1,234\.50/);
  // The classes are held to the version and rate type of the summary.
  expect(seen.find((url) => url.includes('/supplierSpend('))).toContain("expected_version=8,currency_view='EUR',expected_rate_type='EURX'");
  await expect(page.getByRole('region', { name: 'Applied scope' })).toHaveCount(0);
  await expect(page.locator('.supplier-classes-chart-card')).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await globalThis.axe.run(globalThis.document.querySelector('.report-frame'))).violations.map((v) => v.id));
  expect(violations).toEqual([]);

  await choose(page, 'Company currency');
  await expect(page).toHaveURL(/#\/report\/supplier-classes$/);
  await expect(page.getByText('Invoiced, group currency EUR', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('lines without a rate and unpublished companies are said in words', async ({ page }) => {
  await serve(page, { options: { incomplete: true, head: { not_published: ['S005'] } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(figure(page)).toContainText('Incomplete');
  await expect(figure(page)).toContainText(/NOK\s?900\.00/);
  await expect(page.getByRole('note').filter({ hasText: 'Not published: S005.' }).first()).toBeVisible();
  const none = classes(page, 'S002').getByRole('row', { name: /Creditor/ });
  await expect(none).toContainText(/No EUR rate.*1 line has no EUR rate/);
  await expect(none).not.toContainText(/EUR\s?0\.00/);
});

test('dates outside the published ones ask for no classes and show no figure', async ({ page }) => {
  const seen = [];
  await serve(page, { seen, options: { head: { readiness: 'wrong-period' } } });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(report(page)).toContainText('No data for these dates');
  await expect(page.getByText('Invoiced, group currency EUR', { exact: true })).toHaveCount(0);
  expect(seen.filter((url) => url.includes('/supplierSpend('))).toEqual([]);
});

for (const [code, reason] of [['EurNotAvailable', 'EUR is available after the next load'], ['EurHeldBack', 'EUR is held back: a check failed'],
  ['SourceNotPublished', 'Nothing is published for this selection, so there is no EUR view.']]) {
  test(`${code} shows no figure and leaves a way back to company currency`, async ({ page }) => {
    await serve(page, { refuse: () => ({ status: 424, json: { error: { code, message: reason } } }) });
    await openAll(page);
    await expect(currency(page).getByRole('button', { name: 'Group EUR', exact: true })).toBeDisabled();
    await expect(report(page)).toContainText(reason);
    // The choice can also come with the address.
    await page.evaluate(() => { globalThis.location.hash = '#/report/supplier-classes?currency=EUR'; });
    await expect(report(page)).toContainText('No figure is shown in Group EUR');
    await expect(page.getByText('Invoiced, group currency EUR', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).toHaveURL(/#\/report\/supplier-classes$/);
    await expect(page.getByRole('region', { name: 'Applied scope' })).toBeVisible();
  });
}

test('a newer version under the page withholds the figures until the report is refreshed', async ({ page }) => {
  let stale = true;
  await serve(page, { refuseSpend: () => (stale
    ? { status: 409, json: { error: { code: 'VersionChanged', message: 'The data version changed' } } } : null) });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(report(page)).toContainText('Previous figures are withheld.');
  await expect(page.getByText('Invoiced, group currency EUR', { exact: true })).toHaveCount(0);
  stale = false;
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
});

test('a rate type changed between the two reads reads the page again and says so', async ({ page }) => {
  let rateType = 'EURX';
  let refused = false;
  await serve(page, {
    options: () => ({ rateType }),
    refuseSpend: () => {
      if (refused) return null;
      refused = true;
      rateType = 'M';
      return { status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } };
    },
  });
  await openAll(page);
  await choose(page, 'Group EUR');
  await expect(page.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /rate type.*M/i }).first()).toBeVisible();
  await expect(figure(page)).toContainText(/EUR\s?4,321\.00/);
});
