// Phase 1 item 4 regression: IE01 FY2025 supplierSpend exceeds the server's
// 100,000-row cap (HTTP 422 TooManyRows) while the Invoiced summary and rows
// succeed. The panel must keep the rest of the report intact, explain the
// limit, offer explicit panel-only date narrowing with restore, respect the
// global posting-date range, cancel stale reads and never fabricate values.
// Synthetic mocked responses only; no SAP data or historical counts.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 7;
const summaryBody = {
  readiness: 'ready', version: VERSION, covered_from: '2025-01-01', covered_to: '2025-12-31',
  not_published: [],
  totals: [
    { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 },
    { company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '50.00', lines: 1 },
  ],
};

const lines = [
  {
    company_code: 'IE01', posting_date: '2025-01-15', document_key: 'IE01-FY25-A', line_key: '1',
    origin: 'PO', net_document: '100.00', currency_document: 'EUR', net_local: '100.00', currency_local: 'EUR',
  },
  {
    company_code: 'IE01', posting_date: '2025-12-15', document_key: 'IE01-DEC-B', line_key: '1',
    origin: 'NON_PO', net_document: '50.00', currency_document: 'EUR', net_local: '50.00', currency_local: 'EUR',
  },
];

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function supplierRowName(label, amount, from, to) {
  const display = `EUR ${amount}`;
  return new RegExp(
    `^${escapeRegExp(label)} ${escapeRegExp(label)}: ${escapeRegExp(display)}; currency EUR; company IE01; `
    + `basis DOCUMENT; effective ${escapeRegExp(from)} to ${escapeRegExp(to)}; status Published; exact source ${escapeRegExp(amount)}$`,
  );
}

function supplierGroup(amount) {
  return {
    version: VERSION,
    not_published: [],
    groups: [{
      company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', invoiced: amount,
      buckets: [
        { bucket: 'CREDITOR', amount },
        { bucket: 'SUBCONTRACTOR', amount: '0.00' },
        { bucket: 'INTERNAL_EMPLOYEE', amount: '0.00' },
        { bucket: 'INTERCOMPANY', amount: '0.00' },
        { bucket: 'PROVISIONAL_OTHER', amount: '0.00' },
        { bucket: 'UNCLASSIFIED', amount: '0.00' },
      ],
    }],
  };
}

function callArgs(rawUrl) {
  const decoded = decodeURIComponent(rawUrl);
  const open = decoded.indexOf('(', decoded.indexOf('/odata/v4/'));
  const close = decoded.indexOf(')', open);
  const args = {};
  if (open === -1 || close === -1) return args;
  for (const match of decoded.slice(open + 1, close).matchAll(/(\w+)=('(?:[^']|'')*'|[^,]*)/g)) {
    let value = match[2].trim();
    if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    args[match[1]] = value;
  }
  return args;
}

function defaultSupplierResult(args) {
  if (!args.date_from && !args.date_to) {
    return { status: 422, json: { error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } } };
  }
  if (args.date_from === '2025-01-01' && args.date_to === '2025-12-31') {
    return { status: 422, json: { error: { code: 'TooManyRows', message: 'Narrow the filter: more than 100,000 Invoiced rows' } } };
  }
  if (args.date_from === '2025-12-01' && args.date_to === '2025-12-31') return { json: supplierGroup('40.00') };
  if (args.date_from === '2025-11-01' && args.date_to === '2025-11-30') return { json: supplierGroup('77.00') };
  if (args.date_from === '2025-10-01' && args.date_to === '2025-12-31') return { json: supplierGroup('88.00') };
  if (args.date_from === '2025-06-01' && args.date_to === '2025-12-31') return { json: supplierGroup('66.00') };
  return { json: supplierGroup('20.00') };
}

async function fulfillJson(route, result) {
  if (!result) return;
  try {
    if (result.status) {
      await route.fulfill({ status: result.status, contentType: 'application/json', body: JSON.stringify(result.json) });
    } else {
      await route.fulfill({ json: result.json });
    }
  } catch {
    // The browser aborted this stale read after a newer range/scope change.
  }
}

async function mockInvoiced(page, options = {}) {
  const requests = { summary: [], lines: [], supplier: [], exports: [], failedSupplier: [] };
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: [{ code: 'IE01', name: 'Synthetic Euro Company One', currency: 'EUR', local_currency: 'EUR' }] },
  }));
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: ['DASH_Viewer'] },
  }));
  page.on('requestfailed', (request) => {
    if (request.url().includes('/odata/v4/invoiced/supplierSpend(')) requests.failedSupplier.push(request.url());
  });
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    const url = route.request().url();
    requests.summary.push(url);
    const result = options.onSummary ? await options.onSummary(route, url, requests) : { json: summaryBody };
    await fulfillJson(route, result);
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    const url = route.request().url();
    requests.lines.push(url);
    const result = options.onLines ? await options.onLines(route, url, requests) : { json: { '@odata.count': lines.length, value: lines } };
    await fulfillJson(route, result);
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    const url = route.request().url();
    requests.supplier.push(url);
    const args = callArgs(url);
    const result = options.onSupplier
      ? await options.onSupplier(route, url, args, requests)
      : defaultSupplierResult(args);
    await fulfillJson(route, result);
  });
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    requests.exports.push(route.request().url());
    await fulfillJson(route, { json: { error: { code: 'UnexpectedExport', message: 'Export was not expected in this test' } } });
  });
  return requests;
}

async function chooseScopeAndShow(page, { companies = ['IE01'], from, to } = {}) {
  await page.locator('.scope-summary').click();
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(dialog).toBeVisible();
  for (const code of companies) {
    const box = dialog.getByRole('checkbox', { name: new RegExp(code) });
    if (!(await box.isChecked())) await box.check();
  }
  if (from !== undefined) await page.getByLabel('Posted from').fill(from);
  if (to !== undefined) await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(dialog).toHaveCount(0);
}

async function openInvoiced(page, dates = { from: '2025-01-01', to: '2025-12-31' }) {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await chooseScopeAndShow(page, dates);
}

async function axeViolations(locator) {
  return locator.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

test('IE01 FY2025 keeps Invoiced totals and rows when supplierSpend exceeds the row limit; December narrowing succeeds and restore returns to the honest limitation', async ({ page }) => {
  const requests = await mockInvoiced(page);
  await openInvoiced(page);
  const panel = page.getByRole('region', { name: 'Supplier classes' });
  const scope = page.getByRole('region', { name: 'Applied scope' });
  const rows = page.getByRole('region', { name: 'Rows' });

  // Summary totals, applied scope, rows and navigation stay usable.
  await expect(scope).toContainText('Applied company scope: IE01');
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(page.getByRole('heading', { name: 'Invoiced', level: 1 })).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'IE01-FY25-A', exact: true })).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'IE01-DEC-B', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();

  // Only supplier classes show the limitation, in plain approved wording.
  const alert = panel.locator('.report-state-panel[data-state="truncated"]');
  await expect(alert).toContainText("The supplier-class breakdown exceeds the server's 100,000-row limit for these dates.");
  await expect(alert).toContainText('Invoiced totals and rows are unchanged.');
  await expect(alert).toContainText('Narrow the supplier-class dates to load this breakdown.');
  await expect(panel.getByText(/Narrow the filter: more than/)).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('status').filter({ hasText: 'No supplier class amounts' })).toHaveCount(0);

  expect(requests.summary).toHaveLength(1);
  expect(requests.summary[0]).toContain("companies='IE01'");
  expect(requests.summary[0]).toContain('date_from=2025-01-01');
  expect(requests.summary[0]).toContain('date_to=2025-12-31');
  expect(requests.lines).toHaveLength(1);
  expect(new URL(requests.lines[0]).searchParams.get('$filter'))
    .toBe('posting_date ge 2025-01-01 and posting_date le 2025-12-31');
  expect(requests.supplier).toHaveLength(1);
  expect(callArgs(requests.supplier[0])).toEqual({
    companies: 'IE01', date_from: '2025-01-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
  expect(requests.exports).toHaveLength(0);

  await page.addScriptTag({ content: axe.source });
  expect(await axeViolations(panel)).toEqual([]);

  // Accessible narrowing form: opens with focus in the first date field.
  await panel.getByRole('button', { name: 'Narrow supplier-class dates' }).click();
  const form = panel.getByRole('form', { name: 'Narrow supplier-class dates' });
  await expect(form).toBeVisible();
  await expect(panel.getByLabel('Supplier-class dates from')).toBeFocused();
  await expect(panel.getByLabel('Supplier-class dates from')).toHaveAttribute('min', '2025-01-01');
  await expect(panel.getByLabel('Supplier-class dates from')).toHaveAttribute('max', '2025-12-31');

  // Dates outside the global range are rejected without a request or scope change.
  await panel.getByLabel('Supplier-class dates from').fill('2024-01-01');
  await panel.getByLabel('Supplier-class dates to').fill('2024-12-31');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('outside the selected posting-date range 1 Jan 2025 to 31 Dec 2025');
  await expect(form.getByRole('alert')).toContainText('The dashboard date scope is not widened.');
  expect(requests.supplier).toHaveLength(1);
  await expect(scope).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  expect(await axeViolations(panel)).toEqual([]);

  // A local range reaching past the global range is clamped, never widened.
  await panel.getByLabel('Supplier-class dates from').fill('2025-06-01');
  await panel.getByLabel('Supplier-class dates to').fill('2026-01-31');
  const clampedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-06-01'));
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await clampedResponse;
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '66.00', '1 Jun 2025', '31 Dec 2025') })).toBeVisible();
  await expect(panel.getByText(/Supplier classes show 1 Jun 2025 to 31 Dec 2025 \(panel only\)/)).toBeVisible();
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-06-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
  await expect(scope).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
  expect(requests.summary).toHaveLength(1);
  expect(requests.lines).toHaveLength(1);

  // Narrow to December 2025 through the panel controls.
  await panel.getByRole('button', { name: 'Change supplier-class dates' }).click();
  await expect(panel.getByLabel('Supplier-class dates from')).toBeFocused();
  await panel.getByLabel('Supplier-class dates from').fill('2025-12-01');
  await panel.getByLabel('Supplier-class dates to').fill('2025-12-31');
  const decemberResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-12-01'));
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await decemberResponse;
  await expect(panel.getByRole('heading', { name: /IE01.*Document.*EUR/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '40.00', '1 Dec 2025', '31 Dec 2025') })).toBeVisible();
  await expect(panel.getByText(/Supplier classes show 1 Dec 2025 to 31 Dec 2025 \(panel only\)/)).toBeVisible();
  await expect(panel.getByText(/Invoiced totals, rows, exports and the dashboard scope still cover the full selected range/)).toBeVisible();
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-12-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });

  // Global scope, summary and rows are unchanged, and there are no extra reads.
  await expect(scope).toContainText('Applied company scope: IE01');
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(rows.getByRole('cell', { name: 'IE01-FY25-A', exact: true })).toBeVisible();
  await expect(rows.getByRole('cell', { name: 'IE01-DEC-B', exact: true })).toBeVisible();
  expect(requests.summary).toHaveLength(1);
  expect(requests.lines).toHaveLength(1);
  await expect(page.getByRole('button', { name: 'Narrow supplier-class dates' })).toHaveCount(0);

  // Keyboard: Escape closes the edit form and returns focus to its opener.
  await panel.getByRole('button', { name: 'Change supplier-class dates' }).click();
  await expect(panel.getByLabel('Supplier-class dates from')).toBeFocused();
  await panel.getByLabel('Supplier-class dates from').press('Escape');
  await expect(panel.getByRole('form', { name: 'Narrow supplier-class dates' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Change supplier-class dates' })).toBeFocused();
  expect(await axeViolations(panel)).toEqual([]);

  // Exports still describe and request the full global scope, not the panel range.
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  await expect(exportDialog).toContainText('1 Jan 2025 to 31 Dec 2025');
  await page.keyboard.press('Escape');
  await expect(exportDialog).toHaveCount(0);
  expect(requests.exports).toHaveLength(0);

  // Returning to Overview keeps the panel-only December range, then Restore
  // returns to the full FY2025 range and the honest limitation again.
  const remountedDecember = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-12-01'));
  await page.getByRole('tab', { name: 'Overview' }).click();
  await remountedDecember;
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '40.00', '1 Dec 2025', '31 Dec 2025') })).toBeVisible();
  const restoreResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-01-01'));
  await panel.getByRole('button', { name: 'Restore full range' }).click();
  await restoreResponse;
  await expect(panel.getByRole('row', { name: /^Creditor Creditor: EUR 40\.00;/ })).toHaveCount(0);
  await expect(panel.locator('.report-state-panel[data-state="truncated"]')).toContainText("The supplier-class breakdown exceeds the server's 100,000-row limit for these dates.");
  await expect(panel.getByRole('button', { name: 'Narrow supplier-class dates' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Restore full range' })).toHaveCount(0);
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-01-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
  expect(requests.summary).toHaveLength(1);
  // Returning to Overview remounts the rows preview, but every Lines read still
  // carries the unchanged global FY2025 posting-date filter.
  for (const url of requests.lines) {
    expect(new URL(url).searchParams.get('$filter')).toBe('posting_date ge 2025-01-01 and posting_date le 2025-12-31');
  }
  expect(requests.exports).toHaveLength(0);
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Jan 2025 to 31 Dec 2025 (inclusive)');
  await expect(rows.getByRole('cell', { name: 'IE01-FY25-A', exact: true })).toBeVisible();
});

test('a stale supplier-class response is cancelled and cannot overwrite the newer panel range', async ({ page }) => {
  let releaseDecember;
  let decemberStarted = false;
  let decemberFinished;
  const decemberGate = new Promise((resolve) => { releaseDecember = resolve; });
  const decemberHandlerFinished = new Promise((resolve) => { decemberFinished = resolve; });
  const requests = await mockInvoiced(page, {
    onSupplier: async (_route, _url, args) => {
      if (args.date_from === '2025-12-01' && args.date_to === '2025-12-31') {
        decemberStarted = true;
        await decemberGate;
        try {
          return { json: supplierGroup('40.00') };
        } finally {
          decemberFinished();
        }
      }
      return defaultSupplierResult(args);
    },
  });

  await openInvoiced(page);
  const panel = page.getByRole('region', { name: 'Supplier classes' });
  await expect(panel.locator('.report-state-panel[data-state="truncated"]')).toContainText("100,000-row limit");

  await panel.getByRole('button', { name: 'Narrow supplier-class dates' }).click();
  await panel.getByLabel('Supplier-class dates from').fill('2025-12-01');
  await panel.getByLabel('Supplier-class dates to').fill('2025-12-31');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(() => decemberStarted).toBe(true);
  await expect(panel.locator('.report-state-panel[data-state="loading"]')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);

  // A newer November range supersedes and aborts the in-flight December read.
  await panel.getByRole('button', { name: 'Change supplier-class dates' }).click();
  await panel.getByLabel('Supplier-class dates from').fill('2025-11-01');
  await panel.getByLabel('Supplier-class dates to').fill('2025-11-30');
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '77.00', '1 Nov 2025', '30 Nov 2025') })).toBeVisible();
  await expect(panel.getByText(/Supplier classes show 1 Nov 2025 to 30 Nov 2025 \(panel only\)/)).toBeVisible();
  await expect.poll(() => requests.failedSupplier.some((url) => decodeURIComponent(url).includes('date_from=2025-12-01'))).toBe(true);

  releaseDecember();
  await decemberHandlerFinished;
  await expect(panel.getByRole('row', { name: /^Creditor Creditor: EUR 40\.00;/ })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '77.00', '1 Nov 2025', '30 Nov 2025') })).toBeVisible();
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-11-01', date_to: '2025-11-30', expected_version: String(VERSION),
  });
  await expect(page.getByRole('region', { name: 'Applied scope' })).toContainText('1 Jan 2025 to 31 Dec 2025 (inclusive)');
});

test('a global posting-date change resets the panel-only narrowing and uses the new global range', async ({ page }) => {
  const requests = await mockInvoiced(page);
  await openInvoiced(page);
  const panel = page.getByRole('region', { name: 'Supplier classes' });
  const scope = page.getByRole('region', { name: 'Applied scope' });
  await expect(panel.locator('.report-state-panel[data-state="truncated"]')).toContainText("100,000-row limit");

  await panel.getByRole('button', { name: 'Narrow supplier-class dates' }).click();
  await panel.getByLabel('Supplier-class dates from').fill('2025-12-01');
  await panel.getByLabel('Supplier-class dates to').fill('2025-12-31');
  const decemberResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-12-01'));
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await decemberResponse;
  await expect(panel.getByRole('row', { name: supplierRowName('Creditor', '40.00', '1 Dec 2025', '31 Dec 2025') })).toBeVisible();
  await expect(panel.getByText(/Supplier classes show 1 Dec 2025 to 31 Dec 2025 \(panel only\)/)).toBeVisible();

  // Apply a narrower global posting-date range: October to December 2025.
  const summaryResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary(')
    && decodeURIComponent(response.url()).includes('date_from=2025-10-01'));
  const supplierResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-10-01'));
  await chooseScopeAndShow(page, { from: '2025-10-01', to: '2025-12-31' });
  await summaryResponse;
  await supplierResponse;

  const reloadedPanel = page.getByRole('region', { name: 'Supplier classes' });
  await expect(reloadedPanel.getByRole('row', { name: supplierRowName('Creditor', '88.00', '1 Oct 2025', '31 Dec 2025') })).toBeVisible();
  await expect(reloadedPanel.getByText(/panel only/)).toHaveCount(0);
  await expect(reloadedPanel.getByRole('button', { name: 'Restore full range' })).toHaveCount(0);
  await expect(reloadedPanel.getByRole('button', { name: 'Narrow supplier-class dates' })).toBeVisible();
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-10-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Oct 2025 to 31 Dec 2025 (inclusive)');
});

test('standalone Spend by supplier class uses the same limitation and panel-only narrowing with restore', async ({ page }) => {
  const requests = await mockInvoiced(page);
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/supplier-classes'; });
  await expect(page.getByRole('heading', { name: 'Spend by supplier class', exact: true })).toBeVisible();
  await chooseScopeAndShow(page, { from: '2025-01-01', to: '2025-12-31' });

  const panel = page.getByRole('region', { name: 'Spend by supplier class' });
  const scope = page.getByRole('region', { name: 'Applied scope' });
  // The shared state panel reports an incomplete result as a status, not an alert.
  const alert = panel.getByRole('status').filter({ hasText: 'Incomplete results' });
  await expect(alert).toContainText('The supplier-class request exceeds the service row limit (100,000 Invoiced rows).');
  await expect(alert).toContainText('Invoiced summary totals are unchanged.');
  await expect(alert).toContainText('Narrow the supported posting-date range and retry');
  await expect(panel.getByRole('table')).toHaveCount(0);

  await expect(panel.getByRole('button', { name: 'Narrow supplier-class dates' })).toBeVisible();
  await panel.getByRole('button', { name: 'Narrow supplier-class dates' }).click();
  const form = panel.getByRole('form', { name: 'Narrow supplier-class dates' });
  await expect(form).toBeVisible();
  await expect(panel.getByLabel('Supplier-class dates from')).toBeFocused();
  await panel.getByLabel('Supplier-class dates from').fill('2025-12-01');
  await panel.getByLabel('Supplier-class dates to').fill('2025-12-31');
  const decemberResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-12-01'));
  await panel.getByRole('button', { name: 'Apply', exact: true }).click();
  await decemberResponse;

  await expect(panel.getByText(/Supplier classes show 1 Dec 2025 to 31 Dec 2025 \(panel only\)/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /^IE01 DOCUMENT EUR Creditor Creditor: EUR 40\.00;.*exact source 40\.00 Invoiced group total: EUR 40\.00;/ })).toBeVisible();
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-12-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
  // The Invoiced summary stays on the global FY2025 range for every read.
  expect(requests.summary.length).toBeGreaterThanOrEqual(1);
  for (const url of requests.summary) {
    expect(url).toContain("companies='IE01'");
    expect(url).toContain('date_from=2025-01-01');
    expect(url).toContain('date_to=2025-12-31');
  }
  await expect(scope).toContainText('Posting dates: 1 Jan 2025 to 31 Dec 2025');

  await page.addScriptTag({ content: axe.source });
  expect(await axeViolations(panel)).toEqual([]);

  const restoreResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/supplierSpend(')
    && decodeURIComponent(response.url()).includes('date_from=2025-01-01'));
  await panel.getByRole('button', { name: 'Restore full range' }).click();
  await restoreResponse;
  await expect(alert).toContainText('The supplier-class request exceeds the service row limit');
  await expect(panel.getByRole('row', { name: /^IE01 DOCUMENT EUR Creditor Creditor: EUR 40\.00;.*exact source 40\.00 Invoiced group total: EUR 40\.00;/ })).toHaveCount(0);
  expect(callArgs(requests.supplier.at(-1))).toEqual({
    companies: 'IE01', date_from: '2025-01-01', date_to: '2025-12-31', expected_version: String(VERSION),
  });
});
