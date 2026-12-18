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

const companyRows = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', po_headers: 23, po_lines: 145 },
];
const vendorRows = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'EUR', po_count: 4 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'USD', po_count: 2 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V200', currency: 'EUR', po_count: 7 },
];

async function mockPoCounts(page, { failPinnedVendorOnce = false } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    if (path.endsWith('/Companies')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: companyRows }) });
      return;
    }
    if (path.endsWith('/Vendors')) {
      if (failPinnedVendorOnce && !failed && url.searchParams.get('expected_version') === '7') {
        failed = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
        return;
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: vendorRows }) });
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
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/po-counts'; });
  await expect(page.getByRole('region', { name: 'Purchase order counts' })).toBeVisible();
}

test('PO counts name the applied company scope sent to reads and exports', async ({ page }) => {
  const requests = await mockPoCounts(page);
  await openPoCounts(page);
  const panel = page.getByRole('region', { name: 'Purchase order counts' });

  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByText(/Distinct purchase orders and their eligible lines by company/)).toBeVisible();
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
  await expect(panel.getByRole('row', { name: 'S001 2025-01-01 – 2025-01-31 23 145' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 V100 EUR 2025-01-01 – 2025-01-31 4' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 V100 USD 2025-01-01 – 2025-01-31 2' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 V200 EUR 2025-01-01 – 2025-01-31 7' })).toBeVisible();
  await expect(panel.getByText('Synthetic S001')).toHaveCount(0);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await panel.evaluate((element) => ({
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      table: element.querySelector('.po-counts-table-wrap'),
    }));
    expect(dimensions.scrollWidth, `PO counts page at ${width}px`).toBeLessThanOrEqual(dimensions.width);
    for (const table of await panel.locator('.po-counts-table-wrap').all()) {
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
    await expect(panel.getByRole('row', { name: 'S001 V100 USD 2025-01-01 – 2025-01-31 2' })).toBeVisible();
  }

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.waitForFunction(() => {
    const tab = globalThis.document.querySelector('.report-frame .tab.active');
    return tab && globalThis.getComputedStyle(tab).color === 'rgb(232, 240, 251)';
  });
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
  await expect(panel.getByRole('row', { name: 'S001 2025-01-01 – 2025-01-31 23 145' })).toBeVisible();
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
  await expect(panel.getByRole('row', { name: 'S001 2025-01-01 – 2025-01-31 23 145' })).toBeVisible();
  await expect.poll(() => requests
    .filter(({ path, search }) => (path.endsWith('/Companies') || path.endsWith('/Vendors')) && search.get('$filter')?.includes("company_code eq 'S001'"))
    .map(({ path }) => path.split('/').at(-1))
    .sort()).toEqual(['Companies', 'Vendors']);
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
  await expect(panel.getByRole('row', { name: 'S001 V100 EUR 2025-01-01 – 2025-01-31 4' })).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('row', { name: 'S001 V200 EUR 2025-01-01 – 2025-01-31 7' })).toBeVisible();

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV for company counts' })).toBeVisible();
});
