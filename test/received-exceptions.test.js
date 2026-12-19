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

test('a LOCAL group reconciles when the exception carries its local leg (regression)', () => {
  const listed = exception({ code: 'history_currency_mismatch', amount_document: '9.000', amount_local: '6.000' });
  const reconciled = reconcileReceived(
    [total({ lines: 2, total: '10.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '7.000' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '1.000' })],
    [listed],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500000'],
    ['S001 2026-01 LOCAL JPY', 1, '1.000000'],
  ], 'the LOCAL line and the local leg leave the source group, so it reconciles');
  assert.deepEqual(reconciled.actual.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500'], ['S001 2026-01 LOCAL JPY', 1, '1.000'],
  ]);
});

test('without a local leg the LOCAL group stays count-only and keeps its money residual', () => {
  const listed = exception({ code: 'history_currency_mismatch', amount_document: '9.000' });
  const reconciled = reconcileReceived(
    [total({ lines: 2, total: '10.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '7.000' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '1.000' })],
    [listed],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500000'],
    ['S001 2026-01 LOCAL JPY', 1, '7.000'],
  ], 'the untouchable local money residual stays in the group');
});

test('a listed receipt is subtracted per group: DOCUMENT line and amount, LOCAL line only', () => {
  const reconciled = reconcileReceived(
    [total(), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '6' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [exception()],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500000'],
    // Without a local leg the local amount is not subtracted: only its line leaves, so the money
    // stays and the check fails unless the counted side already explains it.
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

test('a repeated actual group is refused, never silently collapsed into a passing pair', () => {
  // Old code built the actual map directly: two identical actual rows collapsed to one, so a
  // duplicated counted group compared equal to a single source group. Refuse instead.
  assert.throws(() => reconcileReceived([total()], [total(), total()], []),
    /refused: the actual repeats control group S001 2026-01 DOCUMENT BHD/);
  assert.throws(() => reconcileReceived([total()], [total(), total({ total: '10.500' })], [exception({ code: 'blank_po_currency' })]),
    /refused: the actual repeats control group S001 2026-01 DOCUMENT BHD/);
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

// Handover §4 P1.5: a source that is already POST-exclusion has no listed line left to take out. The
// reconciliation must refuse it by name rather than subtract a second time and pass silently.
test('a post-exclusion source refuses the listed subtraction instead of double-subtracting silently', () => {
  const actual = [total({ lines: 1, total: '9.000' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })];
  assert.throws(() => reconcileReceived(
    [total({ lines: 0, total: '0' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })], actual, [exception()]),
  /refused: no_po_rate receipt 5000000001\/0001 on PO 4500000001\/00010 over-subtracts source group S001 2026-01 DOCUMENT BHD: it holds 0 line\(s\)/,
  'an already-emptied group is an explicit over-subtraction, not a zero to pass off');
  // A group missing altogether refuses too: absence is never read as a zero control.
  assert.throws(() => reconcileReceived(
    [total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })], actual, [exception()]),
  /refused: no_po_rate receipt 5000000001\/0001 on PO 4500000001\/00010 has no source group S001 2026-01 DOCUMENT BHD/);
});

// Issue #58 group shape (synthetic keys, no real documents): DOCUMENT GBP and LOCAL SAR with
// 7 pre-exclusion receipts = 5 listed history-currency receipts + 2 counted. Dropping the 5 listed
// receipts exactly once leaves the 2 counted rows; DOCUMENT money reconciles exactly, while LOCAL
// keeps its listed local contribution because these exceptions carry no local leg (count-only,
// never fabricated away).
test('issue #58 shape: 5 listed receipts of 7 are subtracted once; DOCUMENT reconciles and LOCAL stays count-only without a local leg', () => {
  const listedAmounts = ['10.00', '20.00', '30.00', '40.00', '50.00'];
  const listed = listedAmounts.map((amount, index) => exception({
    code: 'history_currency_mismatch', company_code: 'Z001', currency_document: 'GBP',
    amount_document: amount, currency_local: 'SAR', posting_date: '2026-01-15',
    receipt_key: `510000005${index}`, receipt_line: '0003', line_key: '00030', document_key: '4900000058',
  }));
  const source = [
    total({ company_code: 'Z001', period: '2026-01', currency: 'GBP', lines: 7, total: '157.50' }),
    total({ company_code: 'Z001', period: '2026-01', basis: 'LOCAL', currency: 'SAR', lines: 7, total: '1575.00' }),
  ];
  const counted = [
    total({ company_code: 'Z001', period: '2026-01', currency: 'GBP', lines: 2, total: '7.50' }),
    total({ company_code: 'Z001', period: '2026-01', basis: 'LOCAL', currency: 'SAR', lines: 2, total: '75.00' }),
  ];
  const reconciled = reconcileReceived(source, counted, listed);
  const document = reconciled.expected.find((row) => row.basis === 'DOCUMENT');
  const local = reconciled.expected.find((row) => row.basis === 'LOCAL');
  assert.deepEqual([document.lines, document.total], [2, '7.500000'],
    'DOCUMENT subtracts each listed line and document contribution exactly once');
  assert.deepEqual([local.lines, local.total], [2, '1575.00'],
    'LOCAL subtracts only the listed lines: its listed local money stays as the unexplained residual');
  assert.deepEqual(reconciled.actual.map((row) => [row.basis, row.lines, row.total]), [
    ['DOCUMENT', 2, '7.50'], ['LOCAL', 2, '75.00'],
  ]);
  // An unexplained DOCUMENT source residual (as issue #58 reports) is not hidden by the subtraction:
  // expected stays 0.01 above the counted total and the stage would hold.
  const off = reconcileReceived([{ ...source[0], total: '157.51' }, source[1]], counted, listed);
  assert.notDeepEqual(off.expected.find((row) => row.basis === 'DOCUMENT'), counted[0]);
});

// Handover §4 P1.5: the pre-exclusion source holds each listed receipt once, so one subtraction per
// basis leaves exactly the counted rows; a repeated listed record can never take a second line.
test('a pre-exclusion source reconciles each listed receipt exactly once; a repeated listed key cannot increase the reconciled counts', () => {
  const listed = exception({ amount_document: '9.000' });
  const reconciled = reconcileReceived(
    [total({ lines: 2, total: '10.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '6' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [listed],
  );
  assert.deepEqual(reconciled.expected.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500000'],
    ['S001 2026-01 LOCAL JPY', 1, '6'],
  ], 'each basis removed exactly once: DOCUMENT line and amount, LOCAL line only');
  assert.deepEqual(reconciled.actual.map((row) => [byKey(row), row.lines, row.total]), [
    ['S001 2026-01 DOCUMENT BHD', 1, '1.500'],
    ['S001 2026-01 LOCAL JPY', 1, '6'],
  ], 'the counted rows reconcile: expected is 6-decimal formatted, actual keeps the source text');
  // With only the listed line left, a duplicate record refuses: it cannot consume a line twice.
  assert.throws(() => reconcileReceived(
    [total({ lines: 1, total: '9.000' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [listed, listed]),
  /over-subtracts source group S001 2026-01 DOCUMENT BHD/);
  // Even where a second line exists, the duplicate can never make the two sides match.
  const twice = reconcileReceived(
    [total({ lines: 2, total: '10.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 2, total: '6' })],
    [total({ lines: 1, total: '1.500' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })],
    [listed, listed],
  );
  assert.notDeepEqual(twice.expected, twice.actual, 'a duplicate listed record leaves a mismatch, never a pass');
});

// Handover §4 P1.5: absent and present-with-zero are different facts. An absent group refuses; a
// present zero group is kept untouched and reported as only in source, never treated as missing.
test('a missing source key is not passed off as a zero: absent refuses, present zero is kept', () => {
  const actual = [total({ lines: 1, total: '1.500' })];
  assert.throws(() => reconcileReceived([total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })], actual, [exception()]),
    /has no source group/);
  assert.throws(() => reconcileReceived([total({ lines: 0, total: '0' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '6' })], actual, [exception()]),
    /over-subtracts source group S001 2026-01 DOCUMENT BHD: it holds 0 line\(s\)/,
    'a present zero group is distinguished from an absent one by its over-subtraction message');
  const zero = total({ period: '2026-02', basis: 'LOCAL', currency: 'JPY', lines: 0, total: '0' });
  const kept = reconcileReceived(
    [total({ lines: 1, total: '9.000' }), total({ basis: 'LOCAL', currency: 'JPY', lines: 1, total: '0' }), zero],
    actual, [exception({ amount_document: '9.000' })]);
  assert.deepEqual(kept.expected.map(byKey), ['S001 2026-02 LOCAL JPY'], 'the untouched present-zero group stays');
});

// Handover §4 P1.5: a blank-currency receipt has no currency group, so its marker is count-only. It
// must carry no amount and must not touch any currency group.
test('a blank-currency marker is count-only: total 0, no amount, no currency group touched', () => {
  const reconciled = reconcileReceived(
    [total()], [total({ lines: 1, total: '1.500' })],
    [exception({ code: 'blank_po_currency', currency_document: undefined, amount_document: undefined, field_value: '' }),
      exception({ code: 'blank_po_currency', receipt_key: '5000000002', posting_date: '2026-01-21', currency_document: undefined, amount_document: undefined, field_value: '' })],
  );
  const marker = { company_code: 'S001', period: '2026-01', basis: UNVALUED_BASIS, currency: UNVALUED_CURRENCY, lines: 2, total: '0' };
  for (const side of [reconciled.expected, reconciled.actual]) {
    const found = side.find((row) => row.basis === UNVALUED_BASIS);
    assert.deepEqual(found, marker, 'the marker is exchanged with a line count and no amount');
    assert.ok(!Object.hasOwn(found, 'amount'), 'no amount field exists on a marker');
  }
  assert.deepEqual(reconciled.expected.find((row) => row.basis === 'DOCUMENT'), total(),
    'the DOCUMENT group is untouched by blank-currency markers');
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
