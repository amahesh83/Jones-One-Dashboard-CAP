// Unit tests for the Allocation report page logic and rendered-state markers.
// Pure helpers are imported directly; JSX page wiring is read as text, like other screen tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ACCOUNT_ASSIGNMENT_FIELDS, ASSIGNMENT_COLUMNS, BOOTSTRAP_PAGE_SIZE, COVERAGE_FIELDS, GROUP_COLUMNS,
  GROUP_FIELDS, GROUP_SORT, LINE_COLUMNS, LINE_FIELDS, LINE_SORT, allocationFilterFields,
  allocationFilterPredicates, dataQualityNotes, entityUrl, exactDecimalKey, filterOptionsUrl,
  hasAssignmentObject, isExactZeroAmount, isUnassignedAccountLine, isWhollyUnassignedLine, readAllocation,
  rowsVersion, sanitizeAllocationFilters, summaryUrl,
} from '../app/dashboard/pages/allocation/logic.js';

test('allocation logic carries every EKKN assignment field and exact-decimal checks', () => {
  assert.deepEqual(ACCOUNT_ASSIGNMENT_FIELDS, [
    'anln1', 'anln2', 'aufnr', 'nplnr', 'prctr', 'kokrs', 'kblnr', 'kblpos', 'projn', 'kstrg',
    'fipos', 'fistl', 'geber', 'grant_nbr', 'fkber', 'lstar', 'vbeln', 'vbelp', 'prznr',
  ]);
  for (const field of ACCOUNT_ASSIGNMENT_FIELDS) {
    assert.ok(LINE_FIELDS.includes(field), `LINE_FIELDS includes ${field}`);
    assert.ok(ASSIGNMENT_COLUMNS.some((column) => column.key === field), `assignment column ${field}`);
    assert.ok(LINE_COLUMNS.some((column) => column.key === field), `line column ${field}`);
    assert.ok(LINE_SORT.allowed.includes(field), `sortable ${field}`);
  }
  for (const field of ['company_code', 'document_key', 'line_key', 'basis', 'account_line', 'category', 'currency', 'amount']) {
    assert.ok(LINE_FIELDS.includes(field), `LINE_FIELDS includes ${field}`);
  }
  for (const column of GROUP_COLUMNS) assert.ok(GROUP_SORT.allowed.includes(column.key), `group sort ${column.key}`);

  for (const value of ['0', '0.0', '-0.00', '0.000000000', '00.000']) assert.equal(isExactZeroAmount(value), true, value);
  for (const value of ['0.01', '-0.000000001', '1', '1.000', '', 'abc', null, undefined, 0]) {
    assert.equal(isExactZeroAmount(value), false, String(value));
  }
  assert.equal(exactDecimalKey('1.000'), exactDecimalKey('01.0'));
  assert.equal(exactDecimalKey('-0.000'), '0');
  assert.equal(exactDecimalKey('-1.20'), '-1.2');
  assert.equal(exactDecimalKey('not money'), null);
});

test('assignment-object rules match the published unassigned_account_line exception', () => {
  for (const field of ['cost_center', 'wbs_element', 'anln1', 'aufnr', 'nplnr']) {
    assert.equal(hasAssignmentObject({ [field]: 'X' }), true, field);
  }
  assert.equal(hasAssignmentObject({ prctr: 'PC01', kokrs: '1000', kblnr: 'DOC1' }), false,
    'other carried keys are not assignment objects');
  assert.equal(isUnassignedAccountLine({
    account_line: '001', gl_account: '630000', cost_center: '', wbs_element: '',
    anln1: '', aufnr: '', nplnr: '',
  }), true);
  assert.equal(isUnassignedAccountLine({
    account_line: '001', gl_account: '', cost_center: '', wbs_element: '',
    anln1: '', aufnr: '', nplnr: '',
  }), true, 'no G/L account and no assignment object is the same unassigned exception');
  assert.equal(isUnassignedAccountLine({ account_line: '001', gl_account: '630000', cost_center: 'CC10' }), false);
  assert.equal(isUnassignedAccountLine({ account_line: '', gl_account: '', cost_center: '' }), false,
    'a line with no account line is not an account-line exception');
  assert.equal(isWhollyUnassignedLine({ account_line: '' }), true);
  assert.equal(isWhollyUnassignedLine({ account_line: '001' }), false);
});

test('data quality notes stay per company/basis/currency/category and never guess amounts', () => {
  const groups = [
    {
      company_code: 'C001', basis: 'DOCUMENT', currency: 'BHD', category: 'PO',
      unassigned_line_count: 1, source_total: '2.000000000', allocated_total: '2.000000000',
    },
    {
      company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
      unassigned_line_count: 0, source_total: '1.110000000', allocated_total: '1.100000000',
    },
  ];
  const lines = [
    {
      company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', account_line: '001',
      gl_account: '630000', cost_center: '', wbs_element: '', anln1: '', aufnr: '', nplnr: '', amount: '1.000000000',
    },
    {
      company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', account_line: '002',
      gl_account: '600000', cost_center: 'CC10', wbs_element: '', anln1: '', aufnr: '', nplnr: '', amount: '0.000000000',
    },
    {
      company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO', account_line: '003',
      gl_account: '600000', cost_center: 'CC20', wbs_element: '', anln1: '', aufnr: '', nplnr: '', amount: '0.500000000',
    },
    {
      company_code: 'C001', basis: 'LOCAL', currency: 'JPY', category: 'PO', account_line: '001',
      gl_account: '610000', cost_center: 'CC10', wbs_element: '', anln1: '', aufnr: '', nplnr: '', amount: '0',
    },
  ];
  const notes = dataQualityNotes({ groups, lines, linesIncomplete: true });
  const byKey = Object.fromEntries(notes.map((note) => [`${note.code}|${note.scope}`, note]));
  assert.equal(notes.filter((note) => note.code === 'unassigned_line').length, 1);
  assert.equal(byKey['unassigned_line|C001 · DOCUMENT · BHD · PO'].count, 1);
  assert.equal(byKey['group_reconciliation|C001 · DOCUMENT · EUR · PO'].severity, 'warn');
  assert.equal(byKey['unassigned_account_line|C001 · DOCUMENT · EUR · PO'].count, 1);
  assert.equal(byKey['zero_amount_share|C001 · DOCUMENT · EUR · PO'].count, 1);
  assert.equal(byKey['zero_amount_share|C001 · LOCAL · JPY · PO'].count, 1,
    'the JPY zero share is its own note and never combined with the EUR group');
  for (const note of notes) {
    assert.match(note.detail, /Counts only|counts only|no amount|No amount|no cause or amount|Neither amount|never combined/i, note.code);
    assert.doesNotMatch(JSON.stringify(note), /1\.110000000|1\.100000000/,
      'a note never repeats or invents a monetary amount');
  }
  const loadedNote = byKey['unassigned_account_line|C001 · DOCUMENT · EUR · PO'];
  assert.match(loadedNote.detail, /Loaded share rows only: more rows exist beyond this loaded page/);

  assert.deepEqual(dataQualityNotes({ groups: [], lines: [], linesIncomplete: false }), []);
});

test('allocation filters are allow-listed and safely quoted; row versions are validated', () => {
  assert.deepEqual(sanitizeAllocationFilters({
    company_code: 'c001', basis: 'DOCUMENT', currency: 'eur', category: 'bad value!',
  }), { basis: 'DOCUMENT' });
  assert.deepEqual(sanitizeAllocationFilters({
    company_code: 'C001', basis: 'LOCAL', currency: 'JPY', category: 'PO',
  }), { company_code: 'C001', basis: 'LOCAL', currency: 'JPY', category: 'PO' });
  for (const bad of [null, undefined, {}, { company_code: 'TOOLONG' }, { basis: 'GROUP_EUR' },
    { currency: 'EURO' }, { category: 'no spaces' }]) {
    assert.deepEqual(allocationFilterPredicates(bad), [], JSON.stringify(bad));
  }
  assert.deepEqual(allocationFilterPredicates({ company_code: 'C001', category: "A'B" }),
    ["company_code eq 'C001'"], 'a category with quotes is rejected, not quoted into a filter');
  assert.equal(sanitizeAllocationFilters({ category: "A'B" }).category, undefined);
  assert.deepEqual(allocationFilterPredicates({ category: 'A.B-C_1' }), ["category eq 'A.B-C_1'"]);
  const fields = allocationFilterFields({
    companies: ['C002', 'C001'], bases: ['LOCAL'], currencies: ['JPY', 'EUR'], categories: ['PO'],
  });
  assert.deepEqual(fields.map((field) => field.key), ['company_code', 'basis', 'currency', 'category']);
  assert.deepEqual(fields[0].options.map((option) => option.value), ['C001', 'C002']);
  assert.deepEqual(fields[1].options, [{ value: 'LOCAL', label: 'Local' }]);
  assert.equal(fields[0].test('C001'), true);
  assert.equal(fields[0].test('bad-code'), false);
  assert.equal(fields[2].predicate('EUR'), "currency eq 'EUR'");
  assert.deepEqual(allocationFilterFields().find((field) => field.key === 'basis').options.map((option) => option.value),
    ['DOCUMENT', 'LOCAL'], 'both bases are offered when no published bases were supplied');

  assert.equal(rowsVersion([], 'Groups'), null);
  assert.equal(rowsVersion([{ version: 3 }, { version: 3 }], 'Groups'), 3);
  assert.throws(() => rowsVersion([{ version: 3 }, { version: 4 }], 'Groups'), (error) =>
    error.code === 'VersionChanged' && /different or unknown versions/.test(error.message));
  assert.throws(() => rowsVersion([{ version: null }], 'Groups'), (error) => error.code === 'VersionChanged');
  assert.throws(() => rowsVersion(null, 'Groups'), /invalid Groups response/);
});

test('readAllocation bootstrap reads summary, full filter options and one pinned version of Coverage, Groups and Lines', async () => {
  const version = 7;
  const summary = {
    readiness: 'ready', version, not_published: ['C003'],
    totals: [{
      company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', source_line_count: 2, allocated_share_count: 2,
      unassigned_line_count: 0, source_total: '3.000000000', allocated_total: '3.000000000',
    }],
  };
  const options = { version, companies: ['C001', 'C002'], bases: ['DOCUMENT', 'LOCAL'], currencies: ['EUR', 'JPY'], categories: ['CONTRACT', 'PO'] };
  const rows = {
    Coverage: [{ version, company_code: 'C001', source_line_count: 2, account_row_count: 2 }],
    Groups: [{ version, company_code: 'C001', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
      source_line_count: 2, allocated_share_count: 2, unassigned_line_count: 0,
      source_total: '3.000000000', allocated_total: '3.000000000' }],
    Lines: [{ version, company_code: 'C001', document_key: 'PO1', line_key: '10', basis: 'DOCUMENT',
      account_line: '001', category: 'PO', currency: 'EUR', cost_center: 'CC10', wbs_element: '', gl_account: '600000',
      anln1: '', anln2: '', aufnr: '', nplnr: '', prctr: '', kokrs: '', kblnr: '', kblpos: '', projn: '', kstrg: '',
      fipos: '', fistl: '', geber: '', grant_nbr: '', fkber: '', lstar: '', vbeln: '', vbelp: '', prznr: '',
      amount: '3.000000000' }],
  };
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const requests = [];
  const mockFetchJson = async (url, { signal } = {}) => {
    assert.equal(signal, 'test-signal');
    requests.push(url);
    if (url === summaryUrl('C001,C002')) return copy(summary);
    if (url === filterOptionsUrl('C001,C002')) return copy(options);
    if (url.startsWith(entityUrl('Coverage', 'C001,C002', version, COVERAGE_FIELDS, ['company_code']))) {
      return { value: copy(rows.Coverage) };
    }
    const groupUrl = entityUrl('Groups', 'C001,C002', version, GROUP_FIELDS, ['company_code', 'basis', 'currency', 'category']);
    if (url === groupUrl) return { value: copy(rows.Groups) };
    const lineUrl = entityUrl('Lines', 'C001,C002', version, LINE_FIELDS, ['company_code', 'document_key', 'line_key', 'basis', 'account_line']);
    if (url === lineUrl) return { value: copy(rows.Lines) };
    throw new Error(`Unexpected request ${url}`);
  };

  const result = await readAllocation({ companies: 'C001,C002' }, 'test-signal', mockFetchJson);
  assert.deepEqual(requests.length, 5, 'summary, filter options, Coverage, Groups and Lines are each read once');
  assert.ok(requests.includes("odata/v4/allocation/summary(companies='C001%2CC002')"));
  assert.ok(requests.includes("odata/v4/allocation/filterOptions(companies='C001%2CC002')"));
  for (const entity of ['Coverage', 'Groups', 'Lines']) {
    const url = requests.find((item) => item.includes(`odata/v4/allocation/${entity}?`));
    assert.ok(url, `${entity} URL requested`);
    assert.match(url, /companies=C001%2CC002/);
    assert.match(url, /expected_version=7/);
    assert.match(url, new RegExp(`\\$top=${BOOTSTRAP_PAGE_SIZE}&\\$skip=0`));
  }
  assert.equal(result.version, version);
  assert.deepEqual(result.filterOptions, options);
  assert.deepEqual(result.summary, summary);
  assert.equal(result.groups.length, 1);
  assert.equal(result.lines[0].anln1, '');
  assert.equal(result.lines[0].amount, '3.000000000');
  assert.equal(result.groupsMore, false);
  assert.equal(result.linesMore, false);

  const mismatchOptions = async (url) => (url === summaryUrl('C001,C002') ? copy(summary)
    : url === filterOptionsUrl('C001,C002') ? { ...options, version: version + 1 } : { value: [] });
  await assert.rejects(readAllocation({ companies: 'C001,C002' }, undefined, mismatchOptions),
    (error) => error.code === 'VersionChanged' && /filter options/.test(error.message));

  const mismatchRows = async (url) => {
    if (url === summaryUrl('C001,C002')) return copy(summary);
    if (url === filterOptionsUrl('C001,C002')) return copy(options);
    if (url.startsWith(entityUrl('Coverage', 'C001,C002', version, COVERAGE_FIELDS, ['company_code']))) {
      return { value: [{ ...rows.Coverage[0], version: version + 1 }] };
    }
    if (url === entityUrl('Groups', 'C001,C002', version, GROUP_FIELDS, ['company_code', 'basis', 'currency', 'category'])) {
      return { value: [] };
    }
    if (url === entityUrl('Lines', 'C001,C002', version, LINE_FIELDS, ['company_code', 'document_key', 'line_key', 'basis', 'account_line'])) {
      return { value: [] };
    }
    throw new Error(`Unexpected request ${url}`);
  };
  await assert.rejects(readAllocation({ companies: 'C001,C002' }, undefined, mismatchRows),
    (error) => error.code === 'VersionChanged' && /Coverage rows/.test(error.message));
});

test('Allocation page wires the shared report frame, filters, exports, states and accessible table regions', () => {
  const source = readFileSync(new URL('../app/dashboard/pages/allocation/index.jsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ ReportFrame \} from '\.\.\/\.\.\/report-frame\.jsx';/);
  assert.match(source, /import \{ ReportRows \} from '\.\.\/\.\.\/report-rows\.jsx';/);
  assert.match(source, /ariaLabel="Allocation report"/);
  assert.match(source, /question="Which account assignments receive each planned order\?"/);
  assert.match(source, /definition=\{ALLOCATION_NOTES\.definition\}/);
  assert.match(source, /calculation=\{calculationLines\(ALLOCATION_NOTES\)\}/);
  assert.match(source, /dateSemantics="none"/);
  assert.match(source, /companyLabel=\{companies\}/);
  assert.match(source, /currencyModes=\{\['DOCUMENT', 'LOCAL'\]\}/);
  assert.match(source, /availableFilters=\{\['company_code', 'basis', 'currency', 'category'\]\}/);
  assert.match(source, /showFilters/);
  assert.match(source, /filterFields=\{filterFields\}/);
  assert.match(source, /readAllocation\(view, controller\.signal, json\)/);
  assert.match(source, /data\.filterOptions/);
  assert.match(source, /Filter options come from every published group in your selection/);
  assert.match(source, /loadedSearch/);
  assert.match(source, /service="Allocation"/);
  assert.match(source, /Loading Allocation publication/);
  assert.match(source, /No Allocation groups were returned/);
  assert.match(source, /Allocation share lines could not be loaded/);
  assert.match(source, /Data quality notes/);
  assert.match(source, /Export CSV/);
  assert.match(source, /Export Excel/);
  assert.match(source, /role="region"/);
  assert.match(source, /tabIndex=\{0\}/);
  assert.match(source, /onKeyDown=\{scrollTableWithKeyboard\}/);
  assert.match(source, /aria-label="Coverage by company"/);
  assert.match(source, /aria-label="Data quality notes"/);
  assert.match(source, /export default \{ id: 'allocation', title: 'Allocation', order: 123, area: 'group-finance', kind: 'report', Page \};/);
});
