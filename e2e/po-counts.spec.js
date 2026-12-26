import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { switchTheme } from './theme-readiness.js';

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

const companyRows = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 23, po_lines: 145 },
];
const vendorRows = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'EUR', po_count: 4 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'USD', po_count: 2 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V200', currency: 'EUR', po_count: 7 },
];

async function mockPoCounts(page, { failPinnedVendorOnce = false, omitCount = false, vendorData = vendorRows } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Companies') || path.endsWith('/Vendors')) {
      const vendor = path.endsWith('/Vendors');
      if (vendor && failPinnedVendorOnce && !failed && url.searchParams.get('expected_version') === '7') {
        failed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      let rows = vendor ? vendorData : companyRows;
      const filter = url.searchParams.get('$filter');
      if (filter) {
        const match = /company_code eq '([^']*)'/.exec(filter);
        if (match) rows = rows.filter((row) => row.company_code === match[1]);
      }
      const orderBy = url.searchParams.get('$orderby');
      if (orderBy) {
        const keys = orderBy.split(',').map((part) => {
          const [field, direction] = part.trim().split(/\s+/);
          return { field, descending: direction === 'desc' };
        });
        rows = [...rows].sort((left, right) => {
          for (const { field, descending } of keys) {
            if (left[field] === right[field]) continue;
            return (left[field] < right[field] ? -1 : 1) * (descending ? -1 : 1);
          }
          return 0;
        });
      }
      const total = rows.length;
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      const top = Number(url.searchParams.get('$top') ?? 200);
      const body = { value: rows.slice(skip, skip + top) };
      if (!omitCount && url.searchParams.get('$count') === 'true') body['@odata.count'] = total;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
      return;
    }
    if (path.includes('/exportCompanies(')) {
      const csv = '\uFEFFcompany_code,date_from,date_to,po_headers,po_lines\r\nS001,2025-01-01,2025-01-31,23,145\r\n';
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: xlsx ? 'synthetic workbook fixture' : csv });
      return;
    }
    if (path.includes('/exportVendors(')) {
      const csv = '\uFEFFcompany_code,date_from,date_to,vendor_code,currency,po_count\r\nS001,2025-01-01,2025-01-31,V100,EUR,4\r\n';
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: xlsx ? 'synthetic workbook fixture' : csv });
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

async function openPoCounts(page) {
  await page.goto('/');
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts'; });
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Purchase order counts' })).toBeVisible();
}

test('PO counts name the applied company scope sent to reads and exports', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });

  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/Distinct purchase orders and their eligible lines by company/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/dashboard date range is ignored/)).toBeVisible();
  const reads = requests.filter(({ path }) => path.endsWith('/Companies') || path.endsWith('/Vendors'));
  const companiesRead = reads.find(({ path }) => path.endsWith('/Companies'));
  const vendorsRead = reads.find(({ path }) => path.endsWith('/Vendors'));
  expect(companiesRead).toBeTruthy();
  expect(companiesRead.search.get('companies')).toBe('S001');
  expect(vendorsRead).toBeTruthy();
  expect(vendorsRead.search.get('companies')).toBe('S001');

  // Exports live only on the Exports tab, not on Overview.
  await expect(panel.getByRole('button', { name: 'Export CSV for company counts' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV for company counts' }).click();
  expect((await download).suggestedFilename()).toBe('jod_po-counts-companies_v7.csv');
  const exported = requests.find(({ path }) => path.includes('/exportCompanies('));
  expect(exported.path).toContain("companies='S001'");
  expect(exported.path).toContain('expected_version=7');
});

test('PO counts keep headers, lines, vendor currencies and service coverage distinct; exports pin the shown version', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel.getByText('The selected dashboard date range is not applied to these service counts.')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*1 Jan 2025.*–.*31 Jan 2025.*23.*145$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*V100.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*4$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*V100.*USD.*1 Jan 2025.*–.*31 Jan 2025.*2$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*V200.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*7$/ })).toBeVisible();
  await expect(panel.getByText('Synthetic S001')).toHaveCount(0);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      table: element.querySelector('.report-rows-table-wrap'),
    }));
    expect(dimensions.scrollWidth, `PO counts page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    for (const table of await panel.locator('.report-rows-table-wrap').all()) {
      const scrollWidth = await table.evaluate((element) => element.scrollWidth);
      const clientWidth = await table.evaluate((element) => element.clientWidth);
      expect(scrollWidth).toBeGreaterThan(clientWidth);
      await expect(panel.getByText('On narrow screens, focus and scroll this table horizontally to reach every column.')).toHaveCount(2);
      await table.evaluate((element) => { element.scrollLeft = 0; });
      await table.focus();
      await table.press('ArrowRight');
      expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
      for (let step = 0; step < 10; step += 1) await table.press('ArrowRight');
      expect(await table.evaluate((element) => element.scrollLeft + element.clientWidth)).toBeGreaterThanOrEqual(scrollWidth);
    }
    await expect(panel.getByRole('row', { name: /S001.*V100.*USD.*1 Jan 2025.*–.*31 Jan 2025.*2$/ })).toBeVisible();
  }

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await switchTheme(page, 'dark');
  expect(await violations(panel)).toEqual([]);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  for (const [accessibleName, filename] of [
    ['Export CSV for company counts', 'jod_po-counts-companies_v7.csv'],
    ['Export CSV for vendor counts', 'jod_po-counts-vendors_v7.csv'],
    ['Export Excel for company counts', 'jod_po-counts-companies_v7.xlsx'],
    ['Export Excel for vendor counts', 'jod_po-counts-vendors_v7.xlsx'],
  ]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: accessibleName, exact: true }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }

  const collectionRequests = requests.filter(({ path }) => path.endsWith('/Companies') || path.endsWith('/Vendors'));
  expect(collectionRequests.length).toBeGreaterThanOrEqual(2);
  for (const { search } of collectionRequests) {
    expect(search.get('companies')).toBe('S001');
    expect(search.has('date_from')).toBe(false);
    expect(search.has('date_to')).toBe(false);
  }
  const vendorRead = collectionRequests.find(({ path }) => path.endsWith('/Vendors'));
  expect(vendorRead.search.get('expected_version')).toBe('7');
  const exportRequests = requests.filter(({ path }) => path.includes('/export'));
  expect(exportRequests).toHaveLength(4);
  for (const { path, search } of exportRequests) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain('expected_version=7');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
    expect(search.has('date_from')).toBe(false);
    expect(search.has('date_to')).toBe(false);
  }
});

test('PO counts withhold the first view if its version changes before the vendor read', async ({ page }) => {
  await mockPoCounts(page, { failPinnedVendorOnce: true });
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel.getByRole('alert')).toContainText('previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh counts' }).click();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*1 Jan 2025.*–.*31 Jan 2025.*23.*145$/ })).toBeVisible();
});

test('tabs keep exports separate and a company bar slice filters Companies and Vendors on the server', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export CSV for company counts' })).toHaveCount(0);
  await expect(panel.getByText('Data version 7')).toBeVisible();

  // A company bar sets a company slice; both datasets re-query with $filter
  // and keep the one-version pinning (Companies first, Vendors pinned to 7).
  const slicedResponse = page.waitForResponse((response) => {
    const filter = new URL(response.url()).searchParams.get('$filter');
    return response.url().includes('/odata/v4/po-counts/Companies?') && filter?.includes("company_code eq 'S001'");
  });
  await panel.getByRole('button', { name: /S001 23 documents, Distinct eligible PO documents/ }).click();
  expect(new URL((await slicedResponse).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*1 Jan 2025.*–.*31 Jan 2025.*23.*145$/ })).toBeVisible();
  await expect.poll(() => [...new Set(requests
    .filter(({ path, search }) => (path.endsWith('/Companies') || path.endsWith('/Vendors')) && search.get('$filter')?.includes("company_code eq 'S001'"))
    .map(({ path }) => path.split('/').at(-1)))].sort()).toEqual(['Companies', 'Vendors']);
  const slicedVendors = requests.filter(({ path, search }) => path.endsWith('/Vendors') && search.get('$filter')?.includes("company_code eq 'S001'"));
  expect(slicedVendors.length).toBeGreaterThan(0);

  // Clearing the slice restores the unfiltered Companies/Vendors reads.
  const clearedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/po-counts/Companies?')
    && !new URL(response.url()).searchParams.has('$filter'));
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  expect(new URL((await clearedResponse).url()).searchParams.has('$filter')).toBe(false);
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);

  // The full tables are on the Rows tab; the first vendor rows are on Overview.
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('row', { name: /S001.*V100.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*4$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('row', { name: /S001.*V200.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*7$/ })).toBeVisible();

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV for company counts' })).toBeVisible();
});

test('PO counts shared rows tables sort on the server with stable tie-breaks and show totals only from @odata.count', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  const companyTable = panel.getByRole('region', { name: 'Company PO count rows' });
  const vendorTable = panel.getByRole('region', { name: 'Supplier PO count rows' });

  await expect(panel.getByText('Showing 1–1 of 1 rows')).toBeVisible();
  await expect(panel.getByText('Showing 1–3 of 3 rows')).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: /vendor name/i })).toHaveCount(0);

  const tableReads = requests.filter(({ path, search }) => (path.endsWith('/Companies') || path.endsWith('/Vendors'))
    && search.get('$count') === 'true');
  expect(tableReads.length).toBeGreaterThanOrEqual(2);
  for (const { search } of tableReads) {
    expect(search.get('companies')).toBe('S001');
    expect(search.get('expected_version')).toBe('7');
    expect(search.get('$top')).toBe('50');
    expect(search.get('$skip')).toBe('0');
  }
  const companyRead = tableReads.find(({ path }) => path.endsWith('/Companies'));
  const vendorRead = tableReads.find(({ path }) => path.endsWith('/Vendors'));
  expect(companyRead.search.get('$orderby')).toBe('po_headers desc,company_code');
  expect(vendorRead.search.get('$orderby')).toBe('po_count desc,company_code,vendor_code,currency');
  await expect(companyTable.getByRole('columnheader', { name: 'PO headers' })).toHaveAttribute('aria-sort', 'descending');
  await expect(vendorTable.getByRole('columnheader', { name: 'Distinct ORDERED POs' })).toHaveAttribute('aria-sort', 'descending');
  await expect(companyTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(vendorTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');

  await companyTable.getByRole('button', { name: 'PO headers' }).click();
  await expect.poll(() => requests.filter(({ path, search }) => path.endsWith('/Companies')
    && search.get('$orderby') === 'po_headers,company_code').length).toBeGreaterThan(0);
  await expect(companyTable.getByRole('columnheader', { name: 'PO headers' })).toHaveAttribute('aria-sort', 'ascending');
  await companyTable.getByRole('button', { name: 'PO headers' }).click();
  await expect.poll(() => requests.filter(({ path, search }) => path.endsWith('/Companies')
    && search.get('$orderby') === 'po_headers desc,company_code').length).toBeGreaterThan(0);
  await expect(companyTable.getByRole('columnheader', { name: 'PO headers' })).toHaveAttribute('aria-sort', 'descending');

  await vendorTable.getByRole('button', { name: 'Distinct ORDERED POs' }).click();
  await expect.poll(() => requests.filter(({ path, search }) => path.endsWith('/Vendors')
    && search.get('$orderby') === 'po_count,company_code,vendor_code,currency').length).toBeGreaterThan(0);
  await expect(vendorTable.getByRole('columnheader', { name: 'Distinct ORDERED POs' })).toHaveAttribute('aria-sort', 'ascending');
});

test('PO counts tables never invent a total when the server returns no @odata.count', async ({ page }) => {
  await mockPoCounts(page, { omitCount: true });
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel.getByRole('row', { name: /S001.*V200.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*7$/ })).toBeVisible();
  await expect(panel.getByText('Showing 3 rows on page 1')).toBeVisible();
  await expect(panel.getByText(/of 3 rows/)).toHaveCount(0);
});

test('PO counts rows pages on the server with the real @odata.count total', async ({ page }) => {
  const manyVendors = Array.from({ length: 60 }, (_, index) => ({
    version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
    vendor_code: `V${String(index + 1).padStart(3, '0')}`, currency: 'EUR', po_count: index + 1,
  }));
  const requests = await mockPoCounts(page, { vendorData: manyVendors });
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const vendorTable = panel.getByRole('region', { name: 'Supplier PO count rows' });
  await expect(vendorTable.getByText('Showing 1–50 of 60 rows')).toBeVisible();
  await expect(vendorTable.getByText('Page 1 of 2')).toBeVisible();
  await expect(vendorTable.getByRole('row', { name: /S001.*V060.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*60$/ })).toBeVisible();
  await vendorTable.getByRole('button', { name: 'Next page' }).click();
  await expect(vendorTable.getByText('Showing 51–60 of 60 rows')).toBeVisible();
  await expect(vendorTable.getByRole('row', { name: /S001.*V001.*EUR.*1 Jan 2025.*–.*31 Jan 2025.*1$/ })).toBeVisible();

  expect(requests.some(({ path, search }) => path.endsWith('/Vendors')
    && search.get('$count') === 'true' && search.get('$skip') === '50')).toBe(true);
});
test('an out-of-scope route company slice is ignored and never leaks into PO counts requests', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });
  await expect(panel.getByText('Data version 7')).toBeVisible();

  const rowsRead = page.waitForResponse((response) => response.url().includes('/odata/v4/po-counts/Companies?')
    && new URL(response.url()).searchParams.get('$count') === 'true');
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts/rows?slice=company%3DS002'; });
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).not.toContain('S002');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(page.locator('.report-frame-slice-chip')).toHaveCount(0);
  const rowsUrl = new URL((await rowsRead).url());
  expect(rowsUrl.searchParams.get('companies')).toBe('S001');
  expect(rowsUrl.searchParams.get('$filter') ?? '').not.toContain('S002');
  const outOfScope = requests.filter(({ search }) => (search.get('$filter') ?? '').includes('S002'));
  expect(outOfScope).toHaveLength(0);

  // An in-scope company still works as a slice and keeps the applied company scope.
  const inScopeResponse = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/po-counts/Companies?')) return false;
    const search = new URL(response.url()).searchParams;
    return search.get('$filter') === "company_code eq 'S001'" && search.get('expected_version') === '7';
  });
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts/rows?slice=company%3DS001'; });
  const inScopeUrl = new URL((await inScopeResponse).url());
  expect(inScopeUrl.searchParams.get('companies')).toBe('S001');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('Company S001');
});
