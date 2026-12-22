import assert from 'node:assert/strict';
import test from 'node:test';
import { rowsMatch } from '../srv/allocation-publish.ts';

test('rowsMatch ignores object key insertion order across many coverage rows', () => {
  const load_id = '00000000-0000-4000-8000-000000000001';
  const controls = Array.from({ length: 17 }, (_, index) => ({
    company_code: `C${String(index + 1).padStart(3, '0')}`,
    source_line_count: index + 1,
    account_row_count: index % 2 === 0 ? 9 : 100,
  }));
  // Allocation build order: company_code, source_line_count, account_row_count.
  const expected = controls.map((row) => ({ load_id, ...row }));
  // HANA returns columns alphabetically: account_row_count, company_code, load_id, source_line_count.
  const actual = controls.map((row) => ({
    account_row_count: row.account_row_count,
    company_code: row.company_code,
    load_id,
    source_line_count: row.source_line_count,
  }));
  assert.equal(rowsMatch(actual, expected, ['source_line_count', 'account_row_count']), true);
});

test('rowsMatch canonicalizes amount text before sorting and comparing', () => {
  // Same key order in both arrays so only decimal text formatting differs. Old raw-string sorting
  // puts the '1.0' row before the '1' row, while the fixed nine-decimal rows sort by company_code.
  const expected = [
    { amount: '1', company_code: 'C001' },
    { amount: '1.0', company_code: 'C002' },
  ];
  const actual = [
    { amount: '1.000000000', company_code: 'C001' },
    { amount: '1.000000000', company_code: 'C002' },
  ];
  assert.equal(rowsMatch(actual, expected, [], ['amount']), true);
  assert.equal(rowsMatch(actual, [{ amount: '1.000000001', company_code: 'C001' },
    { amount: '1.0', company_code: 'C002' }], [], ['amount']), false);
});

test('rowsMatch still requires exact row count, keys and values', () => {
  const row = { company_code: 'C001', source_line_count: 2, account_row_count: 3 };
  assert.equal(rowsMatch([row], [row], ['source_line_count', 'account_row_count']), true);
  assert.equal(rowsMatch([row], [], ['source_line_count', 'account_row_count']), false);
  assert.equal(rowsMatch([{ ...row, extra: true }], [row], ['source_line_count', 'account_row_count']), false);
  assert.equal(rowsMatch([{ ...row, company_code: 'C002' }], [row], ['source_line_count', 'account_row_count']), false);
  assert.equal(rowsMatch([{ ...row, account_row_count: 4 }], [row], ['source_line_count', 'account_row_count']), false);
});
