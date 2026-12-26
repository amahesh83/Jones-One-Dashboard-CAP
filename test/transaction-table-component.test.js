// Server-render checks for the shared TransactionTable component: accessible
// names/roles, distinct unpublished state, default/optional column picker,
// export slot and stable-sort summary. Interactive states are covered by the
// focused Playwright harness spec (e2e/transaction-table.spec.js).
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDir, '..');

function loadForRender() {
  const entry = `
    import { createElement } from 'react';
    import { renderToStaticMarkup } from 'react-dom/server';
    import { TransactionTable } from './app/dashboard/transaction-table.jsx';
    export { createElement, renderToStaticMarkup, TransactionTable };
  `;
  const built = buildSync({
    stdin: {
      contents: entry,
      resolveDir: projectRoot,
      loader: 'jsx',
      sourcefile: 'transaction-table-render-test.jsx',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime'],
    logLevel: 'silent',
  });
  const code = built.outputFiles[0].text;
  const filename = path.join(testDir, '__transaction_table_render_test__.cjs');
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(testDir);
  mod._compile(code, filename);
  return mod.exports;
}

const lib = loadForRender();
const h = (...args) => lib.createElement(...args);
const render = (node) => lib.renderToStaticMarkup(node);

const SORT_SPEC = {
  allowed: ['company_code', 'document_key', 'line_key', 'posting_date', 'net_amount'],
  keyFields: ['company_code', 'document_key', 'line_key'],
  defaultField: 'posting_date',
  defaultDirection: 'desc',
  labels: {
    company_code: 'Company',
    document_key: 'Document',
    line_key: 'Line',
    posting_date: 'Posted',
    net_amount: 'Net amount',
    supplier_name: 'Supplier',
  },
};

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

const SOURCE = { key: 'S001', mode: 'offset', load: async () => ({ rows: [], total: 0 }) };

function baseProps(extra = {}) {
  return {
    ariaLabel: 'Synthetic transactions',
    heading: 'Synthetic transactions',
    tableLabel: 'Synthetic transactions table',
    columns: COLUMNS,
    sortSpec: SORT_SPEC,
    sort: { field: 'net_amount', direction: 'desc' },
    search: '',
    onSortChange: () => {},
    onSearchChange: () => {},
    source: SOURCE,
    ...extra,
  };
}

test('loading render has accessible toolbar, default/optional column picker and export slot', () => {
  const html = render(h(lib.TransactionTable, baseProps({
    exportSlot: h('button', { type: 'button' }, 'Export whole filtered population'),
    summarySlot: h('p', null, 'Parent total: synthetic'),
  })));
  assert.match(html, /aria-label="Synthetic transactions"/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /data-state="loading"/);
  assert.match(html, /role="status">Loading transactions/);
  assert.match(html, /role="search" aria-label="Search all transactions"/);
  assert.match(html, /Search all transactions/);
  assert.match(html, /Sort by/);
  assert.match(html, /Choose columns \(12 of 16\)/);
  assert.match(html, /Reset to default columns/);
  assert.match(html, /Company/);
  assert.match(html, /\(optional\)/);
  assert.match(html, /Sorted by Net amount, descending; ties broken by Company, Document, Line\./);
  assert.match(html, /Search, sort and paging run on the server across every eligible row/);
  assert.match(html, /Export whole filtered population/);
  assert.match(html, /whole filtered population, not only the rows on this page/);
  assert.match(html, /Parent total: synthetic/);
  const inputs = html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
  assert.equal(inputs.length, 16);
  assert.equal(inputs.filter((input) => / checked=""/.test(input)).length, 12);
  // Required identity column cannot be switched off.
  assert.equal(inputs.filter((input) => / disabled=""/.test(input)).length, 1);
  assert.match(inputs.find((input) => / disabled=""/.test(input)), / checked=""/);
  // Loading does not render a table or pager.
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /Previous page/);
});

test('unpublished is a distinct state with its own message and no table or pager', () => {
  const html = render(h(lib.TransactionTable, baseProps({
    unpublished: { title: 'Not published yet', message: 'Synthetic publication message.' },
  })));
  assert.match(html, /data-state="unpublished"/);
  assert.match(html, /role="status"/);
  assert.match(html, /Not published yet/);
  assert.match(html, /Synthetic publication message\./);
  assert.doesNotMatch(html, /data-state="loading"/);
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /Previous page/);
  assert.doesNotMatch(html, /Search all transactions/);
});

test('missing source is rejected by the component contract', () => {
  assert.throws(() => render(h(lib.TransactionTable, baseProps({ source: null }))), /source with a load/);
  assert.throws(
    () => render(h(lib.TransactionTable, baseProps({ sortSpec: { allowed: ['company_code'] } }))),
    /keyFields/,
  );
});

test('filter slot is rendered for report-owned server filters', () => {
  const html = render(h(lib.TransactionTable, baseProps({
    filterSlot: h('div', null, 'Filter slot: synthetic'),
  })));
  assert.match(html, /txn-filter-slot/);
  assert.match(html, /Filter slot: synthetic/);
});
