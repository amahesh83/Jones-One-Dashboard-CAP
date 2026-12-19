import { expect, test } from '@playwright/test';
import axe from 'axe-core';

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

function event(index = 0) {
  return {
    version: 7,
    company_code: 'S001',
    document_key: String(4500000000 + index),
    line_key: '00010',
    year_key: '2025',
    receipt_key: String(5100000000 + index),
    receipt_line: '000001',
    account_assignment: '00',
    posting_date: '2025-01-15',
    amount_document: index === 0 ? '125.000000' : '-0.010000',
    currency_document: 'EUR',
    amount_local: index === 0 ? '137.500000' : '-0.011000',
    currency_local: 'USD',
    company_name: 'Synthetic company name must stay hidden',
  };
}

function createEvents(count) {
  return Array.from({ length: count }, (_, index) => event(index));
}

async function mockReceived(page, { rows = createEvents(1), failNextPageOnce = false, failExportOnce = false, total } = {}) {
  const requests = [];
  let nextPageFailed = false;
  let exportFailed = false;
  await page.route(/\/odata\/v4\/received\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Events')) {
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const expected = url.searchParams.get('expected_version');
      if (failNextPageOnce && !nextPageFailed && skip > 0 && expected === '7') {
        nextPageFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const top = Number(url.searchParams.get('$top') ?? 200);
      const body = { value: rows.slice(skip, skip + top) };
      if (total !== null) body['@odata.count'] = total === undefined ? rows.length : total;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    if (path.includes('/exportEvents(')) {
      if (failExportOnce && !exportFailed) {
        exportFailed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic received export' });
      return;
    }
    await route.continue();
  });
  return requests;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openReceived(page, { dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/received'; });
  await expect(page.getByRole('heading', { name: 'Received', exact: true })).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2025-01-01');
    await page.getByLabel('Posted to').fill('2025-01-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Received report' })).toBeVisible();
}

test('Received lists exact synthetic event rows, pins later pages and exports the visible scope', async ({ page }) => {
  const requests = await mockReceived(page, { rows: createEvents(201) });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Applied scope: S001 · posting date 2025-01-01 to 2025-01-31')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByText(/valued at the current purchase order price/)).toBeVisible();
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/not the SAP-posted receipt value/)).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000200 00010 2025 5100000200 000001 00 -0.010000 EUR -0.011000 USD' })).toHaveCount(0);
  await expect(panel.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  // Overview shows the first loaded events; paging lives on the Rows tab and
  // exports live only on the Exports tab.
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'View full rows table' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/total/i)).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/received-report-desktop.png' });

  const events = requests.filter(({ path }) => path.endsWith('/Events'));
  const probe = events[0];
  expect(probe.search.get('$select')).toBe('version');
  expect(probe.search.get('$top')).toBe('1');
  expect(probe.search.has('expected_version')).toBe(false);
  expect(probe.search.get('companies')).toBe('S001');
  expect(probe.search.get('$filter')).toBe('posting_date ge 2025-01-01 and posting_date le 2025-01-31');
  const overviewReads = events.filter(({ search }) => search.get('$count') === 'true');
  expect(overviewReads).toHaveLength(1);
  expect(overviewReads[0].search.get('companies')).toBe('S001');
  expect(overviewReads[0].search.get('expected_version')).toBe('7');
  expect(overviewReads[0].search.get('$top')).toBe('50');
  expect(overviewReads[0].search.get('$skip')).toBe('0');
  expect(overviewReads[0].search.get('$orderby')).toBe('company_code,posting_date,document_key,line_key,year_key,receipt_key,receipt_line,account_assignment');
  expect([...overviewReads[0].search.keys()].join('&')).not.toContain('company_name');

  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 5');
  await rows.getByLabel('Rows per page').selectOption('100');
  await expect(rows.getByText('Showing 1–100 of 201 rows')).toBeVisible();
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1 of 3');
  const page2 = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$skip') === '100');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page2;
  const page3 = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$skip') === '200');
  await rows.getByRole('button', { name: 'Next page' }).click();
  await page3;
  await expect(rows.getByRole('row', { name: 'S001 2025-01-15 4500000200 00010 2025 5100000200 000001 00 -0.010000 EUR -0.011000 USD' })).toBeVisible();
  const pageReads = requests.filter(({ path, search }) => path.endsWith('/Events') && search.get('$count') === 'true');
  const laterPages = pageReads.filter(({ search }) => search.get('$skip') !== '0');
  expect(laterPages).toHaveLength(2);
  expect(laterPages[0].search.get('$skip')).toBe('100');
  expect(laterPages[1].search.get('$skip')).toBe('200');
  expect(laterPages[1].search.get('$top')).toBe('100');
  expect(laterPages[1].search.get('expected_version')).toBe('7');
  expect(pageReads.every(({ search }) => search.get('expected_version') === '7')).toBe(true);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({ width: element.clientWidth, scrollWidth: element.scrollWidth }));
    expect(dimensions.scrollWidth, `Received page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    const table = panel.getByRole('region', { name: 'Received events table' });
    expect(await table.evaluate((element) => element.scrollWidth)).toBeGreaterThan(await table.evaluate((element) => element.clientWidth));
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    for (let step = 0; step < 20; step += 1) await table.press('ArrowRight');
    const end = await table.evaluate((element) => element.scrollLeft + element.clientWidth);
    expect(end).toBeGreaterThanOrEqual(await table.evaluate((element) => element.scrollWidth));
    await expect(panel.getByRole('columnheader', { name: 'Local currency' })).toBeAttached();
  }

  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.waitForFunction(() => {
    const tab = globalThis.document.querySelector('.report-frame .tab.active');
    return tab && globalThis.getComputedStyle(tab).color === 'rgb(232, 240, 251)';
  });
  expect(await violations(panel)).toEqual([]);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  for (const [name, filename] of [['Export CSV', 'jod_received_v7.csv'], ['Export Excel', 'jod_received_v7.xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/exportEvents('));
  expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain('date_from=2025-01-01');
    expect(path).toContain('date_to=2025-01-31');
    expect(path).toContain('expected_version=7');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
  }
});

test('an empty Events response stays unknown and has no versioned export', async ({ page }) => {
  await mockReceived(page, { rows: [] });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('No receipt events were returned for this scope. This does not establish that the received total is zero.')).toBeVisible();
  await expect(panel.getByText('No event version was returned for this scope.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText('$0')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await expect(panel.getByText(/Exports are available when a versioned event list is shown/)).toBeVisible();
});

test('Received works without a date range and keeps the export dates paired', async ({ page }) => {
  const requests = await mockReceived(page, { rows: createEvents(1) });
  await openReceived(page, { dates: false });
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Applied scope: S001 · posting date all posting dates')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  const read = requests.find(({ path }) => path.endsWith('/Events'));
  expect(read.search.has('$filter')).toBe(false);
  const reads = requests.filter(({ path }) => path.endsWith('/Events'));
  expect(reads.every(({ search }) => search.has('$filter'))).toBe(false);
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  expect((await download).suggestedFilename()).toBe('jod_received_v7.csv');
  const exported = requests.find(({ path }) => path.includes('/exportEvents('));
  expect(exported.path).toContain("companies='S001'");
  expect(exported.path).not.toContain('date_from=');
  expect(exported.path).not.toContain('date_to=');
  expect(exported.path).toContain('expected_version=7');
});

test('a version change during pagination or export withholds the prior Received rows', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(201), failNextPageOnce: true });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  await rows.getByRole('button', { name: 'Next page' }).click();
  const alert = rows.getByRole('alert');
  await expect(alert).toContainText('The data has changed since this view was loaded. Refresh to load the latest version.');
  await expect(rows.locator('tbody tr')).toHaveCount(0);
  await expect(rows.getByRole('button', { name: '4500000000', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Refresh' }).click();
  await expect(panel.getByText('Data version 7')).toBeVisible();

  await page.unroute(/\/odata\/v4\/received\//);
  await mockReceived(page, { rows: createEvents(1), failExportOnce: true });
  await page.getByRole('tab', { name: 'Exports' }).click();
  const downloadButton = panel.getByRole('button', { name: 'Export CSV' });
  await downloadButton.click();
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('a rows version conflict withholds the stale export on the Exports tab', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(201), failNextPageOnce: true });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  await rows.getByRole('button', { name: 'Next page' }).click();
  await expect(rows.getByRole('alert')).toContainText('The data has changed since this view was loaded.');
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  const conflict = panel.getByRole('alert');
  await expect(conflict).toContainText('Previous values are withheld');
  await conflict.getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
});

test('a row drawer slice filters rows on the server and clearing it restores the date filter', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(1) });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();

  // The PO document button opens the drawer with the event's exact facts.
  await panel.getByRole('button', { name: '4500000000', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Received event details' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('125.000000 EUR')).toBeVisible();
  await expect(dialog.getByText('137.500000 USD')).toBeVisible();

  // The drawer slice re-queries Events on the server: posting dates plus
  // company and document currency in one $filter.
  const slicedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?'));
  await dialog.getByRole('button', { name: 'Filter rows by this company and document currency' }).click();
  const slicedFilter = new URL((await slicedResponse).url()).searchParams.get('$filter');
  expect(slicedFilter).toBe("posting_date ge 2025-01-01 and posting_date le 2025-01-31 and company_code eq 'S001' and currency_document eq 'EUR'");
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(dialog).toHaveCount(0);

  // Clearing the slice restores the posting-date-only query.
  const clearedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?'));
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.get('$filter'))
    .toBe('posting_date ge 2025-01-01 and posting_date le 2025-01-31');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  // The company code button in the table sets the same slice.
  const companyResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$count') === 'true');
  await panel.locator('tbody').getByRole('button', { name: 'S001', exact: true }).click();
  const companyFilter = new URL((await companyResponse).url()).searchParams.get('$filter');
  expect(companyFilter).toContain("company_code eq 'S001'");
  expect(companyFilter).toContain("currency_document eq 'EUR'");
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
});

test('Rows quick chips filter company and document currency on the server with explicit Apply and Clear', async ({ page }) => {
  const rows = [event(0), { ...event(1), currency_document: 'USD' }];
  const requests = await mockReceived(page, { rows });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByRole('row', { name: 'S001 2025-01-15 4500000000 00010 2025 5100000000 000001 00 125.000000 EUR 137.500000 USD' })).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = panel.getByRole('region', { name: 'Rows' });
  await expect(rowsRegion.getByText('Showing 1–2 of 2 rows')).toBeVisible();
  await expect(rowsRegion.getByRole('button', { name: 'Apply filters' })).toBeVisible();
  await expect(rowsRegion.getByRole('searchbox')).toHaveCount(0);
  await expect(rowsRegion.getByRole('textbox')).toHaveCount(0);
  await expect(rowsRegion.getByText(/No free-text search: the service has no text-search contract for these rows/)).toBeVisible();

  const companyChip = rowsRegion.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true });
  const currencyChip = rowsRegion.getByRole('group', { name: 'Document currency filter' }).getByRole('button', { name: 'EUR', exact: true });
  await expect(currencyChip).toBeVisible();
  const beforeDraft = requests.filter(({ path, search }) => path.endsWith('/Events') && search.get('$count') === 'true').length;
  await companyChip.click();
  await currencyChip.click();
  expect(requests.filter(({ path, search }) => path.endsWith('/Events') && search.get('$count') === 'true')).toHaveLength(beforeDraft);

  const applied = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$filter')
      === "posting_date ge 2025-01-01 and posting_date le 2025-01-31 and company_code eq 'S001' and currency_document eq 'EUR'");
  await rowsRegion.getByRole('button', { name: 'Apply filters' }).click();
  await applied;
  await expect(rowsRegion.getByText(/Applied filters: Company: S001 · Document currency: EUR\./)).toBeVisible();
  await expect(companyChip).toHaveAttribute('aria-pressed', 'true');
  await expect(currencyChip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();

  const cleared = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$filter') === 'posting_date ge 2025-01-01 and posting_date le 2025-01-31');
  await rowsRegion.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(rowsRegion.getByText(/Applied filters: none\./)).toBeVisible();
  await expect(companyChip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
});

test('Rows sorts on the server with allow-listed headers and the stable tie-break', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(3) });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Posting date' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Company, ascending; ties by Posting date/)).toBeVisible();

  const asc = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/received/Events?')) return false;
    const search = new URL(response.url()).searchParams;
    return search.get('$orderby') === 'posting_date,company_code,document_key,line_key,year_key,receipt_key,receipt_line,account_assignment'
      && search.get('expected_version') === '7';
  });
  await rows.getByRole('button', { name: 'Posting date' }).click();
  await asc;
  await expect(rows.getByRole('columnheader', { name: 'Posting date' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rows.getByText(/Sorted by Posting date, ascending; ties by Company/)).toBeVisible();

  const desc = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/received/Events?')) return false;
    const search = new URL(response.url()).searchParams;
    return search.get('$orderby') === 'posting_date desc,company_code,document_key,line_key,year_key,receipt_key,receipt_line,account_assignment';
  });
  await rows.getByRole('button', { name: 'Posting date' }).click();
  await desc;
  await expect(rows.getByRole('columnheader', { name: 'Posting date' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Posting date, descending; ties by Company/)).toBeVisible();
});

test('Rows never invents a total when @odata.count is absent', async ({ page }) => {
  await mockReceived(page, { rows: createEvents(3), total: null });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByText('Showing 3 rows on page 1 · end of rows on this page')).toBeVisible();
  await expect(rows.getByText(/of \d+ rows/)).toHaveCount(0);
  await expect(rows.locator('.report-rows-page-number')).toHaveText('Page 1');
});

test('a late Events page from the old slice is ignored after the slice clears', async ({ page }) => {
  const row = event(0);
  let releaseOld;
  let startOld;
  let finishOld;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const oldStarted = new Promise((resolve) => { startOld = resolve; });
  const oldFinished = new Promise((resolve) => { finishOld = resolve; });
  await page.route(/\/odata\/v4\/received\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    if (path.endsWith('/Events')) {
      const filter = url.searchParams.get('$filter') ?? '';
      const probe = url.searchParams.get('$select') === 'version';
      if (!probe && filter.includes("company_code eq 'S001'")) {
        startOld();
        await oldGate;
        try {
          await route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ '@odata.count': 1, value: [{ ...row, document_key: 'OLD-LATE-ROW' }] }),
          });
        } catch { /* the obsolete request is expected to be aborted when the slice clears */ }
        finishOld();
        return;
      }
      const body = probe ? { value: [row] } : { '@odata.count': 1, value: [row] };
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    await route.continue();
  });
  await openReceived(page);
  const panel = page.getByRole('region', { name: 'Received report' });
  await expect(panel.getByRole('button', { name: '4500000000', exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'View full rows table' }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('button', { name: '4500000000', exact: true })).toBeVisible();
  await rows.locator('tbody').getByRole('button', { name: 'S001', exact: true }).click();
  await oldStarted;
  const fresh = page.waitForResponse((response) => response.url().includes('/odata/v4/received/Events?')
    && new URL(response.url()).searchParams.get('$count') === 'true'
    && new URL(response.url()).searchParams.get('$filter') === 'posting_date ge 2025-01-01 and posting_date le 2025-01-31');
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await fresh;
  releaseOld();
  await oldFinished;
  await expect(rows.getByText('OLD-LATE-ROW')).toHaveCount(0);
  await expect(rows.getByRole('button', { name: '4500000000', exact: true })).toBeVisible();
});
