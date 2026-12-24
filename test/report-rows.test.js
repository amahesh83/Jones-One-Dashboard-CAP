// Pure helpers for the shared report Rows table: allow-list validation, server
// query building and page maths. Fails if filtering, sorting or paging ever
// leaves the allow-list or invents a total.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  VISIBLE_ROWS,
  buildRowsQuery,
  drillName,
  filterLoadedRows,
  filterPredicates,
  filterSummary,
  normalizePage,
  normalizePageSize,
  normalizeSort,
  odataLiteral,
  orderByClause,
  markerPageInfo,
  markersAfter,
  pageInfo,
  parseCount,
  preferredSortDirection,
  sanitizeFilters,
  sortOptionsFor,
  toggleSort,
  visibleWindow,
} from '../app/dashboard/report-rows.js';

const LINES_SORT = {
  allowed: ['company_code', 'posting_date', 'document_key', 'line_key', 'net_document'],
  tieBreakers: ['company_code', 'posting_date', 'document_key', 'line_key'],
  defaultField: 'company_code',
  labels: {
    company_code: 'Company',
    posting_date: 'Posted',
    document_key: 'Document',
    line_key: 'Line',
    net_document: 'Amount',
  },
};

const TYPED_SORT = {
  allowed: ['company_code', 'posting_date', 'net_document', 'line_key', 'unit_count', 'label'],
  tieBreakers: ['company_code', 'posting_date', 'document_key', 'line_key'],
  defaultField: 'posting_date',
  defaultDirection: 'desc',
  fieldTypes: {
    posting_date: 'date',
    net_document: 'amount',
    line_key: 'text',
    unit_count: 'count',
    label: 'text',
  },
  labels: {
    company_code: 'Company',
    posting_date: 'Posted',
    net_document: 'Amount',
    line_key: 'Line',
    unit_count: 'Units',
    label: 'Label',
  },
};

const FILTER_FIELDS = [
  {
    key: 'company_code',
    label: 'Company',
    options: [{ value: 'S001', label: 'S001' }, { value: 'S002', label: 'S002' }],
    test: (value) => /^[A-Z0-9]{1,4}$/.test(value),
    predicate: (value) => `company_code eq ${odataLiteral(value)}`,
  },
  {
    key: 'basis',
    label: 'Basis',
    options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
    test: (value) => value === 'DOCUMENT' || value === 'LOCAL',
  },
  {
    key: 'currency',
    label: 'Currency',
    options: [{ value: 'BHD', label: 'BHD' }, { value: 'JPY', label: 'JPY' }],
    test: (value) => /^[A-Z]{3}$/.test(value),
    predicate: (value, all) => `${all.basis === 'LOCAL' ? 'currency_local' : 'currency_document'} eq ${odataLiteral(value)}`,
  },
  {
    key: 'origin',
    label: 'Origin',
    options: [{ value: 'PO', label: 'PO' }, { value: 'NON_PO', label: 'No PO' }],
    test: (value) => value === 'PO' || value === 'NON_PO',
    predicate: (value) => `origin eq ${odataLiteral(value)}`,
  },
];

const urlOf = (path) => new URL(path, 'http://odata.invalid/');

test('page size and page number normalise to safe values', () => {
  assert.deepEqual([...PAGE_SIZES], [25, 50, 100]);
  assert.equal(DEFAULT_PAGE_SIZE, 50);
  assert.equal(normalizePageSize('25'), 25);
  assert.equal(normalizePageSize(100), 100);
  assert.equal(normalizePageSize('999'), 50);
  assert.equal(normalizePageSize(undefined), 50);
  assert.equal(normalizePage(2), 2);
  assert.equal(normalizePage('3'), 3);
  assert.equal(normalizePage(-1), 0);
  assert.equal(normalizePage(1.5), 0);
  assert.equal(normalizePage('x'), 0);
});

test('parseCount accepts only non-negative integer counts', () => {
  assert.equal(parseCount(123), 123);
  assert.equal(parseCount('123'), 123);
  assert.equal(parseCount(0), 0);
  for (const value of [null, undefined, '', -1, 1.5, '1.5', '-1', 'abc', '1e3', true, {}]) {
    assert.equal(parseCount(value), null, JSON.stringify(value));
  }
});

test('sort always resolves to an allow-listed field with a tie-break', () => {
  assert.deepEqual(normalizeSort(null, LINES_SORT), { field: 'company_code', direction: 'asc' });
  assert.deepEqual(normalizeSort({ field: 'posting_date', direction: 'desc' }, LINES_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'posting_date', direction: 'sideways' }, LINES_SORT),
    { field: 'posting_date', direction: 'asc' });
  assert.deepEqual(normalizeSort({ field: 'version;drop', direction: 'desc' }, LINES_SORT),
    { field: 'company_code', direction: 'asc' });

  assert.equal(
    orderByClause(null, LINES_SORT),
    'company_code,posting_date,document_key,line_key',
  );
  assert.equal(
    orderByClause({ field: 'posting_date', direction: 'desc' }, LINES_SORT),
    'posting_date desc,company_code,document_key,line_key',
  );
  assert.equal(
    orderByClause({ field: 'document_key', direction: 'asc' }, LINES_SORT),
    'document_key,company_code,posting_date,line_key',
  );
  assert.equal(orderByClause({ field: 'not_allowed', direction: 'desc' }, LINES_SORT),
    'company_code,posting_date,document_key,line_key');
  assert.equal(orderByClause(null, { allowed: [] }), '');
});

test('preferredSortDirection puts dates and numbers descending and text ascending', () => {
  assert.equal(preferredSortDirection('posting_date', TYPED_SORT), 'desc');
  assert.equal(preferredSortDirection('net_document', TYPED_SORT), 'desc');
  assert.equal(preferredSortDirection('unit_count', TYPED_SORT), 'desc');
  assert.equal(preferredSortDirection('company_code', TYPED_SORT), 'asc');
  assert.equal(preferredSortDirection('line_key', TYPED_SORT), 'asc');
  assert.equal(preferredSortDirection('posted', { numericFields: ['posted'] }), 'desc');
  assert.equal(preferredSortDirection('posted', { dateFields: ['posted'] }), 'desc');
  assert.equal(preferredSortDirection('posted', { fieldTypes: { posted: 'numeric' } }), 'desc');
  assert.equal(preferredSortDirection('company_code', { fieldDirections: { company_code: 'desc' } }), 'desc');
  assert.equal(preferredSortDirection('posting_date', { ...TYPED_SORT, fieldDirections: { posting_date: 'asc' } }), 'asc');
  assert.equal(preferredSortDirection('posting_date', { fieldDirections: { posting_date: 'sideways' }, fieldTypes: { posting_date: 'date' } }), 'desc');
  assert.equal(preferredSortDirection('unknown', {}), 'asc');
});

test('normalizeSort defaults to the configured field and natural direction', () => {
  assert.deepEqual(normalizeSort(null, TYPED_SORT), { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'posting_date', direction: 'desc' }, TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'posting_date' }, TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'posting_date', direction: 'sideways' }, TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'net_document' }, TYPED_SORT),
    { field: 'net_document', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'net_document', direction: 'asc' }, TYPED_SORT),
    { field: 'net_document', direction: 'asc' });
  assert.deepEqual(normalizeSort({ field: 'company_code' }, TYPED_SORT),
    { field: 'company_code', direction: 'asc' });
  assert.deepEqual(normalizeSort({ field: 'company_code', direction: 'bogus' }, TYPED_SORT),
    { field: 'company_code', direction: 'asc' });
  assert.deepEqual(normalizeSort({ field: 'version;drop', direction: 'desc' }, TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(normalizeSort({ field: 'not_allowed', direction: 'asc' }, TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  // An explicit spec default direction wins for the default field.
  assert.deepEqual(normalizeSort(null, { ...TYPED_SORT, defaultField: 'company_code', defaultDirection: 'desc' }),
    { field: 'company_code', direction: 'desc' });
  assert.deepEqual(normalizeSort(null, { ...TYPED_SORT, defaultField: 'company_code', defaultDirection: 'bogus' }),
    { field: 'company_code', direction: 'asc' });
  assert.deepEqual(normalizeSort(null, { allowed: [] }), { field: null, direction: 'asc' });

  // document_key is listed as a tie-break but not allow-listed here, so it is dropped.
  assert.equal(
    orderByClause(null, TYPED_SORT),
    'posting_date desc,company_code,line_key',
  );
  assert.equal(
    orderByClause({ field: 'net_document' }, TYPED_SORT),
    'net_document desc,company_code,posting_date,line_key',
  );
  assert.equal(
    orderByClause({ field: 'company_code' }, TYPED_SORT),
    'company_code,posting_date,line_key',
  );
  assert.equal(
    orderByClause({ field: 'not_allowed;drop', direction: 'desc' }, TYPED_SORT),
    'posting_date desc,company_code,line_key',
  );
});

test('toggleSort flips the active column and ignores anything off the allow-list', () => {
  assert.deepEqual(toggleSort({ field: 'company_code', direction: 'asc' }, 'company_code', LINES_SORT),
    { field: 'company_code', direction: 'desc' });
  assert.deepEqual(toggleSort({ field: 'company_code', direction: 'desc' }, 'company_code', LINES_SORT),
    { field: 'company_code', direction: 'asc' });
  assert.deepEqual(toggleSort({ field: 'company_code', direction: 'desc' }, 'posting_date', LINES_SORT),
    { field: 'posting_date', direction: 'asc' });
  assert.deepEqual(toggleSort({ field: 'company_code', direction: 'desc' }, 'delete_all', LINES_SORT),
    { field: 'company_code', direction: 'desc' });
});

test('toggleSort starts new numeric and date columns descending and text ascending', () => {
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'posting_date', TYPED_SORT),
    { field: 'posting_date', direction: 'asc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'asc' }, 'posting_date', TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'net_document', TYPED_SORT),
    { field: 'net_document', direction: 'desc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'unit_count', TYPED_SORT),
    { field: 'unit_count', direction: 'desc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'company_code', TYPED_SORT),
    { field: 'company_code', direction: 'asc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'line_key', TYPED_SORT),
    { field: 'line_key', direction: 'asc' });
  assert.deepEqual(toggleSort({ field: 'posting_date', direction: 'desc' }, 'delete_all', TYPED_SORT),
    { field: 'posting_date', direction: 'desc' });
  // A missing or invalid current sort first normalises to the default order.
  assert.deepEqual(toggleSort(null, 'net_document', TYPED_SORT),
    { field: 'net_document', direction: 'desc' });
});

test('sortOptionsFor lists both directions for allow-listed sortable columns with plain labels', () => {
  const columns = [
    { key: 'company_code', label: 'Company' },
    { key: 'posting_date', label: 'Posted' },
    { key: 'net_document', label: 'Amount' },
    { key: 'line_key', label: 'Line' },
    { key: 'unit_count', label: 'Units' },
    { key: 'not_allowed', label: 'Hidden' },
    { key: 'label', label: 'Label', sortable: false },
  ];
  assert.deepEqual(sortOptionsFor(TYPED_SORT, columns), [
    { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
    { field: 'company_code', direction: 'desc', label: 'Company: Z–A' },
    { field: 'posting_date', direction: 'desc', label: 'Posted: latest first' },
    { field: 'posting_date', direction: 'asc', label: 'Posted: earliest first' },
    { field: 'net_document', direction: 'desc', label: 'Amount: highest first' },
    { field: 'net_document', direction: 'asc', label: 'Amount: lowest first' },
    { field: 'line_key', direction: 'asc', label: 'Line: A–Z' },
    { field: 'line_key', direction: 'desc', label: 'Line: Z–A' },
    { field: 'unit_count', direction: 'desc', label: 'Units: highest first' },
    { field: 'unit_count', direction: 'asc', label: 'Units: lowest first' },
  ]);
  // Labels fall back to spec labels or the field key; columns missing a key are ignored.
  assert.deepEqual(sortOptionsFor(
    { ...TYPED_SORT, labels: { company_code: 'Firm' } },
    [{ key: 'company_code' }, { key: '' }, null],
  ), [
    { field: 'company_code', direction: 'asc', label: 'Firm: A–Z' },
    { field: 'company_code', direction: 'desc', label: 'Firm: Z–A' },
  ]);
  assert.deepEqual(sortOptionsFor({ allowed: [] }, columns), []);
  assert.deepEqual(sortOptionsFor(TYPED_SORT, null), []);
});

test('filters keep only allow-listed keys and values', () => {
  assert.deepEqual(sanitizeFilters({
    company_code: 'S001',
    basis: 'LOCAL',
    currency: 'JPY',
    origin: 'PO',
    extra: 'ignored',
    __proto__: 'ignored',
  }, FILTER_FIELDS), {
    company_code: 'S001', basis: 'LOCAL', currency: 'JPY', origin: 'PO',
  });
  assert.deepEqual(sanitizeFilters({
    company_code: "S001' or 1 eq 1",
    basis: 'local',
    currency: 'US',
    origin: 'NONE',
  }, FILTER_FIELDS), {});
  assert.deepEqual(sanitizeFilters({ company_code: 'S999', currency: 'EUR' }, FILTER_FIELDS), {});
  assert.deepEqual(sanitizeFilters({ company_code: '', currency: null }, FILTER_FIELDS), {});
  assert.deepEqual(sanitizeFilters(null, FILTER_FIELDS), {});
  assert.deepEqual(sanitizeFilters({ company_code: 'S001' }, []), {});
});

test('filter predicates come from the field definitions in a stable order', () => {
  assert.deepEqual(filterPredicates({
    origin: 'PO', company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD',
  }, FILTER_FIELDS), [
    "company_code eq 'S001'",
    "currency_document eq 'BHD'",
    "origin eq 'PO'",
  ]);
  assert.deepEqual(filterPredicates({
    company_code: 'S001', basis: 'LOCAL', currency: 'JPY',
  }, FILTER_FIELDS), [
    "company_code eq 'S001'",
    "currency_local eq 'JPY'",
  ]);
  // Basis alone selects no column and adds no predicate.
  assert.deepEqual(filterPredicates({ basis: 'LOCAL' }, FILTER_FIELDS), []);
  assert.deepEqual(filterPredicates({
    company_code: "S001' or 1 eq 1", currency: 'BHD;drop',
  }, FILTER_FIELDS), []);
  assert.equal(odataLiteral("O'Brien"), "'O''Brien'");
});

test('filter summary shows applied values with labels, not unvalidated text', () => {
  assert.equal(filterSummary({ company_code: 'S001', basis: 'LOCAL', currency: 'JPY' }, FILTER_FIELDS),
    'Company: S001 · Basis: Local · Currency: JPY');
  assert.equal(filterSummary({ company_code: 'S999' }, FILTER_FIELDS), '');
  assert.equal(filterSummary({}, FILTER_FIELDS), '');
});

test('buildRowsQuery orders, pages and counts on the server with no $filter when empty', () => {
  const plain = buildRowsQuery({
    service: 'odata/v4/invoiced/',
    entity: 'Lines',
    params: [['companies', 'S001,S002'], ['expected_version', 7]],
    sort: null,
    sortSpec: LINES_SORT,
  });
  assert.equal(
    plain,
    'odata/v4/invoiced/Lines?companies=S001%2CS002&expected_version=7'
    + '&$orderby=company_code,posting_date,document_key,line_key&$top=50&$skip=0&$count=true',
  );
  const plainUrl = urlOf(plain);
  assert.equal(plainUrl.searchParams.has('$filter'), false);
  assert.equal(plainUrl.searchParams.get('companies'), 'S001,S002');
  assert.equal(plainUrl.searchParams.get('expected_version'), '7');

  const filtered = buildRowsQuery({
    service: 'odata/v4/invoiced/',
    entity: 'Lines',
    params: { companies: 'S001', expected_version: 3 },
    basePredicates: ['posting_date ge 2026-01-01', 'posting_date le 2026-01-31'],
    filters: {
      company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', extra: 'x',
    },
    filterFields: FILTER_FIELDS,
    sort: { field: 'posting_date', direction: 'desc' },
    sortSpec: LINES_SORT,
    page: 2,
    pageSize: 25,
  });
  const filteredUrl = urlOf(filtered);
  assert.equal(filteredUrl.searchParams.get('$orderby'),
    'posting_date desc,company_code,document_key,line_key');
  assert.equal(filteredUrl.searchParams.get('$top'), '25');
  assert.equal(filteredUrl.searchParams.get('$skip'), '50');
  assert.equal(filteredUrl.searchParams.get('$count'), 'true');
  assert.equal(filteredUrl.searchParams.get('$filter'),
    'posting_date ge 2026-01-01 and posting_date le 2026-01-31'
    + " and company_code eq 'S001' and currency_document eq 'BHD' and origin eq 'PO'");

  // Invalid sort/filter/page values cannot leak into the OData expression.
  const forced = urlOf(buildRowsQuery({
    service: 'odata/v4/invoiced/',
    entity: 'Lines',
    params: [['companies', 'S001']],
    filters: { company_code: "S001' or company_code eq 'S002", currency: 'BHD' },
    filterFields: FILTER_FIELDS,
    sort: { field: 'document_key,version', direction: 'desc' },
    sortSpec: LINES_SORT,
    page: -4,
    pageSize: 1000,
  }));
  assert.equal(forced.searchParams.get('$orderby'),
    'company_code,posting_date,document_key,line_key');
  assert.equal(forced.searchParams.get('$top'), '50');
  assert.equal(forced.searchParams.get('$skip'), '0');
  assert.equal(forced.searchParams.get('$filter'), "currency_document eq 'BHD'");

  const noCount = urlOf(buildRowsQuery({
    service: 'odata/v4/invoiced/', entity: 'Lines', count: false,
  }));
  assert.equal(noCount.searchParams.has('$count'), false);
});

test('pageInfo separates the result total from the page count', () => {
  assert.deepEqual(pageInfo({ page: 0, pageSize: 50, rowCount: 50, total: 123 }), {
    page: 0,
    pageSize: 50,
    offset: 0,
    rowCount: 50,
    rangeStart: 1,
    rangeEnd: 50,
    hasPrev: false,
    total: 123,
    totalPages: 3,
    totalKnown: true,
    hasNext: true,
  });
  assert.deepEqual(pageInfo({ page: 2, pageSize: 50, rowCount: 23, total: '123' }), {
    page: 2,
    pageSize: 50,
    offset: 100,
    rowCount: 23,
    rangeStart: 101,
    rangeEnd: 123,
    hasPrev: true,
    total: 123,
    totalPages: 3,
    totalKnown: true,
    hasNext: false,
  });
  const exact = pageInfo({ page: 1, pageSize: 50, rowCount: 50, total: 100 });
  assert.equal(exact.totalPages, 2);
  assert.equal(exact.hasNext, false);
  assert.equal(exact.hasPrev, true);

  const empty = pageInfo({ page: 0, pageSize: 50, rowCount: 0, total: 0 });
  assert.equal(empty.totalKnown, true);
  assert.equal(empty.total, 0);
  assert.equal(empty.totalPages, 0);
  assert.equal(empty.hasNext, false);
  assert.equal(empty.rangeStart, 0);
  assert.equal(empty.rangeEnd, 0);
});

test('without a count only the current page and a full-page more hint are known', () => {
  const more = pageInfo({ page: 0, pageSize: 50, rowCount: 50, total: null, more: true });
  assert.equal(more.totalKnown, false);
  assert.equal(more.total, null);
  assert.equal(more.totalPages, null);
  assert.equal(more.hasNext, true);
  assert.equal(more.hasPrev, false);
  assert.equal(more.rangeStart, 1);
  assert.equal(more.rangeEnd, 50);

  const end = pageInfo({ page: 1, pageSize: 25, rowCount: 5, total: null, more: false });
  assert.equal(end.totalKnown, false);
  assert.equal(end.hasNext, false);
  assert.equal(end.hasPrev, true);
  assert.equal(end.rangeStart, 26);
  assert.equal(end.rangeEnd, 30);

  const unknown = pageInfo({ page: 'x', pageSize: '999', rowCount: 1, total: 'nonsense' });
  assert.equal(unknown.totalKnown, false);
  assert.equal(unknown.page, 0);
  assert.equal(unknown.pageSize, 50);
  assert.equal(unknown.hasNext, false);
});

// AUD-52: the table writes "5 Jan 2026" for the stored "2026-01-05", and the search must find the row by either.
test('filterLoadedRows finds a date as it is stored and as the screen writes it', () => {
  const rows = [{ document_key: 'DOC-A', posting_date: '2026-01-05' }, { document_key: 'DOC-B', posting_date: '2026-02-09' }];
  for (const options of [undefined, { columns: ['document_key', 'posting_date'] }, { columns: [{ key: 'posting_date' }] }, { getText: (row) => row.posting_date }]) {
    for (const query of ['2026-01-05', '5 Jan 2026', '5 jan']) {
      assert.deepEqual(filterLoadedRows(rows, query, options), [rows[0]], `${query} ${JSON.stringify(options)}`);
    }
  }
});

test('filterLoadedRows searches only supplied loaded rows, case-insensitively', () => {
  const rows = [
    { company_code: 'S001', document_key: 'DOC-A', amount: '10.00' },
    { company_code: 'S002', document_key: 'INV-B', amount: '20.00' },
    { company_code: 'S001', document_key: 'DOC-C', amount: null },
  ];
  assert.deepEqual(filterLoadedRows(rows, ''), rows);
  assert.notEqual(filterLoadedRows(rows, ''), rows, 'blank query returns a copy');
  assert.deepEqual(filterLoadedRows(rows, '  doc- ').map((row) => row.document_key), ['DOC-A', 'DOC-C']);
  assert.deepEqual(filterLoadedRows(rows, 's002', { columns: ['company_code'] }), [rows[1]]);
  assert.deepEqual(filterLoadedRows(rows, '10.00', { columns: ['amount'] }), [rows[0]]);
  assert.deepEqual(filterLoadedRows(rows, 'DOC', { columns: [{ key: 'document_key' }] }), [rows[0], rows[2]]);
  assert.deepEqual(filterLoadedRows(rows, 'INV', { getText: (row) => row.document_key }), [rows[1]]);
  assert.deepEqual(filterLoadedRows(rows, 'no-such-value'), []);
  assert.deepEqual(filterLoadedRows(null, 'x'), []);
  assert.deepEqual(filterLoadedRows('nope', 'x'), []);
  // Default search reads flat row values, not object internals.
  assert.deepEqual(filterLoadedRows([{ note: { hidden: 'needle' }, label: 'other' }], 'needle'), []);
});

test('visibleWindow presents loaded rows in pages without dropping records', () => {
  assert.equal(VISIBLE_ROWS, 20);
  const rows = Array.from({ length: 45 }, (_, index) => ({ id: index + 1 }));
  const first = visibleWindow(rows);
  assert.equal(first.page, 0);
  assert.equal(first.pageSize, 20);
  assert.equal(first.total, 45);
  assert.equal(first.pages, 3);
  assert.equal(first.rangeStart, 1);
  assert.equal(first.rangeEnd, 20);
  assert.equal(first.rows.length, 20);
  assert.equal(first.hasPrev, false);
  assert.equal(first.hasNext, true);

  const last = visibleWindow(rows, 2);
  assert.equal(last.rangeStart, 41);
  assert.equal(last.rangeEnd, 45);
  assert.equal(last.rows.length, 5);
  assert.equal(last.hasPrev, true);
  assert.equal(last.hasNext, false);

  const clamped = visibleWindow(rows, 99);
  assert.equal(clamped.page, 2);
  assert.equal(clamped.rows.length, 5);

  const empty = visibleWindow([], 3);
  assert.equal(empty.total, 0);
  assert.equal(empty.pages, 0);
  assert.equal(empty.rangeStart, 0);
  assert.equal(empty.rangeEnd, 0);
  assert.equal(empty.rows.length, 0);

  const invalid = visibleWindow(rows, 'x', 'bad');
  assert.equal(invalid.pageSize, 20);
  assert.equal(invalid.page, 0);
  assert.equal(visibleWindow(null, 0).rows.length, 0);
  assert.equal(visibleWindow(rows, 0, 15).rows.length, 15);
});

test('drillName uses the row identifier when supplied', () => {
  assert.equal(drillName('Open details', { id: 'A1' }, (row) => row.id), 'Open details: A1');
  assert.equal(drillName('Open details', { id: 'A1' }), 'Open details');
  assert.equal(drillName('', { id: 'A1' }, (row) => row.id), 'Open details: A1');
  assert.equal(drillName('View', { id: ' ' }, (row) => row.id), 'View');
  assert.equal(drillName('View', {}, null), 'View');
  assert.equal(drillName(null, {}, () => 'X'), 'Open details: X');
});

test('by marker, the next page is the one the answer names, and the way back keeps the markers already used', () => {
  assert.deepEqual(markersAfter([''], 0, 'm1'), ['', 'm1']);
  assert.deepEqual(markersAfter(['', 'm1'], 1, 'm2'), ['', 'm1', 'm2']);
  // Forward again from an earlier page: what lay beyond it is taken from the new answer.
  assert.deepEqual(markersAfter(['', 'm1', 'm2'], 0, 'n1'), ['', 'n1']);
});

test('by marker, only the marker says whether there is a next page', () => {
  const full = { page: 1, pageSize: 25, rowCount: 25, total: 60 };
  assert.deepEqual([markerPageInfo({ ...full, nextMarker: 'm2' }).hasNext, markerPageInfo({ ...full, nextMarker: '' }).hasNext], [true, false]);
  assert.equal(markerPageInfo({ ...full, total: 50, nextMarker: 'm2' }).hasNext, true);
  const info = markerPageInfo({ ...full, nextMarker: 'm2' });
  assert.deepEqual([info.rangeStart, info.rangeEnd, info.total, info.totalPages, info.hasPrev], [26, 50, 60, 3, true]);
});
