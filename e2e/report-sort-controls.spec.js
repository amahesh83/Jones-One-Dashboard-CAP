// Visible Sort by select on the shared ReportRows table: default descending
// date order, both directions for every sortable column, server $orderby
// updates for the select and column headers, and accessible markup.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const summary = {
  readiness: 'ready',
  version: 41,
  covered_from: '2026-01-01',
  covered_to: '2026-03-31',
  not_published: [],
  totals: [{ company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '30.00', lines: 3 }],
};

const lines = [
  {
    company_code: 'S001', posting_date: '2026-02-03', document_key: 'DOC-A', line_key: '1', origin: 'PO',
    net_document: '10.00', currency_document: 'BHD', net_local: '20.00', currency_local: 'BHD',
  },
  {
    company_code: 'S002', posting_date: '2026-01-02', document_key: 'DOC-B', line_key: '2', origin: 'PO',
    net_document: '30.00', currency_document: 'BHD', net_local: '40.00', currency_local: 'BHD',
  },
  {
    company_code: 'S001', posting_date: '2026-03-05', document_key: 'DOC-C', line_key: '3', origin: 'NON_PO',
    net_document: '20.00', currency_document: 'BHD', net_local: '50.00', currency_local: 'BHD',
  },
];

async function openInvoicedRows(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

test('shared Rows exposes an accessible Sort by select that drives server sorting', async ({ page }) => {
  const requests = [];
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ json: summary }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({
    json: { version: summary.version, not_published: [], groups: [] },
  }));
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const top = Number(url.searchParams.get('$top') ?? 50);
    const skip = Number(url.searchParams.get('$skip') ?? 0);
    return route.fulfill({ json: { '@odata.count': lines.length, value: lines.slice(skip, skip + top) } });
  });

  await page.goto('/#/report/invoiced/rows');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await openInvoicedRows(page);

  const rows = page.getByRole('region', { name: 'Rows', exact: true });
  const sortSelect = rows.getByLabel('Sort by');
  await expect(sortSelect).toBeVisible();
  expect(await sortSelect.evaluate((element) => element.tagName)).toBe('SELECT');
  await expect(sortSelect).toHaveValue('posting_date:desc');
  await expect(sortSelect.locator('option:checked')).toHaveText('Posted: latest first');
  await expect(sortSelect.locator('option')).toHaveText([
    'Company: A–Z', 'Company: Z–A',
    'Posted: latest first', 'Posted: earliest first',
    'Document: A–Z', 'Document: Z–A',
    'Line: A–Z', 'Line: Z–A',
    'Amount: highest first', 'Amount: lowest first',
    'Currency: A–Z', 'Currency: Z–A',
    'Local amount: highest first', 'Local amount: lowest first',
    'Local: A–Z', 'Local: Z–A',
  ]);

  expect(requests[0].searchParams.get('$orderby')).toBe('posting_date desc,company_code,document_key,line_key');
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Posted, descending/)).toBeVisible();

  // Selecting earliest first changes the select value, aria-sort, summary and server order.
  const postedAsc = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'posting_date,company_code,document_key,line_key');
  await sortSelect.selectOption('posting_date:asc');
  await postedAsc;
  await expect(sortSelect).toHaveValue('posting_date:asc');
  await expect(rows.getByRole('columnheader', { name: 'Posted' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByText(/Sorted by Posted, ascending/)).toBeVisible();

  // A numeric column lists highest first first, then lowest first.
  const amountDesc = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby')
      === 'net_document desc,company_code,posting_date,document_key,line_key');
  await sortSelect.selectOption('net_document:desc');
  await amountDesc;
  await expect(sortSelect).toHaveValue('net_document:desc');
  await expect(rows.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveAttribute('aria-sort', 'descending');
  await expect(rows.getByText(/Sorted by Amount, descending/)).toBeVisible();

  const amountAsc = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby')
      === 'net_document,company_code,posting_date,document_key,line_key');
  await sortSelect.selectOption('net_document:asc');
  await amountAsc;
  await expect(sortSelect).toHaveValue('net_document:asc');
  await expect(rows.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByText(/Sorted by Amount, ascending/)).toBeVisible();

  // Clicking a text column header starts A–Z and updates the select to match.
  const companyAsc = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'company_code,posting_date,document_key,line_key');
  await rows.getByRole('button', { name: 'Company' }).click();
  await companyAsc;
  await expect(sortSelect).toHaveValue('company_code:asc');
  await expect(rows.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByRole('columnheader', { name: 'Amount', exact: true })).toHaveAttribute('aria-sort', 'none');

  // The native select is focusable and the controls pass axe.
  await sortSelect.focus();
  await expect(sortSelect).toBeFocused();
  await page.addScriptTag({ content: axe.source });
  const violations = await rows.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({
      id, impact, help, targets: nodes.map((node) => node.target),
    }));
  });
  expect(violations).toEqual([]);
});
