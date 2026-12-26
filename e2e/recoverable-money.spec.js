import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 7;

const coverage = [
  {
    version: VERSION, company_code: 'S001', as_of: '2025-06-30', duplicate_window_days: 90,
    source_items: 8, items_after_as_of: 1, normal_items: 6, special_gl_items: 1, excluded_no_supplier: 0,
    duplicate_docs_no_reference: 1, duplicate_docs_reversal_linked: 0, duplicate_docs_non_positive: 0,
    duplicate_docs_mixed: 0, duplicate_groups: 1, duplicate_documents: 2, credit_items: 1, advance_items: 1,
  },
  {
    version: VERSION, company_code: 'S002', as_of: '2025-06-30', duplicate_window_days: 90,
    source_items: 2, items_after_as_of: 0, normal_items: 0, special_gl_items: 2, excluded_no_supplier: 0,
    duplicate_docs_no_reference: 0, duplicate_docs_reversal_linked: 0, duplicate_docs_non_positive: 0,
    duplicate_docs_mixed: 0, duplicate_groups: 0, duplicate_documents: 0, credit_items: 0, advance_items: 1,
  },
];
const totals = [
  { version: VERSION, company_code: 'S001', category: 'DUPLICATE', currency: 'EUR', amount_text: '125.50', item_count: 1 },
  { version: VERSION, company_code: 'S001', category: 'CREDIT', currency: 'EUR', amount_text: '40.25', item_count: 1 },
  { version: VERSION, company_code: 'S001', category: 'ADVANCE', currency: 'EUR', amount_text: '100.00', item_count: 1 },
  { version: VERSION, company_code: 'S002', category: 'ADVANCE', currency: 'JPY', amount_text: '1200', item_count: 1 },
];
const duplicates = [
  {
    version: VERSION, company_code: 'S001', group_no: 1, supplier_id: 'V0001', invoice_reference: 'INV-100',
    currency: 'EUR', document_amount: '125.50', duplicate_amount: '125.50', document_count: 2,
    first_posting_date: '2025-01-10', last_posting_date: '2025-01-20',
    documents: '20251000000001 20251000000002', documents_truncated: false,
  },
];
const credits = [
  {
    version: VERSION, company_code: 'S001', document_key: '20251000000003', line_key: '001', supplier_id: 'V0002',
    posting_date: '2025-05-10', currency: 'EUR', amount_text: '40.25',
  },
];
const advances = [
  {
    version: VERSION, company_code: 'S001', document_key: '20251000000004', line_key: '001', supplier_id: 'V0003',
    posting_date: '2025-05-15', currency: 'EUR', amount_text: '100.00', special_gl: 'A',
  },
  {
    version: VERSION, company_code: 'S002', document_key: '20253000000001', line_key: '001', supplier_id: 'V0004',
    posting_date: '2025-06-01', currency: 'JPY', amount_text: '1200', special_gl: 'A',
  },
];
const fixtures = { Coverage: coverage, Totals: totals, Duplicates: duplicates, Credits: credits, Advances: advances };

async function mockRecoverable(page, options = {}) {
  const requests = [];
  let currentVersion = options.version ?? VERSION;
  let failedOnce = false;
  await page.route(/\/odata\/v4\/recoverable-money\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const entity = path.split('/').pop();
    requests.push({ path, entity, query: url.searchParams });
    if (options.unpublished) {
      return route.fulfill({
        status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }),
      });
    }
    if (options.failTotalsOnce && entity === 'Totals' && !failedOnce) {
      failedOnce = true;
      return route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
      });
    }
    const expected = url.searchParams.get('expected_version');
    if (expected && expected !== String(currentVersion)) {
      return route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published publication changed' } }),
      });
    }
    const source = options.coverage && entity === 'Coverage' ? options.coverage : fixtures[entity];
    if (!source) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    const selected = url.searchParams.get('companies');
    const rows = source.map((row) => ({ ...row, version: currentVersion }));
    const scoped = !selected || selected === 'all'
      ? rows
      : rows.filter((row) => selected.split(',').includes(row.company_code));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: scoped }) });
  });
  return { requests, setVersion(next) { currentVersion = next; } };
}

async function openScope(page) {
  await page.locator('.scope-summary').click();
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function applyCompanies(page, companies) {
  for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
}

async function openRecoverable(page, companies = ['S001', 'S002']) {
  await page.goto('/#/report/recoverable-money');
  await expect(page.getByRole('heading', { level: 1, name: 'Recoverable money' })).toBeVisible();
  await openScope(page);
  await applyCompanies(page, companies);
  await expect(page.getByRole('region', { name: 'Recoverable money report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el))
  .violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('ready publication shows possible-only labels, server totals by currency, candidate lists and coverage', async ({ page }) => {
  const mock = await mockRecoverable(page);
  await openRecoverable(page);
  const panel = page.getByRole('region', { name: 'Recoverable money report' });

  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');
  await expect(panel.getByRole('heading', { name: 'Where might money be tied up in duplicate invoices, unused credits or advances?' })).toBeVisible();
  await expect(panel.getByText('Possible — Finance must check', { exact: true }).first()).toBeVisible();
  await expect(panel.getByText(/possible matches and open items only, not confirmed duplicates, credits, advances or savings/i)).toBeVisible();
  await expect(panel.getByText(/Group EUR is not built for this report/i)).toBeVisible();
  await expect(panel.getByText('Synthetic calculation · not certified or reconciled to SAP', { exact: true })).toBeVisible();
  await expect(panel.getByText('Data version 7', { exact: true })).toBeVisible();
  await expect(panel.locator('.recoverable-money-intro')).toContainText('As of 30 Jun 2025');
  await expect(panel.locator('.recoverable-money-intro').getByText('Data version 7', { exact: true })).toBeVisible();
  await expect(panel.locator('.recoverable-money-figure').getByText('As of 30 Jun 2025 · Data version 7', { exact: true })).toBeVisible();
  await expect(panel.getByText('As of date not available')).toHaveCount(0);
  await expect(page.locator('.report-asof')).toHaveText('As of 30 Jun 2025');
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText(/duplicate window: inclusive 90 days/i)).toBeVisible();
  await expect(panel.getByText(/dashboard date range does not filter it/i)).toBeVisible();
  await expect(panel.getByText(/never confirmed duplicates, credits, advances or savings/i).first()).toBeVisible();
  await expect(panel.getByText(/1 possible duplicate group/)).toBeVisible();
  await expect(panel.getByText(/Server totals by company, category and document currency; currencies are never added together/i)).toBeVisible();

  await expect(panel.getByText(/Rows counted are duplicate candidate groups for possible duplicates and individual items for credits and advances/i)).toBeVisible();
  const totalsTable = panel.getByRole('region', { name: 'Possible recoverable amounts totals table' });
  await expect(totalsTable.getByRole('columnheader', { name: 'Rows counted' })).toBeVisible();
  await expect(totalsTable.getByRole('row', { name: /S001.*Possible duplicate supplier invoices.*EUR.*Duplicate groups: 1.*125\.50/ })).toBeVisible();
  await expect(totalsTable.getByRole('row', { name: /S001.*Possible unused supplier credits.*EUR.*Credit items: 1.*40\.25/ })).toBeVisible();
  await expect(totalsTable.getByRole('row', { name: /S001.*Possible unused supplier advances.*EUR.*Advance items: 1.*100\.00/ })).toBeVisible();
  await expect(totalsTable.getByRole('row', { name: /S002.*Possible unused supplier advances.*JPY.*Advance items: 1.*1,200/ })).toBeVisible();

  const duplicateTable = panel.getByRole('region', { name: 'Possible duplicate supplier invoices table' });
  await expect(duplicateTable.getByRole('row', { name: /S001.*V0001.*INV-100.*EUR.*125\.50.*125\.50.*2.*10 Jan 2025 to 20 Jan 2025.*20251000000001 20251000000002/ })).toBeVisible();

  const creditTable = panel.getByRole('region', { name: 'Possible unused supplier credits table' });
  await expect(creditTable.getByRole('row', { name: /S001.*V0002.*20251000000003.*001.*10 May 2025.*EUR.*40\.25/ })).toBeVisible();
  const advanceTable = panel.getByRole('region', { name: 'Possible unused supplier advances table' });
  await expect(advanceTable.getByRole('row', { name: /S001.*V0003.*20251000000004.*001.*15 May 2025.*EUR.*100\.00/ })).toBeVisible();
  await expect(advanceTable.getByRole('row', { name: /S002.*V0004.*20253000000001.*001.*1 Jun 2025.*JPY.*1,200/ })).toBeVisible();

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const coverageTable = panel.getByRole('region', { name: 'Recoverable money coverage and exclusions table' });
  await expect(panel.getByRole('heading', { name: 'Coverage and exclusions' })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: /S001.*30 Jun 2025.*90.*8.*1.*6.*1.*0.*1.*0.*0.*0.*1.*2.*1.*1/ })).toBeVisible();
  await expect(panel.getByText('All possible lists')).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Export not available', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Recoverable money has no export function/i)).toBeVisible();

  expect(mock.requests.some((request) => request.entity === 'Coverage')).toBe(true);
  expect(mock.requests.some((request) => request.entity === 'Totals' && request.query.get('expected_version') === String(VERSION))).toBe(true);
  expect(mock.requests.some((request) => request.entity === 'Duplicates' && request.query.get('expected_version') === String(VERSION))).toBe(true);
  expect(mock.requests.some((request) => request.entity === 'Credits' && request.query.get('expected_version') === String(VERSION))).toBe(true);
  expect(mock.requests.some((request) => request.entity === 'Advances' && request.query.get('expected_version') === String(VERSION))).toBe(true);
});

test('per-company as-of dates are listed from the coverage rows, never a dash or a guessed date', async ({ page }) => {
  const differing = coverage.map((row) => (row.company_code === 'S002' ? { ...row, as_of: '2025-05-31' } : row));
  await mockRecoverable(page, { coverage: differing });
  await openRecoverable(page);
  const panel = page.getByRole('region', { name: 'Recoverable money report' });
  await expect(panel.locator('.recoverable-money-intro'))
    .toContainText('As of per company: S001 30 Jun 2025; S002 31 May 2025');
  await expect(panel.getByText('As of date not available')).toHaveCount(0);
  await expect(page.locator('.report-asof')).toHaveText('As of per company: S001 30 Jun 2025; S002 31 May 2025');
  await expect(panel.locator('.recoverable-money-figure')).toContainText('As of per company: S001 30 Jun 2025; S002 31 May 2025');
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const coverageTable = panel.getByRole('region', { name: 'Recoverable money coverage and exclusions table' });
  await expect(coverageTable.getByRole('row', { name: /S001.*30 Jun 2025/ })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: /S002.*31 May 2025/ })).toBeVisible();
});

test('when the server returns no as-of date the page says so honestly and never invents a date', async ({ page }) => {
  const undated = coverage.map((row) => ({ ...row, as_of: null }));
  await mockRecoverable(page, { coverage: undated });
  await openRecoverable(page);
  const panel = page.getByRole('region', { name: 'Recoverable money report' });
  await expect(panel.locator('.recoverable-money-intro')).toContainText('As of date not available');
  await expect(panel.locator('.recoverable-money-figure')).toContainText('As of date not available');
  await expect(page.locator('.report-asof')).toHaveText('As of date not available');
  await expect(panel.getByText(/As of: Not available|As of —/)).toHaveCount(0);
  await expect(panel.locator('.recoverable-money-intro').getByText('Data version 7', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('region', { name: 'Recoverable money coverage and exclusions table' })).toBeVisible();
});

test('unpublished selection shows the honest state and no rows', async ({ page }) => {
  await mockRecoverable(page, { unpublished: true });
  await openRecoverable(page);
  const panel = page.getByRole('region', { name: 'Recoverable money report' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Missing publication is not an empty result and does not mean zero/i)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Possible recoverable amounts totals table' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Possible duplicate supplier invoices table' })).toHaveCount(0);
});

test('a version conflict withholds values until refresh and then loads the pinned publication', async ({ page }) => {
  const mock = await mockRecoverable(page, { failTotalsOnce: true });
  await openRecoverable(page);
  const panel = page.getByRole('region', { name: 'Recoverable money report' });
  await expect(panel.getByText(/Stale data/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Possible recoverable amounts totals table' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByRole('region', { name: 'Possible recoverable amounts totals table' })).toBeVisible();
  await expect(panel.getByText('Data version 7', { exact: true })).toBeVisible();
  expect(mock.requests.filter((request) => request.entity === 'Coverage').length).toBeGreaterThanOrEqual(2);
});
