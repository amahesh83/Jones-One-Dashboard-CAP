import { expect, test } from '@playwright/test';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const row = (company_code, document_key) => ({
  company_code, posting_date: '2026-02-03', document_key, line_key: '1',
  net_document: '10.125', currency_document: 'BHD', net_local: '20.250', currency_local: 'JPY',
});
const summary = (company_code, version) => ({
  readiness: 'ready', version, covered_from: '2026-01-01', covered_to: '2026-03-31', not_published: [],
  totals: [{ company_code, basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.125', lines: 1 }],
});
const supplierSpend = (company_code, version) => ({
  version, not_published: [], groups: [{ company_code, basis: 'DOCUMENT', currency: 'BHD', invoiced: '10.125',
    buckets: [{ bucket: 'CREDITOR', amount: '10.125' }] }],
});

async function openInvoiced(page, company, dates = null) {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  // The picker now lives in the closed top-bar popover; open it first.
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopePopover).toHaveCount(0);
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill(dates.from);
    await page.getByLabel('Posted to').fill(dates.to);
  }
  await page.getByRole('button', { name: 'Show' }).click();
  // Apply closes the popover and returns focus to the scope button.
  await expect(scopePopover).toHaveCount(0);
  await expect(scopeButton).toBeFocused();
  await expect(page.getByRole('region', { name: 'Invoiced', exact: true })).toBeVisible();
}

function expectDates(url, from, to) {
  expect(url).toContain(`date_from=${from}`);
  expect(url).toContain(`date_to=${to}`);
}

test('selected posting dates stay aligned across summary, rows, supplier classes and versioned exports', async ({ page }) => {
  const requests = { summary: [], rows: [], supplier: [], exports: [] };
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    requests.summary.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary('S001', 41)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    requests.rows.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [row('S001', 'DATE-ROW')] }) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    requests.supplier.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSpend('S001', 41)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    requests.exports.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'synthetic export' });
  });

  await openInvoiced(page, 'S001', { from: '2026-02-01', to: '2026-02-28' });
  const scope = page.getByRole('region', { name: 'Applied scope' });
  await expect(scope).toContainText('Applied company scope: S001');
  await expect(scope).toContainText('Applied invoice posting-date range: 1 Feb 2026 to 28 Feb 2026 (inclusive)');
  await expect(scope).toContainText('The date range applies to invoice posting date.');
  await expect(page.getByRole('region', { name: 'Rows' }).getByRole('cell', { name: 'DATE-ROW', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Supplier classes' }).getByRole('heading', { name: /S001.*Document.*BHD/ })).toBeVisible();

  await expect.poll(() => [requests.summary.length, requests.rows.length, requests.supplier.length]).toEqual([1, 1, 1]);
  const summaryUrl = requests.summary[0];
  expect(summaryUrl).toContain("companies='S001'");
  expectDates(summaryUrl, '2026-02-01', '2026-02-28');
  const rowsUrl = new URL(requests.rows[0]);
  expect(rowsUrl.searchParams.get('companies')).toBe('S001');
  expect(rowsUrl.searchParams.get('expected_version')).toBe('41');
  expect(rowsUrl.searchParams.get('$filter')).toBe('posting_date ge 2026-02-01 and posting_date le 2026-02-28');
  expect(requests.supplier[0]).toContain("companies='S001'");
  expectDates(requests.supplier[0], '2026-02-01', '2026-02-28');
  expect(requests.supplier[0]).toContain('expected_version=41');

  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  for (const [name, button, downloadLabel] of [['csv', 'Export CSV', 'Download CSV'], ['xlsx', 'Export Excel', 'Download Excel']]) {
    await page.getByRole('button', { name: button }).click();
    const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
    await expect(exportDialog).toBeVisible();
    await expect(exportDialog.getByRole('radio', { name: name === 'xlsx' ? 'Excel' : 'CSV' })).toBeChecked();
    const download = page.waitForEvent('download');
    await exportDialog.getByRole('button', { name: downloadLabel }).click();
    expect((await download).suggestedFilename()).toBe(`jod_invoiced_v41.${name}`);
    await expect(exportDialog).toHaveCount(0);
  }
  expect(requests.exports).toHaveLength(2);
  for (const url of requests.exports) {
    expect(url).toContain("companies='S001'");
    expectDates(url, '2026-02-01', '2026-02-28');
    expect(url).toContain('expected_version=41');
  }
  expect(requests.exports.some((url) => url.includes("format='csv'"))).toBe(true);
  expect(requests.exports.some((url) => url.includes("format='xlsx'"))).toBe(true);

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(scope).toBeVisible();
      await expect(scope).toContainText('1 Feb 2026 to 28 Feb 2026 (inclusive)');
      const dimensions = await scope.evaluate((element) => ({
        left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right,
        width: element.clientWidth, scrollWidth: element.scrollWidth,
        viewport: globalThis.document.documentElement.clientWidth,
      }));
      expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.width);
      expect(dimensions.left).toBeGreaterThanOrEqual(0);
      expect(dimensions.right).toBeLessThanOrEqual(dimensions.viewport);
      await page.screenshot({ path: `test-results/invoiced-scope-${theme}-${width}.png`, fullPage: true });
    }
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
});

test('without dates Invoiced explicitly covers all posting dates and sends no date filter', async ({ page }) => {
  const requests = { summary: [], rows: [], supplier: [], exports: [] };
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    requests.summary.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary('S002', 42)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    requests.rows.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [row('S002', 'NO-DATE-ROW')] }) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    requests.supplier.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSpend('S002', 42)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    requests.exports.push(route.request().url());
    await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'synthetic export' });
  });

  await openInvoiced(page, 'S002');
  await expect(page.getByRole('region', { name: 'Applied scope' })).toContainText('All posting dates');
  await expect.poll(() => [requests.summary.length, requests.rows.length, requests.supplier.length]).toEqual([1, 1, 1]);
  expect(requests.summary[0]).toContain("companies='S002'");
  expect(requests.summary[0]).not.toContain('date_from=');
  expect(requests.summary[0]).not.toContain('date_to=');
  const rowsUrl = new URL(requests.rows[0]);
  expect(rowsUrl.searchParams.get('companies')).toBe('S002');
  expect(rowsUrl.searchParams.get('expected_version')).toBe('42');
  expect(rowsUrl.searchParams.has('$filter')).toBe(false);
  expect(requests.supplier[0]).toContain("companies='S002'");
  expect(requests.supplier[0]).toContain('expected_version=42');
  expect(requests.supplier[0]).not.toContain('date_from=');
  expect(requests.supplier[0]).not.toContain('date_to=');

  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  const download = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_invoiced_v42.csv');
  await expect(exportDialog).toHaveCount(0);
  expect(requests.exports).toHaveLength(1);
  expect(requests.exports[0]).toContain("companies='S002'");
  expect(requests.exports[0]).toContain('expected_version=42');
  expect(requests.exports[0]).not.toContain('date_from=');
  expect(requests.exports[0]).not.toContain('date_to=');
});

test('a held summary for the old company is aborted and cannot replace the newly applied scope', async ({ page }) => {
  let releaseOld;
  let startOld;
  let oldFinished;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const oldStarted = new Promise((resolve) => { startOld = resolve; });
  const oldHandlerFinished = new Promise((resolve) => { oldFinished = resolve; });
  let oldRequestFailed = false;
  page.on('requestfailed', (request) => {
    if (request.url().includes('/odata/v4/invoiced/summary(') && request.url().includes("companies='S001'")) oldRequestFailed = true;
  });
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    if (route.request().url().includes("companies='S001'")) {
      startOld();
      await oldGate;
      try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary('S001', 11)) }); }
      catch { /* the obsolete summary request is expected to be aborted when scope changes */ }
      oldFinished();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary('S002', 12)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    const isOld = new URL(route.request().url()).searchParams.get('companies') === 'S001';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [row(isOld ? 'S001' : 'S002', isOld ? 'OLD-ROW' : 'NEW-ROW')] }) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    const isOld = route.request().url().includes("companies='S001'");
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSpend(isOld ? 'S001' : 'S002', isOld ? 11 : 12)) });
  });

  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await oldStarted;

  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.scope-popover')).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(panel.getByRole('region', { name: 'Exact company totals table' }).getByRole('row', { name: /S002/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Rows' }).getByRole('cell', { name: 'NEW-ROW', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Supplier classes' }).getByRole('heading', { name: /S002/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Applied scope' })).toContainText('S002');
  await expect.poll(() => oldRequestFailed).toBe(true);
  releaseOld();
  await oldHandlerFinished;
  await expect(panel.getByText('OLD-ROW')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S001/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Supplier classes' }).getByRole('heading', { name: /S001/ })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toContainText('S002');
});

test('an export from the old date scope is aborted and cannot download after the new scope is applied', async ({ page }) => {
  let releaseOld;
  let startOld;
  let oldFinished;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const oldStarted = new Promise((resolve) => { startOld = resolve; });
  const oldHandlerFinished = new Promise((resolve) => { oldFinished = resolve; });
  let oldRequestFailed = false;
  const summaryUrls = [];
  let oldExportUrl;

  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    const url = route.request().url();
    summaryUrls.push(url);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary('S001', 43)) });
    expect(url).toContain("companies='S001'");
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [row('S001', 'CURRENT-ROW')] }) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSpend('S001', 43)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    const url = route.request().url();
    if (url.includes('date_from=2026-01-01')) {
      oldExportUrl = url;
      startOld();
      await oldGate;
      try {
        await route.fulfill({ status: 200, contentType: 'text/csv', body: 'stale,2026-01-01,2026-01-31' });
      } catch { /* The obsolete export is expected to be aborted when its report unmounts. */ }
      oldFinished();
    } else {
      await route.fulfill({ status: 200, contentType: 'text/csv', body: 'current,2026-02-01,2026-02-28' });
    }
  });
  page.on('requestfailed', (request) => {
    if (request.url().includes('/odata/v4/invoiced/exportLines(') && request.url().includes('date_from=2026-01-01')) oldRequestFailed = true;
  });

  await openInvoiced(page, 'S001', { from: '2026-01-01', to: '2026-01-31' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  await oldStarted;
  expect(oldExportUrl).toContain('expected_version=43');
  expect(oldExportUrl).toContain('date_to=2026-01-31');

  // Closing the dialog cancels the in-flight export; no stale file may arrive.
  await page.keyboard.press('Escape');
  await expect(exportDialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeFocused();

  await page.locator('.scope-summary').click();
  await expect(page.getByRole('dialog', { name: 'Report scope' }).locator('.scope-form')).toHaveCount(1);
  await page.getByLabel('Posted from').fill('2026-02-01');
  await page.getByLabel('Posted to').fill('2026-02-28');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.scope-popover')).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  // The report tab is bound to the hash (UI-7): return to Overview to check
  // the remounted report's summary card and rows under the new scope.
  await page.getByRole('tab', { name: 'Overview' }).click();
  const scope = page.getByRole('region', { name: 'Applied scope' });
  await expect(scope).toContainText('1 Feb 2026 to 28 Feb 2026 (inclusive)');
  await expect(panel.getByRole('region', { name: 'Exact company totals table' }).getByRole('row', { name: /S001/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Rows' }).getByRole('cell', { name: 'CURRENT-ROW', exact: true })).toBeVisible();
  await expect.poll(() => summaryUrls.length).toBe(2);
  expect(summaryUrls[1]).toContain('date_from=2026-02-01');
  expect(summaryUrls[1]).toContain('date_to=2026-02-28');

  let downloaded = false;
  const downloadResult = page.waitForEvent('download', { timeout: 1200 }).then(() => { downloaded = true; }).catch(() => {});
  releaseOld();
  await oldHandlerFinished;
  await downloadResult;
  expect(oldRequestFailed).toBe(true);
  expect(downloaded).toBe(false);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(scope).toContainText('1 Feb 2026 to 28 Feb 2026 (inclusive)');
  await expect(panel.getByText('stale,1 Jan 2026,31 Jan 2026')).toHaveCount(0);
});

test('company search filters by code and name and keeps a filtered selection on Apply', async ({ page }) => {
  const summaryUrls = [];
  const firstCode = (url) => decodeURIComponent(/companies='([^']+)'/.exec(url)?.[1] ?? '').split(',')[0] || 'S001';
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    await route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ value: [
        { code: 'S001', name: 'Alpha Trading' },
        { code: 'S002', name: 'Beta Holdings' },
      ] }),
    });
  });
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, async (route) => {
    const url = route.request().url();
    summaryUrls.push(url);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summary(firstCode(url), 51)) });
  });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    const code = new URL(route.request().url()).searchParams.get('companies')?.split(',')[0] ?? 'S001';
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [row(code, 'SEARCH-ROW')] }) });
  });
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(supplierSpend(firstCode(route.request().url()), 51)) });
  });

  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.locator('.scope-summary').click();
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopePopover).toBeVisible();

  // (a) The labelled search input is visible at the top of the company choices.
  const search = page.getByLabel('Search companies');
  await expect(search).toBeVisible();
  await expect(scopePopover.getByText('Search companies', { exact: true })).toBeVisible();

  const alpha = page.getByRole('checkbox', { name: 'S001 · Alpha Trading', exact: true });
  const beta = page.getByRole('checkbox', { name: 'S002 · Beta Holdings', exact: true });
  await expect(alpha).toBeVisible();
  await expect(beta).toBeVisible();
  await expect(alpha).not.toBeChecked();
  await expect(beta).not.toBeChecked();

  // (b) By name, case-insensitively: only Alpha matches, and it can be selected while filtered.
  await search.fill('alpha');
  await expect(alpha).toBeVisible();
  await expect(beta).toHaveCount(0);
  await alpha.check();

  // (b) By code, case-insensitively: only S002 matches now.
  await search.fill('s002');
  await expect(beta).toBeVisible();
  await expect(alpha).toHaveCount(0);
  await beta.check();

  // (e) No match shows the honest empty line instead of a blank list.
  await search.fill('no-such-company');
  await expect(page.getByText('No matching companies')).toBeVisible();
  await expect(alpha).toHaveCount(0);
  await expect(beta).toHaveCount(0);

  // (c) + (d) Clearing restores the full list, and selections made while filtered survive.
  await search.fill('');
  await expect(alpha).toBeVisible();
  await expect(beta).toBeVisible();
  await expect(alpha).toBeChecked();
  await expect(beta).toBeChecked();

  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopePopover).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Applied scope' })).toContainText('Applied company scope: S001, S002');
  await expect.poll(() => summaryUrls.length).toBe(1);
  expect(decodeURIComponent(summaryUrls[0])).toContain("companies='S001,S002'");

  // The report's filter dialog offers Document currency and Group EUR, which
  // Invoiced supports from the server; the browser itself never converts.
  const filters = page.getByRole('region', { name: 'Report filters' });
  await expect(filters).toContainText('Company currency');
  await filters.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  const invoicedGroupEur = filterDialog.getByRole('radio', { name: 'Group EUR' });
  await expect(invoicedGroupEur).toBeEnabled();
  await expect(invoicedGroupEur).not.toBeChecked();
  await expect(filterDialog).toContainText('Group EUR is converted and totalled by the server');
  await expect(filterDialog).toContainText('the browser never converts or adds amounts.');
  await expect(filterDialog).not.toContainText('no approved server-side conversion contract');
  await filterDialog.getByRole('radio', { name: 'Document currency' }).check();
  await filterDialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(filterDialog).toHaveCount(0);
  await expect(filters).toContainText('Document currency');
  await expect(filters.getByRole('radio', { name: 'Document currency' })).toHaveCount(0);
});
