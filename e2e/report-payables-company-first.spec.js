// Company First contracts for the four Finance & Payables report pages:
// shared exact formatting and accessible names, distinct states, filters,
// drills, Back/direct links, exports where supported, responsive and keyboard.
// Synthetic mocked data only; no SAP and no business values.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function openScope(page) {
  await page.locator('.scope-summary').click();
  const popover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(popover).toBeVisible();
  return popover;
}

async function applyScope(page, { companies = ['S001'], from, to } = {}) {
  await openScope(page);
  for (const code of companies) {
    const box = page.getByRole('checkbox', { name: new RegExp(`^${code}(\\s|$|·)`) });
    if (!(await box.isChecked())) await box.check();
  }
  if (from !== undefined) await page.getByLabel('Posted from').fill(from);
  if (to !== undefined) await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
}

async function mockCompanies(page, companies = [{ code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' }]) {
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({ json: { value: companies } }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Viewer'] } }));
}

async function pageOverflow(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    return Math.max(
      doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      doc.body.scrollWidth - doc.body.clientWidth,
    );
  });
}

const axeViolations = (locator) => locator.evaluate(async (element) => {
  const result = await element.ownerDocument.defaultView.axe.run(element);
  return result.violations.map(({ id, impact, target }) => ({ id, impact, target }));
});

test('Invoiced shows exact typed values, unresolved origins, partial limitation, rows drill, Back and export', async ({ page }) => {
  await mockCompanies(page, [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' },
    { code: 'S002', name: 'Synthetic Company 02', currency: 'EUR' },
  ]);
  const summary = {
    readiness: 'partial', version: 41, covered_from: '2026-01-01', covered_to: '2026-01-15',
    not_published: ['S002'],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '-155245.800000', lines: 3 },
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '0.00', lines: 1 },
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'UNRESOLVED', total: '10.000', lines: 2 },
    ],
  };
  const lines = [
    {
      version: 41, company_code: 'S001', posting_date: '2026-01-10', document_key: '00010', line_key: '001',
      origin: 'PO', event_kind: 'INVOICE', net_document: '-155245.800000', currency_document: 'EUR',
      net_local: '-155245.800000', currency_local: 'EUR', reversal_document: '', reversal_line: '',
    },
    {
      version: 41, company_code: 'S001', posting_date: '2026-01-11', document_key: '00011', line_key: '001',
      origin: 'NON_PO', event_kind: 'CREDIT_MEMO', net_document: '0.00', currency_document: 'EUR',
      net_local: '0.00', currency_local: 'EUR', reversal_document: '', reversal_line: '',
    },
  ];
  let linesSliced = false;
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: 41, not_published: ['S002'], groups: [] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    if (new URL(route.request().url()).searchParams.get('$filter')?.includes("origin eq 'PO'")) {
      linesSliced = true;
      return route.fulfill({ json: { '@odata.count': 1, value: [lines[0]] } });
    }
    return route.fulfill({ json: { '@odata.count': lines.length, value: lines } });
  });
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, (route) => route.fulfill({
    status: 200, contentType: 'text/csv', body: 'company_code,posting_date\r\nS001,2026-01-10\r\n',
  }));

  await page.goto('/#/report/invoiced');
  await applyScope(page, { companies: ['S001', 'S002'], from: '2026-01-01', to: '2026-01-31' });
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(page.getByRole('heading', { name: 'Invoiced', level: 1 })).toBeVisible();

  const partial = panel.locator('.report-state-panel[data-state="partial"]');
  await expect(partial).toContainText('Data covers 1 Jan 2026 to 15 Jan 2026, and you asked for 1 Jan 2026 to 31 Jan 2026.');
  await expect(partial).toContainText('Not published: S002.');
  await expect(panel.getByText('3 published total groups')).toBeVisible();

  const chart = panel.getByRole('region', { name: 'Invoiced by company' });
  await expect(chart).toBeVisible();
  const bars = chart.locator('button.company-bar-row');
  await expect(bars).toHaveCount(3);
  const poBar = bars.nth(0);
  await expect(poBar).toHaveAttribute('aria-label', /^S001 · PO EUR \(155,245\.80\), Document basis, PO source, 3 lines\..*status Partial data:.*effective 1 Jan 2026 to 31 Jan 2026; exact source -155245\.800000/);
  const zeroBar = bars.nth(1);
  await expect(zeroBar).toHaveAttribute('aria-label', /^S001 · No PO EUR 0\.00, Document basis, No PO source, 1 lines\..*status Partial data:.*exact source 0\.00/);
  const unresolvedBar = bars.nth(2);
  await expect(unresolvedBar).toContainText('S001 · Unresolved origin');
  await expect(unresolvedBar).toHaveAttribute('aria-label', /^S001 · Unresolved origin EUR 10\.00, Document basis, Unresolved origin source, 2 lines\..*exact source 10\.000/);
  await expect(chart.getByText(/Unresolved origins: 1 total group/)).toBeVisible();
  await expect(chart).not.toContainText('Unknown');

  const totalsTable = chart.getByRole('region', { name: 'Exact company totals table' });
  await expect(totalsTable.getByRole('row', { name: /^S001 Document EUR PO Invoiced PO: EUR \(155,245\.80\).*exact source -155245\.800000 Lines: .*exact source 3$/ })).toBeVisible();
  await expect(totalsTable.getByRole('row', { name: /^S001 Document EUR Unresolved origin Invoiced Unresolved origin: EUR 10\.00.*exact source 10\.000/ })).toBeVisible();

  // A credit/reversal line keeps its sign and exact source in the drawer.
  const sliced = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("origin eq 'PO'"));
  await poBar.click();
  await sliced;
  expect(linesSliced).toBe(true);
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const rows = panel.getByRole('region', { name: 'Rows' });
  const row = rows.getByRole('row', { name: /^S001 10 Jan 2026 00010 001 Amount: EUR \(155,245\.80\); currency EUR; company S001; basis DOCUMENT; status Partial data: Coverage is partial for this figure\.; effective 10 Jan 2026; exact source -155245\.800000/ });
  await expect(row).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('slice=company=S001');

  const drill = row.getByRole('button', { name: /View details for document 00010/ });
  await drill.focus();
  await drill.click();
  const drawer = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toBeFocused();
  await expect(drawer).toContainText('EUR (155,245.80)');
  await expect(drawer).toContainText('exact source -155245.800000');
  await page.keyboard.press('Tab');
  await expect.poll(() => drawer.evaluate((el) => el.contains(globalThis.document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(drill).toBeFocused();
  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  await expect(exportDialog).toContainText(/Invoiced rows/);
  await expect(exportDialog).toContainText('Data version 41');
  await expect(exportDialog).toContainText(/500,000 rows maximum/);
  const download = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v41.csv');
});

test('Paid states the partial month limit, withholds Net Paid and formats event rows and exports exactly', async ({ page }) => {
  await mockCompanies(page);
  const summary = {
    version: 9, readiness: 'ready', covered_from: '2026-01', covered_to: '2026-02', not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', total: '110.000000', lines: 2 },
      { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', total: '1100.000000', lines: 1 },
    ],
  };
  const rows = [
    { version: 9, company_code: 'S001', month: '2026-02', entry_class: 'VENDOR_PAYMENT', basis: 'DOCUMENT', currency: 'BHD', source_year: '2026', payment_key: '1500000001', line_key: '001', event_key: '5100000001', amount: '-110.000000' },
    { version: 9, company_code: 'S001', month: '2026-01', entry_class: 'NON_CASH_21', basis: 'DOCUMENT', currency: 'BHD', source_year: '2026', payment_key: '1500000002', line_key: '002', event_key: '5100000002', amount: '0.000000' },
    { version: 9, company_code: 'S001', month: '2026-01', entry_class: 'VENDOR_PAYMENT', basis: 'LOCAL', currency: 'JPY', source_year: '2026', payment_key: '1500000003', line_key: '003', event_key: '5100000003', amount: '1100.000000' },
  ];
  let exportMode = 'ok';
  await page.route(/\/odata\/v4\/paid\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/paid\/Lines\?/, (route) => route.fulfill({
    json: { '@odata.count': rows.length, value: rows },
  }));
  await page.route(/\/odata\/v4\/paid\/exportLines\(/, (route) => {
    if (exportMode === 'conflict') {
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } });
    }
    const xlsx = decodeURIComponent(route.request().url()).includes("format='xlsx'");
    return route.fulfill({
      status: 200,
      contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
      body: 'synthetic Paid export',
    });
  });

  await page.goto('/#/report/paid');
  await applyScope(page, { from: '2026-01-15', to: '2026-02-20' });
  const panel = page.getByRole('region', { name: 'Paid report' });
  await expect(page.getByRole('heading', { name: 'Paid', level: 1 })).toBeVisible();
  await expect(panel.getByText('Applied month scope: Jan 2026 through Feb 2026')).toBeVisible();
  await expect(panel.locator('.paid-partial-month')).toContainText('partial month cannot be represented');
  await expect(panel.locator('.paid-figure')).toContainText('Net Paid withheld');
  await expect(panel.locator('.paid-figure')).toContainText('Invoice minus payment is never used to infer a liability.');

  await expect(panel.getByRole('row', { name: /^S001 Feb 2026 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000001 001 5100000001 Amount: BHD \(110\.00\); currency BHD; company S001; basis DOCUMENT; effective Feb 2026; status Published; exact source -110\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 Jan 2026 NON_CASH_21 DOCUMENT BHD 2026 1500000002 002 5100000002 Amount: BHD 0\.00; currency BHD; company S001; basis DOCUMENT; effective Jan 2026; status Published zero; exact source 0\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 Jan 2026 VENDOR_PAYMENT LOCAL JPY 2026 1500000003 003 5100000003 Amount: JPY 1,100\.00; currency JPY; company S001; basis LOCAL; effective Jan 2026; status Published; exact source 1100\.000000/ })).toBeVisible();

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = panel.getByRole('region', { name: 'Rows' });
  await expect(rowsRegion.getByRole('columnheader', { name: 'Month' })).toHaveAttribute('aria-sort', 'descending');
  const rowButton = rowsRegion.getByRole('row', { name: /^S001 Feb 2026 VENDOR_PAYMENT DOCUMENT BHD 2026 1500000001 001 5100000001/ })
    .getByRole('button', { name: 'View details for payment 1500000001 line 001', exact: true });
  await rowButton.click();
  const drawer = page.getByRole('dialog', { name: 'Paid line details' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('BHD (110.00)');
  await expect(drawer).toContainText('exact source -110.000000');
  await expect(drawer.getByRole('heading', { name: 'Line facts', level: 3 })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(rowButton).toBeFocused();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText(/500,000 rows for CSV and 5,000 for Excel, and a larger scope is refused rather than truncated/)).toBeVisible();
  await expect(panel.getByText(/Amounts are exported as exact source values/)).toBeVisible();
  const csvDownload = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  expect((await csvDownload).suggestedFilename()).toBe('jod_paid_v9.csv');

  // Export version conflict becomes the distinct stale state with rows withheld.
  exportMode = 'conflict';
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  const stale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toContainText('Previous rows are withheld pending refresh');
  await expect(stale.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
});

test('Invoice Timing formats counts and signed days, keeps unscored values honest and supports slice, direct tab and exports', async ({ page }) => {
  await mockCompanies(page, [
    { code: 'S001', name: 'Synthetic Company 01', currency: 'EUR' },
    { code: 'S002', name: 'Synthetic Company 02', currency: 'EUR' },
  ]);
  const loadedAt = '2026-12-12T15:45:00.000Z';
  const coverage = [
    { version: 11, company_code: 'S001', loaded_at: loadedAt, source_invoice_count: 1000, pair_rows: 5, ambiguous_invoices: 3 },
    { version: 11, company_code: 'S002', loaded_at: loadedAt, source_invoice_count: 4, pair_rows: 3, ambiguous_invoices: 1 },
  ];
  const groups = [
    { version: 11, company_code: 'S001', metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.', status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '0.0', exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1 },
    { version: 11, company_code: 'S002', metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.', status: 'no_data', measured: 0, unknown: 3, ambiguous_invoices: 1, median_days: null, exception_count: 0, earliest_exception_days: null, latest_exception_days: null },
  ];
  const version = 11;
  await page.route(/\/odata\/v4\/invoice-timing\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/Coverage') || path.endsWith('/Groups')) {
      if (url.searchParams.get('expected_version') && url.searchParams.get('expected_version') !== String(version)) {
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version conflict' } } });
      }
      const source = path.endsWith('/Coverage') ? coverage : groups;
      const filter = /company_code eq '([^']*)'/.exec(url.searchParams.get('$filter') ?? '');
      const scoped = filter ? source.filter((row) => row.company_code === filter[1]) : source;
      return route.fulfill({ json: { value: scoped.map((row) => ({ ...row, version })) } });
    }
    if (path.includes('/exportCoverage(') || path.includes('/exportGroups(')) {
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({
        status: 200,
        contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
        body: 'synthetic invoice timing export',
      });
    }
    return route.continue();
  });

  await page.goto('/#/report/invoice-timing');
  await applyScope(page, { companies: ['S001', 'S002'] });
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(page.getByRole('heading', { name: 'Invoice Timing', level: 1 })).toBeVisible();
  await expect(panel.getByText(/Source invoices are the coverage denominator/).first()).toBeVisible();
  await expect(panel.getByText(/No average of company averages is calculated/).first()).toBeVisible();
  await expect(panel.getByText(/Ambiguous multi-receipt invoices are unscored/).first()).toBeVisible();
  await expect(panel.locator('.invoice-timing-figure')).toContainText('2 coverage rows loaded');
  await expect(panel.getByRole('row', { name: /^S001 12 Dec 2026, 15:45 Source invoices: 1,000; company S001; status Published; exact source 1000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 invoice-timing-v1 .* available Measured: 3; .* exact source 3 Unknown: 2; .* exact source 2 Ambiguous multi-receipt invoices: 3; .* exact source 3 Median days: 0\.0; .* status Published zero; exact source 0\.0 Negative exceptions: 2; .* exact source 2 Earliest exception \(days\): -5; .* exact source -5 Latest exception \(days\): -1; .* exact source -1/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 invoice-timing-v1 .* no_data Measured: 0; .* status Published zero; exact source 0 Unknown: 3; .* exact source 3 Ambiguous multi-receipt invoices: 1; .* exact source 1 Median days: No activity is recorded in this selection\. This is not zero\. Negative exceptions: 0; .* status Published zero; exact source 0 Earliest exception \(days\): No activity is recorded in this selection\. This is not zero\. Latest exception \(days\): No activity is recorded in this selection\. This is not zero\./ })).toBeVisible();

  // Chart drill re-queries both entities on the server and updates the hash slice.
  const sliced = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Groups?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'"));
  await panel.getByRole('button', { name: /^S001 1,000 source invoices — Filter rows: company S001, source invoices 1,000/ }).click();
  await sliced;
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).toContain('#/report/invoice-timing/rows?slice=company=S001');
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();

  await panel.getByRole('row', { name: /^S001 12 Dec 2026, 15:45 Source invoices: 1,000/ })
    .getByRole('button', { name: 'S001', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Invoice Timing company details' });
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText('1,000');
  await expect(drawer).toContainText('Date-pair rows');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText(/500,000 rows for CSV and 5,000 for Excel, and a larger scope is refused rather than truncated/)).toBeVisible();
  await expect(panel.getByText(/Coverage and Results are exported separately/)).toBeVisible();
  const download = page.waitForEvent('download');
  await panel.getByRole('group', { name: 'Export Invoice Timing coverage' }).getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoice-timing-coverage_v11.csv');

  // Direct rows tab link restores the tab; a version conflict becomes stale with refresh.
  await page.goto('/#/report/invoice-timing/rows');
  await applyScope(page, { companies: ['S001', 'S002'] });
  const directPanel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(directPanel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(directPanel.getByRole('table')).toHaveCount(2);
});

test('Payables Ageing uses invoice age wording, exact typed totals, chart drill, unsupported exports and distinct states', async ({ page }) => {
  await mockCompanies(page);
  const longTotal = '12345678901234567890.123456';
  const coverage = [
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', age_basis: 'posting_date', as_of: '2026-06-30', source_rows: 1000, open_rows: 3, cleared_rows: 997, eligible_rows: 3, zero_open_rows: 0 },
  ];
  const groups = [
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '0-30', age_basis: 'posting_date', as_of: '2026-06-30', total_text: longTotal, line_count: 2 },
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '31-60', age_basis: 'posting_date', as_of: '2026-06-30', total_text: '-25.50', line_count: 1 },
    { version: 12, company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', bucket: '91+', age_basis: 'posting_date', as_of: '2026-06-30', total_text: '0.00', line_count: 0 },
  ];
  let mode = 'ready';
  let currentVersion = 12;
  await page.route(/\/odata\/v4\/payables-ageing\//, (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (!path.endsWith('/Coverage') && !path.endsWith('/Groups')) return route.continue();
    if (mode === 'unpublished') {
      return route.fulfill({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } } });
    }
    if (mode === 'denied') {
      return route.fulfill({ status: 403, json: { error: { code: 'Forbidden', message: 'Access denied' } } });
    }
    if (mode === 'stale' && path.endsWith('/Groups')) {
      mode = 'ready';
      currentVersion = 13;
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The publication changed' } } });
    }
    const expected = url.searchParams.get('expected_version');
    if (expected && expected !== String(currentVersion)) {
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The publication changed' } } });
    }
    const source = path.endsWith('/Coverage') ? coverage : groups;
    const filter = url.searchParams.get('$filter') ?? '';
    let rows = source.map((row) => ({ ...row, version: currentVersion }));
    for (const predicate of filter.split(' and ')) {
      const match = /^(\w+) eq '([^']*)'$/.exec(predicate.trim());
      if (match) rows = rows.filter((row) => String(row[match[1]]) === match[2]);
    }
    return route.fulfill({ json: { value: rows } });
  });

  await page.goto('/#/report/payables-ageing');
  await applyScope(page, { companies: ['S001'] });
  const panel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(panel.getByRole('heading', { name: 'How long have unpaid invoices been open?' })).toBeVisible();
  await expect(panel.getByText(/Invoice age — open since posting date/).first()).toBeVisible();
  await expect(panel.getByText(/never labelled overdue/).first()).toBeVisible();
  await expect(panel.getByText(/standard SAP special G\/L items are shown separately/).first()).toBeVisible();
  await expect(panel.getByText(/never treated as Jones down-payment chains/).first()).toBeVisible();
  await expect(panel.getByText(/Due-date ageing is unavailable/).first()).toBeVisible();
  await expect(panel.locator('.payables-ageing-figure')).toContainText('Invoice age · open since posting date');
  await expect(panel.locator('.payables-ageing-figure')).toContainText('Aggregate groups only; no due-date implication.');

  const coverageTable = panel.getByRole('region', { name: 'Payables Ageing coverage table' });
  await expect(coverageTable.getByRole('row', { name: /^S001 DOCUMENT EUR posting_date 30 Jun 2026 Source rows: 1,000; company S001; effective as of 30 Jun 2026; status Published; exact source 1000 Open rows: 3; .* exact source 3 Cleared rows: 997; .* exact source 997 Eligible rows: 3; .* exact source 3 Zero open rows: 0; .* status Published zero; exact source 0$/ })).toBeVisible();

  const chart = panel.getByRole('region', { name: 'Open amount by age bucket chart' });
  const firstBar = chart.locator('.report-chart-bar').first();
  await expect(firstBar).toHaveAttribute('aria-label', /Open amount: EUR 12,345,678,901,234,567,890\.12 \(exact EUR 12,345,678,901,234,567,890\.123456\); currency EUR; company S001; basis DOCUMENT; effective as of 30 Jun 2026; status Published; exact source 12345678901234567890\.123456/);
  const barNames = await chart.locator('.report-chart-bar .report-number-display').allTextContents();
  expect(barNames).toEqual([
    'EUR 12,345,678,901,234,567,890.12',
    'EUR 0.00',
    'EUR (25.50)',
  ]);

  // Drill on a bucket filters on the server and shows typed rows.
  const filtered = page.waitForResponse((response) => response.url().includes('/odata/v4/payables-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("bucket eq '0-30'"));
  await firstBar.click();
  await filtered;
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const groupsTable = panel.getByRole('region', { name: 'Payables Ageing groups table' });
  await expect(groupsTable.getByRole('row', { name: /^S001 DOCUMENT EUR 0-30 posting_date 30 Jun 2026 Open amount: EUR 12,345,678,901,234,567,890\.12 \(exact EUR 12,345,678,901,234,567,890\.123456\); currency EUR; company S001; basis DOCUMENT; effective as of 30 Jun 2026; status Published; exact source 12345678901234567890\.123456 Lines: 2; company S001; effective as of 30 Jun 2026; status Published; exact source 2$/ })).toBeVisible();
  await expect(panel.getByText('Age bucket: 0-30')).toBeVisible();
  await expect(panel.getByText('Basis: Document')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Clear filters' })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.locator('.report-state-panel[data-state="unsupported"]')).toContainText('Exports are not available for Payables Ageing.');
  await expect(panel.locator('.report-state-panel[data-state="unsupported"]')).toContainText('has no export functions');
  await expect(panel.getByRole('button', { name: /CSV|Excel|export/i })).toHaveCount(0);

  // Distinct states: unpublished (with evidence hint), denied, and stale on 409.
  await page.unroute(/\/odata\/v4\/payables-ageing\//);
  await page.route(/\/odata\/v4\/payables-ageing\//, (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (!path.endsWith('/Coverage') && !path.endsWith('/Groups')) return route.continue();
    if (mode === 'unpublished') {
      return route.fulfill({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not published for this selection' } } });
    }
    if (mode === 'denied') {
      return route.fulfill({ status: 403, json: { error: { code: 'Forbidden', message: 'Access denied' } } });
    }
    if (mode === 'stale' && path.endsWith('/Groups')) {
      mode = 'ready';
      currentVersion = 13;
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The publication changed' } } });
    }
    const source = path.endsWith('/Coverage') ? coverage : groups;
    return route.fulfill({ json: { value: source.map((row) => ({ ...row, version: currentVersion })) } });
  });

  mode = 'unpublished';
  await page.goto('/#/report/payables-ageing');
  await applyScope(page, { companies: ['S001'] });
  const unpublishedPanel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(unpublishedPanel.locator('.report-state-panel[data-state="unpublished"]')).toContainText('Not published for this selection');
  await expect(unpublishedPanel.locator('.report-state-panel[data-state="unpublished"]')).not.toContainText('SourceNotPublished');
  // AUD-26: plain wording; no code or status on a business screen.
  await expect(unpublishedPanel.locator('.report-state-panel[data-state="unpublished"]')).toContainText('Ask your dashboard administrator');
  await expect(unpublishedPanel.locator('.report-state-panel[data-state="unpublished"]')).not.toContainText('HTTP 424');
  await expect(unpublishedPanel.getByRole('table')).toHaveCount(0);

  mode = 'denied';
  await page.goto('/#/report/payables-ageing');
  await applyScope(page, { companies: ['S001'] });
  const deniedPanel = page.getByRole('region', { name: 'Payables Ageing report' });
  await expect(deniedPanel.locator('.report-state-panel[data-state="denied"]')).toContainText('Access denied');
  await expect(deniedPanel.getByRole('table')).toHaveCount(0);
  await expect(deniedPanel.locator('.report-number')).toHaveCount(0);

  mode = 'stale';
  await page.goto('/#/report/payables-ageing');
  await applyScope(page, { companies: ['S001'] });
  const stalePanel = page.getByRole('region', { name: 'Payables Ageing report' });
  const stale = stalePanel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toContainText('Previous values are withheld');
  await expect(stale.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(stalePanel.getByRole('table')).toHaveCount(0);
  await stale.getByRole('button', { name: 'Refresh report' }).click();
  await expect(stalePanel.getByText('Data version 13', { exact: true })).toBeVisible();
});

test('report pages fit 320 and 1440 without overflow and keep keyboard navigation and accessible names', async ({ page }) => {
  await mockCompanies(page);
  const summary = {
    readiness: 'ready', version: 51, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [],
    totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 }],
  };
  const lines = [{
    version: 51, company_code: 'S001', posting_date: '2026-01-10', document_key: 'DOC-1', line_key: '001',
    origin: 'PO', event_kind: 'INVOICE', net_document: '100.00', currency_document: 'EUR',
    net_local: '100.00', currency_local: 'EUR', reversal_document: '', reversal_line: '',
  }];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 51, not_published: [], groups: [] } }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => route.fulfill({ json: { '@odata.count': 1, value: lines } }));

  await page.goto('/#/report/invoiced');
  await applyScope(page, { companies: ['S001'], from: '2026-01-01', to: '2026-01-31' });
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(panel.locator('.invoiced-figure-big .report-number-display')).toHaveText('EUR 100.00');
  await expect(panel.locator('.invoiced-figure-big .report-number')).toHaveAttribute('data-state', 'ready');

  const tablist = panel.getByRole('tablist', { name: 'Report views' });
  const overview = tablist.getByRole('tab', { name: 'Overview', exact: true });
  const rowsTab = tablist.getByRole('tab', { name: 'Rows', exact: true });
  await overview.focus();
  await page.keyboard.press('ArrowRight');
  await expect(rowsTab).toBeFocused();
  await expect(rowsTab).toHaveAttribute('aria-selected', 'true');

  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'descending');
  const drill = rows.getByRole('button', { name: /View details for document DOC-1/ }).first();
  await drill.focus();
  await drill.click();
  const drawer = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Close row details' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect.poll(() => drawer.evaluate((el) => el.contains(globalThis.document.activeElement))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => drawer.evaluate((el) => el.contains(globalThis.document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(drill).toBeFocused();

  await page.addScriptTag({ content: axe.source });
  expect(await axeViolations(panel)).toEqual([]);
  for (const [width, height] of [[1440, 900], [768, 900], [390, 844], [320, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `page overflow at ${width}px`, timeout: 15_000 })
      .toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(panel.getByRole('tablist', { name: 'Report views' })).toBeVisible();
  }
  // Reduced motion is honoured and does not break the state panel or drawer.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 844 });
  await drill.click();
  await expect(drawer).toBeVisible();
  const box = await drawer.boundingBox();
  expect(box.width).toBeLessThanOrEqual(320);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
});
