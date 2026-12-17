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
  await expect(panel.getByText('Published coverage: 2026-03-01 to 2026-03-31')).toBeVisible();
  await expect(panel.getByText('1200.000000 BHD')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Supplier class legend' }).getByText('777.123400 BHD')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })
    .getByRole('row', { name: 'S001 DOCUMENT BHD Creditor 777.123400 1200.000000' })).toBeVisible();
  await expect(panel.getByText('-125.2500 JPY')).toHaveCount(0);
  await expect(panel.locator('.headline-band')).toContainText('BHD');
  await expect(panel.locator('.headline-band')).not.toContainText('JPY');
  expect(record.summaryUrls[0]).toContain("companies='S001'");
  expect(record.summaryUrls[0]).toContain('date_from=2026-01-01');
  expect(record.summaryUrls[0]).toContain('date_to=2026-03-31');
  expect(record.supplierUrls[0]).toContain("companies='S001'");
  expect(record.supplierUrls[0]).toContain('date_from=2026-01-01');
  expect(record.supplierUrls[0]).toContain('date_to=2026-03-31');
  expect(record.supplierUrls[0]).toContain('expected_version=21');

  await panel.getByRole('button', { name: 'S001 · Local · JPY' }).click();
  await expect(panel.getByRole('button', { name: 'S001 · Local · JPY' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByText('-125.2500 JPY')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Supplier class legend' }).getByText('-100.5000 JPY')).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })
    .getByRole('row', { name: 'S001 LOCAL JPY Creditor -100.5000 -125.2500' })).toBeVisible();
  await expect(panel.getByText('777.123400 BHD')).toHaveCount(0);
  await expect(panel.getByText('1200.000000 BHD')).toHaveCount(0);
  await expect(panel.locator('.headline-band')).toHaveCount(1);
  await expect(panel.locator('.headline-band')).toContainText('JPY');
  await expect(panel.locator('.headline-band')).not.toContainText('BHD');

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
  expect(await violations(panel)).toEqual([]);
});

test('Spend by supplier class explains narrowing the range when the request exceeds the row limit', async ({ page }) => {
  await mockInvoiced(page, {
    onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText(/supplier-class request pinned to this version/)).toBeVisible();
  await expect(panel.getByText(/supplier-class request exceeds the service row limit/i)).toBeVisible();
  await expect(panel.getByText(/Narrow the supported posting-date range and retry/)).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Supplier class amounts table' })).toHaveCount(0);
});

test('Spend by supplier class shows the not-published state on 424 and never requests the breakdown', async ({ page }) => {
  const record = await mockInvoiced(page, {
    onSummary: async () => ({ status: 424, json: { error: { code: 'SourceNotPublished', message: 'Not loaded yet' } } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText('Not loaded yet. No published data is available for this selection.')).toBeVisible();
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
  await expect(panel.locator('.headline-band')).toHaveCount(0);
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
  await expect(panel.getByText('777.123400 BHD')).toHaveCount(0);
  await panel.getByRole('alert').getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('777.123400 BHD')).toBeVisible();
});

test('Spend by supplier class names companies the service has not loaded yet', async ({ page }) => {
  await mockInvoiced(page, {
    onSupplier: async () => ({ json: { ...supplierSpend, not_published: ['S002'] } }),
  });
  const panel = await openSupplierClasses(page);
  await expect(panel.getByText('Supplier classes not loaded yet for: S002.')).toBeVisible();
  await expect(panel.getByText('777.123400 BHD')).toBeVisible();
});

test('Spend by supplier class keeps the exact class rows on Rows and points Exports at the Invoiced report', async ({ page }) => {
  await mockInvoiced(page);
  const panel = await openSupplierClasses(page);
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText('Synthetic calculation · not certified or reconciled to SAP')).toBeVisible();
  await expect(panel.getByText(
    'Showing 4 supplier class rows in 2 groups, as returned. All rows are shown; there is no paging.',
  )).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001.*Document.*BHD/ })).toBeVisible();
  await expect(panel.getByRole('heading', { name: /S001.*Local.*JPY/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class rows for S001, Document basis, BHD' })
    .getByRole('row', { name: 'S001 DOCUMENT BHD Creditor 777.123400 1200.000000' })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Supplier class rows for S001, Local basis, JPY' })
    .getByRole('row', { name: 'S001 LOCAL JPY Subcontractor -24.7500 -125.2500' })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByText(/Invoiced export covers invoice Lines,\s+not supplier-class buckets/)).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Open the Invoiced report' }))
    .toHaveAttribute('href', '#/report/invoiced');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Export Excel' })).toHaveCount(0);
});
