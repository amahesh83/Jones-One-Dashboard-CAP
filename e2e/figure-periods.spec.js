// AUD-47: every amount on Home and Compare says the dates it covers, so figures
// published over different periods are not read as one.
import { expect, test } from '@playwright/test';

// The synthetic server publishes only Invoiced; answer for Paid over its own, longer period, as DEV does,
// and for the open balance snapshot.
async function longerPaid(page) {
  await page.route(/\/odata\/v4\/paid\/summary/, (route) => route.fulfill({
    json: { version: 1, covered_from: '2025-01', covered_to: '2026-10', not_published: [], readiness: 'ready', totals: [] },
  }));
  await page.route(/\/odata\/v4\/open-commitment\/summary/, (route) => route.fulfill({
    json: { version: 1, covered_from: null, covered_to: null, not_published: [], readiness: 'ready', totals: [] },
  }));
}

const NOTE = 'Dates run from the first to the last entry of all chosen companies together. One company can start later or end earlier.';

async function allCompanies(page) {
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

test('Home and Compare put each measure’s own dates beside its figures', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/#/home-classic');
  await allCompanies(page);
  const overview = page.getByRole('region', { name: 'Company overview' });
  const paid = overview.getByRole('columnheader', { name: /^Sort by Paid|^Paid/ });
  await expect(paid.locator('.cf-period')).toHaveText('Jan 2025 to Oct 2026');
  const invoiced = overview.getByRole('columnheader', { name: /Invoiced/ }).locator('.cf-period');
  await expect(invoiced).toHaveText('1 Jan 2026 to 5 Jan 2026');

  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  const table = page.getByRole('region', { name: 'Company financials' });
  await expect(table.getByRole('columnheader', { name: /^Paid/ }).locator('.jo-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(table.getByRole('columnheader', { name: /Invoiced · PO/ }).locator('.jo-period')).toHaveText('1 Jan 2026 to 5 Jan 2026');
  await expect(table.getByRole('columnheader', { name: /Open commitment/ }).locator('.jo-period')).toHaveText('Snapshot, no date range');
});

test('several chosen companies are told the dates are the group’s', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/#/home-classic');
  await allCompanies(page);
  await expect(page.getByRole('region', { name: 'Company overview' }).getByText(NOTE)).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('region', { name: 'Financials' }).getByText(NOTE)).toBeVisible();
});

test('one chosen company is not told about a group', async ({ page }) => {
  await longerPaid(page);
  await page.goto('/#/home-classic');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  const overview = page.getByRole('region', { name: 'Company overview' });
  await expect(overview.getByRole('columnheader', { name: /Paid/ }).locator('.cf-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(page.getByText(NOTE)).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('region', { name: 'Company financials' }).getByRole('columnheader', { name: /^Paid/ }).locator('.jo-period')).toHaveText('Jan 2025 to Oct 2026');
  await expect(page.getByText(NOTE)).toHaveCount(0);
});

// The server gives each company's first and last entry whatever dates are chosen.
const OWN = [
  { company_code: 'S001', covered_from: '2025-01-02', covered_to: '2025-12-31' },
  { company_code: 'S002', covered_from: '2025-02-01', covered_to: '2025-06-30' },
];

async function ownDates(page) {
  await page.route(/\/odata\/v4\/invoiced\/summary/, (route) => {
    // In a range after S002's entries it has no amount.
    const late = decodeURIComponent(route.request().url()).includes('2025-09-01');
    const total = (company_code, currency) => ({ company_code, basis: 'LOCAL', currency, origin: 'PO', total: '10', lines: 1 });
    return route.fulfill({ json: {
      version: 1, covered_from: '2025-01-02', covered_to: '2025-12-31', company_dates: OWN,
      not_published: [], readiness: 'ready', totals: late ? [total('S001', 'JPY')] : [total('S001', 'JPY'), total('S002', 'BHD')],
    } });
  });
}

const ownCell = (page, code) => page.getByRole('region', { name: 'Company financials' })
  .locator(`tr[data-company-code="${code}"] td`).nth(1).locator('.jo-period');

async function showCurrency(page, currency) {
  await page.getByRole('group', { name: 'Financial currency' }).getByRole('button', { name: new RegExp(currency) }).click();
}

test('each company’s own dates replace the note about shared dates', async ({ page }) => {
  await ownDates(page);
  await page.goto('/#/compare');
  await allCompanies(page);
  await showCurrency(page, 'JPY');
  await expect(ownCell(page, 'S001')).toHaveText('Records from 2 Jan 2025 to 31 Dec 2025');
  await showCurrency(page, 'BHD');
  await expect(ownCell(page, 'S002')).toHaveText('Records from 1 Feb 2025 to 30 Jun 2025');
  await expect(page.getByRole('region', { name: 'Financials' }).getByText(NOTE)).toHaveCount(0);
});

test('a company’s own dates are cut to the chosen range', async ({ page }) => {
  await ownDates(page);
  await page.goto('/#/compare');
  await allCompanies(page);
  const choose = async (from, to) => {
    await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
    await dialog.getByLabel('Period').selectOption('Custom');
    await dialog.getByLabel('Posted from').fill(from);
    await dialog.getByLabel('Posted to').fill(to);
    await dialog.getByRole('button', { name: 'Apply filters' }).click();
  };
  // Shorter than the company's own dates.
  await choose('2025-03-01', '2025-03-31');
  await showCurrency(page, 'BHD');
  await expect(ownCell(page, 'S002')).toHaveText('Records from 1 Mar 2025 to 31 Mar 2025');
  // No entry of this company in the range.
  await choose('2025-09-01', '2025-09-30');
  await showCurrency(page, 'BHD');
  await expect(ownCell(page, 'S002')).toHaveText('No records in the chosen dates');
  await showCurrency(page, 'JPY');
  await expect(ownCell(page, 'S001')).toHaveText('Records from 1 Sep 2025 to 30 Sep 2025');
});

test('one chosen company keeps only the column dates', async ({ page }) => {
  await ownDates(page);
  await page.goto('/#/compare');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: /S001/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(page.getByRole('region', { name: 'Company financials' }).locator('tr[data-company-code="S001"]')).toBeVisible();
  await expect(page.getByText(/^Records (from|:)/)).toHaveCount(0);
});

// AUD-72: the PO count dates broke over four lines in their narrow column.
test('the PO count dates stay on two lines at most', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\/Companies(?:\?|$)/, (route) => route.fulfill({ json: { value: ['S001', 'S002'].map((company_code) => (
    { version: 7, company_code, date_from: '2025-01-02', date_to: '2025-12-31', po_headers: 3, po_lines: 5 })) } }));
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/#/compare');
  await allCompanies(page);
  const dates = page.getByRole('region', { name: 'Company financials' }).locator('tbody tr').first().locator('td').first().locator('.jo-period');
  await expect(dates).toContainText(' to ');
  const lines = await dates.evaluate((node) => Math.round(node.getBoundingClientRect().height / parseFloat(globalThis.getComputedStyle(node).lineHeight)));
  expect(lines).toBeLessThanOrEqual(2);
});
