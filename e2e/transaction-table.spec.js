// Focused browser checks for the shared TransactionTable standard (S1).
// The real component is bundled with esbuild and mounted in a clean same-origin
// page with synthetic rows only; no app route, registry or service is changed.
// Covers offset/marker paging, server search/sort with complete-key tie-break,
// column picker/reset, states, export slot, responsive stacking, keyboard
// horizontal scroll, sticky header and light/dark axe contrast.
/* global window, document, getComputedStyle */
import { expect, test } from '@playwright/test';
import { build, stop } from 'esbuild';
import axe from 'axe-core';
import { fileURLToPath } from 'node:url';
import { waitForThemeSettled } from './theme-readiness.js';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
let bundlePromise;

function harnessBundle() {
  bundlePromise ??= build({
    stdin: {
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { TransactionTable } from './app/dashboard/transaction-table.jsx';

        const params = new URLSearchParams(window.__txnSearch || location.search);
        const STATE = params.get('state') || 'normal';
        const MODE = params.get('mode') === 'marker' ? 'marker' : 'offset';
        const DELAY = Number(params.get('delay') || 0);

        const COLUMNS = [
          { key: 'company_code', label: 'Company', required: true },
          { key: 'document_key', label: 'Document' },
          { key: 'line_key', label: 'Line' },
          { key: 'posting_date', label: 'Posted', kind: 'date' },
          { key: 'supplier_code', label: 'Supplier code' },
          { key: 'supplier_name', label: 'Supplier' },
          { key: 'description', label: 'Description' },
          { key: 'origin', label: 'Origin' },
          { key: 'category', label: 'Category' },
          { key: 'quantity', label: 'Quantity' },
          { key: 'net_amount', label: 'Net amount', amount: true, currencyField: 'currency' },
          { key: 'open_amount', label: 'Open amount', amount: true, currencyField: 'currency' },
          { key: 'delivery_date', label: 'Delivery date', optional: true },
          { key: 'plant', label: 'Plant', optional: true },
          { key: 'purchasing_group', label: 'Purchasing group', optional: true },
          { key: 'notes', label: 'Notes', optional: true },
        ];

        const SORT_SPEC = {
          allowed: ['company_code', 'document_key', 'line_key', 'posting_date', 'supplier_name', 'net_amount'],
          keyFields: ['company_code', 'document_key', 'line_key'],
          defaultField: 'posting_date',
          defaultDirection: 'desc',
          fieldTypes: {
            company_code: 'text',
            document_key: 'text',
            line_key: 'text',
            posting_date: 'date',
            supplier_name: 'text',
            net_amount: 'amount',
          },
          labels: {
            company_code: 'Company',
            document_key: 'Document',
            line_key: 'Line',
            posting_date: 'Posted',
            supplier_name: 'Supplier',
            net_amount: 'Net amount',
          },
        };

        const ROWS = Array.from({ length: 137 }, (_, index) => {
          const n = index + 1;
          const day = String((index % 28) + 1).padStart(2, '0');
          const month = String((index % 12) + 1).padStart(2, '0');
          const currency = n % 3 === 0 ? 'JPY' : (n % 3 === 1 ? 'BHD' : 'EUR');
          const amount = currency === 'JPY'
            ? String(1000 + n * 17)
            : (n === 5 ? '12345.678' : (n * 123.456).toFixed(3));
          return {
            company_code: n % 2 === 0 ? 'S002' : 'S001',
            document_key: 'DOC' + String(n).padStart(4, '0'),
            line_key: '00010',
            posting_date: '2026-' + month + '-' + day,
            supplier_code: 'SYN-SUP-' + String(n).padStart(3, '0'),
            supplier_name: 'Synthetic Supplier ' + n,
            description: 'Synthetic transaction line ' + n,
            origin: n % 4 === 0 ? 'NON_PO' : 'PO',
            category: 'CAT' + ((n % 3) + 1),
            quantity: String((n % 7) + 1),
            net_amount: amount,
            open_amount: amount,
            currency,
            delivery_date: '2026-' + month + '-' + day,
            plant: 'P' + ((n % 2) + 1),
            purchasing_group: 'G' + ((n % 3) + 1),
            notes: 'Synthetic note ' + n,
          };
        });

        function matches(row, search) {
          if (!search) return true;
          const needle = search.toLowerCase();
          return ['company_code', 'document_key', 'supplier_code', 'supplier_name', 'description',
            'origin', 'category'].some((key) => String(row[key]).toLowerCase().includes(needle));
        }

        function compareRows(left, right, field) {
          if (field === 'net_amount' || field === 'open_amount' || field === 'quantity') {
            return Number(left[field]) - Number(right[field]);
          }
          const a = String(left[field]);
          const b = String(right[field]);
          return a < b ? -1 : (a > b ? 1 : 0);
        }

        function sortRows(rows, sort) {
          const direction = sort.direction === 'desc' ? -1 : 1;
          return rows.slice().sort((left, right) => {
            const primary = compareRows(left, right, sort.field);
            if (primary !== 0) return primary * direction;
            for (const key of SORT_SPEC.keyFields) {
              const a = String(left[key]);
              const b = String(right[key]);
              if (a < b) return -1;
              if (a > b) return 1;
            }
            return 0;
          });
        }

        window.__txnRequests = [];
        let errorCount = 0;

        async function load(request) {
          window.__txnRequests.push({
            page: request.page,
            pageSize: request.pageSize,
            offset: request.offset,
            marker: request.marker,
            orderBy: request.orderBy,
            search: request.search,
            sort: request.sort,
            mode: request.mode,
          });
          if (DELAY) await new Promise((resolve) => setTimeout(resolve, DELAY));
          if (STATE === 'error' && errorCount++ === 0) throw new Error('SYNTHETIC LOAD FAILURE');
          if (STATE === 'empty') return { rows: [], total: 0 };
          if (STATE === 'server-unpublished') {
            return { rows: [], total: 0, unpublished: 'Synthetic server unpublished.' };
          }
          if (STATE === 'notice') return { rows: [], notice: 'Transactions not available yet.' };
          const filtered = sortRows(ROWS.filter((row) => matches(row, request.search)), request.sort);
          const total = filtered.length;
          if (request.mode === 'marker') {
            const start = request.marker ? Number(request.marker.slice(1)) : 0;
            const rows = filtered.slice(start, start + request.pageSize);
            const next = start + rows.length;
            return { rows, total, nextMarker: next < total ? 'M' + next : '' };
          }
          return {
            rows: filtered.slice(request.offset, request.offset + request.pageSize),
            total,
          };
        }

        function Harness() {
          const [sort, setSort] = useState({ field: 'posting_date', direction: 'desc' });
          const [search, setSearch] = useState('');
          const [slice, setSlice] = useState('all');
          const unpublished = STATE === 'prop-unpublished' ? 'Synthetic unpublished message.' : false;
          const withDetail = params.get('detail') === '1';
          return (
            <div style={{ padding: '12px' }}>
              <button type="button" id="slice-toggle" onClick={() => setSlice(slice === 'all' ? 'S001' : 'all')}>
                Change parent slice
              </button>
              <TransactionTable
                ariaLabel="Synthetic transactions"
                heading="Synthetic transactions"
                tableLabel="Synthetic transactions table"
                columns={COLUMNS}
                sortSpec={SORT_SPEC}
                sort={sort}
                onSortChange={setSort}
                search={search}
                onSearchChange={setSearch}
                source={{ key: slice, mode: MODE, load }}
                unpublished={unpublished}
                {...(withDetail ? {
                  onOpenRow: (row) => { window.__txnOpened = row.document_key; },
                  rowActionLabel: 'Open document',
                  drillIdentifier: (row) => row.document_key,
                } : {})}
                exportSlot={(
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => { window.__txnExportCalls = (window.__txnExportCalls || 0) + 1; }}
                  >
                    Export whole filtered population
                  </button>
                )}
              />
            </div>
          );
        }

        window.__txnExportCalls = 0;
        window.__txnOpened = null;
        createRoot(document.getElementById('harness-root')).render(<Harness />);
      `,
      resolveDir: repoRoot,
      loader: 'jsx',
      sourcefile: 'transaction-table-harness.jsx',
    },
    absWorkingDir: repoRoot,
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  }).then(async (result) => {
    // The esbuild service child must not outlive the worker.
    await stop();
    return result.outputFiles[0].text;
  });
  return bundlePromise;
}

async function openHarness(page, query = '') {
  const bundle = await harnessBundle();
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((params) => {
    window.__txnSearch = params;
    document.body.innerHTML = '<div id="harness-root"></div>';
  }, query);
  await page.addScriptTag({ content: bundle });
  await expect(page.locator('.transaction-table')).toBeVisible();
}

const requests = (page) => page.evaluate(() => window.__txnRequests);
const table = (page) => page.getByRole('region', { name: 'Synthetic transactions table', exact: true });
const section = (page) => page.getByRole('region', { name: 'Synthetic transactions', exact: true });
const searchBox = (page) => page.getByRole('searchbox', { name: 'Search all transactions' });

test('offset paging: fixed 25/50/100 sizes, default 50, range/total and Prev/Next', async ({ page }) => {
  await openHarness(page);
  const size = page.getByLabel('Rows per page');
  await expect(size).toHaveValue('50');
  await expect(size.locator('option')).toHaveText(['25', '50', '100']);
  await expect(section(page)).toContainText('Showing 1–50 of 137 rows');
  await expect(section(page)).toContainText('Page 1 of 3');
  await expect(page.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next page' })).toBeEnabled();
  await expect(table(page).locator('tbody tr')).toHaveCount(50);
  expect((await requests(page)).at(-1)).toMatchObject({
    page: 0, pageSize: 50, offset: 0, marker: '', search: '', mode: 'offset',
    orderBy: 'posting_date desc,company_code,document_key,line_key',
  });

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  await expect(section(page)).toContainText('Page 2 of 3');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 1, pageSize: 50, offset: 50 });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 101–137 of 137 rows');
  await expect(section(page)).toContainText('Page 3 of 3');
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(table(page).locator('tbody tr')).toHaveCount(37);
  expect((await requests(page)).at(-1)).toMatchObject({ page: 2, pageSize: 50, offset: 100 });
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 1, pageSize: 50, offset: 50 });

  await size.selectOption('25');
  await expect(section(page)).toContainText('Showing 1–25 of 137 rows');
  await expect(section(page)).toContainText('Page 1 of 6');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 0, pageSize: 25, offset: 0 });
  await size.selectOption('100');
  await expect(section(page)).toContainText('Showing 1–100 of 137 rows');
  await expect(section(page)).toContainText('Page 1 of 2');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 0, pageSize: 100, offset: 0 });
  // A parent slice change starts again at page 1.
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 101–137 of 137 rows');
  const beforeSlice = (await requests(page)).length;
  await page.getByRole('button', { name: 'Change parent slice' }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(beforeSlice + 1);
  expect((await requests(page)).at(-1)).toMatchObject({ page: 0, pageSize: 100, offset: 0 });
  await expect(section(page)).toContainText('Showing 1–100 of 137 rows');
});

test('server search and sort cover every row; component only emits controlled query changes', async ({ page }) => {
  await openHarness(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  const beforeTyping = (await requests(page)).length;
  const searchInput = searchBox(page);
  await searchInput.fill('  SYN-SUP-121  ');
  expect((await requests(page)).length).toBe(beforeTyping);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(section(page)).toContainText('Showing 1–1 of 1 rows');
  await expect(section(page)).toContainText('Page 1 of 1');
  await expect(table(page).locator('tbody tr')).toHaveCount(1);
  await expect(table(page)).toContainText('DOC0121');
  expect((await requests(page)).at(-1)).toMatchObject({
    page: 0, offset: 0, search: 'SYN-SUP-121',
  });
  expect((await requests(page)).length).toBe(beforeTyping + 1);

  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(section(page)).toContainText('Showing 1–50 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 0, search: '' });
  await expect(searchInput).toHaveValue('');

  const header = (name) => table(page).locator('thead').getByRole('button', { name });
  await header('Net amount').click();
  await expect.poll(async () => (await requests(page)).at(-1).orderBy)
    .toBe('net_amount desc,company_code,document_key,line_key');
  expect((await requests(page)).at(-1).sort).toEqual({ field: 'net_amount', direction: 'desc' });
  await expect(table(page).locator('th[aria-sort="descending"]')).toHaveCount(1);
  await header('Net amount').click();
  await expect.poll(async () => (await requests(page)).at(-1).orderBy)
    .toBe('net_amount,company_code,document_key,line_key');

  await page.getByLabel('Sort by').selectOption('document_key:asc');
  await expect.poll(async () => (await requests(page)).at(-1).orderBy)
    .toBe('document_key,company_code,line_key');
  expect((await requests(page)).at(-1).sort).toEqual({ field: 'document_key', direction: 'asc' });
  await expect(section(page)).toContainText('Sorted by Document, ascending; ties broken by Company, Line.');
  await expect(section(page)).toContainText('Search, sort and paging run on the server across every eligible row');
});

test('marker paging sends the server marker and remembers earlier markers on Back', async ({ page }) => {
  await openHarness(page, 'mode=marker');
  await expect(section(page)).toContainText('Showing 1–50 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ mode: 'marker', page: 0, marker: '', pageSize: 50 });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ mode: 'marker', page: 1, marker: 'M50' });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 101–137 of 137 rows');
  await expect(page.getByRole('button', { name: 'Next page' })).toBeDisabled();
  expect((await requests(page)).at(-1)).toMatchObject({ mode: 'marker', page: 2, marker: 'M100' });
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ marker: 'M50' });
  await page.getByRole('button', { name: 'Previous page' }).click();
  await expect(section(page)).toContainText('Showing 1–50 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ marker: '' });
  expect((await requests(page)).map((item) => item.marker)).toEqual(['', 'M50', 'M100', 'M50', '']);

  // A sort change drops the marker stack and starts at page 0.
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(section(page)).toContainText('Showing 51–100 of 137 rows');
  await table(page).locator('thead').getByRole('button', { name: 'Document' }).click();
  await expect(section(page)).toContainText('Showing 1–50 of 137 rows');
  expect((await requests(page)).at(-1)).toMatchObject({ page: 0, marker: '' });
});

test('column picker defaults 12 business columns, adds optional fields and resets', async ({ page }) => {
  await openHarness(page);
  await expect(table(page).locator('thead th')).toHaveCount(12);
  await expect(table(page).locator('thead')).not.toContainText('Delivery date');
  await page.locator('.txn-column-picker summary').click();
  await expect(page.locator('.txn-column-picker summary')).toContainText('Choose columns (12 of 16)');
  await expect(page.getByRole('checkbox', { name: /^Company/ })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: /^Company/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /Plant/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /Plant/ }).check();
  await expect(table(page).locator('thead')).toContainText('Plant');
  await expect(page.locator('.txn-column-picker summary')).toContainText('(13 of 16)');
  await page.getByRole('checkbox', { name: /Plant/ }).uncheck();
  await page.getByRole('checkbox', { name: /^Description/ }).uncheck();
  await expect(table(page).locator('thead')).not.toContainText('Description');
  await expect(page.locator('.txn-column-picker summary')).toContainText('(11 of 16)');
  await page.getByRole('button', { name: 'Reset to default columns' }).click();
  await expect(page.locator('.txn-column-picker summary')).toContainText('Choose columns (12 of 16)');
  await expect(table(page).locator('thead')).toContainText('Description');
  await expect(table(page).locator('thead')).not.toContainText('Plant');
});

test('amounts are right-aligned exact values with ISO currency codes', async ({ page }) => {
  await openHarness(page);
  await searchBox(page).fill('DOC0005');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(table(page).locator('tbody tr')).toHaveCount(1);
  const row = table(page).locator('tbody tr').first();
  const amountCell = row.locator('td.txn-amount').first();
  await expect(amountCell).toContainText('EUR 12,345.68');
  const money = amountCell.locator('.txn-money');
  await expect(money).toHaveAttribute('title', 'Exact value: EUR 12,345.678');
  await expect(money.locator('.visually-hidden')).toContainText('exact EUR 12,345.678');
  expect(await amountCell.evaluate((node) => getComputedStyle(node).textAlign)).toBe('right');
  // No locale-mangled comma decimals or missing zero substitution.
  await expect(amountCell).not.toContainText('12.345');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(table(page).locator('tbody tr').first()).toBeVisible();
});

test('states are distinct: loading, empty, notice, error with retry, unpublished prop and server result', async ({ page }) => {
  await openHarness(page, 'state=prop-unpublished');
  const propState = page.locator('.transaction-table[data-state="unpublished"]');
  await expect(propState).toContainText('Synthetic unpublished message.');
  await expect(propState).not.toContainText('Loading transactions');
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(await requests(page)).toEqual([]);

  await openHarness(page, 'state=server-unpublished');
  await expect(page.locator('.transaction-table[data-state="unpublished"]')).toContainText('Synthetic server unpublished.');
  await expect(page.getByRole('table')).toHaveCount(0);
  expect((await requests(page)).length).toBe(1);

  await openHarness(page, 'state=empty');
  await expect(page.locator('.transaction-table[data-state="ready"]')).toBeVisible();
  await expect(page.locator('.txn-state[data-state="empty"]')).toContainText('No transactions in this selection.');
  await expect(page.locator('.transaction-table')).toContainText('0 rows in this selection.');
  await expect(page.getByRole('table')).toHaveCount(0);

  await openHarness(page, 'state=notice');
  await expect(page.locator('.txn-state[data-state="notice"]')).toContainText('Transactions not available yet.');
  await expect(page.locator('.txn-state[data-state="empty"]')).toHaveCount(0);

  await openHarness(page, 'state=error');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('SYNTHETIC LOAD FAILURE');
  await expect(page.locator('.transaction-table')).toHaveAttribute('data-state', 'error');
  await page.getByRole('button', { name: 'Retry transactions' }).click();
  await expect(table(page).locator('tbody tr').first()).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await requests(page)).length).toBe(2);

  await openHarness(page, 'state=normal&delay=350');
  await expect(page.locator('.transaction-table[data-state="loading"]')).toBeVisible();
  await expect(page.locator('.txn-state[data-state="loading"]')).toContainText('Loading transactions');
  await expect(table(page).locator('tbody tr').first()).toBeVisible({ timeout: 5000 });
});

test('export slot is separate from the page and row detail opens through an accessible action', async ({ page }) => {
  await openHarness(page, 'detail=1');
  const exportButton = page.getByRole('button', { name: 'Export whole filtered population' });
  await expect(exportButton).toBeVisible();
  await expect(section(page)).toContainText('Exports cover the whole filtered population, not only the rows on this page.');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(exportButton).toBeVisible();
  await exportButton.click();
  expect(await page.evaluate(() => window.__txnExportCalls)).toBe(1);

  const drill = table(page).locator('tbody tr').first().getByRole('button', { name: /^Open document: DOC/ });
  await expect(drill).toBeVisible();
  await drill.click();
  expect(await page.evaluate(() => window.__txnOpened)).toMatch(/^DOC\d{4}$/);
  await table(page).locator('tbody tr').nth(1).click();
  expect(await page.evaluate(() => window.__txnOpened)).toMatch(/^DOC\d{4}$/);
});

test('responsive layout: only the wide table scrolls horizontally, mobile stacks cards, header sticky, axe light/dark', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 900 });
  await openHarness(page);
  await expect(table(page).locator('tbody tr').first()).toBeVisible();
  await page.locator('.txn-column-picker summary').click();
  for (const name of [/Delivery date/, /Plant/, /Purchasing group/, /^Notes/]) {
    await page.getByRole('checkbox', { name }).check();
  }
  await expect(table(page).locator('thead th')).toHaveCount(16);
  const desktop = await page.evaluate(() => {
    const wrap = document.querySelector('.txn-table-wrap');
    const th = document.querySelector('.txn-table thead th');
    return {
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      wrapOverflowX: getComputedStyle(wrap).overflowX,
      wrapMaxHeight: getComputedStyle(wrap).maxHeight,
      wrapScrolls: wrap.scrollWidth > wrap.clientWidth + 1,
      verticalTrap: wrap.scrollHeight > wrap.clientHeight + 1,
      headerPosition: getComputedStyle(th).position,
    };
  });
  expect(desktop.pageOverflow).toBeLessThanOrEqual(1);
  expect(desktop.wrapScrolls).toBe(true);
  expect(desktop.wrapOverflowX).toBe('auto');
  expect(desktop.wrapMaxHeight).toBe('none');
  expect(desktop.verticalTrap).toBe(false);
  expect(desktop.headerPosition).toBe('sticky');
  const wrap = page.locator('.txn-table-wrap');
  await wrap.focus();
  const before = await wrap.evaluate((node) => node.scrollLeft);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => wrap.evaluate((node) => node.scrollLeft)).toBeGreaterThan(before);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  const mobile = await page.evaluate(() => {
    const thead = document.querySelector('.txn-table thead');
    const row = document.querySelector('.txn-table tbody tr');
    const cell = document.querySelector('.txn-table tbody td');
    const wrap = document.querySelector('.txn-table-wrap');
    return {
      theadDisplay: getComputedStyle(thead).display,
      rowDisplay: getComputedStyle(row).display,
      cellDisplay: getComputedStyle(cell).display,
      label: getComputedStyle(cell, '::before').content,
      wrapMaxHeight: getComputedStyle(wrap).maxHeight,
      verticalTrap: wrap.scrollHeight > wrap.clientHeight + 1,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  expect(mobile.pageOverflow).toBeLessThanOrEqual(1);
  expect(mobile.theadDisplay).toBe('none');
  expect(mobile.rowDisplay).toBe('block');
  expect(mobile.cellDisplay).toBe('grid');
  expect(mobile.label).toContain('Company');
  expect(mobile.wrapMaxHeight).toBe('none');
  expect(mobile.verticalTrap).toBe(false);
  await expect(searchBox(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next page' })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await searchBox(page).focus();
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement);
    return {
      tag: document.activeElement.tagName,
      text: document.activeElement.textContent.trim(),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    };
  });
  expect(focused.tag).toBe('BUTTON');
  expect(focused.text).toContain('Search');
  expect(focused.outlineStyle).toBe('solid');
  expect(focused.outlineWidth).toBe('3px');

  await page.addScriptTag({ content: axe.source });
  const violations = async () => page.evaluate(async () => (await window.axe.run(document.querySelector('.transaction-table'))).violations
    .map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })));
  await expect(page.locator('.transaction-table[data-state="ready"]')).toBeVisible();
  expect(await violations()).toEqual([]);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await waitForThemeSettled(page, 'dark');
  expect(await violations()).toEqual([]);
});
