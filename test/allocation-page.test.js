// Unit tests for the Allocation report page logic and rendered-state markers.
// Pure helpers are imported directly; JSX page wiring is read as text, like other screen tests.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  ACCOUNT_ASSIGNMENT_FIELDS, ASSIGNMENT_COLUMNS, GROUP_COLUMNS, GROUP_SORT, LINE_COLUMNS, LINE_FIELDS,
  LINE_SORT, allocationFilterFields, allocationFilterPredicates, dataQualityNotes, exactDecimalKey,
  hasAssignmentObject, isExactZeroAmount, isUnassignedAccountLine, isWhollyUnassignedLine, rowsVersion,
  sanitizeAllocationFilters,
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
  const fields = allocationFilterFields({ companies: ['C002', 'C001'], currencies: ['JPY', 'EUR'], categories: ['PO'] });
  assert.deepEqual(fields.map((field) => field.key), ['company_code', 'basis', 'currency', 'category']);
  assert.deepEqual(fields[0].options.map((option) => option.value), ['C001', 'C002']);
  assert.equal(fields[0].test('C001'), true);
  assert.equal(fields[0].test('bad-code'), false);
  assert.equal(fields[2].predicate('EUR'), "currency eq 'EUR'");

  assert.equal(rowsVersion([], 'Groups'), null);
  assert.equal(rowsVersion([{ version: 3 }, { version: 3 }], 'Groups'), 3);
  assert.throws(() => rowsVersion([{ version: 3 }, { version: 4 }], 'Groups'), (error) =>
    error.code === 'VersionChanged' && /different or unknown versions/.test(error.message));
  assert.throws(() => rowsVersion([{ version: null }], 'Groups'), (error) => error.code === 'VersionChanged');
  assert.throws(() => rowsVersion(null, 'Groups'), /invalid Groups response/);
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
