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
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: [] , gl_accounts: [] })), /criterion/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: ['CC 10'] })), /scope/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, combine: ['ALL'] })), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, combine: ['ALL'] }), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, cost_centers: [], gl_accounts: [] }), /criterion/);
});
test('rounding remainder goes to the largest share after the first line', () => {
  const line = { ...input.lines[0], amount: '0.01', shares: [
    { account_line: '001', share: '1', cost_center: 'CC10', wbs_element: '', gl_account: '600000' },
    { account_line: '002', share: '2', cost_center: 'CC20', wbs_element: '', gl_account: '600000' },
    { account_line: '003', share: '1', cost_center: 'CC30', wbs_element: '', gl_account: '600000' }
  ] };
  assert.deepEqual(allocatePlanned([line], input.options).map(row => row.amount), ['0.00','0.01','0.00']);
});
test('a rounded return cannot become positive spend in a saved scope pending the Finance sign rule', () => {
  const returnLine = { ...input.lines[0], company_code: 'S001', document_key: 'RET1', line_key: '00010',
    basis: 'DOCUMENT', currency: 'EUR', amount: '-0.03', shares: Array.from({ length: 5 }, (_, index) => ({
      account_line: String(index + 1).padStart(3, '0'), share: '1', cost_center: `CC0${index + 1}`,
      wbs_element: '', gl_account: '620000',
    })) };
  const firstAccount = parseSavedScope(JSON.stringify({ revision: 'scope-v1', name: 'First account', version: 1,
    combine: 'ALL', cost_centers: ['CC01'], wbs_elements: [], gl_accounts: [] }));
  assert.throws(() => applySavedScope(allocatePlanned([returnLine], {
    currency_decimals: { EUR: 2 }, rounding: 'HALF_EVEN',
  }), firstAccount), /finance rule required/i);
});
