import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../srv/measures/csv.ts';
import { calculatePayablesAgeing } from '../srv/measures/payablesAgeing.ts';

const input = new URL('../parity/payables-ageing/input/open-items.csv', import.meta.url);
const parsed = parseCsv(readFileSync(input, 'utf8'));
const [header, ...values] = parsed;
const ledger = values.map((value) => {
  const row = Object.fromEntries(header.map((field, index) => [field, value[index]]));
  return { ...row, dates: { invoice_date: row.invoice_date || undefined, document_date: row.document_date || undefined, posting_date: row.posting_date || undefined } };
});
const expected = JSON.parse(readFileSync(new URL('../parity/payables-ageing/expected.json', import.meta.url), 'utf8'));
const options = { settings: { age_basis: 'posting_date' }, as_of: '2026-06-30', currencyDecimals: { EUR: 2, JPY: 0 } };

test('4.18 synthetic contract case (not reference parity): groups invoice age by basis, company and currency', () => {
  assert.deepEqual(calculatePayablesAgeing(ledger, options), expected);
  const keys = expected.groups.flatMap((group) => group.row_keys);
  assert.equal(new Set(keys).size, keys.length, 'each open item contributes exactly once');
  assert.equal(keys.includes('1900000003/001'), false, 'cleared items are excluded');
});

test('Finance 0.9 basis is required and never silently defaults', () => {
  assert.throws(() => calculatePayablesAgeing(ledger, { ...options, settings: {} }), /Finance decision 0\.9 must set/);
  assert.throws(() => calculatePayablesAgeing(ledger, { ...options, settings: { age_basis: 'invoice_date' } }), /unsupported age basis/);
});

test('posting date follows ADR-0023 even when other dates differ; amount remains exact', () => {
  const row = { ...ledger[0], dates: { invoice_date: '2026-06-30', document_date: '2026-05-01', posting_date: '2026-04-01' }, open_amount: '999999999999999999.99' };
  const result = calculatePayablesAgeing([row], options);
  assert.equal(result.age_basis, 'posting_date');
  assert.equal(result.groups[0]?.bucket, '61-90');
  assert.equal(result.groups[0]?.total, '999999999999999999.99');
});

test('synthetic bucket boundaries are inclusive and same-group amounts retain their signs and keys', () => {
  const asOf = Date.parse('2026-06-30T00:00:00Z');
  const ages = [0, 30, 31, 60, 61, 90, 91];
  const rows = ages.map((days, index) => ({
    ...ledger[0],
    document_key: String(2000000000 + index),
    dates: { posting_date: new Date(asOf - days * 86400000).toISOString().slice(0, 10) },
    open_amount: index === 1 ? '-1.00' : '1.00',
  }));
  const { groups } = calculatePayablesAgeing(rows, options);
  assert.deepEqual(groups.map(({ bucket, total, line_count }) => [bucket, total, line_count]), [
    ['0-30', '0.00', 2], ['31-60', '2.00', 2], ['61-90', '2.00', 2], ['91+', '1.00', 1],
  ]);
  assert.deepEqual(groups[0]?.row_keys, ['2000000000/001', '2000000001/001']);
});

test('empty input has no groups rather than an invented zero group', () => {
  assert.deepEqual(calculatePayablesAgeing([], options).groups, []);
});

test('unknown required age date fails instead of dropping the open item or showing zero', () => {
  const missing = { ...ledger[0], dates: { invoice_date: '2026-05-01', document_date: '2026-05-01' } };
  assert.throws(() => calculatePayablesAgeing([missing], options), /posting_date for/);
  const invalidAmount = { ...ledger[0], open_amount: 'unknown' };
  assert.throws(() => calculatePayablesAgeing([invalidAmount], options), /finite plain decimal/);
});

test('duplicate keys and future-dated source rows are rejected', () => {
  assert.throws(() => calculatePayablesAgeing([ledger[0], ledger[0]], options), /Duplicate/);
  const future = { ...ledger[0], dates: { posting_date: '2026-07-01' } };
  assert.throws(() => calculatePayablesAgeing([future], options), /after the as-of date/);
});

test('future dates are rejected even when cleared or zero-balance rows are excluded', () => {
  const future = { ...ledger[0], dates: { posting_date: '2026-07-01' } };
  assert.throws(() => calculatePayablesAgeing([{ ...future, item_state: 'CLEARED' }], options), /after the as-of date/);
  assert.throws(() => calculatePayablesAgeing([{ ...future, open_amount: '0.00' }], options), /after the as-of date/);
});

test('the same FI item can contribute separate document- and local-currency groups', () => {
  const document = { ...ledger[0], basis: 'DOCUMENT', currency: 'EUR', open_amount: '10.25' };
  const local = { ...ledger[0], basis: 'LOCAL', currency: 'JPY', open_amount: '5' };
  const { groups } = calculatePayablesAgeing([document, local], options);
  assert.deepEqual(groups.map(({ basis, currency, total, line_count, row_keys }) => [basis, currency, total, line_count, row_keys]), [
    ['DOCUMENT', 'EUR', '10.25', 1, ['1900000001/001']],
    ['LOCAL', 'JPY', '5', 1, ['1900000001/001']],
  ]);
  assert.throws(() => calculatePayablesAgeing([document, { ...document }], options), /Duplicate/);
});
