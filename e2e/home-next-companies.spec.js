/* global document, window */
// The companies of the new Home, step N3. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = Array.from({ length: 11 }, (_, index) => ({
  code: `T0${String(index + 1).padStart(2, '0')}`,
  name: index === 0 ? 'Test Company With A Very Long Legal Name That Has To Wrap Between Words' : `Test Company ${index + 1}`,
  currency: index < 8 ? 'DKK' : 'SEK',
}));
const rows = (factor, without = []) => companies.filter((company) => !without.includes(company.code))
  .map((company, index) => ({
    company_code: company.code, basis: 'LOCAL', currency: company.currency, total: `${(index + 1) * factor}.00`, lines: 1,
  }));
const answer = (version, totals, extra = {}) => ({
  readiness: 'ready', version, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [], totals, ...extra,
});

async function serve(page, { paid } = {}) {
  const calls = { paid: 0 };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  await page.route('**/odata/v4/invoiced/headline**', (route) => route.fulfill({ json: answer(1, rows(1000)) }));
  await page.route('**/odata/v4/paid/summary**', (route) => {
    calls.paid += 1;
    return paid && calls.paid === 1 ? route.fulfill({ status: 500, json: { error: { message: 'boom' } } })
      : route.fulfill({ json: answer(2, rows(10)) });
  });
  await page.route('**/odata/v4/committed/summary**', (route) => route.fulfill({
    json: answer(3, rows(100, ['T002', 'T003']), { not_published: ['T002', 'T003'], no_activity: ['T003'] }),
  }));
  await page.route('**/odata/v4/open-commitment/summary**', (route) => route.fulfill({ json: answer(4, rows(1)) }));
  return calls;
}

const table = (page) => page.getByRole('region', { name: 'Companies', exact: true });
const codes = (page) => table(page).locator('tbody tr').evaluateAll((list) => list.map((row) => row.dataset.company));

async function open(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(8);
}

test('eight companies are shown, then all, sorted inside their currency', async ({ page }) => {
  await serve(page);
  await open(page);
  // DKK has more companies than SEK, so it comes first, highest Invoiced first.
  await expect.poll(() => codes(page)).toEqual(['T008', 'T007', 'T006', 'T005', 'T004', 'T003', 'T002', 'T001']);
  await expect(table(page)).toContainText('No line for all companies: different currencies are not added.');
  await expect(table(page).locator('tfoot')).toHaveCount(0);
  await table(page).getByRole('button', { name: 'Show all 11 companies' }).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(11);
  await table(page).getByLabel('Sort companies').selectOption('code');
  await expect.poll(async () => (await codes(page))[0]).toBe('T001');
  await expect(table(page).locator('[data-company="T002"]')).toContainText('Not published');
  await expect(table(page).locator('[data-company="T003"]')).toContainText('No invoices');
  await table(page).getByRole('columnheader', { name: /^Committed/ }).getByRole('button').click();
  await expect(table(page).getByLabel('Sort companies')).toHaveValue('committed');
  await expect.poll(async () => (await codes(page)).slice(6, 8)).toEqual(['T003', 'T002']);
});

test('a failed measure is said once in its column and retried from there', async ({ page }) => {
  const calls = await serve(page, { paid: true });
  await open(page);
  const heading = table(page).getByRole('columnheader', { name: /^Paid/ });
  await expect(heading).toContainText('Paid could not be loaded');
  await expect(table(page).locator('[data-company="T001"] td[data-label="Paid"]')).not.toContainText('0');
  await heading.getByRole('button', { name: 'Try again' }).click();
  await expect(table(page).locator('[data-company="T001"] td[data-label="Paid"]')).toContainText('DKK');
  expect(calls.paid).toBe(2);
});

test('a click on a company shows Home for that company', async ({ page }) => {
  await serve(page);
  await open(page);
  await table(page).getByRole('button', { name: /Test Company 8 T008/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company 8' })).toBeVisible();
  await expect(table(page)).toHaveCount(0);
});

test('a phone shows cards without sideways scrolling and passes the accessibility rules', async ({ page }) => {
  await serve(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const first = table(page).locator('tbody tr').first();
  expect((await first.boundingBox()).width).toBeGreaterThan(280);
  // The column headings are not shown on a phone, so the keyboard goes from Sort straight to the first company.
  await table(page).getByLabel('Sort companies').focus();
  await page.keyboard.press('Tab');
  await expect(first.getByRole('button')).toBeFocused();
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
});
