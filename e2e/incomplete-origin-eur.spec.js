// Incomplete-origin groups in group currency EUR (decision 37) on the Action centre and the Finance &
// Payables area page. All answers are made up and shaped as IncompleteOriginService.GroupsEur/Coverage
// give them: the server alone converts and adds.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { sayOriginPublished, stopRoutes } from './origin-published.js';

test.afterEach(stopRoutes);

const VERSION = 17;
const COVERAGE = [
  { version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', source_rows: 2 },
  { version: VERSION, company_code: 'S002', basis: 'LOCAL', currency: 'JPY', source_rows: 2 },
];
const COMPANY_ROWS = [
  {
    version: VERSION, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD',
    metric_revision: 'incomplete-origin-v1', expected_origins: 'PO,NON_PO', po_total: null,
    non_po_total: '987.65', total_text: null, missing_origins: 'PO',
  },
  {
    version: VERSION, company_code: 'S002', basis: 'LOCAL', currency: 'JPY',
    metric_revision: 'incomplete-origin-v1', expected_origins: 'PO,NON_PO', po_total: null,
    non_po_total: '900.00', total_text: null, missing_origins: 'PO',
  },
];
const eurRow = (company_code, missing_origins, po_total, non_po_total, lines_without_rate, eur_status, rate_type = 'EURX') => ({
  version: VERSION, company_code, rate_type, metric_revision: 'incomplete-origin-v1',
  expected_origins: 'PO,NON_PO', missing_origins, po_total, non_po_total, currency: 'EUR',
  lines: 2, lines_without_rate, eur_status,
});
const defaultEurRows = (rateType = 'EURX') => [
  eurRow('S001', 'PO', null, '0.000000', 0, 'ready', rateType),
  eurRow('S002', 'PO', null, '12.630000', 1, 'incomplete', rateType),
];

async function serve(page, options = {}) {
  const record = { coverage: [], groups: [], groupsEur: [], conflicts: [] };
  let rateType = options.rateType ?? 'EURX';
  await sayOriginPublished(page);
  const scoped = (rows, selected) => {
    if (!selected || selected === 'all') return rows;
    const codes = selected.split(',');
    return rows.filter((row) => codes.includes(row.company_code));
  };
  await page.route(/\/odata\/v4\/incomplete-origin\/Coverage\?/, (route) => {
    const url = new URL(route.request().url());
    record.coverage.push(url);
    const refused = options.refuseCoverage?.(url);
    if (refused) return route.fulfill(refused);
    return route.fulfill({ json: { value: scoped(options.coverage ?? COVERAGE, url.searchParams.get('companies')) } });
  });
  await page.route(/\/odata\/v4\/incomplete-origin\/Groups\?/, (route) => {
    const url = new URL(route.request().url());
    record.groups.push(url);
    return route.fulfill({ json: { value: scoped(options.companyRows ?? COMPANY_ROWS, url.searchParams.get('companies')) } });
  });
  await page.route(/\/odata\/v4\/incomplete-origin\/GroupsEur\?/, (route) => {
    const url = new URL(route.request().url());
    const refused = options.refuseEur?.(url);
    if (refused) return route.fulfill(refused);
    const select = url.searchParams.get('$select') ?? '';
    const probe = url.searchParams.get('$top') === '1' && select === 'version,rate_type';
    if (probe) return route.fulfill({ json: { value: [{ version: VERSION, rate_type: rateType }] } });
    record.groupsEur.push(url);
    const expectedType = url.searchParams.get('expected_rate_type');
    if (expectedType && expectedType !== rateType) {
      record.conflicts.push(url);
      return route.fulfill({ status: 409, json: { error: { code: 'RateTypeChanged', message: 'The rate type changed' } } });
    }
    const expected = url.searchParams.get('expected_version');
    if (expected && expected !== String(VERSION)) {
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The version changed' } } });
    }
    const rows = (options.eurRows ?? defaultEurRows)(rateType);
    return route.fulfill({ json: { value: scoped(rows, url.searchParams.get('companies')) } });
  });
  return { record, setRateType: (next) => { rateType = next; } };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  if (await scopeButton.count()) {
    const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
    await scopeButton.click();
    await expect(scopePopover).toBeVisible();
    await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
    await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
    const show = page.getByRole('button', { name: 'Show' });
    if (await show.count()) await show.click();
    else await page.getByRole('button', { name: 'Apply filters' }).click();
    return;
  }
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await dialog.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function openNeeds(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Action centre\b/ }).click();
  const panel = page.getByRole('region', { name: 'Action centre' });
  await expect(panel.getByRole('heading', { level: 1, name: 'Action centre' })).toBeVisible();
  return panel;
}

const currency = (scope) => scope.getByRole('group', { name: 'Currency', exact: true });

test('Action centre in Group EUR shows server EUR figures, rate type and translation date, never company currency', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { record } = await serve(page);
  const panel = await openNeeds(page);
  await expect(panel.getByRole('region', { name: 'Incomplete-origin groups table' })).toBeVisible();
  await expect(panel).toContainText('987.65');
  const groupEur = currency(panel).getByRole('button', { name: 'Group EUR', exact: true });
  await expect(groupEur).toBeEnabled();
  await groupEur.click();

  await expect(page).toHaveURL(/#\/needs\?currency=EUR$/);
  await expect(panel.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  const table = panel.getByRole('region', { name: 'Incomplete-origin groups in EUR table' });
  await expect(table).toBeVisible();
  const s001 = table.getByRole('row', { name: /S001/ });
  await expect(s001).toContainText('EUR 0.00');
  await expect(s001.getByText('—', { exact: true })).toBeVisible();
  const s002 = table.getByRole('row', { name: /S002/ });
  await expect(s002).toContainText('EUR 12.63');
  await expect(s002).toContainText('Incomplete');
  await expect(s002).toContainText('1 line has no EUR rate');
  await expect(s002).not.toContainText('0.00');
  await expect(panel.getByText('2 incomplete-origin groups need attention')).toBeVisible();
  await expect(panel).not.toContainText('987.65');
  await expect(panel).not.toContainText('900.00');
  await expect(panel).not.toContainText('BHD');
  await expect(panel).not.toContainText('JPY');

  const full = record.groupsEur.find((url) => (url.searchParams.get('$select') ?? '').includes('po_total')
    && url.searchParams.get('expected_rate_type') === 'EURX');
  expect(full).toBeTruthy();
  expect(full.searchParams.get('companies')).toBe('S001,S002');
  expect(full.searchParams.get('expected_version')).toBe(String(VERSION));
  expect(full.searchParams.get('$select')).not.toMatch(/row_key/i);

  await page.addScriptTag({ content: axe.source });
  const violations = await panel.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id }) => id));
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);

  await panel.getByRole('button', { name: 'Open Invoiced report' }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced\?currency=EUR$/);
});

test('a company with no line converted is Incomplete, never zero or a rate of one', async ({ page }) => {
  const { record } = await serve(page, {
    eurRows: (rateType) => [
      eurRow('S001', 'PO', null, '0.000000', 0, 'ready', rateType),
      eurRow('S002', 'PO', null, null, 1, 'none', rateType),
    ],
  });
  const panel = await openNeeds(page);
  await currency(panel).getByRole('button', { name: 'Group EUR', exact: true }).click();
  const table = panel.getByRole('region', { name: 'Incomplete-origin groups in EUR table' });
  const s002 = table.getByRole('row', { name: /S002/ });
  await expect(s002).toContainText('Incomplete');
  await expect(s002).toContainText('1 line has no EUR rate');
  await expect(s002).not.toContainText('0.00');
  await expect(s002).not.toContainText('1.00');
  expect(record.groupsEur.length).toBeGreaterThan(0);
});

test('a changed rate type reloads the figures at the new one and says so', async ({ page }) => {
  const { record, setRateType } = await serve(page);
  const panel = await openNeeds(page);
  const switchGroup = currency(panel);
  await switchGroup.getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(panel.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Incomplete-origin groups in EUR table' })).toBeVisible();

  setRateType('M');
  await switchGroup.getByRole('button', { name: 'Company currency', exact: true }).click();
  await expect(page).not.toHaveURL(/currency=EUR/);
  await switchGroup.getByRole('button', { name: 'Group EUR', exact: true }).click();
  await expect(panel.getByText('The EUR rate type was changed to M. Figures were refreshed.')).toBeVisible();
  await expect(panel.getByText('EUR, rate type M, translation date', { exact: true })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Incomplete-origin groups in EUR table' })).toBeVisible();
  expect(record.conflicts.length).toBeGreaterThan(0);
  expect(record.conflicts[0].searchParams.get('expected_rate_type')).toBe('EURX');
  await expect(panel).not.toContainText('rate type EURX');
});

for (const [code, reason] of [
  ['EurNotAvailable', 'EUR is available after the next load'],
  ['EurHeldBack', 'EUR is held back: a check failed'],
]) {
  test(`${code} shows no EUR figure and leaves a way back to company currency`, async ({ page }) => {
    const refusal = { status: 424, json: { error: { code, message: reason } } };
    await serve(page, { refuseEur: () => refusal });
    const panel = await openNeeds(page);
    await page.evaluate(() => { globalThis.location.hash = '#/needs?currency=EUR'; });
    await expect(page).toHaveURL(/#\/needs\?currency=EUR$/);
    await expect(panel.getByText('No figure is shown in Group EUR').first()).toBeVisible();
    await expect(panel.getByText(reason, { exact: true }).first()).toBeVisible();
    await expect(panel.getByRole('region', { name: 'Incomplete-origin groups in EUR table' })).toHaveCount(0);
    await expect(panel.getByRole('region', { name: 'Incomplete-origin groups table' })).toHaveCount(0);
    await panel.getByRole('button', { name: 'Show company currency' }).click();
    await expect(page).not.toHaveURL(/currency=EUR/);
    await expect(panel.getByRole('region', { name: 'Incomplete-origin groups table' })).toBeVisible();
  });
}

test('Finance & Payables unresolved origin reads GroupsEur in Group EUR, keeps it in the address and returns to company currency', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const { record } = await serve(page);
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    json: {
      readiness: 'ready', version: 21, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
      totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '987.65', lines: 2 }],
    },
  }));
  await page.route(/\/odata\/v4\/paid\/summary\(/, (route) => route.fulfill({
    json: { readiness: 'ready', version: 11, covered_from: '2026-01', covered_to: '2026-01', not_published: [], totals: [] },
  }));
  await page.route(/\/odata\/v4\/fiscal-periods\/Periods\?/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/payables-ageing\/Coverage\?/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/payables-ageing\/Groups\?/, (route) => route.fulfill({ json: { value: [] } }));
  await page.route(/\/odata\/v4\/invoice-timing\/Coverage\?/, (route) => route.fulfill({ json: { value: [] } }));

  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.evaluate(() => { globalThis.location.hash = '#/area/payables?currency=EUR'; });
  await expect(page.getByRole('heading', { level: 1, name: 'Finance & Payables' })).toBeVisible();
  await expect(page).toHaveURL(/#\/area\/payables\?currency=EUR$/);
  await expect(page.locator('.area-scope-band .area-scope-eur')).toContainText('Group EUR applied');

  const origin = page.getByRole('region', { name: 'Invoice origin' });
  const table = origin.getByRole('region', { name: 'Incomplete-origin groups in EUR' });
  await expect(table).toBeVisible();
  await expect(origin.getByText('EUR, rate type EURX, translation date', { exact: true })).toBeVisible();
  const s001 = table.getByRole('row', { name: /S001/ });
  await expect(s001).toContainText('EUR 0.00');
  await expect(s001.getByText('—', { exact: true })).toBeVisible();
  const s002 = table.getByRole('row', { name: /S002/ });
  await expect(s002).toContainText('EUR 12.63');
  await expect(s002).toContainText('Incomplete');
  await expect(s002).toContainText('1 line has no EUR rate');
  await expect(table).not.toContainText('987.65');
  await expect(table).not.toContainText('BHD');
  expect(record.groups).toHaveLength(0);
  const full = record.groupsEur.find((url) => (url.searchParams.get('$select') ?? '').includes('po_total')
    && url.searchParams.get('expected_rate_type') === 'EURX');
  expect(full).toBeTruthy();
  expect(full.searchParams.get('expected_version')).toBe(String(VERSION));

  await page.addScriptTag({ content: axe.source });
  const violations = await origin.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map(({ id }) => id));
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);

  await currency(origin).getByRole('button', { name: 'Company currency', exact: true }).click();
  await expect(page).toHaveURL(/#\/area\/payables$/);
  await expect(origin.getByRole('region', { name: 'Incomplete-origin groups in EUR' })).toHaveCount(0);
  await expect(origin.getByText(/missing required origin: PO/).first()).toBeVisible();
  await expect(origin).toContainText('No invoice share is published for an unresolved group.');
  expect(record.groups.length).toBeGreaterThan(0);
});
