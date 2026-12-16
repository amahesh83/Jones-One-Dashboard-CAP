// F4 Received exceptions and control reconciliation (docs/blank-source-values.md §11.1 #1, §12 D2-D4):
// pure tests of the subtraction of listed receipts from the source's PRE-exclusion totals, of the
// count-only marker exchanged for a receipt with no currency, and of the record/note shapes. No database.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  receivedExceptionBatches, receivedExceptionNotes, receivedExceptionRecord, receivedExceptionValue,
  reconcileReceived, UNVALUED_BASIS, UNVALUED_CURRENCY,
} from '../srv/received-exceptions.ts';

const exception = (patch = {}) => ({
  code: 'no_po_rate',
  company_code: 'S001',
  document_key: '4500000001',
  line_key: '00010',
  year_key: '2026',
  receipt_key: '5000000001',
  receipt_line: '0001',
  account_assignment: '00',
  posting_date: '2026-01-20',
  field_value: '0.00000',
  currency_document: 'BHD',
  amount_document: '9.000',
  currency_local: 'JPY',
  ...patch,
});
const total = (patch = {}) => ({
  company_code: 'S001', period: '2026-01', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '10.500', ...patch,
});
const byKey = (row) => `${row.company_code} ${row.period} ${row.basis} ${row.currency}`;

test('a listed receipt is subtracted per group: DOCUMENT line and amount, LOCAL line only', () => {
  const reconciled = reconcileReceived(
    [total(), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '6' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [exception()],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500000'],
    // The local amount is never fabricated: only its line leaves, so the money stays and the check fails
    // unless the counted side already explains it.
    ['S001 2026-01 LOCAL JPY', 1, '6'],
  ]);
  assert.deepEqual(reconciled.actual.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500'], ['S001 2026-01 LOCAL JPY', 1, '6'],
  ]);
});

test('a group is removed only when it ends with no lines and no money; a money residual is kept', () => {
  const reconciled = reconcileReceived(
    [total({ lines: 1, total: '9.000' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [], [exception()],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 LOCAL JPY', 0, '6'],
  ], 'the emptied zero group is removed, the local money residual is kept');
});

test('a source group that arrived at zero is kept, not removed: only subtraction empties a group', () => {
  const zero = total({ basis: 'LOCAL', currency: 'JPY', lines: 0, total: '0' });
  const reconciled = reconcileReceived([total(), zero], [total()], []);
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 2, '10.500'],
    ['S001 2026-01 LOCAL JPY', 0, '0'],
  ], 'the untouched zero group stays, so the stage reports it as only in source');
});

test('a repeated source group is refused before anything is subtracted, never deduplicated', () => {
  assert.throws(() => reconcileReceived([total(), total()], [total()], []),
    /refused: the source repeats control group S001 2026-01 DOCUMENT BHD/);
  // Even with a listed receipt that could have consumed one copy: the repeat is refused first.
  assert.throws(() => reconcileReceived([total({ lines: 2 }), total({ lines: 1, total: '9.000' })], [total()], [exception()]),
    /refused: the source repeats control group S001 2026-01 DOCUMENT BHD/);
});

test('a receipt with no PO currency exchanges a count-only UNVALUED/XXX marker on both sides', () => {
  const reconciled = reconcileReceived(
    [total()], [total({ lines: 1, total: '1.500' })],
    [exception({ code: 'blank_po_currency', currency_document: undefined, amount_document: undefined, field_value: '' }),
      exception({ code: 'blank_po_currency', receipt_key: '5000000002', posting_date: '2026-01-21', currency_document: undefined, amount_document: undefined, field_value: '' })],
  );
  const marker = { company_code: 'S001', period: '2026-01', basis: UNVALUED_BASIS, currency: UNVALUED_CURRENCY, lines: 2, total: '0' };
  assert.ok(reconciled.expected.some((row) => JSON.stringify(row) === JSON.stringify(marker)), 'expected marker');
  assert.ok(reconciled.actual.some((row) => JSON.stringify(row) === JSON.stringify(marker)), 'actual marker');
  assert.ok(reconciled.actual.some((row) => row.period === '2026-01'), 'company/month stays present');
  assert.equal(marker.basis, 'UNVALUED');
  assert.equal(marker.currency, 'XXX');
});

test('an absent or over-subtracted source group refuses by name, never a silently failed version', () => {
  assert.throws(() => reconcileReceived([total({ basis: 'LOCAL', currency: 'JPY' })], [], [exception()]),
    /refused: no_po_rate receipt 5000000001\/0001 on PO 4500000001\/00010 has no source group S001 2026-01 DOCUMENT BHD/);
  assert.throws(() => reconcileReceived([total({ lines: 0, total: '0' }), total({ basis: 'LOCAL', currency: 'JPY' })], [], [exception()]),
    /refused: no_po_rate receipt 5000000001\/0001 on PO 4500000001\/00010 over-subtracts source group S001 2026-01 DOCUMENT BHD: it holds 0 line\(s\)/);
});

test('with no source totals nothing is adjusted, not even a marker: the stage must still refuse', () => {
  const reconciled = reconcileReceived([], [total({ lines: 1, total: '1.500' })], [exception({ code: 'blank_po_currency' })]);
  assert.deepEqual(reconciled.expected, []);
  assert.deepEqual(reconciled.actual.map(byKey), ['S001 2026-01 DOCUMENT BHD']);
});

test('exception records carry the receipt key in value and group by code for storage', () => {
  const first = exception();
  const second = exception({ receipt_key: '5000000002' });
  const blank = exception({ code: 'blank_po_currency', field_value: '', currency_document: undefined, amount_document: undefined });
  assert.equal(receivedExceptionValue(first), 'v1|0.00000|2026|5000000001|0001|00|2026-01-20|JPY');
  assert.deepEqual(receivedExceptionRecord(first), {
    company_code: 'S001', table_name: 'EKKO', field_name: 'WKURS', document: '4500000001', item: '00010',
    value: 'v1|0.00000|2026|5000000001|0001|00|2026-01-20|JPY', amount_document: '9.000', currency_document: 'BHD', count: 1,
  });
  assert.deepEqual(receivedExceptionRecord(blank), {
    company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS', document: '4500000001', item: '00010',
    value: 'v1||2026|5000000001|0001|00|2026-01-20|JPY', count: 1,
  });
  assert.deepEqual(receivedExceptionBatches([first, blank, second]).map((b) => [b.code, b.records.length]),
    [['no_po_rate', 2], ['blank_po_currency', 1]]);
  const notes = receivedExceptionNotes('00000000-0000-4000-8000-000000000000', [first, second, blank]);
  assert.deepEqual(notes.map((n) => [n.reason, n.outcome, n.items, n.currency_document, n.amount_document]), [
    ['no_po_rate', 'LIST', 2, 'BHD', '18.000'], ['blank_po_currency', 'LIST', 1, '', null],
  ]);
});
