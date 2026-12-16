import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const invoice = {
  readiness: 'ready', version: 21, covered_from: '2026-03-01', covered_to: '2026-03-31', not_published: [],
  totals: [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.00', lines: 2 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'NON_PO', total: '-125.2500', lines: 1 },
  ],
};
const supplier = { version: 21, not_published: [], groups: [
  { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', invoiced: '1200.00', buckets: [{ bucket: 'CREDITOR', amount: '777.123400' }] },
  { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', invoiced: '-125.2500', buckets: [{ bucket: 'UNCLASSIFIED', amount: '-125.2500' }] },
] };
const group = { version: 34, company_code: 'S001', category: 'Equipment', basis: 'DOCUMENT', currency: 'BHD', open_commitment: '9007199254740993.125000', line_count: 2 };
const count = { version: 9, company_code: 'S001', date_from: '2026-01-01', date_to: '2026-03-31', po_headers: 3, po_lines: 4 };

async function routes(page, { summary = invoice, supplierSpend = supplier, groups = [group], companies = [count], onGroups, onSupplier, record = {} } = {}) {
  await page.route('**/odata/v4/invoiced/summary**', async (route) => {
    record.invoiceUrl = route.request().url();
    await route.fulfill({ json: summary });
  });
  await page.route('**/odata/v4/open-commitment/Groups**', async (route) => {
    const url = new URL(route.request().url());
    record.groupUrls ??= [];
    record.groupUrls.push(url.href);
    const body = onGroups ? await onGroups(url, record) : { value: groups };
    await route.fulfill(body.status ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) } : { json: body });
  });
  await page.route('**/odata/v4/invoiced/supplierSpend**', async (route) => {
    record.supplierUrl = route.request().url();
    const body = onSupplier ? await onSupplier(new URL(record.supplierUrl)) : { json: supplierSpend };
    await route.fulfill(body.status ? { status: body.status, contentType: 'application/json', body: JSON.stringify(body.json) } : { json: body.json });
  });
  await page.route('**/odata/v4/po-counts/Companies**', async (route) => {
    record.countsUrl = route.request().url();
    await route.fulfill({ json: { value: companies } });
  });
  return record;
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openToday(page, { to = '2026-03-31' } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001' }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill(to);
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Today overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible();
}

for (const theme of ['light', 'dark']) {
  test(`Today uses scoped exact service values and remains accessible in ${theme} theme`, async ({ page }) => {
    const record = await routes(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await openToday(page);
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();

    await expect(page.getByText('Applied companies: S001.')).toBeVisible();
    await expect(page.getByText(/Invoiced follows the selected posting dates \(2026-01-01 to 2026-03-31\)/)).toBeVisible();
    await expect(page.getByText(/Each measure has its own version\. There is no shared cross-service snapshot\./)).toBeVisible();
    await expect(page.getByText('Invoiced version 21')).toBeVisible();
    await expect(page.getByText('Open Commitment version 34')).toBeVisible();
    await expect(page.getByText('PO counts version 9')).toBeVisible();
    await expect(page.getByText('9007199254740993.125000')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Invoiced exact totals' }).getByRole('cell', { name: '-125.2500', exact: true })).toBeVisible();
    await expect(page.getByText('1200.00')).toBeVisible();
    await expect(page.getByText('777.123400')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Supplier class exact amounts' }).getByRole('cell', { name: '-125.2500', exact: true })).toBeVisible();
    await expect(page.getByText(/dashboard dates are not applied\./i)).toHaveCount(2);
    await expect(page.getByText('2026-01-01', { exact: true })).toBeVisible();
    await expect(page.getByText('2026-03-31', { exact: true })).toBeVisible();
    const unavailable = page.getByRole('region', { name: 'Other dashboard areas' });
    for (const label of ['Ordered summary', 'Paid summary', 'Needs your attention', 'Where work is waiting']) {
      await expect(unavailable.getByRole('heading', { name: label })).toBeVisible();
      await expect(unavailable.getByText('Not available from the current published services.')).toHaveCount(4);
    }
    expect(record.invoiceUrl).toContain("companies='S001'");
    expect(record.invoiceUrl).toContain('date_from=2026-01-01');
    expect(record.invoiceUrl).toContain('date_to=2026-03-31');
    expect(record.supplierUrl).toContain("companies='S001'");
    expect(record.supplierUrl).toContain('date_from=2026-01-01');
    expect(record.supplierUrl).toContain('date_to=2026-03-31');
    expect(record.supplierUrl).toContain('expected_version=21');
    expect(record.groupUrls[0]).toContain('companies=S001');
    expect(record.groupUrls[0]).not.toContain('expected_version');
    expect(record.groupUrls[0]).not.toContain('company_name');
    expect(record.countsUrl).toContain('companies=S001');
    expect(new URL(record.countsUrl).searchParams.get('$filter')).toBeNull();
    expect(record.countsUrl).not.toContain('company_name');

    await page.addScriptTag({ content: axe.source });
    const overview = page.getByRole('region', { name: 'Today overview' });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await overview.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(await overview.evaluate((el) => el.clientWidth));
      for (const name of ['Invoiced exact totals', 'Open Commitment groups', 'PO count coverage by company']) {
        const table = overview.getByRole('region', { name });
        await table.evaluate((el) => { el.scrollLeft = 0; });
        await table.focus();
        await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      }
      const violations = await overview.evaluate(async (el) => (await axe.run(el)).violations.map(({ id }) => id));
      expect(violations, `${theme} at ${width}px`).toEqual([]);
    }
  });
}

test('empty service results stay unknown rather than displaying zero', async ({ page }) => {
  await routes(page, {
    summary: { ...invoice, version: 22, readiness: 'no-data', covered_from: null, covered_to: null, totals: [] },
    supplierSpend: { version: 22, not_published: [], groups: [] }, groups: [], companies: [],
  });
  await openToday(page);
  await expect(page.getByText('No invoices were returned for this selection.')).toBeVisible();
  await expect(page.getByText(/published coverage: unavailable/)).toBeVisible();
  await expect(page.getByText(/published coverage: null/)).toHaveCount(0);
  await expect(page.getByText(/No row version was returned; publication state is unknown/)).toHaveCount(2);
  await expect(page.getByText('An empty response does not establish a zero total.')).toHaveCount(4);
  await expect(page.getByText('$0')).toHaveCount(0);
});

test('partial Invoiced coverage shows selected, published, and included date intervals', async ({ page }) => {
  await routes(page, { summary: { ...invoice, readiness: 'partial', covered_from: '2026-03-01', covered_to: '2026-03-31' } });
  await openToday(page, { to: '2026-03-15' });
  const invoiced = page.getByRole('region', { name: 'Invoiced' });
  await expect(invoiced.getByText(/selected posting dates: 2026-01-01 to 2026-03-15 · published coverage: 2026-03-01 to 2026-03-31/)).toBeVisible();
  await expect(invoiced.getByText('Partial coverage · included overlap: 2026-03-01 to 2026-03-15.')).toBeVisible();
});

test('a supplier-class version conflict withholds the whole Invoiced snapshot', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 409, json: { error: { code: 'VersionChanged', message: 'Changed' } } }) });
  await openToday(page);
  const invoicedSection = page.getByRole('region', { name: 'Invoiced' });
  await expect(invoicedSection.getByRole('alert')).toContainText('previous values are withheld');
  await expect(invoicedSection.getByText('1200.00')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Open Commitment' }).getByText('Equipment')).toBeVisible();
  await expect(page.getByRole('region', { name: 'PO count coverage' }).getByText('S001')).toBeVisible();
});

test('TooManyRows keeps the Invoiced summary and explains how to narrow supplier classes', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 422, json: { error: { code: 'TooManyRows', message: 'Supplier scope exceeds limit' } } }) });
  await openToday(page);
  const invoicedSection = page.getByRole('region', { name: 'Invoiced' });
  await expect(invoicedSection.getByText('Invoiced version 21')).toBeVisible();
  await expect(invoicedSection.getByRole('region', { name: 'Invoiced exact totals' }).getByRole('cell', { name: '1200.00', exact: true })).toBeVisible();
  await expect(invoicedSection.getByText(/supplier-class breakdown exceeds the service row limit/i)).toBeVisible();
  await expect(invoicedSection.getByText(/narrow the supported Invoiced posting-date range and retry/i)).toBeVisible();
  await expect(invoicedSection.getByRole('region', { name: 'Supplier class exact amounts' })).toHaveCount(0);
});

test('supplier breakdown 503 preserves the successful Invoiced summary', async ({ page }) => {
  await routes(page, { onSupplier: async () => ({ status: 503, json: { error: { message: 'Temporarily unavailable' } } }) });
  await openToday(page);
  const invoicedSection = page.getByRole('region', { name: 'Invoiced' });
  await expect(invoicedSection.getByText('Invoiced version 21')).toBeVisible();
  await expect(invoicedSection.getByRole('region', { name: 'Invoiced exact totals' }).getByRole('cell', { name: '1200.00', exact: true })).toBeVisible();
  await expect(invoicedSection.getByRole('alert')).toContainText('Supplier-class breakdown could not be loaded');
  await expect(invoicedSection.getByRole('alert')).toContainText('The Invoiced summary remains available.');
  await expect(invoicedSection.getByRole('region', { name: 'Supplier class exact amounts' })).toHaveCount(0);
});

test('Open Commitment later pages pin their own version and withhold stale rows on 409', async ({ page }) => {
  let firstPage = true;
  const manyGroups = Array.from({ length: 50 }, (_, index) => ({ ...group, category: `Category ${index}` }));
  const record = await routes(page, { onGroups: async (url) => {
    if (url.searchParams.get('$skip') === '50') return { status: 409, json: { error: { code: 'VersionChanged', message: 'Changed' } } };
    if (firstPage) { firstPage = false; return { value: manyGroups }; }
    return { value: [{ ...group, version: 35, category: 'Refreshed category' }] };
  } });
  await openToday(page);
  await expect(page.getByRole('button', { name: 'More groups' })).toBeVisible();
  await page.getByRole('button', { name: 'More groups' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Open Commitment data version changed' })).toBeVisible();
  expect(record.groupUrls[1]).toContain('expected_version=34');
  expect(record.groupUrls[1]).toContain('$skip=50');
  await expect(page.getByText('Category 0', { exact: true })).toHaveCount(0);
  await page.getByRole('alert').getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Open Commitment version 35')).toBeVisible();
  await expect(page.getByText('Refreshed category')).toBeVisible();
});

test('a published-service error has a retry and does not hide other sections', async ({ page }) => {
  let calls = 0;
  await routes(page, { onGroups: async () => {
    calls += 1;
    return calls === 1 ? { status: 503, json: { error: { message: 'Temporarily unavailable' } } } : { value: [{ ...group, version: 35 }] };
  } });
  await openToday(page);
  const error = page.getByRole('alert').filter({ hasText: 'Open Commitment could not be loaded' });
  await expect(error).toBeVisible();
  await expect(page.getByText('Invoiced version 21')).toBeVisible();
  await error.getByRole('button', { name: 'Refresh report' }).click();
  await expect(page.getByText('Open Commitment version 35')).toBeVisible();
});
