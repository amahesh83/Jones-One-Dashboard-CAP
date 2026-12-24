// Company First report contracts for the two Suppliers screens: local date
// narrowing with Restore and full scope visible, signed currency-specific
// buckets, full-population PO ranking before paging, typed counts and
// responsive/keyboard operation. Synthetic mocks only; no SAP or business data.
import { expect, test } from '@playwright/test';

const summary = {
  readiness: 'ready', version: 31, covered_from: '2025-12-01', covered_to: '2025-12-31', not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.000000', lines: 2 }],
};
const spend = {
  version: 31, not_published: [],
  groups: [
    {
      company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.000000',
      buckets: [
        { bucket: 'CREDITOR', amount: '-125.2500' },
        { bucket: 'UNCLASSIFIED', amount: '0.000000' },
        { bucket: 'INTERCOMPANY', amount: '1325.2500' },
      ],
    },
    {
      company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '0.000000',
      buckets: [{ bucket: 'SUBCONTRACTOR', amount: '0.000000' }],
    },
  ],
};

const vendorRows = [
  { version: 41, company_code: 'S002', date_from: '2025-12-01', date_to: '2025-12-31', vendor_code: 'V002', currency: 'EUR', po_count: 5 },
  { version: 41, company_code: 'S001', date_from: '2025-12-01', date_to: '2025-12-31', vendor_code: 'V009', currency: 'EUR', po_count: 50 },
  { version: 41, company_code: 'S001', date_from: '2025-12-01', date_to: '2025-12-31', vendor_code: 'V001', currency: 'EUR', po_count: 50 },
  { version: 41, company_code: 'S001', date_from: '2025-12-01', date_to: '2025-12-31', vendor_code: 'V010', currency: 'USD', po_count: 100 },
  { version: 41, company_code: 'S001', date_from: '2025-12-01', date_to: '2025-12-31', vendor_code: 'V011', currency: 'EUR', po_count: null },
  ...Array.from({ length: 22 }, (_, index) => ({
    version: 41, company_code: 'S001', date_from: '2025-12-01', date_to: '2025-12-31',
    vendor_code: `V${String(100 + index)}`, currency: 'EUR', po_count: index + 1,
  })),
];

async function mockSuppliers(page, record = { summaryUrls: [], supplierUrls: [] }) {
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.summaryUrls.push(route.request().url());
    await route.fulfill({ json: summary });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record.supplierUrls.push(route.request().url());
    await route.fulfill({ json: spend });
  });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({
    json: { value: [{ code: 'S001', name: null }, { code: 'S002', name: null }] },
  }));
  await page.route(/\/odata\/v4\/po-counts\/Vendors/, async (route) => {
    const url = new URL(route.request().url());
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    await route.fulfill({ json: { value: skip === 0 ? vendorRows : [] } });
  });
  await page.route(/\/odata\/v4\/po-counts\/exportVendors\(/, (route) => route.fulfill({ status: 200, contentType: 'text/csv', body: 'synthetic' }));
  return record;
}

async function applyScope(page, { from = '2025-12-01', to = '2025-12-31' } = {}) {
  await page.locator('.scope-summary').click();
  const dialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(dialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByLabel('Posted from').fill(from);
  await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(dialog).toHaveCount(0);
}

const pageOverflow = (page) => page.evaluate(() => Math.max(
  globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth,
  globalThis.document.body.scrollWidth - globalThis.document.body.clientWidth,
));

test('supplier class date narrowing is local, keeps the full scope visible and Restore recovers the full range', async ({ page }) => {
  const record = await mockSuppliers(page);
  await page.goto('/#/report/supplier-classes');
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Spend by supplier class' });
  // AUD-69: the report opens on company currency; these figures are the document ones.
  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'Document', exact: true }).click();
  await expect(panel.locator('.supplier-classes-figure')).toContainText('BHD 1,200.00');
  await expect(panel.locator('.supplier-classes-figure')).toContainText('1200.000000');
  const table = panel.getByRole('region', { name: 'Supplier class amounts table' });
  await expect(table.getByRole('row', { name: /^S001 DOCUMENT BHD Creditor .*Creditor: BHD \(125\.25\).*exact source -125\.2500/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 DOCUMENT BHD Unclassified .*Unclassified: BHD 0\.00;.*status Published zero;.*exact source 0\.000000/ })).toBeVisible();
  await expect(panel.getByText(/Synthetic calculation · not certified or reconciled to SAP/)).toBeVisible();
  await panel.getByRole('button', { name: 'Narrow supplier-class dates' }).click();
  const form = panel.getByRole('form', { name: 'Narrow supplier-class dates' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Supplier-class dates from')).toBeFocused();
  await form.getByLabel('Supplier-class dates from').fill('2025-12-10');
  await form.getByLabel('Supplier-class dates to').fill('2025-12-20');
  await form.getByRole('button', { name: 'Apply' }).click();
  await expect(panel.getByText('Supplier classes show 10 Dec 2025 to 20 Dec 2025 (panel only). The dashboard scope and Invoiced summary still cover the full selection.')).toBeVisible();
  await expect(panel.getByText(/Posting date . 1 Dec 2025 to 31 Dec 2025 inclusive/)).toBeVisible();
  await expect.poll(() => record.supplierUrls.at(-1)).toContain('date_from=2025-12-10');
  await expect.poll(() => record.supplierUrls.at(-1)).toContain('date_to=2025-12-20');
  await expect(table.getByRole('row', {
    name: /^S001 DOCUMENT BHD Creditor .*Creditor: BHD \(125\.25\).*effective 10 Dec 2025 to 20 Dec 2025.*exact source -125\.2500/,
  })).toBeVisible();
  await panel.getByRole('button', { name: 'Restore full range' }).click();
  await expect.poll(() => record.supplierUrls.at(-1)).toContain('date_from=2025-12-01');
  await expect.poll(() => record.supplierUrls.at(-1)).toContain('date_to=2025-12-31');
  await expect(panel.getByText(/Supplier classes show/)).toHaveCount(0);
  await expect(table.getByRole('row', {
    name: /^S001 DOCUMENT BHD Creditor .*Creditor: BHD \(125\.25\).*effective 1 Dec 2025 to 31 Dec 2025.*exact source -125\.2500/,
  })).toBeVisible();
});

test('supplier PO count ranks full-population highest groups first with stable ties before paging and no spend claim', async ({ page }) => {
  await mockSuppliers(page);
  await page.goto('/#/report/supplier-po-counts');
  await applyScope(page);
  const panel = page.getByRole('region', { name: 'Suppliers by PO count' });
  const table = panel.getByRole('region', { name: 'Supplier PO counts table' });
  const firstRows = table.locator('tbody tr');
  await expect(firstRows).toHaveCount(20);
  await expect(firstRows.nth(0)).toContainText('V001');
  await expect(firstRows.nth(1)).toContainText('V009');
  await expect(firstRows.nth(2)).toContainText('V121');
  await expect(panel.getByText(/The service returns the full returned population highest PO count first before paging/)).toBeVisible();
  await expect(panel.getByText(/the sort control changes display order only/)).toBeVisible();
  await expect(panel.getByText(/Counts are never spend or share claims/)).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 V001 EUR 1 Dec 2025 – 31 Dec 2025 Distinct ORDERED POs: 50; status Published; exact source 50/ })).toBeVisible();
  await panel.getByLabel('Search loaded rows').fill('V011');
  await expect(table.getByRole('row', { name: /^S001 V011 EUR 1 Dec 2025 – 31 Dec 2025 Distinct ORDERED POs: No value was returned for this figure\. This is not zero\./ })).toBeVisible();
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'USD', exact: true })).toBeVisible();
});

test('supplier reports stay inside 320 and 1440 with no page overflow and keyboard-scrollable tables', async ({ page }) => {
  await mockSuppliers(page);
  await page.goto('/#/report/supplier-classes');
  await applyScope(page);
  const classes = page.getByRole('region', { name: 'Spend by supplier class' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `classes overflow at ${width}` }).toBeLessThanOrEqual(1);
    await expect(classes).toBeVisible();
  }
  await page.setViewportSize({ width: 320, height: 844 });
  const table = classes.getByRole('region', { name: 'Supplier class amounts table' });
  await table.focus();
  await table.press('ArrowRight');
  expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { globalThis.location.hash = '#/report/supplier-po-counts'; });
  const counts = page.getByRole('region', { name: 'Suppliers by PO count' });
  await expect(counts).toBeVisible();
  for (const [width, height] of [[320, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `PO counts overflow at ${width}` }).toBeLessThanOrEqual(1);
  }
});
