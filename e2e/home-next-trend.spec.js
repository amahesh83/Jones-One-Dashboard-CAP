/* global document, window */
// The monthly trend of the new Home, step N2. Made-up figures only.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const companies = [
  { code: 'T001', name: 'Test Company One', currency: 'DKK' },
  { code: 'T002', name: 'Test Company Two', currency: 'DKK' },
];
const month = (index, extra = {}) => ({
  month: `2025-${String(index).padStart(2, '0')}`, company_code: 'T001', basis: 'LOCAL', currency: 'DKK',
  total: `${index * 100}.00`, lines: index, ...extra,
});
const base = { readiness: 'ready', covered_from: '2025-01-01', covered_to: '2025-12-31', not_published: [] };

async function serve(page, { monthlyVersion = 1, monthTotals, notPublished = [], figureFails = false } = {}) {
  const answers = { monthlyVersion };
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  for (const [index, path] of ['invoiced/headline', 'paid/summary', 'committed/summary', 'open-commitment/summary'].entries()) {
    await page.route(`**/odata/v4/${path}**`, (route) => route.fulfill(figureFails && index === 0 ? { status: 500, json: {} } : {
      json: { ...base, not_published: index === 0 ? notPublished : [], version: index + 1, totals: [{ company_code: 'T001', basis: 'LOCAL', currency: 'DKK', total: '600.00', lines: 6 }] },
    }));
  }
  await page.route('**/odata/v4/invoiced/monthly**', (route) => {
    return route.fulfill({
      json: {
        ...base, version: answers.monthlyVersion, ...(figureFails ? { not_published: notPublished } : {}),
        months: [month(1), month(2), month(3), month(5)], ...(monthTotals ? { month_totals: monthTotals } : {}),
      },
    });
  });
  // Paid and Committed by month, each of the same version as its own figure, or all newer by the same step.
  for (const [measure, version] of [['paid', 2], ['committed', 3]]) {
    await page.route(`**/odata/v4/${measure}/monthly**`, (route) => route.fulfill({
      json: {
        ...base, version: version + answers.monthlyVersion - 1,
        months: [1, 2, 3, 5].map((index) => month(index, { total: `${index * 90}.00` })),
        ...(monthTotals ? { month_totals: monthTotals.map((row) => ({ ...row, total: '3210.00' })) } : {}),
      },
    }));
  }
  return answers;
}

const trend = (page) => page.getByRole('region', { name: 'Monthly trend' });

async function openOne(page) {
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await page.getByRole('button', { name: /Test Company One T001/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Test Company One' })).toBeVisible();
}

test('one company shows its months, says each one, and links to the invoices', async ({ page }) => {
  await serve(page);
  await openOne(page);
  await expect(trend(page)).toContainText('Highest: May 2025');
  await expect(trend(page).getByRole('button', { name: /\d invoiced/ })).toHaveCount(4);
  await expect(trend(page).getByRole('button', { name: /invoiced, .*\d paid$/ })).toHaveCount(4);
  await trend(page).getByRole('button', { name: /^Apr(il)? 2025/ }).focus();
  await expect(trend(page).locator('.hn-tip')).toContainText('no amount');
  // Checked before the list opens: what is behind an open window is not examined.
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => (await window.axe.run(document.querySelector('.home-next'))).violations
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html.slice(0, 120)).join(' | ')}`));
  expect(violations).toEqual([]);
  await trend(page).getByRole('button', { name: 'See the monthly amounts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invoiced and Paid by month' });
  await expect(dialog.getByRole('listitem')).toHaveCount(5);
  await expect(dialog.getByRole('link')).toHaveCount(4);
  await expect(dialog.getByRole('link').first()).toHaveAttribute('href', /report\/invoiced\/rows\?slice=month%3D2025-01%3Bcompany%3DT001/);
});

test('several companies have no months until the server adds them', async ({ page }) => {
  await serve(page);
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(trend(page)).toContainText('Choose one company to see the months');
  await expect(trend(page).locator('.hn-plot')).toHaveCount(0);
});

test('the server’s monthly sums draw the chart for several companies', async ({ page }) => {
  await serve(page, {
    monthTotals: [{ month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '4321.00', lines: 9 }], notPublished: ['T002'],
  });
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(trend(page).getByRole('button', { name: /invoiced/ })).toHaveAccessibleName(/4[,.\s]?321.* invoiced, .*3[,.\s]?210.* paid$/);
  // The company the figure leaves out is named next to the chart, and in the list of amounts.
  // Each measure names its own: the Invoiced figure leaves a company out here, Paid does not.
  await expect(trend(page)).toContainText('Invoiced without T002 Test Company Two: not published');
  await expect(trend(page)).not.toContainText('Paid without');
  await trend(page).getByRole('button', { name: 'See the monthly amounts' }).click();
  await expect(page.getByRole('dialog', { name: 'Invoiced and Paid by month' }))
    .toContainText('Invoiced without T002 Test Company Two');
});

test('months of another version than the figure are not drawn until refreshed', async ({ page }) => {
  const answers = await serve(page, { monthlyVersion: 2 });
  await openOne(page);
  await expect(trend(page)).toContainText('Data was updated.');
  await expect(trend(page).locator('.hn-plot')).toHaveCount(0);
  answers.monthlyVersion = 1;
  // Invoiced and Paid each offer their own.
  await trend(page).getByRole('button', { name: 'Refresh' }).first().click();
  await expect(trend(page).locator('.hn-plot')).toBeVisible();
});

test('a company the months leave out is named even when the figure above could not be read', async ({ page }) => {
  await serve(page, {
    figureFails: true, notPublished: ['T002'],
    monthTotals: [{ month: '2025-01', basis: 'LOCAL', currency: 'DKK', total: '4321.00', lines: 9 }],
  });
  await page.goto('/#/home');
  await page.getByRole('button', { name: 'Show all companies' }).click();
  await expect(trend(page).locator('.hn-plot')).toBeVisible();
  await expect(trend(page)).toContainText('Invoiced without T002 Test Company Two: not published');
});

test('the chart is drawn as bars when that is the saved choice', async ({ page }) => {
  await page.addInitScript(() => globalThis.localStorage.setItem('jod-chart-mode', 'bars'));
  await serve(page);
  await openOne(page);
  await expect(trend(page).locator('.hn-bar.invoiced')).toHaveCount(4);
  await expect(trend(page).locator('.hn-bar.paid')).toHaveCount(4);
  await expect(trend(page).locator('polyline, .hn-dot')).toHaveCount(0);
});
