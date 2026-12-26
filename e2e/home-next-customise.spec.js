/* global document, window, Node */
// Customise Home and saved settings on the new Home, step N6. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = Array.from({ length: 11 }, (_, index) => ({
  code: `T0${String(index + 1).padStart(2, '0')}`,
  name: `Test Company ${index + 1}`,
  currency: 'DKK',
}));
const totalOf = (factor) => companies.reduce((sum, _, index) => sum + (index + 1) * factor, 0);
const rows = (factor) => companies.map((company, index) => ({
  company_code: company.code, basis: 'LOCAL', currency: 'DKK', total: `${(index + 1) * factor}.00`, lines: 2,
}));
const answer = (version, factor) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
  totals: rows(factor),
  currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: `${totalOf(factor)}.00`, lines: 22 }],
});
const origins = companies.map((company, index) => ([
  { company_code: company.code, basis: 'LOCAL', currency: 'DKK', origin: 'PO', total: '1.00', lines: 9 - (index % 5) },
  { company_code: company.code, basis: 'LOCAL', currency: 'DKK', origin: 'NON_PO', total: '1.00', lines: 1 + (index % 3) },
])).flat();
const monthRows = (companyCode, total) => ({
  month: '2025-01', company_code: companyCode, basis: 'LOCAL', currency: 'DKK', total, lines: 2,
});

async function serve(page, { layout } = {}) {
  if (layout !== undefined) {
    await page.addInitScript((value) => {
      globalThis.localStorage.setItem(`jones-one:v4:home-layout:${globalThis.location.hostname}`, value);
    }, layout);
  }
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  const figures = {
    'invoiced/headline': answer(1, 100000),
    'paid/summary': answer(2, 200000),
    'committed/summary': answer(3, 300000),
    'open-commitment/summary': answer(4, 40000),
  };
  for (const [path, body] of Object.entries(figures)) {
    await page.route(`**/odata/v4/${path}**`, (route) => route.fulfill({ json: body }));
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({
    json: { readiness: 'ready', version: 1, not_published: [], totals: origins },
  }));
  for (const [measure, version] of [['invoiced', 1], ['paid', 2], ['committed', 3]]) {
    await page.route(`**/odata/v4/${measure}/monthly**`, (route) => route.fulfill({
      json: {
        readiness: 'ready', version, not_published: [],
        months: companies.map((company) => monthRows(company.code, '1000.00')),
        month_totals: [{ month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '11000.00', lines: 22 }],
      },
    }));
  }
  await page.route('**/odata/v4/incomplete-origin/**', (route) => route.fulfill({ json: { value: [] } }));
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => route.fulfill({ json: {
    readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
    coverage: companies.map((company) => ({ company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false })),
    currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: '100.00', lines: 22 }],
    band_totals: ['0-30', '31-60', '61-90', '91+'].map((bucket) => ({ basis: 'LOCAL', currency: 'DKK', bucket, total: '25.00', lines: 5 })),
  } }));
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const table = (page) => page.getByRole('region', { name: 'Companies', exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name });
const rowIds = (page) => page.locator('[data-home-row]').evaluateAll((nodes) => nodes.map((node) => node.dataset.homeRow));
const codes = (page) => table(page).locator('tbody tr').evaluateAll((list) => list.map((row) => row.dataset.company));
const layoutKey = (page) => page.evaluate(() => `jones-one:v4:home-layout:${globalThis.location.hostname}`);

async function openAll(page) {
  await page.goto('/#/home');
  const showAll = home(page).getByRole('button', { name: 'Show all companies' });
  await expect(page.locator('[data-figure="invoiced"], .home-next h2').first()).toBeVisible();
  if (await showAll.count()) await showAll.click();
  await expect(page.locator('[data-figure="invoiced"]')).toContainText(/DKK|6/);
  await expect(table(page)).toBeVisible();
}

test('Customise Home moves rows, hides parts, chooses a home company and saves after reload', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['trend', 'companies', 'cards']);
  const requests = [];
  page.on('request', (request) => { if (request.url().includes('/odata/v4/')) requests.push(request.url()); });
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const customise = dialog(page, 'Customise Home');
  await expect(customise).toBeVisible();
  await expect(customise.getByRole('listitem')).toHaveCount(3);
  await expect(customise.getByRole('listitem')).toHaveText([
    /1Trend and attention/, /2Companies or months/, /3Cards/,
  ]);
  await expect(customise.getByText('Saved in this browser only.')).toBeVisible();
  await expect(customise.getByRole('button', { name: 'Move Trend and attention up' })).toBeDisabled();
  await expect(customise.getByRole('button', { name: 'Move Cards down' })).toBeDisabled();
  await expect(customise.getByRole('status')).toHaveText('Changes apply only after Save layout.');
  // All five parts can be shown or hidden; the four figures stay on top.
  for (const name of ['Monthly trend', 'Needs attention', 'Invoices without a PO', 'Open Commitment by age', 'My pinned reports']) {
    await expect(customise.getByRole('checkbox', { name })).toBeChecked();
  }
  await customise.getByRole('button', { name: 'Move Companies or months up' }).click();
  await expect(customise.getByRole('status')).toHaveText('Companies or months is now position 1 of 3');
  await expect(customise.getByRole('listitem')).toHaveText([
    /1Companies or months/, /2Trend and attention/, /3Cards/,
  ]);
  await expect(customise.getByRole('button', { name: 'Move Companies or months up' })).toBeDisabled();
  await customise.getByRole('checkbox', { name: 'Needs attention' }).uncheck();
  await customise.getByRole('checkbox', { name: 'Invoices without a PO' }).uncheck();
  await customise.getByRole('checkbox', { name: 'Open Commitment by age' }).uncheck();
  await customise.getByLabel('My home company').selectOption('T009');
  // Nothing on the page has moved or changed yet.
  await expect.poll(() => rowIds(page)).toEqual(['trend', 'companies', 'cards']);
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  await customise.getByRole('button', { name: 'Save layout' }).click();
  await expect(customise).toHaveCount(0);
  await expect.poll(() => rowIds(page)).toEqual(['companies', 'trend', 'cards']);
  await expect(page.getByRole('region', { name: 'Needs attention' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoices without a PO' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Open Commitment by age' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Monthly trend' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'My pinned reports' })).toBeVisible();
  // The four figures are still above every row.
  const figureBeforeRows = await page.evaluate(() => {
    const figures = document.querySelector('.hn-figures');
    const firstRow = document.querySelector('[data-home-row]');
    return Boolean(figures && firstRow && (figures.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(figureBeforeRows).toBe(true);
  // Home company comes first and is tagged.
  await expect.poll(async () => (await codes(page))[0]).toBe('T009');
  await expect(table(page).locator('[data-company="T009"]')).toContainText('Home company');
  expect(requests).toEqual([]);
  const key = await layoutKey(page);
  const stored = await page.evaluate((name) => JSON.parse(globalThis.localStorage.getItem(name)), key);
  expect(stored).toMatchObject({
    order: ['companies', 'trend', 'cards'], hidden: ['attention', 'mix', 'age'], homeCompany: 'T009',
  });
  await page.reload();
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['companies', 'trend', 'cards']);
  await expect(page.getByRole('region', { name: 'Needs attention' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoices without a PO' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Open Commitment by age' })).toHaveCount(0);
  await expect.poll(async () => (await codes(page))[0]).toBe('T009');
  // Cancel discards the draft; Restore defaults changes only the draft until Save.
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const again = dialog(page, 'Customise Home');
  await again.getByRole('button', { name: 'Move Cards up' }).click();
  await again.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(again).toHaveCount(0);
  await expect.poll(() => rowIds(page)).toEqual(['companies', 'trend', 'cards']);
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const defaults = dialog(page, 'Customise Home');
  await defaults.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(defaults.getByRole('status')).toHaveText('Default order restored in the draft.');
  await expect(defaults.getByLabel('My home company')).toHaveValue('');
  await expect(defaults.getByRole('checkbox', { name: 'Needs attention' })).toBeChecked();
  await expect(defaults.getByRole('checkbox', { name: 'Open Commitment by age' })).toBeChecked();
  await defaults.getByRole('button', { name: 'Save layout' }).click();
  await expect.poll(() => rowIds(page)).toEqual(['trend', 'companies', 'cards']);
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Open Commitment by age' })).toBeVisible();
  await expect.poll(async () => (await codes(page))[0]).toBe('T011');
  await expect(table(page).locator('.hn-home-tag')).toHaveCount(0);
});

test('Display settings opens from Customise Home, uses the shared keys and makes exact the large amount', async ({ page }) => {
  await serve(page);
  await openAll(page);
  const invoiced = page.locator('[data-figure="invoiced"]');
  await expect(invoiced.locator('.hn-exact')).toContainText('6,600,000.00');
  await expect(invoiced.locator('.hn-big')).not.toContainText('6,600,000.00');
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const customise = dialog(page, 'Customise Home');
  await customise.getByRole('button', { name: 'Display settings' }).click();
  const display = dialog(page, 'Display settings');
  await expect(display).toBeVisible();
  await display.getByRole('button', { name: 'Exact' }).click();
  await display.getByRole('button', { name: 'Done' }).click();
  await expect(display).toHaveCount(0);
  // The Customise Home draft is still open.
  await expect(customise).toBeVisible();
  await customise.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(invoiced.locator('.hn-big')).toContainText('6,600,000.00');
  await expect(invoiced.locator('.hn-exact')).not.toContainText('6,600,000.00');
  expect(await page.evaluate(() => globalThis.localStorage.getItem('jod-amount-mode'))).toBe('exact');
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const customise2 = dialog(page, 'Customise Home');
  await customise2.getByRole('button', { name: 'Display settings' }).click();
  const display2 = dialog(page, 'Display settings');
  await display2.getByRole('button', { name: 'Bars' }).click();
  await page.keyboard.press('Escape');
  await expect(display2).toHaveCount(0);
  await expect(customise2).toBeVisible();
  await customise2.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => globalThis.localStorage.getItem('jod-chart-mode'))).toBe('bars');
  await expect(page.getByRole('region', { name: 'Monthly trend' }).locator('.hn-bar.invoiced')).not.toHaveCount(0);
  await page.reload();
  await openAll(page);
  await expect(page.locator('[data-figure="invoiced"] .hn-big')).toContainText('6,600,000.00');
  await page.addScriptTag({ content: axe.source });
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const check = dialog(page, 'Customise Home');
  const violations = await check.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element))
    .violations.map((violation) => violation.id));
  expect(violations).toEqual([]);
});

test('an old saved order is taken over once and the old key is left unchanged', async ({ page }) => {
  const oldRaw = JSON.stringify({ version: 1, order: ['financials', 'activity', 'indicators', 'coverage', 'pinned'] });
  await page.addInitScript((value) => {
    globalThis.localStorage.setItem(`jones-one:v3:home-overview-order:${globalThis.location.hostname}`, value);
  }, oldRaw);
  await serve(page);
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['companies', 'trend', 'cards']);
  const oldKey = await page.evaluate(() => `jones-one:v3:home-overview-order:${globalThis.location.hostname}`);
  const newKey = await layoutKey(page);
  await expect.poll(() => page.evaluate((name) => globalThis.localStorage.getItem(name), newKey)).not.toBeNull();
  expect(await page.evaluate((name) => globalThis.localStorage.getItem(name), oldKey)).toBe(oldRaw);
  // Once taken over, a later change of the old key does not rearrange the new Home again.
  await page.evaluate((name) => globalThis.localStorage.setItem(name,
    JSON.stringify({ version: 1, order: ['pinned', 'activity', 'financials', 'indicators', 'coverage'] })), oldKey);
  await page.reload();
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['companies', 'trend', 'cards']);
});

test('a home company the user may no longer see is treated as none', async ({ page }) => {
  await serve(page, { layout: JSON.stringify({ version: 1, order: ['cards'], homeCompany: 'T999' }) });
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['cards', 'trend', 'companies']);
  await expect(table(page).locator('.hn-home-tag')).toHaveCount(0);
  await expect.poll(async () => (await codes(page))[0]).toBe('T011');
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  await expect(dialog(page, 'Customise Home').getByLabel('My home company')).toHaveValue('');
});

test('a broken stored layout gives the default order and parts', async ({ page }) => {
  await serve(page, { layout: 'not json' });
  await openAll(page);
  await expect.poll(() => rowIds(page)).toEqual(['trend', 'companies', 'cards']);
  await expect(page.getByRole('region', { name: 'Needs attention' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  await expect(dialog(page, 'Customise Home').getByRole('checkbox', { name: 'Needs attention' })).toBeChecked();
});

test('returning from a report keeps scroll position, show all and sort', async ({ page }) => {
  await serve(page);
  await openAll(page);
  await expect(table(page).locator('tbody tr')).toHaveCount(8);
  await table(page).getByRole('button', { name: 'Show all 11 companies' }).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(11);
  await table(page).getByLabel('Sort companies').selectOption('code');
  await expect.poll(async () => (await codes(page))[0]).toBe('T001');
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(600);
  await page.evaluate(() => document.querySelector('.hn-top a[href^="#/report"]').click());
  await expect(page).toHaveURL(/#\/report\/invoiced\/rows/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/home/);
  await expect(table(page).locator('tbody tr')).toHaveCount(11);
  await expect(table(page).getByLabel('Sort companies')).toHaveValue('code');
  await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 5000 }).toBe(600);
  await expect.poll(async () => (await codes(page))[0]).toBe('T001');
});
