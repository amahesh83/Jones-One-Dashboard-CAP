import assert from 'node:assert/strict';
import test from 'node:test';
import { diffReceivedReceipts, formatReceivedDiagnosis } from '../srv/received-diagnosis.ts';

// Synthetic fixtures only: invented companies (Z001/Z002), PO documents (4900000001...) and receipt
// documents (5100000001...). No amounts are needed: the diff works on keys and groups, as receivedTotals
// (srv/core-received.ts:206-219) groups by company_code, posting_date month, basis and currency.
const receipt = (patch = {}) => ({
  company_code: 'Z001', document_key: '4900000001', line_key: '00010', year_key: '2026',
  receipt_key: '5100000001', receipt_line: '0001', account_assignment: '00',
  posting_date: '2026-01-15', currency_document: 'EUR', currency_local: 'USD', ...patch,
});
const keyOf = (row) => ({
  company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
  year_key: row.year_key, receipt_key: row.receipt_key, receipt_line: row.receipt_line,
  account_assignment: row.account_assignment,
});

test('no-diff case returns empty, including for empty inputs', () => {
  const rows = [receipt(), receipt({ receipt_key: '5100000002', posting_date: '2026-02-03' })];
  assert.deepEqual(diffReceivedReceipts(rows, rows.map((row) => ({ ...row }))), []);
  assert.deepEqual(diffReceivedReceipts([], []), []);
});

test('planted extra and missing receipts land in the right groups with exact keys', () => {
  const common = receipt();
  const appOnlyJan = receipt({ receipt_key: '5100000002' });
  const controlOnlyJan = receipt({ receipt_key: '5100000003' });
  const appOnlyFeb = receipt({ receipt_key: '5100000004', posting_date: '2026-02-10' });
  const controlOnlyZ002 = receipt({ company_code: 'Z002', receipt_key: '5100000005', posting_date: '2026-01-20' });
  const diff = diffReceivedReceipts([common, appOnlyJan, appOnlyFeb], [common, controlOnlyJan, controlOnlyZ002]);

  // Every receipt counts in both bases (srv/core-received.ts:132-134), so each planted key appears twice.
  assert.deepEqual(diff.map((entry) => entry.group), [
    { company_code: 'Z001', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR' },
    { company_code: 'Z001', period: '2026-01', basis: 'LOCAL', currency: 'USD' },
    { company_code: 'Z001', period: '2026-02', basis: 'DOCUMENT', currency: 'EUR' },
    { company_code: 'Z001', period: '2026-02', basis: 'LOCAL', currency: 'USD' },
    { company_code: 'Z002', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR' },
    { company_code: 'Z002', period: '2026-01', basis: 'LOCAL', currency: 'USD' },
  ]);
  assert.deepEqual(diff[0], {
    group: { company_code: 'Z001', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR' },
    onlyInApp: [keyOf(appOnlyJan)],
    onlyInControl: [keyOf(controlOnlyJan)],
    appLines: 2, controlLines: 2, appKeys: 2, controlKeys: 2, commonKeys: 1,
    duplicateAppLines: 0, duplicateControlLines: 0,
  });
  assert.deepEqual(diff[2].onlyInApp, [keyOf(appOnlyFeb)]);
  assert.deepEqual(diff[2].onlyInControl, []);
  assert.equal(diff[2].appLines, 1);
  assert.equal(diff[2].controlLines, 0);
  assert.deepEqual(diff[5].onlyInApp, []);
  assert.deepEqual(diff[5].onlyInControl, [keyOf(controlOnlyZ002)]);
  assert.equal(diff[5].commonKeys, 0);
});

test('duplicate keys: row counts keep duplicates like receivedTotals, key lists stay distinct', () => {
  const row = receipt();
  // receivedTotals counts every row (srv/core-received.ts:214) with no dedupe, so a duplicated app row is a
  // line-count difference with no key on either side only -- reported, not silently collapsed.
  const appDuplicated = diffReceivedReceipts([row, row], [row]);
  assert.equal(appDuplicated.length, 2); // DOCUMENT and LOCAL
  for (const entry of appDuplicated) {
    assert.deepEqual(entry.onlyInApp, []);
    assert.deepEqual(entry.onlyInControl, []);
    assert.deepEqual(
      [entry.appLines, entry.controlLines, entry.appKeys, entry.controlKeys, entry.commonKeys,
        entry.duplicateAppLines, entry.duplicateControlLines],
      [2, 1, 1, 1, 1, 1, 0],
    );
  }
  const controlDuplicated = diffReceivedReceipts([row], [row, row]);
  assert.equal(controlDuplicated.length, 2);
  assert.equal(controlDuplicated[0].duplicateControlLines, 1);
  assert.equal(controlDuplicated[0].duplicateAppLines, 0);
});

test('group boundary: same receipt key in a different period is a different group', () => {
  const diff = diffReceivedReceipts([receipt()], [receipt({ posting_date: '2026-02-15' })]);
  assert.deepEqual(diff.map((entry) => [entry.group.period, entry.group.basis]), [
    ['2026-01', 'DOCUMENT'], ['2026-01', 'LOCAL'], ['2026-02', 'DOCUMENT'], ['2026-02', 'LOCAL'],
  ]);
  assert.deepEqual(diff[0].onlyInApp, [keyOf(receipt())]);
  assert.deepEqual(diff[0].onlyInControl, []);
  assert.deepEqual(diff[2].onlyInApp, []);
  assert.deepEqual(diff[2].onlyInControl, [keyOf(receipt())]);
  for (const entry of diff) assert.equal(entry.commonKeys, 0);
});

test('group boundary: same receipt key in a different currency is a different group', () => {
  // Same key, same local currency, different document currency: only the DOCUMENT groups differ.
  // Grouping by a field other than the basis currency (or ignoring currency) would fail this.
  const diff = diffReceivedReceipts([receipt()], [receipt({ currency_document: 'GBP' })]);
  assert.deepEqual(diff.map((entry) => entry.group), [
    { company_code: 'Z001', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR' },
    { company_code: 'Z001', period: '2026-01', basis: 'DOCUMENT', currency: 'GBP' },
  ]);
  assert.deepEqual(diff[0].onlyInApp, [keyOf(receipt())]);
  assert.deepEqual(diff[1].onlyInControl, [keyOf(receipt())]);
});

test('receipt key includes account assignment, so the same receipt document under another assignment differs', () => {
  const diff = diffReceivedReceipts(
    [receipt({ account_assignment: '01' })],
    [receipt({ account_assignment: '00' })],
  );
  assert.equal(diff.length, 2);
  assert.deepEqual(diff[0].onlyInApp.map((key) => key.account_assignment), ['01']);
  assert.deepEqual(diff[0].onlyInControl.map((key) => key.account_assignment), ['00']);
  assert.equal(diff[0].commonKeys, 0);
});

test('group shape: period is the posting month (not year_key, not the full posting_date) and group has exactly four fields', () => {
  // year_key 2025 with posting_date in 2026-01: the group period must still be 2026-01
  // (String(posting_date).slice(0, 7) at srv/core-received.ts:211).
  const diff = diffReceivedReceipts([receipt({ year_key: '2025' })], []);
  assert.equal(diff.length, 2);
  assert.deepEqual(diff[0].group, { company_code: 'Z001', period: '2026-01', basis: 'DOCUMENT', currency: 'EUR' });
  assert.deepEqual(Object.keys(diff[0].group).sort(), ['basis', 'company_code', 'currency', 'period']);
  assert.equal(diff[0].onlyInApp[0].year_key, '2025');
  // A different day in the same posting month is the same group, hence no diff.
  assert.deepEqual(
    diffReceivedReceipts([receipt({ posting_date: '2026-01-15' })], [receipt({ posting_date: '2026-01-31' })]),
    [],
  );
});

test('formatter emits control_mismatch LIST records with company, table, field, document, item and value populated', () => {
  const common = receipt();
  const appOnly = receipt({ receipt_key: '5100000002' });
  const controlOnly = receipt({ receipt_key: '5100000003' });
  const records = formatReceivedDiagnosis(diffReceivedReceipts([common, appOnly], [common, controlOnly]));

  assert.deepEqual(formatReceivedDiagnosis([]), []);
  assert.equal(records.length, 4); // DOCUMENT and LOCAL groups, one app-only and one control-only key each
  for (const record of records) {
    assert.equal(record.code, 'control_mismatch');
    assert.equal(record.outcome, 'LIST');
    assert.ok(record.company_code && record.table_name && record.field_name
      && record.document && record.item && record.value, JSON.stringify(record));
  }
  assert.deepEqual(records[0], {
    code: 'control_mismatch',
    outcome: 'LIST',
    company_code: 'Z001',
    table_name: 'EKBE',
    field_name: 'BELNR',
    document: '4900000001',
    item: '00010',
    value: 'v1|only_in_app|2026-01|DOCUMENT|EUR|Z001|4900000001|00010|2026|5100000002|0001|00',
    count: 1,
  });
  assert.match(records[1].value, /^v1\|only_in_control\|2026-01\|DOCUMENT\|EUR\|/);
  assert.match(records[1].value, /\|5100000003\|/);
});

test('duplicate-only group diffs also emit a record carrying the excess and the counts', () => {
  const row = receipt();
  const appDuplicated = formatReceivedDiagnosis(diffReceivedReceipts([row, row], [row]));
  assert.equal(appDuplicated.length, 2); // DOCUMENT and LOCAL groups, key sets equal
  for (const record of appDuplicated) {
    assert.equal(record.code, 'control_mismatch');
    assert.equal(record.outcome, 'LIST');
    assert.equal(record.company_code, 'Z001');
    assert.equal(record.table_name, 'EKBE');
    assert.equal(record.count, 1, 'count is the excess lines');
    assert.match(record.value, /^v1\|duplicate_in_app\|2026-01\|(DOCUMENT\|EUR|LOCAL\|USD)\|app_lines=2\|control_lines=1\|app_keys=1\|control_keys=1\|duplicate_app=1\|duplicate_control=0$/);
  }
  const controlDuplicated = formatReceivedDiagnosis(diffReceivedReceipts([row], [row, row, row]));
  assert.equal(controlDuplicated.length, 2);
  for (const record of controlDuplicated) {
    assert.equal(record.count, 2);
    assert.match(record.value, /\|duplicate_in_control\|/);
    assert.match(record.value, /control_lines=3/);
    assert.match(record.value, /duplicate_control=2$/);
  }
  // Balanced duplicate counts with equal line totals emit no duplicate record.
  const balanced = formatReceivedDiagnosis(diffReceivedReceipts([row, row], [row, row]));
  assert.deepEqual(balanced, []);
});

test('value encoding escapes pipe and backslash inside fields and keeps the v1 prefix', () => {
  const weird = receipt({ receipt_key: '5100|01\\02' });
  const records = formatReceivedDiagnosis(diffReceivedReceipts([weird], []));
  assert.equal(records.length, 2);
  for (const record of records) {
    assert.ok(record.value.startsWith('v1|only_in_app|'), record.value);
    assert.ok(record.value.includes('5100\\|01\\\\02'), record.value);
  }
  assert.equal(records[0].value,
    'v1|only_in_app|2026-01|DOCUMENT|EUR|Z001|4900000001|00010|2026|5100\\|01\\\\02|0001|00');
});
