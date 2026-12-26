// The quick Home company choice in the shared Companies filter dialog (new Home). Made-up data only.
import { expect, test } from '@playwright/test';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const COMPANIES = [
  { code: 'T001', name: 'Test Company One', currency: 'DKK' },
  { code: 'T002', name: 'Test Company Two', currency: 'DKK' },
  { code: 'T009', name: 'Test Company Nine', currency: 'DKK' },
];

const rows = (list) => list.map((company) => ({
  company_code: company.code, basis: 'LOCAL', currency: company.currency, total: '100.00', lines: 2,
}));
const answer = (version, list) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [],
  totals: rows(list),
  currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: `${list.length * 100}.00`, lines: list.length * 2 }],
});
const monthRows = (list) => list.map((company) => ({
  month: '2025-01', company_code: company.code, basis: 'LOCAL', currency: company.currency, total: '100.00', lines: 2,
}));

function layoutWith(homeCompany) {
  return JSON.stringify({ version: 1, order: ['trend', 'companies', 'cards'], hidden: [], homeCompany });
}

async function serve(page, { layout, accessible = COMPANIES } = {}) {
  if (layout !== undefined) {
    await page.addInitScript((value) => {
      globalThis.localStorage.setItem(`jones-one:v4:home-layout:${globalThis.location.hostname}`, value);
    }, layout);
  }
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: accessible } }));
  const figures = {
    'invoiced/headline': answer(1, accessible),
    'paid/summary': answer(2, accessible),
    'committed/summary': answer(3, accessible),
    'open-commitment/summary': answer(4, accessible),
  };
  for (const [path, body] of Object.entries(figures)) {
    await page.route(`**/odata/v4/${path}**`, (route) => route.fulfill({ json: body }));
  }
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({
    json: {
      readiness: 'ready', version: 1, not_published: [],
      totals: accessible.flatMap((company) => [
        { company_code: company.code, basis: 'LOCAL', currency: company.currency, origin: 'PO', total: '1.00', lines: 1 },
        { company_code: company.code, basis: 'LOCAL', currency: company.currency, origin: 'NON_PO', total: '1.00', lines: 1 },
      ]),
    },
  }));
  for (const [measure, version] of [['invoiced', 1], ['paid', 2], ['committed', 3]]) {
    await page.route(`**/odata/v4/${measure}/monthly**`, (route) => route.fulfill({
      json: {
        readiness: 'ready', version, not_published: [],
        months: monthRows(accessible),
        month_totals: [{ month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: `${accessible.length * 100}.00`, lines: accessible.length * 2 }],
      },
    }));
  }
  await page.route('**/odata/v4/incomplete-origin/**', (route) => route.fulfill({ json: { value: [] } }));
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => route.fulfill({
    json: {
      readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
      coverage: accessible.map((company) => ({
        company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false,
      })),
      currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: `${accessible.length * 100}.00`, lines: accessible.length * 2 }],
      band_totals: ['0-30', '31-60', '61-90', '91+'].map((bucket) => ({
        basis: 'LOCAL', currency: 'DKK', bucket, total: '25.00', lines: 1,
      })),
    },
  }));
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const dialog = (page, name) => page.getByRole('dialog', { name });

async function openNewHomeAll(page) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await expect(page.locator('[data-figure="invoiced"]')).not.toHaveAttribute('data-state', 'loading');
  await expect(page.getByRole('region', { name: 'Companies', exact: true })).toBeVisible();
}

async function openFilterDialog(page) {
  await home(page).getByRole('button', { name: /^Companies:/ }).click();
  const filters = dialog(page, 'Dashboard filters');
  await expect(filters).toBeVisible();
  return filters;
}

async function settleRequests(page, requests) {
  await expect.poll(async () => {
    const count = requests.length;
    await page.waitForTimeout(200);
    return requests.length === count;
  }, { message: 'data requests settle' }).toBe(true);
}

test('saved Home company is a quick draft choice, applies as one company and Escape cancels', async ({ page }) => {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/')) requests.push(decodeURIComponent(request.url()));
  });
  await serve(page);
  await openNewHomeAll(page);
  // Choose T009 in Customise Home; the dialog reads the saved layout without a page reload.
  await home(page).getByRole('button', { name: 'Customise Home' }).click();
  const customise = dialog(page, 'Customise Home');
  await customise.getByLabel('My home company').selectOption('T009');
  await customise.getByRole('button', { name: 'Save layout' }).click();
  await expect(customise).toHaveCount(0);
  await settleRequests(page, requests);

  // Escape cancels the drafted Home company; the applied scope and figures stay on all companies.
  const filters = await openFilterDialog(page);
  const quick = filters.getByRole('button', { name: 'Home company' });
  await expect(quick).toBeVisible();
  const beforeDraft = requests.length;
  await quick.click();
  await expect(filters.getByRole('radio', { name: 'Selected companies' })).toBeChecked();
  await expect(filters.getByText('1 of 3 selected')).toBeVisible();
  await expect(filters.getByRole('checkbox', { name: /T009/ })).toBeChecked();
  await expect(filters.getByRole('checkbox', { name: /T001/ })).not.toBeChecked();
  await expect(filters.getByRole('checkbox', { name: /T002/ })).not.toBeChecked();
  expect(requests, 'ticking Home company does not reload answers').toHaveLength(beforeDraft);
  await page.keyboard.press('Escape');
  await expect(filters).toHaveCount(0);
  await expect(home(page).getByRole('button', { name: 'Companies: All 3 companies' })).toBeVisible();
  expect(requests).toHaveLength(beforeDraft);

  // Apply turns the draft into one-company scope and only then reads the answers again.
  const filters2 = await openFilterDialog(page);
  await filters2.getByRole('button', { name: 'Home company' }).click();
  const beforeApply = requests.length;
  expect(requests).toHaveLength(beforeApply);
  await filters2.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filters2).toHaveCount(0);
  await expect(home(page).getByRole('button', { name: 'Companies: T009' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company Nine' })).toBeVisible();
  await expect.poll(() => requests.slice(beforeApply).some((url) => /companies=.*T009/.test(url))).toBe(true);
  const filters3 = await openFilterDialog(page);
  await expect(filters3.getByRole('checkbox', { name: /T009/ })).toBeChecked();
  await expect(filters3.getByRole('checkbox', { name: /T001/ })).not.toBeChecked();
});

test('Home company is hidden when no home company is saved', async ({ page }) => {
  await serve(page, { layout: layoutWith('') });
  await openNewHomeAll(page);
  const filters = await openFilterDialog(page);
  await expect(filters.getByRole('checkbox', { name: /T009/ })).toBeVisible();
  await expect(filters.getByRole('button', { name: 'Home company' })).toHaveCount(0);
});

test('Home company is hidden when the saved company is no longer accessible and no fake company appears', async ({ page }) => {
  const accessible = COMPANIES.filter((company) => company.code !== 'T009');
  await serve(page, { layout: layoutWith('T009'), accessible });
  await openNewHomeAll(page);
  const filters = await openFilterDialog(page);
  await expect(filters.getByRole('checkbox', { name: /T001/ })).toBeVisible();
  await expect(filters.getByRole('checkbox', { name: /T009/ })).toHaveCount(0);
  await expect(filters.getByRole('button', { name: 'Home company' })).toHaveCount(0);
  await expect(filters.getByRole('checkbox')).toHaveCount(2);
});

test('the top-bar scope popover is unchanged and shows no Home company quick choice', async ({ page }) => {
  await serve(page, { layout: layoutWith('T009') });
  await page.goto('/#/needs');
  await expect(page.getByRole('heading', { level: 1, name: 'Action centre' })).toBeVisible();
  await page.locator('.scope-summary').click();
  const popover = dialog(page, 'Report scope');
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('checkbox', { name: /T001/ })).toBeVisible();
  await expect(popover.getByRole('button', { name: 'Home company' })).toHaveCount(0);
});
