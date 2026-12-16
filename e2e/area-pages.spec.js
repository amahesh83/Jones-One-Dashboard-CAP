// Area overview pages (revamp plan 4.3), driven by the AreaPage component in
// app/dashboard/area-page.jsx through the area sources in areas.js.
//
// ACTIVATES ON UI-3 WIRING: this spec targets the eventual shell route #/area/<id>. On the
// base this was written against, main.jsx has no hash routing and does not render AreaPage yet
// (UI-3 owns that wiring, and UI-4 will move the scope control into the top bar, so the scope
// step below follows the current shell's picker and will need its selectors refreshed then).
// Until UI-3 merges, running this spec is expected to fail at the area heading — it is kept
// honest rather than made to pass against a stub. Run it after the UI-3 integration.

import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const invoicedSummary = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '-125.2500', lines: 1 },
  ],
};
const paidSummary = {
  readiness: 'ready', version: 11, covered_from: '2026-03', covered_to: '2026-03', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '400.00', lines: 1 }],
};
const timingCoverage = {
  value: [{ version: 5, company_code: 'S001', loaded_at: '2026-03-31', source_invoice_count: 10, pair_rows: 8, ambiguous_invoices: 2 }],
};
const fiscalPeriods = {
  value: [
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 1, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1000.00', lines: 2 },
    { version: 7, company_code: 'S001', fiscal_year: '2026', fiscal_period: 2, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '200.00', lines: 1 },
  ],
};

async function routes(page, { onInvoiced } = {}) {
  const record = {};
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.invoicedUrl = route.request().url();
    if (onInvoiced) return onInvoiced(route);
    return route.fulfill({ json: invoicedSummary });
  });
  await page.route('**/odata/v4/paid/summary**', async (route) => {
    record.paidUrl = route.request().url();
    await route.fulfill({ json: paidSummary });
  });
  await page.route('**/odata/v4/invoice-timing/Coverage**', async (route) => {
    record.coverageUrl = route.request().url();
    await route.fulfill({ json: timingCoverage });
  });
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => {
    record.periodsUrl = route.request().url();
    await route.fulfill({ json: fiscalPeriods });
  });
  return record;
}

async function chooseScope(page) {
  // Current-shell scope picker; UI-4 replaces it with the top-bar popover (see header note).
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
}

test('Payables area shows headline, KPIs, charts and report links for a scope', async ({ page }) => {
  const record = await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await chooseScope(page);

  const headline = page.getByRole('region', { name: 'Invoiced headline' });
  await expect(headline.getByText('1200.00')).toBeVisible();
  await expect(headline.getByText(/Data version 21/)).toBeVisible();

  const kpis = page.getByRole('region', { name: 'Payables key figures' });
  await expect(kpis.getByRole('region', { name: /Paid:/ })).toContainText('400.00');
  await expect(kpis.getByRole('region', { name: /source invoices:/ })).toContainText('10');
  await expect(kpis.getByRole('region', { name: /ambiguous \(unscored\):/ })).toContainText('2');

  // A chart bar is a keyboard button with the exact figure, and opens its report.
  const bar = page.getByRole('button', { name: 'S001 · PO: 1200.00 BHD. Open the Invoiced report.' });
  await expect(bar).toBeVisible();
  await bar.focus();
  await expect(bar).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/report\/invoiced/);

  await page.goto('/#/area/payables');
  const reports = page.getByRole('region', { name: 'Detailed reports' });
  await expect(reports.getByRole('button', { name: 'Open Invoiced report' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Paid report' })).toBeVisible();
  await expect(reports.getByRole('button', { name: 'Open Invoice Timing report' })).toBeVisible();
  await reports.getByRole('button', { name: 'Open Paid report' }).click();
  await expect(page).toHaveURL(/#\/report\/paid/);

  // No published Needs-you check exists yet, so the panel is omitted rather than invented.
  await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0);

  expect(record.invoicedUrl).toContain("companies='S001'");
  expect(record.invoicedUrl).toContain('date_from=2026-01-01');
  expect(record.paidUrl).toContain("companies='S001'");
  expect(record.coverageUrl).toContain('companies=S001');
  expect(record.coverageUrl).toContain('source_invoice_count');
  expect(record.coverageUrl).not.toContain('date_from');
  expect(record.periodsUrl).toContain('companies=S001');

  await page.goto('/#/area/payables');
  await page.addScriptTag({ content: axe.source });
  const layout = page.locator('.area-layout');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await layout.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await layout.evaluate((el) => el.clientWidth));
    const violations = await layout.evaluate(async (el) => (await axe.run(el)).violations.map(({ id }) => id));
    expect(violations, `at ${width}px`).toEqual([]);
  }
});

test('an unpublished source shows an honest dash with a reason, never zero', async ({ page }) => {
  await routes(page, {
    onInvoiced: async (route) => route.fulfill({
      status: 424,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Invoiced has not been published for this selection' } }),
    }),
  });
  await page.goto('/#/area/payables');
  await chooseScope(page);

  const headline = page.getByRole('region', { name: 'Invoiced headline' });
  await expect(headline.getByText('— Not published yet.')).toBeVisible();
  await expect(headline.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(headline.getByText('0.00')).toHaveCount(0);
  // Other panels are independent of the unpublished one.
  await expect(page.getByRole('region', { name: /Paid:/ })).toContainText('400.00');
});

test('without a scope every panel asks for one instead of loading figures', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await expect(page.getByText('Choose a scope to continue.').first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Detailed reports' })
    .getByRole('button', { name: 'Open Invoiced report' })).toBeVisible();
});
