// Pure helpers for the shared transaction table standard (S1): stable-key
// tie-break enforcement, server request building, paging labels, column plan
// and exact money formatting. Synthetic values only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DEFAULT_COLUMN_MAX,
  DEFAULT_COLUMN_MIN,
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  buildTransactionQuery,
  columnCellValue,
  columnPlan,
  currencyForColumn,
  formatTransactionAmount,
  normalizePagingMode,
  resetColumnSelection,
  resolveColumnSelection,
  toggleColumnSelection,
  transactionKeyFields,
  transactionOrderBy,
  transactionPageInfo,
  transactionPagingLabels,
  transactionSortSummary,
  validateDefaultColumns,
} from '../app/dashboard/transaction-table.js';
import { TRANSACTION_TABLE_STYLES } from '../app/dashboard/transaction-table-styles.js';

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

function demoColumns() {
  return [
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
}

test('page sizes are the fixed 25/50/100 set with default 50', () => {
  assert.deepEqual([...PAGE_SIZES], [25, 50, 100]);
  assert.equal(DEFAULT_PAGE_SIZE, 50);
});

test('paging modes accept offset and marker only', () => {
  assert.equal(normalizePagingMode(undefined), 'offset');
  assert.equal(normalizePagingMode(''), 'offset');
  assert.equal(normalizePagingMode('offset'), 'offset');
  assert.equal(normalizePagingMode('marker'), 'marker');
  assert.throws(() => normalizePagingMode('cursor'), /offset.*marker/i);
});

test('stable key fields are mandatory, unique and allowed', () => {
  assert.deepEqual(transactionKeyFields(SORT_SPEC), ['company_code', 'document_key', 'line_key']);
  assert.throws(() => transactionKeyFields({ allowed: ['document_key'] }), /keyFields/i);
  assert.throws(() => transactionKeyFields({ ...SORT_SPEC, keyFields: [] }), /keyFields/i);
  assert.throws(() => transactionKeyFields({ ...SORT_SPEC, keyFields: ['not_allowed'] }), /must be in sortSpec.allowed/i);
  assert.throws(() => transactionKeyFields({ ...SORT_SPEC, keyFields: ['company_code', 'company_code'] }), /repeats/i);
  assert.throws(() => transactionKeyFields({ ...SORT_SPEC, keyFields: [''] }), /non-empty/i);
});

test('orderBy always appends the complete stable key as ascending tie-breaks', () => {
  assert.equal(
    transactionOrderBy({ field: 'supplier_name', direction: 'asc' }, SORT_SPEC),
    'supplier_name,company_code,document_key,line_key',
  );
  assert.equal(
    transactionOrderBy({ field: 'net_amount', direction: 'desc' }, SORT_SPEC),
    'net_amount desc,company_code,document_key,line_key',
  );
  // A primary field that is part of the key is not repeated as a tie-break.
  assert.equal(
    transactionOrderBy({ field: 'document_key', direction: 'desc' }, SORT_SPEC),
    'document_key desc,company_code,line_key',
  );
  // A disallowed requested sort never leaves the allow-list.
  assert.equal(
    transactionOrderBy({ field: 'not_allowed', direction: 'desc' }, SORT_SPEC),
    'posting_date desc,company_code,document_key,line_key',
  );
  assert.throws(() => transactionOrderBy(null, { allowed: ['a'], keyFields: [] }), /keyFields/i);
  assert.throws(() => transactionOrderBy(null, { allowed: [], keyFields: ['a'] }), /must be in sortSpec.allowed/i);
  assert.throws(() => transactionOrderBy(null, {}), /keyFields/i);
});

test('sort summary names the primary sort and the complete-key tie-break', () => {
  assert.equal(
    transactionSortSummary({ field: 'net_amount', direction: 'desc' }, SORT_SPEC),
    'Sorted by Net amount, descending; ties broken by Company, Document, Line.',
  );
  assert.equal(
    transactionSortSummary({ field: 'document_key', direction: 'asc' }, SORT_SPEC),
    'Sorted by Document, ascending; ties broken by Company, Line.',
  );
  assert.throws(() => transactionSortSummary({ field: 'supplier_name' }, { ...SORT_SPEC, keyFields: [] }), /keyFields/i);
});

test('buildTransactionQuery returns the normalized server request for offset and marker modes', () => {
  assert.deepEqual(buildTransactionQuery({
    sort: { field: 'supplier_name', direction: 'asc' },
    sortSpec: SORT_SPEC,
    search: '  SYN-SUP-121  ',
    page: 2,
    pageSize: 25,
    marker: 'M50',
    mode: 'offset',
  }), {
    mode: 'offset',
    page: 2,
    pageSize: 25,
    offset: 50,
    marker: '',
    sort: { field: 'supplier_name', direction: 'asc' },
    orderBy: 'supplier_name,company_code,document_key,line_key',
    search: 'SYN-SUP-121',
  });
  assert.deepEqual(buildTransactionQuery({
    sort: null,
    sortSpec: SORT_SPEC,
    search: null,
    page: 99,
    pageSize: 999,
    marker: 'M50',
    mode: 'marker',
  }), {
    mode: 'marker',
    page: 99,
    pageSize: 50,
    offset: 99 * 50,
    marker: 'M50',
    sort: { field: 'posting_date', direction: 'desc' },
    orderBy: 'posting_date desc,company_code,document_key,line_key',
    search: '',
  });
  assert.throws(() => buildTransactionQuery({ sortSpec: { allowed: ['a'] } }), /keyFields/i);
  assert.throws(() => buildTransactionQuery({ sortSpec: SORT_SPEC, mode: 'bad' }), /offset.*marker/i);
});

test('paging info and labels show range and total honestly for offset mode', () => {
  const info = transactionPageInfo({ mode: 'offset', page: 1, pageSize: 50, rowCount: 50, total: 137 });
  assert.equal(info.totalKnown, true);
  assert.equal(info.hasPrev, true);
  assert.equal(info.hasNext, true);
  assert.deepEqual(transactionPagingLabels(info), {
    countText: 'Showing 51–100 of 137 rows',
    pageText: 'Page 2 of 3',
  });
  const last = transactionPageInfo({ mode: 'offset', page: 2, pageSize: 50, rowCount: 37, total: 137 });
  assert.equal(last.hasNext, false);
  assert.deepEqual(transactionPagingLabels(last), {
    countText: 'Showing 101–137 of 137 rows',
    pageText: 'Page 3 of 3',
  });
  const zero = transactionPageInfo({ mode: 'offset', page: 0, pageSize: 50, rowCount: 0, total: 0 });
  assert.equal(zero.totalKnown, true);
  assert.deepEqual(transactionPagingLabels(zero), {
    countText: '0 rows in this selection.',
    pageText: 'Page 1 of 1',
  });
  const formatted = transactionPagingLabels(info, { formatCount: (value) => ({ text: `COUNT(${value})` }) });
  assert.equal(formatted.countText, 'Showing COUNT(51)–COUNT(100) of COUNT(137) rows');
});

test('paging labels never invent a total when the server count is missing', () => {
  const unknown = transactionPageInfo({ mode: 'offset', page: 2, pageSize: 50, rowCount: 37, total: null });
  assert.equal(unknown.totalKnown, false);
  assert.equal(unknown.hasNext, false);
  assert.deepEqual(transactionPagingLabels(unknown), {
    countText: 'Showing 37 rows on page 3; total row count unavailable',
    pageText: 'Page 3',
  });
  const fullPage = transactionPageInfo({ mode: 'offset', page: 0, pageSize: 50, rowCount: 50, total: null });
  assert.equal(fullPage.hasNext, true);
  const emptyPage = transactionPageInfo({ mode: 'offset', page: 1, pageSize: 50, rowCount: 0, total: null });
  assert.deepEqual(transactionPagingLabels(emptyPage), {
    countText: 'No rows on page 2',
    pageText: 'Page 2',
  });
});

test('marker mode follows nextMarker, never the row count, for Next', () => {
  const more = transactionPageInfo({
    mode: 'marker', page: 0, pageSize: 50, rowCount: 50, total: 137, nextMarker: 'M50',
  });
  assert.equal(more.hasNext, true);
  assert.equal(more.hasPrev, false);
  const noMarkerDespiteTotal = transactionPageInfo({
    mode: 'marker', page: 1, pageSize: 50, rowCount: 50, total: 137, nextMarker: '',
  });
  assert.equal(noMarkerDespiteTotal.hasNext, false);
  assert.equal(noMarkerDespiteTotal.hasPrev, true);
  const markerDespiteCount = transactionPageInfo({
    mode: 'marker', page: 0, pageSize: 50, rowCount: 2, total: 2, nextMarker: 'M2',
  });
  assert.equal(markerDespiteCount.hasNext, true);
});

test('column plan keeps 10-12 defaults, optional extras off, and reset restores defaults', () => {
  const columns = demoColumns();
  const plan = columnPlan(columns);
  assert.equal(plan.defaultCount, 12);
  assert.equal(plan.optionalCount, 4);
  assert.equal(DEFAULT_COLUMN_MIN, 10);
  assert.equal(DEFAULT_COLUMN_MAX, 12);
  assert.deepEqual(plan.defaults, [
    'company_code', 'document_key', 'line_key', 'posting_date', 'supplier_code', 'supplier_name',
    'description', 'origin', 'category', 'quantity', 'net_amount', 'open_amount',
  ]);
  assert.deepEqual(plan.optional, ['delivery_date', 'plant', 'purchasing_group', 'notes']);
  assert.deepEqual(validateDefaultColumns(columns), {
    ok: true, defaultCount: 12, optionalCount: 4, errors: [],
  });
  const tooFew = columns.filter((column) => column.optional || !['notes', 'plant'].includes(column.key));
  const nine = tooFew.filter((column) => column.optional || !['quantity', 'description', 'origin'].includes(column.key));
  assert.equal(columnPlan(nine).defaultCount, 9);
  const checkNine = validateDefaultColumns(nine);
  assert.equal(checkNine.ok, false);
  assert.match(checkNine.errors[0], /between 10 and 12; got 9/);
  const thirteen = [
    ...demoColumns(),
    { key: 'extra_default', label: 'Extra default' },
  ];
  const checkThirteen = validateDefaultColumns(thirteen);
  assert.equal(checkThirteen.ok, false);
  assert.match(checkThirteen.errors[0], /got 13/);

  assert.deepEqual(resetColumnSelection(columns), plan.defaults);
  assert.deepEqual(resolveColumnSelection(columns, undefined).map((column) => column.key), plan.defaults);
  assert.deepEqual(resolveColumnSelection(columns, []).map((column) => column.key), plan.defaults);
  assert.deepEqual(resolveColumnSelection(columns, ['plant', 'made_up']).map((column) => column.key), ['company_code', 'plant']);
  assert.deepEqual(resolveColumnSelection(columns, ['made_up']).map((column) => column.key), plan.defaults);
  // Required identity column is always present, in column order.
  const required = resolveColumnSelection(columns, ['plant', 'document_key']);
  assert.deepEqual(required.map((column) => column.key), ['company_code', 'document_key', 'plant']);

  const withPlant = toggleColumnSelection(columns, plan.defaults, 'plant');
  assert.equal(withPlant.includes('plant'), true);
  assert.equal(withPlant.length, 13);
  assert.deepEqual(toggleColumnSelection(columns, withPlant, 'plant'), plan.defaults);
  // Required and last remaining columns cannot be removed.
  assert.deepEqual(toggleColumnSelection(columns, plan.defaults, 'company_code'), plan.defaults);
  assert.deepEqual(toggleColumnSelection(columns, ['plant'], 'plant'), ['company_code']);
  assert.deepEqual(
    toggleColumnSelection([{ key: 'a' }, { key: 'b' }], ['a'], 'a'),
    ['a'],
  );
  assert.deepEqual(resolveColumnSelection(columns, ['plant', 'notes']).map((column) => column.key), ['company_code', 'plant', 'notes']);

  assert.throws(() => columnPlan([]), /at least one column/i);
  assert.throws(() => columnPlan([{ key: 'a' }, { key: 'a' }]), /repeat/i);
  assert.throws(() => columnPlan([{ label: 'No key' }]), /non-empty key/i);
  assert.throws(() => columnPlan([{ key: 'a', optional: true, required: true }]), /both optional and required/i);
  assert.throws(() => columnPlan([{ key: 'a', optional: true }]), /at least one default/i);
});

test('amount cells keep exact decimal strings, ISO currency and never show missing as zero', () => {
  const plain = formatTransactionAmount('12345.678', { iso: 'BHD' });
  assert.equal(plain.ok, true);
  assert.equal(plain.iso, 'BHD');
  assert.match(plain.text, /^BHD 12,345\.68$/);
  assert.equal(plain.exactText, 'BHD 12,345.678');
  assert.equal(plain.residualNonZero, true);
  assert.match(plain.title, /Exact value: BHD 12,345\.678/);
  assert.match(plain.accessibleText, /exact BHD 12,345\.678/);

  const jpy = formatTransactionAmount('-500', { iso: 'jpy' });
  assert.equal(jpy.ok, true);
  assert.equal(jpy.iso, 'JPY');
  assert.match(jpy.text, /^JPY \(500\.00\)$/);

  // No locale-mangled decimal comma (for example 12.345,68 in another locale).
  assert.doesNotMatch(plain.text, /12\.345/);

  const prefs = { grouping: 'space', decimalPlaces: 0, currencyDisplay: 'symbol', display: 'exact', negativeStyle: 'minus' };
  const spaced = formatTransactionAmount('1234.6', { iso: 'EUR', preferences: prefs });
  assert.equal(spaced.ok, true);
  assert.match(spaced.text, /^EUR 1\u00a0235$/);
  assert.match(spaced.exactText, /^EUR 1\u00a0234,6$/);

  for (const missing of [null, undefined, '', '   ', 'not-a-number']) {
    const result = formatTransactionAmount(missing, { iso: 'EUR' });
    assert.equal(result.ok, false, String(missing));
    assert.equal(result.display, 'Not available');
    assert.equal(/\b0(?:[.,]0+)?\b/.test(result.display), false);
  }
  for (const iso of [null, undefined, '', 'EURO', '12', 42]) {
    const result = formatTransactionAmount('10.00', { iso });
    assert.equal(result.ok, false, String(iso));
    assert.equal(result.status, 'invalid-currency');
    assert.equal(result.display, 'Not available');
  }
  // A JS number is rejected rather than coerced for money.
  const numeric = formatTransactionAmount(10, { iso: 'EUR' });
  assert.equal(numeric.ok, false);
  assert.equal(numeric.display, 'Not available');
});

test('column value and currency resolvers use explicit specs only', () => {
  const row = { amount: '10.500', currency: 'BHD', other: 'EUR' };
  assert.equal(currencyForColumn({ key: 'amount', currencyField: 'currency' }, row), 'BHD');
  assert.equal(currencyForColumn({ key: 'amount', currency: 'EUR' }, row), 'EUR');
  assert.equal(currencyForColumn({ key: 'amount', currency: (item) => (item.amount === '10.500' ? 'JPY' : 'EUR') }, row), 'JPY');
  assert.equal(currencyForColumn({ key: 'amount' }, row), null);
  assert.equal(columnCellValue({ key: 'amount' }, row), '10.500');
  assert.equal(columnCellValue({ key: 'amount', valueField: 'other' }, row), 'EUR');
  assert.equal(columnCellValue({ key: 'amount', getValue: (item) => `${item.amount}!` }, row), '10.500!');
});

test('transaction table styles are token-only, sticky, horizontal-only and responsive', () => {
  assert.equal(typeof TRANSACTION_TABLE_STYLES, 'string');
  assert.doesNotMatch(TRANSACTION_TABLE_STYLES, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(TRANSACTION_TABLE_STYLES, /thead th \{ position: sticky/);
  assert.match(TRANSACTION_TABLE_STYLES, /\.txn-table-wrap \{ max-width: 100%; max-height: none; overflow-x: visible; overflow-y: visible;/);
  assert.match(TRANSACTION_TABLE_STYLES, /\.txn-table-wrap\.txn-scroll-x \{ overflow-x: auto; overflow-y: visible;/);
  assert.doesNotMatch(TRANSACTION_TABLE_STYLES, /overflow-y:\s*(auto|scroll)/);
  assert.doesNotMatch(TRANSACTION_TABLE_STYLES, /max-height:\s*\d/);
  assert.match(TRANSACTION_TABLE_STYLES, /@media \(max-width: 680px\)/);
  assert.match(TRANSACTION_TABLE_STYLES, /\.txn-stacked tbody td \{ display: grid/);
  assert.match(TRANSACTION_TABLE_STYLES, /\.txn-stacked td::before \{ content: attr\(data-label\)/);
  assert.match(TRANSACTION_TABLE_STYLES, /:focus-visible \{ outline: 3px solid var\(--focus\)/);
});

test('component source stays presentation-only: no browser fetch, sort or filter over rows', () => {
  const source = readFileSync(new URL('../app/dashboard/transaction-table.jsx', import.meta.url), 'utf8');
  assert.match(source, /sourceRef\.current\.load/);
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /\.toLocaleString\s*\(/);
  assert.doesNotMatch(source, /\.sort\s*\(\s*\(/);
  assert.doesNotMatch(source, /rows\.filter\s*\(/);
  assert.doesNotMatch(source, /active\.rows\.filter/);
  // Every state is rendered distinctly (ready status is the section's state).
  for (const state of ['loading', 'error', 'empty', 'notice', 'unpublished']) {
    assert.match(source, new RegExp(`data-state="${state}"`));
  }
  assert.match(source, /data-state=\{active\.status\}/);
});
