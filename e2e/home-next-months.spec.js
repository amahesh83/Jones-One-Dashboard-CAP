/* global document, window */
// One company month by month on the new Home, and the way back, step N4. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = ['One', 'Two', 'Three'].map((name, index) => ({
  code: `T00${index + 1}`, name: `Test Company ${name}`, currency: 'DKK',
}));
const base = { readiness: 'ready', version: 1, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [] };

async function serve(page) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const path of ['invoiced/headline', 'paid/summary', 'committed/summary', 'open-commitment/summary']) {
    await page.route(`**/odata/v4/${path}**`, (route) => {
      // The figure for one company is that company's own total.
      const rows = companies.map((company) => ({ company_code: company.code, basis: 'LOCAL', currency: 'DKK', total: '999.00', lines: 3 }));
      return route.fulfill({ json: { ...base, totals: rows.filter((row) => decodeURIComponent(route.request().url()).match(new RegExp(`'all'|${row.company_code}`))) } });
    });
  }
  await page.route('**/odata/v4/invoiced/monthly**', (route) => route.fulfill({
    json: {
      ...base,
      months: [1, 3].map((month) => ({
        month: `2025-0${month}`, company_code: 'T002', basis: 'LOCAL', currency: 'DKK', total: `${month}00.00`, lines: month,
      })),
    },
  }));
}

const main = (page) => page.locator('#main-content');
const byMonth = (page) => page.getByRole('region', { name: 'Month by month' });
const heading = (page) => page.getByRole('heading', { level: 1 });
const companyTable = (page) => page.getByRole('region', { name: 'Companies', exact: true });

async function openTwo(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await companyTable(page).getByRole('button', { name: /Test Company Two/ }).click();
  await expect(heading(page)).toHaveText('Test Company Two');
  // The button that was used is gone, so keyboard and screen reader users continue from the page.
  await expect(main(page)).toBeFocused();
}

test('one company has its months and the server’s total, and the way back', async ({ page }) => {
  await serve(page);
  await openTwo(page);
  const rows = byMonth(page).locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('No amount');
  await expect(byMonth(page).locator('tfoot')).toContainText('999.00');
  await expect(rows.first().getByRole('link')).toHaveAttribute('href', /slice=month%3D2025-01%3Bcompany%3DT002/);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
  await byMonth(page).getByRole('button', { name: 'Back to all companies' }).click();
  await expect(heading(page)).toHaveText('Home');
  await expect(companyTable(page).locator('tbody tr')).toHaveCount(3);
  await expect(main(page)).toBeFocused();
});

test('the browser’s Back and Forward do the same, also for a choice of two companies', async ({ page }) => {
  await serve(page);
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await page.getByRole('button', { name: 'Companies: All 3 companies' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  // All three start ticked; the third is taken off.
  const third = dialog.getByRole('checkbox', { name: /^T003/ });
  if (await third.isChecked()) await third.uncheck();
  for (const code of ['T001', 'T002']) await dialog.getByRole('checkbox', { name: new RegExp(`^${code}`) }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(companyTable(page).locator('tbody tr')).toHaveCount(2);
  await companyTable(page).getByRole('button', { name: /Test Company Two/ }).click();
  await expect(heading(page)).toHaveText('Test Company Two');
  await page.goBack();
  await expect(heading(page)).toHaveText('Home');
  await expect(main(page)).toBeFocused();
  await expect(companyTable(page).locator('tbody tr')).toHaveCount(2);
  await page.goForward();
  await expect(heading(page)).toHaveText('Test Company Two');
  await byMonth(page).getByRole('button', { name: 'Back to all companies' }).click();
  await expect(companyTable(page).locator('tbody tr')).toHaveCount(2);
});

test('after a reload the way back chooses all companies', async ({ page }) => {
  await serve(page);
  await openTwo(page);
  await page.reload();
  await expect(heading(page)).toHaveText('Test Company Two');
  await byMonth(page).getByRole('button', { name: 'Back to all companies' }).click();
  await expect(heading(page)).toHaveText('Home');
  await expect(companyTable(page).locator('tbody tr')).toHaveCount(3);
});
