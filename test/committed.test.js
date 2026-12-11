import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateCommitted } from '../srv/measures/committed.ts';
import { parseCsv } from '../srv/measures/csv.ts';

const folder = new URL('../parity/committed/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
const csv = parseCsv(readFileSync(new URL('input/ledger.csv', folder), 'utf8'));
const fields = csv[0];
const rows = csv.slice(1).map((line) => Object.fromEntries(fields.map((field, index) => [field, line[index]])));
const controls = json('input/controls.json');
const expected = json('expected.json');
const settings = { ...controls.settings };

function options(overrides = {}) {
  return {
    currency_decimals: controls.currency_decimals,
    company_currencies: controls.company_currencies,
    controls: controls.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    settings: { ...settings },
    companies: ['S001', 'S002'],
    ...overrides,
  };
}

test('Committed matches the reference golden and contributing PO-line keys', () => {
  assert.deepEqual(calculateCommitted(rows, options()), expected.groups);
});
test('returns are negative and document-date bounds are inclusive', () => {
  const result = calculateCommitted(rows, options({ date_from: '2026-01-10', date_to: '2026-01-10' }));
  assert.deepEqual(result.map(({ basis, total, row_keys }) => [basis, total, row_keys]), [
    ['DOCUMENT', '90.125', ['4500000001/00010', '4500000001/00020']],
    ['LOCAL', '900', ['4500000001/00010', '4500000001/00020']],
  ]);
});
test('deleted lines use consumed values only and keep observed zero groups', () => {
  const consumed = calculateCommitted(rows, options({ date_from: '2026-01-12', date_to: '2026-01-12' }));
  assert.deepEqual(consumed.map(({ basis, total }) => [basis, total]), [['DOCUMENT', '20.000'], ['LOCAL', '200']]);
  assert.ok(consumed.every(({ row_keys }) => row_keys.join() === '4500000002/00010'));

  const noHistory = calculateCommitted(rows, options({ date_from: '2026-02-10', date_to: '2026-02-10' }));
  assert.deepEqual(noHistory.map(({ total, row_keys }) => [total, row_keys]), [
    ['0', ['4500000007/00010']], ['0.000', ['4500000007/00010']],
  ]);
});
test('category and state selection follows reference settings', () => {
  const included = options({ settings: {
    metric_revision: 'committed-v1',
    categories: ['PO', 'SCHEDULING_AGREEMENT'],
    included_states: ['ACTIVE', 'BLOCKED'],
  } });
  const result = calculateCommitted(rows, included);
  assert.deepEqual(result.map(({ basis, company_code, currency, category, total }) =>
    [basis, company_code, currency, category, total]), [
    ['DOCUMENT', 'S001', 'BHD', 'PO', '150.125'],
    ['DOCUMENT', 'S001', 'BHD', 'SCHEDULING_AGREEMENT', '60.000'],
    ['DOCUMENT', 'S002', 'JPY', 'PO', '100'],
    ['LOCAL', 'S001', 'JPY', 'PO', '1500'],
    ['LOCAL', 'S001', 'JPY', 'SCHEDULING_AGREEMENT', '600'],
    ['LOCAL', 'S002', 'BHD', 'PO', '0.250'],
  ]);
  for (const changes of [
    { categories: ['PO', 'CONTRACT'] },
    { categories: ['RFQ'] },
    { categories: [] },
    { included_states: ['ACTIVE', 'HELD'] },
    { included_states: ['BLOCKED'] },
  ]) {
    assert.throws(() => calculateCommitted(rows, options({ settings: { ...settings, ...changes } })), /settings/);
  }
});
test('unknown LOEKZ values refuse instead of becoming a known state or zero', () => {
  const unknown = rows.map((row, index) => index === 0 ? { ...row, loekz: 'Q' } : row);
  assert.throws(() => calculateCommitted(unknown, options()), /LOEKZ/);
});
test('the complete ledger controls are checked before scope or filters', () => {
  const changed = rows.map((row) => row.document_key === '4500000001'
    ? { ...row, net_local: '999' } : row);
  assert.throws(() => calculateCommitted(changed, options({ companies: ['S002'] })), /control/);
  assert.throws(() => calculateCommitted([rows[0], rows[0]], options()), /duplicate/);
  assert.throws(() => calculateCommitted(rows, options({ date_from: '2026-01-10' })), /bounds/);
  const partialConsumed = rows.map((row, index) => index === 0 ? { ...row, consumed_document: '1.00' } : row);
  assert.throws(() => calculateCommitted(partialConsumed, options()), /consumed/);
});
test('currency inputs must already match declared precision', () => {
  const excessPrecision = rows.map((row, index) => index === 0 ? { ...row, net_document: '100.1255' } : row);
  assert.throws(() => calculateCommitted(excessPrecision, options()), /precision/);
});
