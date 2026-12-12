import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { allocatePlanned, applySavedScope, parseSavedScope } from '../srv/measures/allocation.ts';

const root = new URL('../parity/allocation/', import.meta.url);
const input = JSON.parse(readFileSync(new URL('input.json', root), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('expected.json', root), 'utf8'));
test('planned shares match reference golden and saved scope filters only after allocation', () => {
  const allocated = allocatePlanned(input.lines, input.options);
  assert.deepEqual(allocated, expected.allocated);
  const scoped = applySavedScope(allocated, parseSavedScope(JSON.stringify(input.scope)));
  assert.deepEqual(scoped, expected.scoped);
  assert.equal(scoped[0].amount, '0.02'); // account share, not PO1's unsplit 0.10
  assert.equal(allocated.find(row => row.document_key === 'PO3').amount, '2.000');
});
test('split is once-only, half-even, and remainder follows the largest share then first tie', () => {
  const first = input.lines[0];
  assert.deepEqual(allocatePlanned([first], input.options).map(row => row.amount), ['0.04','0.02','0.02','0.02']);
  const negative = { ...first, amount: '-0.100' };
  assert.deepEqual(allocatePlanned([negative], input.options).map(row => row.amount), ['-0.04','-0.02','-0.02','-0.02']);
  assert.throws(() => allocatePlanned([first, first], input.options), /more than once/);
  assert.throws(() => allocatePlanned([first], { ...input.options, rounding: undefined }), /rounding/);
});
test('a valid empty line selection returns no allocation rows', () => {
  assert.deepEqual(allocatePlanned([], input.options), []);
});
test('saved scopes are strict, versioned, and ALL or ANY across listed dimensions', () => {
  const allocated = allocatePlanned(input.lines, input.options);
  const base = { revision: 'scope-v1', name: 'IT', version: 2, combine: 'ALL', cost_centers: ['CC10'], wbs_elements: [], gl_accounts: ['620000'] };
  assert.deepEqual(applySavedScope(allocated, parseSavedScope(JSON.stringify(base))), []);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, version: 0 })), /scope/);
  for (const version of ['9007199254740992', '9007199254740993']) {
    assert.throws(() => parseSavedScope(`{"revision":"scope-v1","name":"IT","version":${version},"combine":"ALL","cost_centers":["CC10"],"wbs_elements":[],"gl_accounts":["620000"]}`), /scope/);
  }
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: [] , gl_accounts: [] })), /criterion/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: ['CC 10'] })), /scope/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, combine: ['ALL'] })), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, combine: ['ALL'] }), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, cost_centers: [], gl_accounts: [] }), /criterion/);
});
test('ANY and ALL differ for the same criteria when only one row matches one criterion', () => {
  const rows = [
    { company_code: 'C001', document_key: 'PO1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', account_line: '001', cost_center: 'CC10', wbs_element: '', gl_account: '620000', amount: '1.00' },
    { company_code: 'C001', document_key: 'PO2', line_key: '20', basis: 'DOCUMENT', currency: 'EUR', account_line: '001', cost_center: 'CC10', wbs_element: '', gl_account: '610000', amount: '2.00' },
  ];
  const scope = { revision: 'scope-v1', name: 'IT', version: 2, cost_centers: ['CC10'], wbs_elements: [], gl_accounts: ['620000'] };
  assert.deepEqual(applySavedScope(rows, { ...scope, combine: 'ALL' }).map(row => row.amount), ['1.00']);
  assert.deepEqual(applySavedScope(rows, { ...scope, combine: 'ANY' }).map(row => row.amount), ['1.00', '2.00']);
});
test('percentage account splits must total exactly 100 before allocating a PO line', () => {
  assert.throws(() => allocatePlanned([input.incomplete_percentage], input.options), /percent shares must total 100/i);
});
test('rounding remainder goes to the largest share after the first line', () => {
  const line = { ...input.lines[0], amount: '0.01', shares: [
    { account_line: '001', distribution: 'QUANTITY', share: '1', cost_center: 'CC10', wbs_element: '', gl_account: '600000' },
    { account_line: '002', distribution: 'QUANTITY', share: '2', cost_center: 'CC20', wbs_element: '', gl_account: '600000' },
    { account_line: '003', distribution: 'QUANTITY', share: '1', cost_center: 'CC30', wbs_element: '', gl_account: '600000' }
  ] };
  assert.deepEqual(allocatePlanned([line], input.options).map(row => row.amount), ['0.00','0.01','0.00']);
});
test('signed rounding edge cases match the pinned reference, including a scoped positive return share', () => {
  const negative = allocatePlanned([input.sign_rounding.negative], input.options);
  assert.deepEqual(negative.map(row => row.amount), expected.sign_rounding.negative_amounts);
  const firstAccount = parseSavedScope(JSON.stringify(input.sign_rounding.first_account_scope));
  assert.deepEqual(applySavedScope(negative, firstAccount).map(row => row.amount),
    expected.sign_rounding.negative_first_scope_amounts);
  const positive = allocatePlanned([input.sign_rounding.positive], input.options);
  assert.deepEqual(positive.map(row => row.amount), expected.sign_rounding.positive_amounts);
});
