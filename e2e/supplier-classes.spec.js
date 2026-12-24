import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const summary = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.000000', lines: 2 }],
};
const supplierSpend = {
  version: 21, not_published: [],
  groups: [
    {
      company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.000000',
      buckets: [{ bucket: 'CREDITOR', amount: '777.123400' }, { bucket: 'UNCLASSIFIED', amount: '80.000000' }],
    },
    {
      company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '-125.2500',
      buckets: [{ bucket: 'CREDITOR', amount: '-100.5000' }, { bucket: 'SUBCONTRACTOR', amount: '-24.7500' }],
    },
  ],
};

async function mockInvoiced(page, { onSummary, onSupplier } = {}) {
  const record = { summaryUrls: [], supplierUrls: [] };
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.summaryUrls.push(route.request().url());
    const body = onSummary ? await onSummary(new URL(route.request().url())) : { json: summary };
    await route.fulfill(body.status ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) } : { json: body.json });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record.supplierUrls.push(route.request().url());
    const body = onSupplier ? await onSupplier(new URL(route.request().url())) : { json: supplierSpend };
    await route.fulfill(body.status ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) } : { json: body.json });
  });
  return record;
}

async function expandSuppliers(page) {
  // The rail starts collapsed, so expand Suppliers before its reports
  // (including Spend by supplier class) are rendered.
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

async function openSupplierClasses(page, { withScope = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expandSuppliers(page);
  await page.getByRole('navigation', { name: 'Registered reports' })
    .getByRole('button', { name: 'Spend by supplier class', exact: true }).click();
  if (withScope) {
    await openScope(page);
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-03-31');
    await page.getByRole('button', { name: 'Show' }).click();
  }
  return page.getByRole('region', { name: 'Spend by supplier class' });
}

async function violations(region) {
  return region.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
}

test('Spend by supplier class shows the not-loaded state without a scope and sends no read', async ({ page }) => {
  const record = await mockInvoiced(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expandSuppliers(page);
  await page.getByRole('navigation', { name: 'Registered reports' })
    .getByRole('button', { name: 'Spend by supplier class', exact: true }).click();
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Spend by supplier class' })).toHaveCount(0);
  expect(record.summaryUrls).toHaveLength(0);
  expect(record.supplierUrls).toHaveLength(0);
});

test('Spend by supplier class pins supplierSpend to the summary version and switches isolated groups', async ({ page }) => {
  const record = await mockInvoiced(page);
  const panel = await openSupplierClasses(page);

  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(panel.getByText(/supplier-class request pinned to this version/)).toBeVisible();
  await expect(panel.getByText('Published coverage: 1 Mar 2026 to 31 Mar 2026')).toBeVisible();
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(panel.locator('.supplier-classes-figure')).toContainText('BHD 1,200.00');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('1200.000000');
  await expect(panel.getByRole('list', { name: 'Supplier class legend' })).toContainText('BHD 777.12');
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })
    .getByRole('row', { name: /^S001 DOCUMENT BHD Creditor .*Creditor: BHD 777\.12.*exact source 777\.123400.*Invoiced group total: BHD 1,200\.00.*exact source 1200\.000000/ })).toBeVisible();
  await expect(panel.getByText('-125.2500 JPY')).toHaveCount(0);
  await expect(panel.locator('.supplier-classes-figure')).toContainText('BHD');
  await expect(panel.locator('.supplier-classes-figure')).not.toContainText('JPY');
  expect(record.summaryUrls[0]).toContain("companies='S001'");
  expect(record.summaryUrls[0]).toContain('date_from=2026-01-01');
  expect(record.summaryUrls[0]).toContain('date_to=2026-03-31');
  expect(record.supplierUrls[0]).toContain("companies='S001'");
  expect(record.supplierUrls[0]).toContain('date_from=2026-01-01');
  expect(record.supplierUrls[0]).toContain('date_to=2026-03-31');
  expect(record.supplierUrls[0]).toContain('expected_version=21');

  await panel.getByRole('button', { name: 'S001 · Local · JPY' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('JPY (125.25)');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('-125.2500');
  await expect(panel.getByRole('list', { name: 'Supplier class legend' })).toContainText('JPY (100.50)');
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })
    .getByRole('row', { name: /^S001 LOCAL JPY Creditor .*Creditor: JPY.*exact source -100\.5000.*Invoiced group total: JPY.*exact source -125\.2500/ })).toBeVisible();
  await expect(panel.getByText('777.123400 BHD')).toHaveCount(0);
  await expect(panel.getByText('1200.000000 BHD')).toHaveCount(0);
  await expect(panel.locator('.supplier-classes-figure')).toHaveCount(1);
  await expect(panel.locator('.supplier-classes-figure')).toContainText('JPY');
  await expect(panel.locator('.supplier-classes-figure')).not.toContainText('BHD');

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(await panel.evaluate((element) => element.clientWidth));
  const tableWrap = panel.getByRole('region', { name: 'Supplier class amounts table' });
  await tableWrap.evaluate((element) => { element.scrollLeft = 0; });
  await tableWrap.focus();
  await tableWrap.press('ArrowRight');
  expect(await tableWrap.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);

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
});

test('Spend by supplier class sorts groups and buckets with visible controls on Overview and Rows', async ({ page }) => {
  await mockInvoiced(page);
  const panel = await openSupplierClasses(page);
  const groupSort = panel.getByLabel('Sort groups by');
  const bucketSort = panel.getByLabel('Sort supplier classes by');
  await expect(groupSort).toBeVisible();
  await expect(bucketSort).toBeVisible();
  await expect(groupSort).toHaveValue('invoiced:desc');
  await expect(groupSort.locator('option')).toHaveText([
    'Invoiced total: highest first',
    'Invoiced total: lowest first',
    'Company: A–Z',
    'Basis: A–Z',
    'Currency: A–Z',
  ]);
  await expect(bucketSort).toHaveValue('amount:desc');
  await expect(bucketSort.locator('option')).toHaveText([
    'Amount: highest first',
    'Amount: lowest first',
    'Supplier class: A–Z',
  ]);

  // AUD-69: opens on the company-currency group. Then the document group, whose
  // highest bucket amounts come first.
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'S001 · Document · BHD' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Document · BHD' })).toHaveAttribute('aria-pressed', 'true');
  const chartBars = panel.locator('.supplier-classes-chart .supplier-classes-bar-row');
  await expect(chartBars.nth(0)).toHaveAttribute('data-bucket', 'CREDITOR');
  await expect(chartBars.nth(1)).toHaveAttribute('data-bucket', 'UNCLASSIFIED');
  const overviewTable = panel.getByRole('region', { name: 'Supplier class amounts table' });
  await expect(overviewTable.locator('tbody tr').nth(0)).toContainText('Creditor');
  await expect(overviewTable.locator('tbody tr').nth(1)).toContainText('Unclassified');

  // Lowest invoiced group first, then the company-currency group again.
  await groupSort.selectOption('invoiced:asc');
  await panel.getByRole('button', { name: 'S001 · Local · JPY' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('JPY (125.25)');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('-125.2500');
  // Negative JPY amounts compare exactly: highest first puts -24.7500 before -100.5000.
  await expect(chartBars.nth(0)).toHaveAttribute('data-bucket', 'SUBCONTRACTOR');
  await expect(chartBars.nth(1)).toHaveAttribute('data-bucket', 'CREDITOR');
  const jpyTable = panel.getByRole('region', { name: 'Supplier class amounts table' });
  await expect(jpyTable.locator('tbody tr').nth(0)).toContainText('Subcontractor');
  await expect(jpyTable.locator('tbody tr').nth(0)).toContainText('-24.7500');
  await expect(jpyTable.locator('tbody tr').nth(1)).toContainText('Creditor');

  // Lowest amount first ranks -100.5000 before -24.7500; exact values are unchanged.
  await bucketSort.selectOption('amount:asc');
  await expect(chartBars.nth(0)).toHaveAttribute('data-bucket', 'CREDITOR');
  await expect(chartBars.nth(1)).toHaveAttribute('data-bucket', 'SUBCONTRACTOR');
  await expect(jpyTable.locator('tbody tr').nth(0)).toContainText('Creditor');
  await expect(jpyTable.locator('tbody tr').nth(0)).toContainText('-100.5000');
  await expect(jpyTable.locator('tbody tr').nth(1)).toContainText('Subcontractor');
  await expect(panel.getByRole('list', { name: 'Supplier class legend' }).locator('li').nth(0))
    .toContainText('Creditor');

  // Supplier class A–Z orders buckets by class name; for JPY that ranks Creditor
  // before Subcontractor, reversing the highest-first negative ordering.
  await bucketSort.selectOption('amount:desc');
  await expect(chartBars.nth(0)).toHaveAttribute('data-bucket', 'SUBCONTRACTOR');
  await expect(chartBars.nth(1)).toHaveAttribute('data-bucket', 'CREDITOR');
  await bucketSort.selectOption('bucket:asc');
  await expect(chartBars.nth(0)).toHaveAttribute('data-bucket', 'CREDITOR');
  await expect(chartBars.nth(1)).toHaveAttribute('data-bucket', 'SUBCONTRACTOR');
  await expect(jpyTable.locator('tbody tr').nth(0)).toContainText('Creditor');
  await expect(jpyTable.locator('tbody tr').nth(1)).toContainText('Subcontractor');
  await bucketSort.selectOption('amount:desc');

  // An explicitly selected group is preserved when it stays visible under a new sort.
  await panel.getByRole('button', { name: 'S001 · Local · JPY' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await groupSort.selectOption('currency:asc');
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'S001 · Document · BHD' })).toHaveAttribute('aria-pressed', 'false');
  await groupSort.selectOption('invoiced:desc');

  // Rows tab shows the same sorted groups and buckets and keeps the controls visible.
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByLabel('Sort groups by')).toBeVisible();
  await expect(panel.getByLabel('Sort supplier classes by')).toBeVisible();
  await expect(panel.getByText(
    'Showing 4 supplier class rows in 2 groups, ordered by the selected sort. All rows are shown; there is no paging.',
  )).toBeVisible();
  const rowGroups = panel.locator('.supplier-classes-row-group');
  await expect(rowGroups.nth(0)).toContainText('S001 · Document · BHD');
  await expect(rowGroups.nth(1)).toContainText('S001 · Local · JPY');
  await panel.getByLabel('Sort groups by').selectOption('invoiced:asc');
  await expect(rowGroups.nth(0)).toContainText('S001 · Local · JPY');
  await panel.getByLabel('Sort supplier classes by').selectOption('amount:asc');
  await expect(rowGroups.nth(0).locator('tbody tr').nth(0)).toContainText('Creditor');
  await expect(rowGroups.nth(0).locator('tbody tr').nth(0)).toContainText('-100.5000');
  await expect(rowGroups.nth(0).locator('tbody tr').nth(1)).toContainText('Subcontractor');
});

test('Spend by supplier class explains narrowing the range when the request exceeds the row limit', async ({ page }) => {
  await mockInvoiced(page, {
    onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText(/supplier-class request pinned to this version/)).toBeVisible();
  await expect(panel.getByText(/supplier-class breakdown is too large/i)).toBeVisible();
  await expect(panel.getByText(/Narrow the supported posting-date range and retry/)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })).toHaveCount(0);
});

test('Spend by supplier class shows the not-published state on 424 and never requests the breakdown', async ({ page }) => {
  const record = await mockInvoiced(page, {
    onSummary: async () => ({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not loaded yet' } } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  expect(record.supplierUrls).toHaveLength(0);
});

test('Spend by supplier class keeps an empty result unknown rather than showing zero', async ({ page }) => {
  await mockInvoiced(page, {
    onSummary: async () => ({ json: { ...summary, version: 22, readiness: 'no-data', totals: [] } }),
    onSupplier: async () => ({ json: { version: 22, not_published: [], groups: [] } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText(/No supplier class amounts in this scope\. An empty result does not establish a zero amount\./)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.locator('.supplier-classes-figure')).toHaveCount(0);
  await expect(panel.getByText('0.000000', { exact: true })).toHaveCount(0);
});

test('Spend by supplier class withholds values on a version change and recovers on refresh', async ({ page }) => {
  let calls = 0;
  await mockInvoiced(page, {
    onSupplier: async () => {
      calls += 1;
      return calls === 1
        ? { status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } }
        : { json: supplierSpend };
    },
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByRole('alert')).toContainText('data version changed');
  await expect(panel.getByRole('alert')).toContainText('Previous values are withheld');
  await expect(panel.getByText('BHD 777.12')).toHaveCount(0);
  await panel.getByRole('alert').getByRole('button', { name: 'Refresh report' }).click();
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Supplier class legend' })).toContainText('BHD 777.12');
});

test('Spend by supplier class names companies the service has not published', async ({ page }) => {
  await mockInvoiced(page, {
    onSupplier: async () => ({ json: { ...supplierSpend, not_published: ['S002'] } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText('Supplier classes not published for: S002.')).toBeVisible();
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Supplier class legend' })).toContainText('BHD 777.12');
});

test('Spend by supplier class keeps the exact class rows on Rows and points Exports at the Invoiced report', async ({ page }) => {
  await mockInvoiced(page);
  const panel = await openSupplierClasses(page);
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('Synthetic calculation · not certified or reconciled to SAP')).toBeVisible();
  await expect(panel.getByText(
    'Showing 4 supplier class rows in 2 groups, ordered by the selected sort. All rows are shown; there is no paging.',
  )).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001.*Document.*BHD/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001.*Local.*JPY/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class rows for S001, Document basis, BHD' })
    .getByRole('row', { name: /^S001 DOCUMENT BHD Creditor .*Creditor: BHD 777\.12.*exact source 777\.123400.*Invoiced group total: BHD 1,200\.00.*exact source 1200\.000000/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class rows for S001, Local basis, JPY' })
    .getByRole('row', { name: /^S001 LOCAL JPY Subcontractor .*Subcontractor: JPY.*exact source -24\.7500.*Invoiced group total: JPY.*exact source -125\.2500/ })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText(/Invoiced export covers invoice Lines,\s+not supplier-class buckets/)).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Open the Invoiced report' }))
    .toHaveAttribute('href', '#/report/invoiced');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Export Excel' })).toHaveCount(0);
});

test('Spend by supplier class target report shell: back link, question, date semantics, coverage, basis control, loaded search and Continue exploring', async ({ page }) => {
  await mockInvoiced(page);
  const panel = await openSupplierClasses(page);

  await expect(panel.locator('a.report-frame-back')).toContainText('Suppliers');
  await expect(panel.locator('a.report-frame-back')).toHaveAttribute('href', '#/area/suppliers');
  const pin = panel.getByRole('button', { name: 'Pin Spend by supplier class' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Spend by supplier class' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Spend by supplier class' }).click();
  await expect(panel.getByRole('button', { name: /Definition/ })).toBeVisible();
  await panel.getByRole('button', { name: /Definition/ }).click();
  const definition = page.getByRole('dialog');
  await expect(definition.getByText('Spend by supplier class', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'Which supplier groups account for spend?' })).toBeVisible();
  await expect(panel.getByText(/Posting date . 1 Jan 2026 to 31 Mar 2026 inclusive/)).toBeVisible();
  await expect(panel.getByText(/Published data . version 21/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'On-screen only' })).toHaveCount(0);
  await expect(panel.getByText('On-screen only')).toBeVisible();

  const coverage = panel.getByRole('button', { name: '1 / 1 reporting' });
  await coverage.click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText('S001')).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  const basis = panel.getByRole('group', { name: 'Currency basis' });
  await expect(basis.getByRole('button', { name: 'Company' })).toHaveAttribute('aria-pressed', 'true');
  await basis.getByRole('button', { name: 'Document' }).click();
  await basis.getByRole('button', { name: 'Company' }).click();
  await expect(basis.getByRole('button', { name: 'Company' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('JPY');
  await basis.getByRole('button', { name: 'Document' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Document · BHD' })).toHaveAttribute('aria-pressed', 'true');

  await expect(panel.getByText('4 supplier class rows in 2 groups loaded')).toBeVisible();
  const search = panel.getByLabel('Search loaded rows');
  await search.fill('Unclassified');
  await expect(panel.getByRole('button', { name: 'S001 · Document · BHD' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toBeVisible();

  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Suppliers by PO count' })).toHaveAttribute('href', '#/report/supplier-po-counts');
  await expect(panel.getByRole('link', { name: 'Invoiced', exact: true })).toHaveAttribute('href', '#/report/invoiced');
});
