/* global document, window */
// The new Home at the default #/home (and its #/home-next alias): heading, choices and the four figures. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = [
  { code: 'T001', name: 'Test Company North With A Deliberately Long Name', currency: 'DKK' },
  { code: 'T002', name: 'Test Company South', currency: 'SEK' },
];
const row = (company_code, currency, total) => ({ company_code, basis: 'LOCAL', currency, total, lines: 2 });
const answer = (version, rows, extra = {}) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], totals: rows, ...extra,
});
const both = (version, a, b) => answer(version, [row('T001', 'DKK', a), row('T002', 'SEK', b)]);
const BODIES = {
  invoiced: both(41, '1234567.50', '200.00'),
  paid: both(42, '7654321.00', '300.00'),
  committed: both(43, '5000000.00', '400.00'),
  open: both(44, '42.00', '500.00'),
};
const PATHS = {
  invoiced: '**/odata/v4/invoiced/headline**',
  paid: '**/odata/v4/paid/summary**',
  committed: '**/odata/v4/committed/summary**',
  open: '**/odata/v4/open-commitment/summary**',
};

// Each answer is a body, a failure, or a function of the call number.
async function serve(page, bodies = {}) {
  const calls = { invoiced: [], paid: [], committed: [], open: [] };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [key, path] of Object.entries(PATHS)) {
    await page.route(path, async (route) => {
      calls[key].push(route.request().url());
      let body = bodies[key] ?? BODIES[key];
      if (typeof body === 'function') body = body(calls[key].length);
      await route.fulfill(body.status ? { status: body.status, json: body.json } : { json: body });
    });
  }
  return calls;
}

const home = (page) => page.getByRole('region', { name: 'Home', exact: true });
const figure = (page, key) => page.locator(`[data-figure="${key}"]`);
const filters = (page) => page.getByRole('dialog', { name: 'Dashboard filters' });

async function open(page, codes = null) {
  await page.goto('/#/home');
  await expect(page.getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  if (!codes) {
    await home(page).getByRole('button', { name: 'Show all companies' }).click();
    return;
  }
  await home(page).getByRole('button', { name: /^Companies:/ }).click();
  await filters(page).getByRole('radio', { name: 'Selected companies' }).check();
  for (const code of codes) await filters(page).getByRole('checkbox', { name: code }).check();
  await filters(page).getByRole('button', { name: 'Apply filters' }).click();
  await expect(filters(page)).toHaveCount(0);
}

test('the new Home is the default Home and #/home-next stays an alias', async ({ page }) => {
  await serve(page);
  await open(page);
  await expect(page.locator('a[href="#/home-next"]')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/home$/);
  await expect(home(page).getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
  await expect(home(page).getByText('Company currency, no conversion')).toBeVisible();
  await expect(home(page).getByRole('button', { name: 'Group EUR' })).toHaveAttribute('aria-pressed', 'false');
  await expect(home(page).getByRole('button', { name: 'Company currency' })).toHaveAttribute('aria-pressed', 'true');
  // The preview address still opens the same new Home.
  await page.goto('/#/home-next');
  await page.evaluate(() => { globalThis.sessionStorage.clear(); });
  await page.reload();
  await expect(home(page).getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await expect(page.locator('[data-figure]')).toHaveCount(4);
});

test('the default empty address renders the new Home with four figures, Customise Home and the age card', async ({ page }) => {
  await serve(page);
  await page.route('**/odata/v4/commitment-ageing/summary**', (route) => route.fulfill({ json: {
    readiness: 'ready', version: 5, key_date: '2025-12-31', not_published: [], bands: [], totals: [],
    coverage: companies.map((company) => ({ company_code: company.code, included_lines: 2, lines_outside_window: 0, lines_truncated: false })),
    currency_totals: [{ basis: 'LOCAL', currency: 'DKK', total: '100.00', lines: 2 }],
    band_totals: ['0-30', '31-60', '61-90', '91+'].map((bucket) => ({ basis: 'LOCAL', currency: 'DKK', bucket, total: '25.00', lines: 1 })),
  } }));
  await page.goto('/');
  await expect(home(page).getByRole('heading', { name: 'No company chosen' })).toBeVisible();
  await home(page).getByRole('button', { name: 'Show all companies' }).click();
  await expect(page.locator('[data-figure]')).toHaveCount(4);
  await expect(home(page).getByRole('button', { name: 'Customise Home' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Open Commitment by age' })).toBeVisible();
  await expect(home(page).getByRole('heading', { level: 1, name: 'Home' })).toBeVisible();
});

test('one company shows its own amounts, and an amount opens the report for the same choice', async ({ page }) => {
  const calls = await serve(page, { open: answer(44, [row('T001', 'DKK', '9007199254740993.12')]) });
  await open(page, ['T001']);
  await expect(home(page).getByRole('heading', { level: 1, name: companies[0].name })).toBeVisible();
  await expect(home(page).getByText('T001, DKK')).toBeVisible();
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await expect(figure(page, 'open')).toContainText('9,007,199,254,740,993.12');
  await expect(figure(page, 'open')).toContainText('Key date not available');
  await expect(figure(page, 'invoiced')).not.toContainText('of 1 companies');
  expect(calls.invoiced[0]).toContain("companies='T001'");
  await figure(page, 'paid').getByRole('button', { name: 'About Paid' }).click();
  const about = page.getByRole('dialog', { name: 'Paid' });
  await expect(about).toContainText('Supplier cash payments');
  await expect(about).toContainText('Event month');
  await expect(about).toContainText('42');
  await about.getByRole('button', { name: 'Close' }).click();
  await figure(page, 'paid').getByRole('button', { name: /Open the Paid report/ }).click();
  await expect(page).toHaveURL(/#\/report\/paid$/);
});

test('several currencies are never added: a figure needs the server sum', async ({ page }) => {
  await serve(page, {
    paid: { ...both(42, '1000.00', '2000.00'), currency_totals: [
      { basis: 'LOCAL', currency: 'DKK', total: '1000.00', lines: 2 },
      { basis: 'LOCAL', currency: 'SEK', total: '2000.00', lines: 2 },
    ] },
  });
  await open(page);
  await expect(figure(page, 'invoiced')).toContainText('2 currencies. Different currencies are not added');
  await expect(figure(page, 'invoiced')).not.toContainText('Group EUR');
  await expect(figure(page, 'invoiced')).toContainText('2 of 2 companies');
  await expect(figure(page, 'paid').getByRole('definition')).toHaveCount(2);
  await expect(figure(page, 'paid')).toContainText('DKK');
  await expect(figure(page, 'paid')).not.toContainText('3,000');
});

test('a company that is not published is counted out, named, and never zero', async ({ page }) => {
  const only = (version) => answer(version, [row('T001', 'DKK', '10.00')], { not_published: ['T002'] });
  await serve(page, {
    paid: only(42),
    committed: answer(43, [], { not_published: ['T002'], readiness: 'wrong-period' }),
    open: { status: 424, json: { error: { code: 'SourceNotPublished', message: 'not published' } } },
  });
  await open(page);
  await expect(figure(page, 'paid')).toContainText('1 of 2 companies');
  await expect(figure(page, 'committed')).toContainText('No amounts in this period');
  await expect(figure(page, 'open')).toContainText('Not published');
  await expect(figure(page, 'open')).not.toContainText('0.00');
  await figure(page, 'paid').getByRole('button', { name: '1 of 2 companies' }).click();
  const coverage = page.getByRole('dialog', { name: 'Publication coverage' });
  await expect(coverage.getByRole('row', { name: /T002/ })).toContainText('Not published');
  // The new Home reads no PO counts or fiscal periods, so it claims nothing about them.
  await expect(coverage.getByRole('columnheader', { name: 'PO counts' })).toHaveCount(0);
  await expect(coverage.getByRole('columnheader', { name: 'Fiscal periods' })).toHaveCount(0);
});

test('one failed answer leaves the rest and is retried alone; a version conflict is read again once', async ({ page }) => {
  const calls = await serve(page, {
    paid: (call) => (call === 1 ? { status: 500, json: { error: { message: 'boom' } } } : BODIES.paid),
    committed: { status: 409, json: { error: { code: 'VersionChanged', message: 'changed' } } },
  });
  await open(page, ['T001']);
  await expect(figure(page, 'paid')).toContainText('Paid could not be loaded');
  await expect(figure(page, 'invoiced')).toContainText('1,234,567.50');
  await expect(figure(page, 'committed')).toContainText('Data was updated.');
  expect(calls.committed).toHaveLength(2);
  const before = calls.invoiced.length;
  await figure(page, 'paid').getByRole('button', { name: 'Try again' }).click();
  await expect(figure(page, 'paid')).toContainText('7,654,321.00');
  expect(calls.paid).toHaveLength(2);
  expect(calls.invoiced).toHaveLength(before);
});

test('figures fit a phone and pass the accessibility rules', async ({ page }) => {
  await serve(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(figure(page, 'open')).toContainText('2 currencies');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  for (const button of await home(page).getByRole('region', { name: 'Report filters' }).getByRole('button').all()) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(31);
  }
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
});
