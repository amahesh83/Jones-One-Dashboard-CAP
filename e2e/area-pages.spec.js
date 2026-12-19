// Area overview pages (revamp plan 4.3), driven by the AreaPage component in
// app/dashboard/area-page.jsx through the area sources in areas.js, wired by
// the shell at #/area/<id>. The scope step uses UI-4's top-bar scope
// popover; applying the scope stays on the area route, as the area page
// renders the scoped view itself.

import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const invoicedSummary = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '250.00', lines: 1 },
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
// Fixtures for the other four areas' descriptors (see the per-area test below). Versions are pinned
// per service; supplierSpend must match the Invoiced summary version (21) it is fetched against.
const committedSummary = {
  readiness: 'ready', version: 31, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '900.00', lines: 3 }],
};
const openCommitmentSummary = {
  readiness: 'ready', version: 32, covered_from: null, covered_to: null, not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '300.00', lines: 2 }],
};
const poCompanies = {
  value: [{ version: 3, company_code: 'S001', currency: 'BHD', po_headers: 7, po_lines: 21, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' }],
};
const poVendors = {
  value: [{ version: 3, company_code: 'S001', vendor_code: 'V001', currency: 'BHD', po_count: 4, date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01' }],
};
const dpcGroups = {
  value: [{
    version: 9, company_code: 'S001', currency: 'BHD', certified_period: '500.00', certified_running_total: '1500.00',
    awaiting_release: '100.00', released: '50.00', payable: '75.00', retention_held: '25.00', paid: '400.00', still_to_pay: '600.00',
    date_from: '2026-03-01', date_to: '2026-03-31', loaded_at: '2026-04-01',
  }],
};
const supplierSpend = {
  version: 21, not_published: [],
  groups: [{
    company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00',
    buckets: [
      { bucket: 'CREDITOR', amount: '700.00' },
      { bucket: 'SUBCONTRACTOR', amount: '200.00' },
      { bucket: 'INTERNAL_EMPLOYEE', amount: '50.00' },
      { bucket: 'INTERCOMPANY', amount: '150.00' },
      { bucket: 'PROVISIONAL_OTHER', amount: '0.00' },
      { bucket: 'UNCLASSIFIED', amount: '100.00' },
    ],
  }],
};
const payablesAgeingCoverage = {
  value: [{
    version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD',
    age_basis: 'posting_date', as_of: '2026-03-31',
    source_rows: 4, open_rows: 3, cleared_rows: 1, eligible_rows: 3, zero_open_rows: 0,
  }],
};
const payablesAgeingGroups = {
  value: [
    { version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', bucket: '0-30',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '150.00', line_count: 2 },
    { version: 41, company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', bucket: '31-60',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '75.50', line_count: 1 },
    { version: 41, company_code: 'S001', basis: 'LOCAL', currency: 'JPY', bucket: '91+',
      age_basis: 'posting_date', as_of: '2026-03-31', total_text: '-20.00', line_count: 1 },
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
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record.supplierSpendUrl = route.request().url();
    await route.fulfill({ json: supplierSpend });
  });
  await page.route('**/odata/v4/committed/summary**', async (route) => {
    record.committedUrl = route.request().url();
    await route.fulfill({ json: committedSummary });
  });
  await page.route('**/odata/v4/open-commitment/summary**', async (route) => {
    record.openCommitmentUrl = route.request().url();
    await route.fulfill({ json: openCommitmentSummary });
  });
  await page.route('**/odata/v4/po-counts/Companies**', async (route) => {
    record.poCompaniesUrl = route.request().url();
    await route.fulfill({ json: poCompanies });
  });
  await page.route('**/odata/v4/po-counts/Vendors**', async (route) => {
    record.poVendorsUrl = route.request().url();
    await route.fulfill({ json: poVendors });
  });
  await page.route('**/odata/v4/down-payment-chains/Groups**', async (route) => {
    record.dpcGroupsUrl = route.request().url();
    await route.fulfill({ json: dpcGroups });
  });
  await page.route('**/odata/v4/payables-ageing/Coverage**', async (route) => {
    record.ageingCoverageUrl = route.request().url();
    await route.fulfill({ json: payablesAgeingCoverage });
  });
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => {
    record.ageingGroupsUrl = route.request().url();
    await route.fulfill({ json: payablesAgeingGroups });
  });
  return record;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function chooseScope(page) {
  // UI-4's top-bar scope popover starts closed and Show closes it, so
  // reopen it via the scope summary when a later hash visit needs it again.
  // Distinguish a closed popover (no checkbox, no loading note: open it)
  // from the first load still in flight with the popover open (loading
  // note shown: check() simply waits).
  const checkbox = page.getByRole('checkbox', { name: 'S001' });
  if (!await checkbox.isVisible()
    && !await page.getByText('Loading company codes…').isVisible()) {
    await openScope(page);
  }
  await checkbox.check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
}

test('Payables area shows headline, KPIs, charts and report links for a scope', async ({ page }) => {
  const record = await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await chooseScope(page);
  // With the scope panel closed by Show, the area page's own heading is the
  // only h1 on the route (the open panel carries its own heading, as on
  // report pages, until UI-4's popover lands).
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  // One front door: Supplier invoices & payments, with Invoiced once, Paid and the invoice trend.
  const frontDoor = page.getByRole('region', { name: 'Supplier invoices & payments' });
  await expect(frontDoor.getByRole('heading', { level: 2, name: 'Supplier invoices & payments' })).toBeVisible();
  await expect(frontDoor.locator('.area-section-desc')).toContainText('Supplier invoices signed and net of tax');
  await expect(frontDoor.getByRole('region', { name: 'Invoiced headline' })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Payables key figures' })).toHaveCount(0);

  const headline = frontDoor.getByRole('region', { name: 'Invoiced headline' });
  await expect(headline.getByText('1200.00')).toBeVisible();
  await expect(headline.getByText(/Data version 21/)).toBeVisible();
  // The implicit Document-basis choice is stated, not silent: the LOCAL row above is omitted here.
  await expect(headline.getByText(/Local-basis rows are omitted/)).toBeVisible();
  const invoicedHow = headline.locator('details.area-how');
  await expect(invoicedHow.getByText('How this is calculated')).toBeVisible();
  await invoicedHow.locator('summary').click();
  await expect(invoicedHow.getByText(/Supplier invoices signed and net of tax/)).toBeVisible();

  const paid = frontDoor.getByRole('region', { name: 'Paid headline' });
  await expect(paid.getByText('400.00')).toBeVisible();
  await expect(paid.getByText(/Data version 11/)).toBeVisible();
  await expect(paid.getByText('How this is calculated')).toBeVisible();
  await expect(frontDoor.getByRole('button', { name: /Open report — the Invoiced report/ })).toBeVisible();
  await expect(frontDoor.getByRole('button', { name: /Open report — the Paid report/ })).toBeVisible();

  // The still-open supplier invoice question is answered from the same Payables Ageing read
  // the report uses: exact buckets stay separate, basis and as-of are verbatim, no total or
  // due/overdue claim is invented.
  const ageingSummary = frontDoor.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(ageingSummary.getByRole('heading', { name: 'Invoice ageing by bucket' })).toBeVisible();
  await expect(ageingSummary.getByRole('row', { name: 'S001 DOCUMENT BHD 0-30 150.00 posting_date 2026-03-31 2' })).toBeVisible();
  await expect(ageingSummary.getByRole('row', { name: 'S001 DOCUMENT BHD 31-60 75.50 posting_date 2026-03-31 1' })).toBeVisible();
  await expect(ageingSummary.getByRole('row', { name: 'S001 LOCAL JPY 91+ -20.00 posting_date 2026-03-31 1' })).toBeVisible();
  await expect(ageingSummary.getByText(/no combined total is calculated/i)).toBeVisible();
  await expect(ageingSummary.getByText(/due|overdue/i)).toHaveCount(0);
  await expect(ageingSummary.getByText('225.50')).toHaveCount(0);
  await expect(ageingSummary.getByText('-18.00')).toHaveCount(0);
  await expect(ageingSummary.getByRole('button', { name: 'Open ageing report — the Payables Ageing report' })).toBeVisible();
  await expect(ageingSummary.locator('.area-footnote')).toContainText('first 200 returned rows only');
  await expect(ageingSummary.locator('.area-footnote')).toContainText('buckets are partial when more exist');
  expect(record.ageingGroupsUrl).toContain('companies=S001');
  expect(record.ageingGroupsUrl).toContain('expected_version=41');
  expect(record.ageingGroupsUrl).toContain('top=200');
  await expect(page.locator('.area-page-note')).toHaveCount(1);
  await expect(page.getByText(/Dashboard dates are not applied/i)).toHaveCount(1);

  const trend = frontDoor.getByRole('region', { name: 'Invoice trend by fiscal period' });
  await expect(trend.getByRole('button', { name: '2026 / 01: 1000.00 BHD. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(trend.getByRole('button', { name: '2026 / 02: 200.00 BHD. Open the Fiscal Trend report.' })).toBeVisible();

  // The "PO / No PO" chart shows both origins: the DOCUMENT NON_PO row is charted as a No PO bar
  // (the fixture's LOCAL NON_PO row is not, per the Document-basis filter noted above).
  await expect(frontDoor.getByRole('button', { name: 'S001 · No PO: 250.00 BHD. Open the Invoiced report.' })).toBeVisible();

  // The Payables front door names open invoice ageing honestly: a published report linked from
  // its own section, with no due/overdue claim and no fake figure.
  const ageing = page.getByRole('region', { name: 'Open invoice ageing' });
  await expect(ageing.getByRole('heading', { level: 2, name: 'Open invoice ageing' })).toBeVisible();
  await expect(ageing.locator('.area-section-desc')).toContainText('aged by posting date into whole-day buckets');
  await expect(ageing.locator('.area-section-desc')).not.toContainText(/due|overdue/i);
  await expect(ageing.getByText('Upcoming', { exact: true })).toHaveCount(0);
  await expect(ageing.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);
  await expect(ageing.getByRole('button', { name: 'View invoice ageing — the Payables Ageing report' })).toBeVisible();

  const account = page.getByRole('region', { name: 'Supplier account detail' });
  await expect(account.getByRole('heading', { level: 2, name: 'Supplier account detail' })).toBeVisible();
  await expect(account.getByText('Upcoming', { exact: true })).toBeVisible();
  await expect(account.getByText(/FBL1N-style supplier item read service and screen are not published yet/)).toBeVisible();
  await expect(account.getByText(/owner assignment pending/)).toBeVisible();
  await expect(account.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);

  // Invoice Timing is supporting detail in the clearly secondary Process performance section.
  const process = page.getByRole('region', { name: 'Process performance' });
  await expect(process.getByRole('heading', { level: 2, name: 'Process performance' })).toBeVisible();
  await expect(process).toHaveClass(/area-section-secondary/);
  await expect(process.locator('.area-section-desc')).toContainText('The lag in days between an unambiguous goods receipt posting date');
  const timing = process.getByRole('region', { name: 'Invoice timing coverage' });
  await expect(timing.locator('[data-field="source_invoice_count"]')).toContainText('10');
  await expect(timing.locator('[data-field="pair_rows"]')).toContainText('8');
  await expect(timing.locator('[data-field="ambiguous_invoices"]')).toContainText('2');
  await expect(timing.getByText(/As of 2026-03-31/)).toBeVisible();
  await expect(timing.getByText('How this is calculated')).toBeVisible();
  await expect(timing.getByRole('button', { name: /Open report — the Invoice Timing report/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /Invoice timing — source invoices/ })).toHaveCount(0);

  expect(record.invoicedUrl).toContain("companies='S001'");
  expect(record.invoicedUrl).toContain('date_from=2026-01-01');
  expect(record.paidUrl).toContain("companies='S001'");
  expect(record.coverageUrl).toContain('companies=S001');
  expect(record.coverageUrl).toContain('source_invoice_count');
  expect(record.coverageUrl).not.toContain('date_from');
  expect(record.periodsUrl).toContain('companies=S001');

  // A chart bar is a keyboard button with the exact figure, and opens its report.
  const bar = frontDoor.getByRole('button', { name: 'S001 · PO: 1200.00 BHD. Open the Invoiced report.' });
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
  await expect(reports.getByRole('button', { name: 'Open Payables Ageing report' })).toBeVisible();
  // The published invoice ageing report is not listed as coming later, and the Upcoming
  // destination already shown in its Payables section is not listed twice.
  await expect(reports.locator('.area-coming-later button').filter({ hasText: 'Supplier invoice ageing' })).toHaveCount(0);
  await expect(reports.locator('.area-coming-later button').filter({ hasText: 'Supplier account detail' })).toHaveCount(0);
  await reports.getByRole('button', { name: 'Open Paid report' }).click();
  await expect(page).toHaveURL(/#\/report\/paid/);

  // No published Needs-you check exists yet, so the panel is omitted rather than invented.
  await expect(page.getByRole('region', { name: 'Needs you' })).toHaveCount(0);

  await page.goto('/#/area/payables');
  // Re-apply the scope (chooseScope reopens the closed panel): the responsive/axe loop
  // below must audit loaded cards and bars, not the no-scope states.
  await chooseScope(page);
  await expect(page.getByRole('region', { name: 'Invoiced headline' }).getByText('1200.00')).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const layout = page.locator('.area-layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktop = await page.evaluate(() => {
    const doc = globalThis.document;
    const grid = doc.querySelector('.area-figures');
    const invoiced = doc.querySelector('[aria-label="Invoiced headline"]');
    const band = invoiced?.querySelector('.headline-band');
    const amount = invoiced?.querySelector('.area-headline-amount');
    return {
      gridWidth: grid?.clientWidth ?? 0,
      bandWidth: band?.clientWidth ?? 0,
      overflow: doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      amountWhiteSpace: amount ? globalThis.getComputedStyle(amount).whiteSpace : null,
    };
  });
  expect(desktop.bandWidth).toBeGreaterThanOrEqual(desktop.gridWidth - 2);
  expect(desktop.overflow, 'at 1440px').toBeLessThanOrEqual(0);
  expect(desktop.amountWhiteSpace).toBe('nowrap');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth
      - globalThis.document.documentElement.clientWidth),
    `page overflow at ${width}px`).toBeLessThanOrEqual(0);
    expect(await layout.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await layout.evaluate((el) => el.clientWidth));
    const violations = await layout.evaluate(async (el) => (await axe.run(el)).violations.map(({ id }) => id));
    expect(violations, `at ${width}px`).toEqual([]);
  }
});

test('Payables front-door figures open their exact report with the current scope', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const scope = page.locator('.scope-summary');
  await expect(scope).toContainText('S001');

  const frontDoor = page.getByRole('region', { name: 'Supplier invoices & payments' });
  await frontDoor.getByRole('button', { name: /Open report — the Invoiced report/ }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced/);
  await expect(scope).toContainText('S001');

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await page.getByRole('region', { name: 'Open invoice ageing' })
    .getByRole('button', { name: 'View invoice ageing — the Payables Ageing report' }).click();
  await expect(page).toHaveURL(/#\/report\/payables-ageing/);
  await expect(scope).toContainText('S001');

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await page.getByRole('region', { name: 'Supplier invoices & payments' })
    .getByRole('button', { name: /Open report — the Paid report/ }).click();
  await expect(page).toHaveURL(/#\/report\/paid/);
  await expect(scope).toContainText('S001');

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await page.getByRole('region', { name: 'Supplier invoices & payments' })
    .getByRole('region', { name: 'Invoice trend by fiscal period' })
    .getByRole('button', { name: '2026 / 01: 1000.00 BHD. Open the Fiscal Trend report.' }).click();
  await expect(page).toHaveURL(/#\/report\/fiscal-trend/);
  await expect(scope).toContainText('S001');
});

test('Payables distinguishes no matching rows from a narrow date range', async ({ page }) => {
  await routes(page, {
    onInvoiced: async (route) => route.fulfill({
      json: { readiness: 'no-data', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
    }),
  });
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const headline = page.getByRole('region', { name: 'Invoiced headline' });
  await expect(headline.getByText('— No matching rows.')).toBeVisible();
  await expect(headline.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(headline.getByText(/No rows for this date range/)).toHaveCount(0);
  await expect(headline.getByText('— Not published yet.')).toHaveCount(0);

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  const narrow = page.getByRole('region', { name: 'Invoiced headline' });
  await expect(narrow.getByText('— No rows for this date range.')).toBeVisible();
  await expect(narrow.getByText(/The published data covers 2026-03-01 to 2026-03-31/)).toBeVisible();
  await expect(narrow.getByText(/No matching rows/)).toHaveCount(0);
  await expect(narrow.getByText('— Not published yet.')).toHaveCount(0);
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
  await expect(page.getByRole('region', { name: 'Paid headline' })).toContainText('400.00');
});

test('Payables invoice ageing panel shows an honest empty state with no fake amounts', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => route.fulfill({ json: { value: [] } }));
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const summary = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(summary.getByText('— No matching rows.')).toBeVisible();
  await expect(summary.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(summary.getByText(/An empty result does not mean a zero amount/)).toBeVisible();
  await expect(summary.locator('table')).toHaveCount(0);
  await expect(summary.locator('.area-ageing-note')).toHaveCount(0);
  await expect(summary.getByText(/150\.00|75\.50|-20\.00|225\.50/)).toHaveCount(0);
  await expect(summary.getByText('0.00')).toHaveCount(0);
});

test('Payables invoice ageing panel shows the unpublished state independently', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Payables Ageing has not been published for this selection' } }),
  }));
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const summary = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(summary.getByText('— Not published yet.')).toBeVisible();
  await expect(summary.getByText(/No published data for this selection/)).toBeVisible();
  await expect(summary.locator('table')).toHaveCount(0);
  await expect(summary.getByText(/150\.00|75\.50|-20\.00|225\.50/)).toHaveCount(0);
  await expect(summary.getByText('0.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoiced headline' }).getByText('1200.00')).toBeVisible();
});

test('Payables invoice ageing panel withholds values on version change and offers refresh', async ({ page }) => {
  const record = await routes(page);
  let failGroups = true;
  await page.unroute('**/odata/v4/payables-ageing/Groups**');
  await page.route('**/odata/v4/payables-ageing/Groups**', async (route) => {
    record.ageingGroupsUrl = route.request().url();
    if (failGroups) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
      });
    }
    return route.fulfill({ json: payablesAgeingGroups });
  });
  await page.goto('/#/area/payables');
  await chooseScope(page);
  const summary = page.getByRole('region', { name: 'Invoice ageing by bucket' });
  await expect(summary.getByRole('alert')).toContainText('The data version changed while this panel was loading, so its previous values are withheld.');
  await expect(summary.locator('table')).toHaveCount(0);
  await expect(summary.getByText(/150\.00|75\.50|-20\.00|225\.50/)).toHaveCount(0);
  await expect(summary.getByText('0.00')).toHaveCount(0);
  failGroups = false;
  await summary.getByRole('button', { name: 'Refresh' }).click();
  await expect(summary.getByRole('row', { name: 'S001 DOCUMENT BHD 0-30 150.00 posting_date 2026-03-31 2' })).toBeVisible();
  await expect(summary.locator('.area-footnote')).toContainText('first 200 returned rows only');
  await expect(summary.locator('.area-footnote')).toContainText('buckets are partial when more exist');
  expect(record.ageingGroupsUrl).toContain('expected_version=41');
});

test('without a scope every panel asks for one instead of loading figures', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/payables');
  await expect(page.getByRole('heading', { level: 1, name: 'Payables' })).toBeVisible();
  await expect(page.locator('.area-scope-notice')).toHaveCount(1);
  await expect(page.getByText('Choose a scope to continue.').first()).toBeVisible();
  await expect(page.locator('.area-scope-notice').locator('strong')).toHaveText('Choose a scope to continue.');
  await expect(page.getByRole('region', { name: 'Detailed reports' })
    .getByRole('button', { name: 'Open Invoiced report' })).toBeVisible();
});

test('each other area shows its headline figures for a scope', async ({ page }) => {
  const record = await routes(page);
  // [area id, h1 name, headline region, exact figure that headline must show]
  const expectations = [
    ['procurement', 'Procurement', 'Committed headline', '900.00'],
    ['projects', 'Projects & subcontracts', 'Certified this period headline', '500.00'],
    ['suppliers', 'Suppliers', 'Invoiced by supplier class headline', '1200.00'],
    ['group-finance', 'Group finance', 'Invoiced by company headline', '1200.00'],
  ];
  for (const [id, name, region, value] of expectations) {
    await page.goto(`#/area/${id}`);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await chooseScope(page);
    await expect(page.getByRole('region', { name: region }).getByText(value).first()).toBeVisible();
  }

  // Ordinary entity reads keep the Loaded date label; only the timing snapshot uses As of.
  await page.goto('/#/area/projects');
  await chooseScope(page);
  const certified = page.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText(/Loaded 2026-04-01/)).toBeVisible();
  await expect(certified.getByText(/As of/)).toHaveCount(0);

  // A count chart that is not the supplier PO-count measure keeps its own generic unit label.
  await page.goto('/#/area/procurement');
  await chooseScope(page);
  const poHeaders = page.getByRole('region', { name: 'PO headers by company' });
  await expect(poHeaders.getByText('Count · BHD')).toBeVisible();
  await expect(poHeaders.getByText(/PO count/)).toHaveCount(0);

  // The Suppliers PO-count chart is not a ranking: its note says the rows are the first returned
  // ones (ordered by company, vendor, currency), capped at 200.
  await page.goto('/#/area/suppliers');
  await chooseScope(page);
  const poChart = page.getByRole('region', { name: 'PO count by supplier (first returned rows)' });
  await expect(poChart.getByText(/Not ranked by PO count/)).toBeVisible();
  await expect(poChart.locator('.area-chart-note').getByText(/first 200 returned rows/)).toBeVisible();

  expect(record.committedUrl).toContain("companies='S001'");
  expect(record.supplierSpendUrl).toContain('expected_version=21');
  expect(record.poVendorsUrl).toContain('top=200');
  expect(record.dpcGroupsUrl).toContain('certified_period');
});

test('Suppliers shows Supplier activity breakdowns and Vendor 360 as upcoming', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/suppliers');
  await chooseScope(page);

  const frontDoor = page.getByRole('region', { name: 'Supplier activity' });
  await expect(frontDoor.getByRole('heading', { level: 2, name: 'Supplier activity' })).toBeVisible();
  const description = frontDoor.locator('.area-section-desc');
  await expect(description).toContainText('Spend by supplier class and purchase order counts are separate supplier breakdowns');
  await expect(description).toContainText('Invoiced spend split into exclusive supplier classes');
  await expect(description).toContainText('Distinct ordered purchase orders counted separately');
  await expect(page.getByRole('region', { name: 'Suppliers key figures' })).toHaveCount(0);

  // Spend is shown once from supplierSpend, with its own calculation disclosure.
  const spend = frontDoor.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(spend.getByText('1200.00')).toBeVisible();
  await expect(spend.getByText(/Data version 21/)).toBeVisible();
  const spendHow = spend.locator('details.area-how');
  await expect(spendHow.getByText('How this is calculated')).toBeVisible();
  await spendHow.locator('summary').click();
  await expect(spendHow.getByText(/Invoiced spend split into exclusive supplier classes/)).toBeVisible();

  const byClass = frontDoor.getByRole('region', { name: 'Spend by supplier class' });
  await expect(byClass.getByRole('button', { name: 'Creditor: 700.00 BHD. Open the Spend by supplier class report.' })).toBeVisible();
  await expect(byClass.getByText('How this is calculated')).toBeVisible();
  await expect(frontDoor.getByRole('button', { name: /Open report — the Spend by supplier class report/ })).toBeVisible();

  // PO counts are a separate, explicitly labelled sample: not spend and not a ranking.
  const poChart = frontDoor.getByRole('region', { name: 'PO count by supplier (first returned rows)' });
  await expect(poChart.getByText(/PO count · currency BHD \(not spend\)/)).toBeVisible();
  await expect(poChart.getByRole('button', { name: 'S001 · V001: 4 BHD. Open the Suppliers by PO count report.' })).toBeVisible();
  const poNote = poChart.locator('.area-chart-note');
  await expect(poNote).toContainText('This is a sample, not a ranking');
  await expect(poNote).toContainText('Not ranked by PO count');
  await expect(poNote).toContainText('first 200 returned rows');
  await expect(poNote).toContainText('Purchase order counts are not spend');
  await expect(poChart.getByText('How this is calculated')).toBeVisible();
  await expect(poChart.getByText(/Loaded 2026-04-01/)).toBeVisible();
  await expect(poChart.getByText(/As of/)).toHaveCount(0);
  await expect(frontDoor.locator('.area-chart')).toHaveCount(2);
  await expect(frontDoor.getByText(/Group EUR|EUR group/i)).toHaveCount(0);

  // Vendor 360 is upcoming with its missing dependency and owner, never a faked profile.
  const vendor360 = frontDoor.getByRole('group', { name: 'Vendor 360: Upcoming' });
  await expect(vendor360.getByRole('heading', { name: 'Vendor 360' })).toBeVisible();
  await expect(vendor360.getByText('Upcoming', { exact: true })).toBeVisible();
  await expect(vendor360.getByText(/A combined vendor service\/page covering spend, commitments and activity is not published yet/)).toBeVisible();
  await expect(vendor360.getByText(/owner assignment pending/)).toBeVisible();
  await expect(vendor360.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);
  await vendor360.getByRole('button', { name: /Open upcoming destination — Vendor 360/ }).click();
  await expect(page).toHaveURL(/#\/upcoming\/upcoming-vendors-360$/);
  await expect(page.getByRole('heading', { name: 'Vendors 360' })).toBeVisible();
});

test('Projects shows Subcontract payments with an explicit View chains link', async ({ page }) => {
  await routes(page);
  await page.goto('/#/area/projects');
  await chooseScope(page);

  const frontDoor = page.getByRole('region', { name: 'Subcontract payments' });
  await expect(frontDoor.getByRole('heading', { level: 2, name: 'Subcontract payments' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Projects & subcontracts key figures' })).toHaveCount(0);
  const description = frontDoor.locator('.area-section-desc');
  await expect(description).toContainText('Down payment chain measures by company and currency');
  await expect(description).toContainText('with the certified running total shown separately from the period measures');
  await expect(description).toContainText('Paid is posted money, shown separately');
  await expect(description).toContainText('No FI totals are shown');

  // The four front-door figures all come from the real DPC Groups read.
  const certified = frontDoor.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText('500.00')).toBeVisible();
  await expect(certified.getByText(/Data version 9/)).toBeVisible();
  await expect(certified.getByText('How this is calculated')).toBeVisible();
  await certified.locator('details.area-how summary').click();
  await expect(certified.locator('details.area-how').getByText(/certified running total shown separately/)).toBeVisible();

  const running = frontDoor.getByRole('region', { name: 'Certified running total (separate from period measures) headline' });
  await expect(running.getByText('1500.00')).toBeVisible();
  await running.locator('details.area-how summary').click();
  await expect(running.getByText(/never added to Certified this period/)).toBeVisible();

  const still = frontDoor.getByRole('region', { name: 'Still to pay headline' });
  await expect(still.getByText('600.00')).toBeVisible();
  await expect(still.getByText('How this is calculated')).toBeVisible();

  const retention = frontDoor.getByRole('region', { name: 'Retention held headline' });
  await expect(retention.getByText('25.00')).toBeVisible();
  await expect(retention.getByText('How this is calculated')).toBeVisible();

  // Requests and posted money stay distinct: Certified/Still to pay charts versus the Paid chart.
  const openCommit = frontDoor.getByRole('region', { name: 'Certified this period by company' });
  await expect(openCommit.getByRole('button', { name: 'S001: 500.00 BHD. Open the Down Payment Chains report.' })).toBeVisible();
  const stillChart = frontDoor.getByRole('region', { name: 'Still to pay by company' });
  await expect(stillChart.getByRole('button', { name: 'S001: 600.00 BHD. Open the Down Payment Chains report.' })).toBeVisible();
  const paidChart = frontDoor.getByRole('region', { name: 'Paid by company (posted money)' });
  await expect(paidChart.getByRole('button', { name: 'S001: 400.00 BHD. Open the Down Payment Chains report.' })).toBeVisible();
  await expect(frontDoor.getByText(/Group EUR|EUR group/i)).toHaveCount(0);

  // The Chain List opens from an explicit link, not a second front-door card.
  await expect(frontDoor.getByRole('button', { name: /Open report — the Down Payment Chain List report/ })).toHaveCount(0);
  await frontDoor.getByRole('button', { name: /View chains — the Down Payment Chain List report/ }).click();
  await expect(page).toHaveURL(/#\/report\/dpc-chain-list/);
  await expect(page.locator('.scope-summary')).toContainText('S001');

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Projects & subcontracts' })).toBeVisible();
  const vendorFrontDoor = page.getByRole('region', { name: 'Subcontract payments' });
  // Project/WBS work stays upcoming with its missing dependency and owner, never a fake figure.
  const wbs = vendorFrontDoor.getByRole('group', { name: 'Project and WBS costs: Upcoming' });
  await expect(wbs.getByText(/Project and work breakdown cost measures are not available yet/)).toBeVisible();
  await expect(wbs.getByText(/owner assignment pending/)).toBeVisible();
  await expect(wbs.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);
});

test('Projects distinguishes no matching rows, not published and upcoming', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/down-payment-chains/Groups**');
  await page.route('**/odata/v4/down-payment-chains/Groups**', async (route) => route.fulfill({ json: { value: [] } }));
  await page.goto('/#/area/projects');
  await chooseScope(page);
  const certified = page.getByRole('region', { name: 'Certified this period headline' });
  await expect(certified.getByText('— No matching rows.')).toBeVisible();
  await expect(certified.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(certified.getByText('— Not published yet.')).toHaveCount(0);
  await expect(certified.getByText('0.00')).toHaveCount(0);

  await page.unroute('**/odata/v4/down-payment-chains/Groups**');
  await page.route('**/odata/v4/down-payment-chains/Groups**', async (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Down payment chains have not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Certified this period headline' });
  await expect(unpublished.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublished.getByText(/No published data for this selection/)).toBeVisible();
  await expect(unpublished.getByText('0.00')).toHaveCount(0);
  const upcoming = page.getByRole('region', { name: 'Subcontract payments' }).getByRole('group', { name: 'Cost centre analysis: Upcoming' });
  await expect(upcoming.getByText('Upcoming', { exact: true })).toBeVisible();
});

test('Suppliers distinguishes no matching rows, a narrow date range and not published', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/invoiced/supplierSpend**');
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => route.fulfill({
    json: { version: 21, not_published: [], groups: [] },
  }));
  await page.goto('/#/area/suppliers');
  await chooseScope(page);
  const spend = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(spend.getByText('— No matching rows.')).toBeVisible();
  await expect(spend.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(spend.getByText(/No rows for this date range/)).toHaveCount(0);
  await expect(spend.getByText('— Not published yet.')).toHaveCount(0);
  // Other panels stay independent of the empty spend breakdown.
  await expect(page.getByRole('region', { name: 'PO count by supplier (first returned rows)' })
    .getByRole('button', { name: 'S001 · V001: 4 BHD. Open the Suppliers by PO count report.' })).toBeVisible();

  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  const narrow = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(narrow.getByText('— No rows for this date range.')).toBeVisible();
  await expect(narrow.getByText(/The published data covers 2026-03-01 to 2026-03-31/)).toBeVisible();
  await expect(narrow.getByText(/No matching rows/)).toHaveCount(0);
  await expect(narrow.getByText('— Not published yet.')).toHaveCount(0);

  await page.unroute('**/odata/v4/invoiced/supplierSpend**');
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Supplier spend has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Invoiced by supplier class headline' });
  await expect(unpublished.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublished.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(unpublished.getByText('0.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'PO count by supplier (first returned rows)' })
    .getByRole('button', { name: 'S001 · V001: 4 BHD. Open the Suppliers by PO count report.' })).toBeVisible();
});

test('Group finance shows Company comparison with both services, unavailable consolidated EUR and upcoming Allocation', async ({ page }) => {
  const record = await routes(page);
  await page.goto('/#/area/group-finance');
  await chooseScope(page);

  const frontDoor = page.getByRole('region', { name: 'Company comparison' });
  await expect(frontDoor.getByRole('heading', { level: 2, name: 'Company comparison' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Group finance key figures' })).toHaveCount(0);
  await expect(frontDoor.getByText(/Group EUR/i)).toHaveCount(1);
  await expect(page.getByText(/Dashboard dates are not applied/i)).toHaveCount(1);
  const description = frontDoor.locator('.area-section-desc');
  await expect(description).toContainText('Invoiced totals by company and the fiscal period trend are read from separate services');
  await expect(description).toContainText('Invoiced totals for each company from the invoiced summary');
  await expect(description).toContainText('Invoiced amounts assigned to each company fiscal period');

  // Invoiced by company: its own service, version and Document basis.
  const invoiced = frontDoor.getByRole('region', { name: 'Invoiced by company headline' });
  await expect(invoiced.getByText('1200.00')).toBeVisible();
  await expect(invoiced.getByText(/Service: invoiced\/summary/)).toBeVisible();
  await expect(invoiced.getByText(/Data version 21/)).toBeVisible();
  await expect(invoiced.getByText(/S001 · Document · PO · BHD/)).toBeVisible();
  await expect(invoiced.getByText(/Local-basis rows are omitted/)).toBeVisible();
  const invoicedHow = invoiced.locator('details.area-how');
  await expect(invoicedHow.getByText('How this is calculated')).toBeVisible();
  await invoicedHow.locator('summary').click();
  await expect(invoicedHow.getByText(/Invoiced totals for each company from the invoiced summary/)).toBeVisible();

  // Fiscal Trend: its own service, version and basis, never mixed with Invoiced by company.
  const fiscal = frontDoor.getByRole('region', { name: 'Fiscal Trend headline' });
  await expect(fiscal.getByText('1000.00')).toBeVisible();
  await expect(fiscal.getByText('200.00')).toBeVisible();
  await expect(fiscal.getByText(/Service: fiscal-periods\/Periods/)).toBeVisible();
  await expect(fiscal.getByText(/Data version 7/)).toBeVisible();
  await expect(fiscal.getByText(/S001 · Document · PO · BHD · 2026 \/ 01/)).toBeVisible();
  await expect(fiscal.getByText(/S001 · Document · PO · BHD · 2026 \/ 02/)).toBeVisible();
  const fiscalHow = fiscal.locator('details.area-how');
  await expect(fiscalHow.getByText('How this is calculated')).toBeVisible();
  await fiscalHow.locator('summary').click();
  await expect(fiscalHow.getByText(/Invoiced amounts assigned to each company fiscal period/)).toBeVisible();
  await expect(fiscalHow.getByText(/never added to Invoiced by company figures/)).toBeVisible();

  // Neither source is a snapshot, so no As-of or Loaded date label appears here.
  await expect(frontDoor.getByText(/As of/)).toHaveCount(0);
  await expect(frontDoor.getByText(/Loaded/)).toHaveCount(0);
  // No figure is combined across the two services or their origins.
  await expect(frontDoor.getByText('1450.00')).toHaveCount(0);
  await expect(frontDoor.getByText('2200.00')).toHaveCount(0);

  // Charts from both services carry their own unit, version and service label.
  const companyDocument = frontDoor.getByRole('region', { name: 'Invoiced by company · Document', exact: true });
  await expect(companyDocument.getByText(/Document basis · amount in BHD/)).toBeVisible();
  await expect(companyDocument.getByText(/Service: invoiced\/summary/)).toBeVisible();
  await expect(companyDocument.getByText(/Data version 21/)).toBeVisible();
  await expect(companyDocument.getByRole('button', { name: 'S001 · PO: 1200.00 BHD. Open the Invoiced by company report.' })).toBeVisible();
  await expect(companyDocument.getByRole('button', { name: 'S001 · No PO: 250.00 BHD. Open the Invoiced by company report.' })).toBeVisible();
  const companyLocal = frontDoor.getByRole('region', { name: 'Invoiced by company · Local', exact: true });
  await expect(companyLocal.getByText(/Local basis · amount in JPY/)).toBeVisible();
  await expect(companyLocal.getByRole('button', { name: 'S001 · No PO: -125.2500 JPY. Open the Invoiced by company report.' })).toBeVisible();
  const fiscalChart = frontDoor.getByRole('region', { name: 'Fiscal Trend by fiscal period', exact: true });
  await expect(fiscalChart.getByText(/S001 · Document · PO · amount in BHD/)).toBeVisible();
  await expect(fiscalChart.getByText(/Service: fiscal-periods\/Periods/)).toBeVisible();
  await expect(fiscalChart.getByText(/Data version 7/)).toBeVisible();
  await expect(fiscalChart.getByRole('button', { name: '2026 / 01: 1000.00 BHD. Open the Fiscal Trend report.' })).toBeVisible();
  await expect(fiscalChart.getByRole('button', { name: '2026 / 02: 200.00 BHD. Open the Fiscal Trend report.' })).toBeVisible();

  // Consolidated Group EUR stays visibly unavailable, never a local amount under an EUR label.
  const eur = frontDoor.getByRole('group', { name: 'Consolidated Group EUR: Unavailable' });
  await expect(eur.getByRole('heading', { name: 'Consolidated Group EUR' })).toBeVisible();
  await expect(eur.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(eur.getByText(/no approved server-side conversion contract/)).toBeVisible();
  await expect(eur.getByText(/decision 10/)).toBeVisible();
  await expect(eur.getByText(/No local-currency amount is shown under an EUR label/)).toBeVisible();
  await expect(eur.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);
  await expect(eur.getByText('1200.00')).toHaveCount(0);
  await expect(eur.getByText(/EUR\s*-?\d/)).toHaveCount(0);

  // Allocation stays Upcoming with its missing dependency and owner, never a fake figure.
  const allocation = frontDoor.getByRole('group', { name: 'Allocation: Upcoming' });
  await expect(allocation.getByRole('heading', { name: 'Allocation' })).toBeVisible();
  await expect(allocation.getByText('Upcoming', { exact: true })).toBeVisible();
  await expect(allocation.getByText(/AllocationService read service and an Allocation report page are not published yet/)).toBeVisible();
  await expect(allocation.getByText(/synthetic only/)).toBeVisible();
  await expect(allocation.getByText(/owner assignment pending/)).toBeVisible();
  await expect(allocation.locator('.big, .kpi-value, .area-supporting-metrics')).toHaveCount(0);
  await expect(allocation.getByRole('button', { name: /Open upcoming destination/ })).toHaveCount(0);

  await expect(frontDoor.getByRole('button', { name: /Open report — the Invoiced by company report/ })).toBeVisible();
  await expect(frontDoor.getByRole('button', { name: /Open report — the Fiscal Trend report/ })).toBeVisible();

  expect(record.invoicedUrl).toContain("companies='S001'");
  expect(record.periodsUrl).toContain('companies=S001');
  expect(record.periodsUrl).toContain('top=200');

  await companyDocument.getByRole('button', { name: 'S001 · PO: 1200.00 BHD. Open the Invoiced by company report.' }).click();
  await expect(page).toHaveURL(/#\/report\/invoiced-by-company/);
  await expect(page.locator('.scope-summary')).toContainText('S001');

  await page.goto('/#/area/group-finance');
  await chooseScope(page);
  await expect(page.getByRole('region', { name: 'Invoiced by company headline' }).getByText('1200.00')).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const layout = page.locator('.area-layout');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await layout.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await layout.evaluate((el) => el.clientWidth));
    const violations = await layout.evaluate(async (el) => (await axe.run(el)).violations.map(({ id }) => id));
    expect(violations, `at ${width}px`).toEqual([]);
  }
});

test('Group finance distinguishes no matching rows, a narrow date range, not published and upcoming', async ({ page }) => {
  await routes(page);
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'no-data', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.goto('/#/area/group-finance');
  await chooseScope(page);
  const invoiced = page.getByRole('region', { name: 'Invoiced by company headline' });
  await expect(invoiced.getByText('— No matching rows.')).toBeVisible();
  await expect(invoiced.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(invoiced.getByText(/No rows for this date range/)).toHaveCount(0);
  await expect(invoiced.getByText('— Not published yet.')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Fiscal Trend headline' }).getByText('1000.00')).toBeVisible();

  // Empty fiscal periods: no matching rows, distinct from not published, while Invoiced still loads.
  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({ json: { value: [] } }));
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({ json: invoicedSummary }));
  await page.reload();
  await chooseScope(page);
  const emptyFiscal = page.getByRole('region', { name: 'Fiscal Trend headline' });
  await expect(emptyFiscal.getByText('— No matching rows.')).toBeVisible();
  await expect(emptyFiscal.getByText(/No rows were returned for this selection/)).toBeVisible();
  await expect(emptyFiscal.getByText('— Not published yet.')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Invoiced by company headline' }).getByText('1200.00')).toBeVisible();

  // Narrow date range on the Invoiced summary.
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    json: { readiness: 'wrong-period', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [], totals: [] },
  }));
  await page.reload();
  await chooseScope(page);
  const narrow = page.getByRole('region', { name: 'Invoiced by company headline' });
  await expect(narrow.getByText('— No rows for this date range.')).toBeVisible();
  await expect(narrow.getByText(/The published data covers 2026-03-01 to 2026-03-31/)).toBeVisible();
  await expect(narrow.getByText(/No matching rows/)).toHaveCount(0);
  await expect(narrow.getByText('— Not published yet.')).toHaveCount(0);

  // Not published on Invoiced: honest dash with reason, never zero; other panels stay independent.
  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({ json: fiscalPeriods }));
  await page.unroute('**/odata/v4/invoiced/summary**');
  await page.route('**/odata/v4/invoiced/summary**', async (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Invoiced has not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublished = page.getByRole('region', { name: 'Invoiced by company headline' });
  await expect(unpublished.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublished.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(unpublished.getByText('0.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Fiscal Trend headline' }).getByText('1000.00')).toBeVisible();
  const allocation = page.getByRole('region', { name: 'Company comparison' }).getByRole('group', { name: 'Allocation: Upcoming' });
  await expect(allocation.getByText('Upcoming', { exact: true })).toBeVisible();

  // Not published on Fiscal Trend similarly stays within its own panel.
  await page.unroute('**/odata/v4/fiscal-periods/Periods**');
  await page.route('**/odata/v4/fiscal-periods/Periods**', async (route) => route.fulfill({
    status: 424,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Fiscal periods have not been published for this selection' } }),
  }));
  await page.reload();
  await chooseScope(page);
  const unpublishedFiscal = page.getByRole('region', { name: 'Fiscal Trend headline' });
  await expect(unpublishedFiscal.getByText('— Not published yet.')).toBeVisible();
  await expect(unpublishedFiscal.getByText(/Open the report, or try another scope/)).toBeVisible();
  await expect(unpublishedFiscal.getByText('0.00')).toHaveCount(0);
});
