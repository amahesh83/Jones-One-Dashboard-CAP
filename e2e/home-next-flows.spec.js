// Paid and Committed by month on the new Home. Made-up figures only.
/* global document, window */
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = ['One', 'Two'].map((name, index) => ({
  code: `T00${index + 1}`, name: `Test Company ${name}`, currency: 'DKK',
}));
const base = { readiness: 'ready', version: 1, covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [] };
const month = (index, total) => ({
  month: `2025-0${index}`, company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total, lines: 2,
});
const monthly = {
  invoiced: [month(1, '100.00'), month(2, '200.00')],
  paid: [month(2, '150.00'), month(3, '50.00')],
  committed: [month(1, '400.00')],
};

async function serve(page, { failing = [], status = 500 } = {}) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [path, total] of [['invoiced/headline', '300.00'], ['paid/summary', '200.00'], ['committed/summary', '400.00'],
    ['open-commitment/summary', '10.00']]) {
    await page.route(`**/odata/v4/${path}**`, (route) => route.fulfill({
      json: { ...base, totals: [{ company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total, lines: 4 }] },
    }));
  }
  for (const [measure, months] of Object.entries(monthly)) {
    await page.route(`**/odata/v4/${measure}/monthly**`, (route) => route.fulfill(failing.includes(measure)
      ? { status, json: {} } : { json: { ...base, months } }));
  }
}

const trend = (page) => page.getByRole('region', { name: 'Monthly trend' });
const byMonth = (page) => page.getByRole('region', { name: 'Month by month' });

async function openOne(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await page.getByRole('button', { name: /Test Company One T001/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
}

test('Invoiced and Paid are drawn together, Committed on its switch, and the table has all three', async ({ page }) => {
  await serve(page);
  await openOne(page);
  await expect(trend(page).getByRole('heading')).toHaveText('Invoiced and Paid by month');
  await expect(trend(page).locator('polyline.paid')).toHaveCount(1);
  await expect(trend(page).getByRole('button', { name: /^Feb 2025/ })).toHaveAccessibleName(/200.* invoiced, .*150.* paid/);
  await expect(byMonth(page).locator('thead th')).toHaveText(['Month', 'Invoiced, DKK', 'Paid, DKK', 'Committed, DKK']);
  await expect(byMonth(page).locator('tbody tr').first()).toContainText('No amount');
  await expect(byMonth(page).locator('tfoot td')).toHaveText([/300/, /200/, /400/]);
  await expect(page.getByText('Paid counts whole months')).toHaveCount(0);
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
  await trend(page).getByRole('button', { name: 'Committed', exact: true }).click();
  await expect(trend(page).getByRole('heading')).toHaveText('Committed by month');
  await expect(trend(page).getByRole('button', { name: /^Jan 2025/ })).toHaveAccessibleName(/400.* committed/);
});

// 404 as well: the platform answers it when the app behind the address is stopped or restarting.
for (const status of [500, 404]) {
  test(`when Paid by month answers ${status} it says so, and Invoiced is still drawn`, async ({ page }) => {
    await serve(page, { failing: ['paid'], status });
    await openOne(page);
    await expect(trend(page).getByRole('heading')).toHaveText('Invoiced and Paid by month');
    await expect(trend(page)).toContainText('Paid: The monthly amounts could not be loaded');
    await expect(trend(page).getByRole('button', { name: /\d invoiced/ })).toHaveCount(2);
    await expect(byMonth(page)).toContainText('Paid: The monthly amounts could not be loaded');
    await expect(byMonth(page).locator('thead th')).toHaveText(['Month', 'Invoiced, DKK', 'Committed, DKK']);
  });
}

test('when all three month reads answer 404 the rest of the page stays and each part says so', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await serve(page, { failing: ['invoiced', 'paid', 'committed'], status: 404 });
  await openOne(page);
  for (const name of ['Invoiced', 'Paid']) {
    await expect(trend(page)).toContainText(`${name}: The monthly amounts could not be loaded`);
  }
  await expect(trend(page).getByRole('button', { name: 'Try again' })).toHaveCount(2);
  await expect(byMonth(page)).toContainText('Committed: The monthly amounts could not be loaded');
  await expect(page.locator('[data-figure="invoiced"]')).toContainText('300');
  await trend(page).getByRole('button', { name: 'Committed', exact: true }).click();
  await expect(trend(page)).toContainText('The monthly amounts could not be loaded');
  expect(errors).toEqual([]);
});

test('dates that cut a month say that Paid counts whole months', async ({ page }) => {
  await serve(page);
  await openOne(page);
  await page.getByRole('button', { name: 'All dates' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByLabel('Period', { exact: true }).selectOption('Custom');
  await dialog.getByLabel('Posted from').fill('2025-01-15');
  await dialog.getByLabel('Posted to').fill('2025-03-31');
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(trend(page)).toContainText('Paid counts whole months');
  await expect(byMonth(page)).toContainText('Paid counts whole months');
});

test('on a phone the three columns stay inside the page', async ({ page }) => {
  await serve(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openOne(page);
  await expect(byMonth(page).locator('thead th')).toHaveCount(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // The table scrolls inside its card, and the keyboard can reach it.
  const table = byMonth(page).getByRole('group', { name: 'Monthly amounts' });
  await table.focus();
  await expect(table).toBeFocused();
  const size = await byMonth(page).locator('tbody td').first().evaluate((cell) => Number.parseFloat(window.getComputedStyle(cell).fontSize));
  expect(size).toBeGreaterThanOrEqual(12);
});
