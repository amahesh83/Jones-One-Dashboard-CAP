import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const vendorRows = [
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'EUR', po_count: 4 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V100', currency: 'USD', po_count: 2 },
  { version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31', vendor_code: 'V200', currency: 'EUR', po_count: 7 },
];

async function mockVendors(page, handler) {
  const requests = [];
  await page.route(/\/odata\/v4\/po-counts\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    requests.push({ path, search: url.searchParams });
    await handler(route, url, path);
  });
  return requests;
}

async function serveRows(rows) {
  return async (route, url, path) => {
    if (path.endsWith('/Vendors')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
      return;
    }
    if (path.includes('/exportVendors(')) {
      const csv = '\uFEFFcompany_code,date_from,date_to,vendor_code,currency,po_count\r\nS001,2025-01-01,2025-01-31,V100,EUR,4\r\n';
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({
        status: 200,
        contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv',
        body: xlsx ? 'synthetic workbook fixture' : csv,
      });
      return;
    }
    await route.continue();
  };
}

async function expandSuppliers(page) {
  // The rail starts collapsed, so expand Suppliers before its reports
  // (including Suppliers by PO count) are rendered.
  await page.getByRole('button', { name: 'Expand Suppliers reports' }).click();
  await expect(page.getByRole('button', { name: 'Collapse Suppliers reports' }))
    .toHaveAttribute('aria-expanded', 'true');
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openSupplierPoCounts(page, requests) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expandSuppliers(page);
  await page.getByRole('navigation', { name: 'Registered reports' })
    .getByRole('button', { name: 'Suppliers by PO count', exact: true }).click();
  // The report is opened before a scope is chosen, so the shell shows its
  // empty state and the report reads nothing until Show applies the scope.
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  if (requests) requests.length = 0;
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-03-31');
  await page.getByRole('button', { name: 'Show' }).click();
  return page.getByRole('region', { name: 'Suppliers by PO count' });
}

async function violations(region) {
  return region.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

test('Suppliers by PO count shows the not-loaded state without a scope and sends no read', async ({ page }) => {
  const requests = await mockVendors(page, await serveRows(vendorRows));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expandSuppliers(page);
  await page.getByRole('navigation', { name: 'Registered reports' })
    .getByRole('button', { name: 'Suppliers by PO count', exact: true }).click();
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Suppliers by PO count' })).toHaveCount(0);
  expect(requests.filter(({ path }) => path.includes('/po-counts/'))).toHaveLength(0);
});

test('Suppliers by PO count reads only Vendors, switches isolated currencies and exports the pinned version', async ({ page }) => {
  const requests = await mockVendors(page, await serveRows(vendorRows));
  const panel = await openSupplierPoCounts(page, requests);

  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(panel.getByText('Applied company scope: S001')).toBeVisible();
  await expect(panel.getByText('Data version 7').first()).toBeVisible();
  await expect(panel.getByText('The selected dashboard date range is not applied to these service counts.')).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Supplier name' })).toHaveCount(0);
  const chart = panel.locator('.supplier-po-chart-card');
  await expect(chart.getByText('7', { exact: true })).toBeVisible();
  await expect(chart.getByText('2', { exact: true })).toHaveCount(0);
  const table = panel.getByRole('region', { name: 'Supplier PO counts table' });
  const tableRows = table.locator('tbody tr');
  await expect(tableRows).toHaveCount(2);
  await expect(tableRows.nth(0)).toContainText('S001');
  await expect(tableRows.nth(0)).toContainText('V200');
  await expect(tableRows.nth(0)).toContainText('7');
  await expect(tableRows.nth(1)).toContainText('V100');
  await expect(tableRows.nth(1)).toContainText('4');
  await expect(panel.getByLabel('Sort by')).toHaveValue('po_count:desc');
  await expect(panel.getByRole('row', { name: /^S001 V100 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 4; status Published; exact source 4/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 V200 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 7; status Published; exact source 7/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /USD/ })).toHaveCount(0);
  await expect(panel.locator('.supplier-po-headline')).toContainText('EUR');
  await expect(panel.locator('.supplier-po-headline')).not.toContainText('USD');
  await expect(panel.locator('.supplier-po-headline')).toContainText('not a total of purchase orders');
  await expect(panel.getByText('11', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('13', { exact: true })).toHaveCount(0);

  const reads = requests.filter(({ path }) => path.endsWith('/Vendors'));
  expect(reads).toHaveLength(1);
  expect(reads[0].search.get('companies')).toBe('S001');
  expect(reads[0].search.has('date_from')).toBe(false);
  expect(reads[0].search.has('date_to')).toBe(false);
  expect(reads[0].search.get('$orderby')).toBe('po_count desc,company_code,vendor_code,currency');
  expect(requests.filter(({ path }) => path.endsWith('/Companies'))).toHaveLength(0);

  await panel.getByRole('button', { name: 'USD', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'USD', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(table.getByRole('row', { name: /^S001 V100 USD 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 2; status Published; exact source 2/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /EUR/ })).toHaveCount(0);
  await expect(panel.locator('.supplier-po-headline')).toContainText('USD');
  await expect(panel.locator('.supplier-po-headline')).not.toContainText('EUR');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await panel.evaluate((element) => element.clientWidth));
  await table.evaluate((element) => { element.scrollLeft = 0; });
  await table.focus();
  await table.press('ArrowRight');
  expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await page.waitForFunction(() => {
    const tab = globalThis.document.querySelector('.report-frame .tab.active');
    if (!tab || globalThis.document.documentElement.dataset.theme !== 'dark') return false;
    const probe = globalThis.document.createElement('span');
    probe.style.color = 'var(--text)';
    globalThis.document.body.appendChild(probe);
    const expected = globalThis.getComputedStyle(probe).color;
    probe.remove();
    return globalThis.getComputedStyle(tab).color === expected;
  });
  expect(await violations(panel)).toEqual([]);

  // Exports live only on the Exports tab, not on Overview.
  await expect(panel.getByRole('button', { name: 'Export CSV for vendor counts', exact: true })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByLabel('Sort by')).toBeVisible();
  await expect(panel.getByText('Showing 1 of 3 returned vendor count groups for USD.')).toBeVisible();
  await expect(panel.getByText(/Sort changes display order only; all service pages are loaded and purchase order counts are not spend\./)).toBeVisible();
  await expect(panel.getByText(/Currency groups stay separate and counts are never summed\./)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /^S001 V100 USD 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 2; status Published; exact source 2/ })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  for (const [accessibleName, filename] of [
    ['Export CSV for vendor counts', 'jod_po-counts-vendors_v7.csv'],
    ['Export Excel for vendor counts', 'jod_po-counts-vendors_v7.xlsx'],
  ]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('button', { name: accessibleName, exact: true }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/exportVendors('));
  expect(exports).toHaveLength(2);
  for (const { path, search } of exports) {
    expect(path).toContain("companies='S001'");
    expect(path).toContain('expected_version=7');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
    expect(search.has('date_from')).toBe(false);
    expect(search.has('date_to')).toBe(false);
  }
});

test('Suppliers by PO count pins later pages to the first-read version', async ({ page }) => {
  const firstPage = Array.from({ length: 1000 }, (_, index) => ({
    version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
    vendor_code: `V${1000 + index}`, currency: 'EUR', po_count: index + 1,
  }));
  const lastRow = {
    version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
    vendor_code: 'V9999', currency: 'EUR', po_count: 1001,
  };
  const requests = await mockVendors(page, async (route, url, path) => {
    if (path.endsWith('/Vendors') && url.searchParams.get('$skip') === '1000') {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [lastRow] }) });
      return;
    }
    if (path.endsWith('/Vendors')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: firstPage }) });
      return;
    }
    await route.continue();
  });
  const panel = await openSupplierPoCounts(page, requests);
  // All pages are loaded; the presentation shows 20 rows at a time, so the
  // second-page row is found through the loaded-row search without a new read.
  await panel.getByLabel('Search loaded rows').fill('V9999');
  await expect(panel.getByRole('row', { name: /^S001 V9999 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 1,?001; status Published; exact source 1001/ })).toBeVisible();
  const reads = requests.filter(({ path }) => path.endsWith('/Vendors'));
  expect(reads).toHaveLength(2);
  expect(reads[0].search.has('expected_version')).toBe(false);
  expect(reads[1].search.get('expected_version')).toBe('7');
  expect(reads[1].search.get('$skip')).toBe('1000');
});

test('Suppliers by PO count keeps an empty result unknown rather than showing zero', async ({ page }) => {
  const requests = await mockVendors(page, await serveRows([]));
  const panel = await openSupplierPoCounts(page, requests);
  await expect(panel.getByText('No vendor count rows were returned. Publication state is unknown.')).toBeVisible();
  await expect(panel.getByText(/No vendor count groups in this published scope\. An empty result does not establish a zero count\./)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Export CSV for vendor counts' })).toHaveCount(0);
  await expect(panel.getByText('0', { exact: true })).toHaveCount(0);
});

test('Suppliers by PO count shows the not-published state on 424', async ({ page }) => {
  const requests = await mockVendors(page, async (route, _url, path) => {
    if (path.endsWith('/Vendors')) {
      await route.fulfill({
        status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not loaded yet' } }),
      });
      return;
    }
    await route.continue();
  });
  const panel = await openSupplierPoCounts(page, requests);
  await expect(panel.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
});

test('Suppliers by PO count withholds mixed-version rows and recovers on refresh', async ({ page }) => {
  let calls = 0;
  const requests = await mockVendors(page, async (route, _url, path) => {
    if (path.endsWith('/Vendors')) {
      calls += 1;
      const rows = calls === 1
        ? [vendorRows[0], { ...vendorRows[2], version: 8 }]
        : vendorRows;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: rows }) });
      return;
    }
    await route.continue();
  });
  const panel = await openSupplierPoCounts(page, requests);
  await expect(panel.getByRole('alert')).toContainText('previous values are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await panel.getByRole('alert').getByRole('button', { name: 'Refresh counts' }).click();
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /^S001 V200 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 7; status Published; exact source 7/ })).toBeVisible();
});

test('Suppliers by PO count withholds values when an export reports a version conflict', async ({ page }) => {
  const requests = await mockVendors(page, async (route, _url, path) => {
    if (path.endsWith('/Vendors')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: vendorRows }) });
      return;
    }
    if (path.includes('/exportVendors(')) {
      await route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The data changed; refresh to continue.' } }),
      });
      return;
    }
    await route.continue();
  });
  const panel = await openSupplierPoCounts(page, requests);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  const exportCsv = panel.getByRole('button', { name: 'Export CSV for vendor counts', exact: true });
  await expect(exportCsv).toBeVisible();
  await exportCsv.click();
  await expect(panel.getByRole('alert')).toContainText('previous values are withheld');
  await expect(exportCsv).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);

  await panel.getByRole('button', { name: 'Refresh counts' }).click();
  await expect(panel.getByRole('button', { name: 'Export Excel for vendor counts', exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /^S001 V200 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 7; status Published; exact source 7/ })).toBeVisible();
});

test('Suppliers by PO count shows vendor names only when returned and unknown counts as an em dash', async ({ page }) => {
  const namedRows = [
    {
      version: 9, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
      vendor_code: 'V100', vendor_name: 'Synthetic supplier one', currency: 'EUR', po_count: '12',
    },
    {
      version: 9, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
      vendor_code: 'V200', currency: 'EUR', po_count: null,
    },
  ];
  const requests = await mockVendors(page, await serveRows(namedRows));
  const panel = await openSupplierPoCounts(page, requests);
  const table = panel.getByRole('region', { name: 'Supplier PO counts table' });
  await expect(table.getByRole('columnheader', { name: 'Supplier name' })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 V100 Synthetic supplier one EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 12; status Published; exact source 12/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 V200 — EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: No value was returned for this figure\. This is not zero\./ })).toBeVisible();
  await expect(panel.getByText('0', { exact: true })).toHaveCount(0);
});

test('Suppliers by PO count chart ranks the top eight supplier groups by PO count highest first', async ({ page }) => {
  // Deliberately unsorted counts: the chart must rank the highest eight counts
  // descending instead of following the returned row order.
  const counts = [50, 10, 90, 20, 70, 30, 100, 40, 60, 80];
  const rows = counts.map((poCount, index) => ({
    version: 7, company_code: 'S001', date_from: '2025-01-01', date_to: '2025-01-31',
    vendor_code: `V10${index + 1}`, currency: 'EUR', po_count: poCount,
  }));
  const requests = await mockVendors(page, await serveRows(rows));
  const panel = await openSupplierPoCounts(page, requests);

  const chart = panel.locator('.supplier-po-chart-card');
  await expect(chart.getByRole('heading', { name: 'Top 8 supplier groups for EUR by PO count (highest first)' })).toBeVisible();
  await expect(chart.getByText(/Top 8 supplier groups for EUR ranked by PO count, highest first\. Counts are not spend/)).toBeVisible();
  await expect(chart.getByRole('img', { name: 'Top 8 supplier groups for EUR by PO count, highest first' })).toBeVisible();
  const barRows = chart.locator('.supplier-po-bar-row');
  await expect(barRows).toHaveCount(8);
  await expect(barRows.locator('.supplier-po-bar-label')).toHaveText([
    'S001 V107', 'S001 V103', 'S001 V1010', 'S001 V105',
    'S001 V109', 'S001 V101', 'S001 V108', 'S001 V106',
  ]);
  await expect(barRows.locator('.supplier-po-bar-value')).toHaveText([
    '100', '90', '80', '70', '60', '50', '40', '30',
  ]);
  // The lower-ranked returned groups are absent from the chart but still
  // listed in the exact table.
  const table = panel.getByRole('region', { name: 'Supplier PO counts table' });
  await expect(table.getByRole('row', { name: /^S001 V104 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 20; status Published; exact source 20/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 V102 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 10; status Published; exact source 10/ })).toBeVisible();
  await expect(table.locator('tbody tr').first()).toContainText('V107');
  await expect(table.locator('tbody tr').first()).toContainText('100');
});

test('Suppliers by PO count sort control reorders the table on Overview and Rows and resets paging', async ({ page }) => {
  const rows = Array.from({ length: 25 }, (_, index) => ({
    version: 7, company_code: index === 0 ? 'S002' : 'S001',
    date_from: index === 0 ? '2025-03-01' : '2025-01-01',
    date_to: index === 0 ? '2025-03-31' : '2025-01-31',
    vendor_code: `V${String(100 + index)}`, currency: 'EUR', po_count: index + 1,
  }));
  const requests = await mockVendors(page, await serveRows(rows));
  const panel = await openSupplierPoCounts(page, requests);
  const sort = panel.getByLabel('Sort by');
  const table = panel.getByRole('region', { name: 'Supplier PO counts table' });
  const tableRows = table.locator('tbody tr');

  await expect(sort).toBeVisible();
  await expect(sort.locator('option')).toHaveText([
    'PO count: highest first',
    'PO count: lowest first',
    'Supplier code: A–Z',
    'Company: A–Z',
    'Currency: A–Z',
    'Coverage start: latest first',
    'Coverage start: earliest first',
  ]);
  await expect(sort).toHaveValue('po_count:desc');
  await expect(tableRows).toHaveCount(20);
  await expect(tableRows.first()).toContainText('V124');
  await expect(tableRows.first()).toContainText('25');

  await panel.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByText(/Page 2 of 2/)).toBeVisible();
  await expect(tableRows.first()).toContainText('V104');
  await expect(tableRows.first()).toContainText('5');

  await sort.selectOption('po_count:asc');
  await expect(panel.getByText(/Page 1 of 2/)).toBeVisible();
  await expect(tableRows.first()).toContainText('V100');
  await expect(tableRows.first()).toContainText('1');

  await sort.selectOption('vendor_code:asc');
  await expect(tableRows.first()).toContainText('V100');
  await sort.selectOption('company_code:asc');
  await expect(tableRows.first()).toContainText('S001');
  await expect(tableRows.first()).toContainText('V101');
  await sort.selectOption('date_from:desc');
  await expect(tableRows.first()).toContainText('S002');
  await expect(tableRows.first()).toContainText('1 Mar 2025 – 31 Mar 2025');
  await sort.selectOption('po_count:desc');

  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByLabel('Sort by')).toBeVisible();
  await panel.getByLabel('Sort by').selectOption('po_count:asc');
  await expect(panel.getByText('Showing 25 of 25 returned vendor count groups for EUR.')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' }).locator('tbody tr').first())
    .toContainText('V100');
});

test('Suppliers by PO count target report shell: back link, question, date semantics, coverage, loaded search, paging and Continue exploring', async ({ page }) => {
  const requests = await mockVendors(page, await serveRows(vendorRows));
  const panel = await openSupplierPoCounts(page, requests);

  await expect(panel.getByRole('link', { name: /Suppliers/ })).toHaveAttribute('href', '#/area/suppliers');
  const pin = panel.getByRole('button', { name: 'Pin Suppliers by PO count' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Suppliers by PO count' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Suppliers by PO count' }).click();
  await panel.getByRole('button', { name: /Definition/ }).click();
  await expect(page.getByRole('dialog').getByText(/Suppliers by PO count/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'Which suppliers receive the most orders?' })).toBeVisible();
  await expect(panel.getByText(/No dashboard date filter · Published data · version 7\./)).toBeVisible();
  await expect(panel.getByText('Currency does not apply to this report')).toBeVisible();
  await expect(panel.getByText('Dates not applied')).toBeVisible();

  await panel.getByRole('button', { name: '1 / 1 reporting' }).click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText('S001')).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  await expect(panel.getByText('2 returned vendor count groups for EUR')).toBeVisible();
  const search = panel.getByLabel('Search loaded rows');
  await search.fill('V200');
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /^S001 V200 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 7; status Published; exact source 7/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /V100/ })).toHaveCount(0);
  // AUD-52: a date is found as the screen writes it.
  await search.fill('31 Jan 2025');
  await expect(panel.getByRole('region', { name: 'Supplier PO counts table' })
    .getByRole('row', { name: /V100/ })).toBeVisible();
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(panel.getByRole('row', { name: /^S001 V100 EUR 1 Jan 2025 – 31 Jan 2025 Distinct ORDERED POs: 4; status Published; exact source 4/ })).toBeVisible();
  await expect(panel.getByText(/Page 1 of 1/)).toBeVisible();

  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Spend by supplier class' })).toHaveAttribute('href', '#/report/supplier-classes');
  await expect(panel.getByRole('link', { name: 'PO counts' })).toHaveAttribute('href', '#/report/po-counts');
  expect(requests.filter(({ path }) => path.endsWith('/Vendors'))).toHaveLength(1);
});
