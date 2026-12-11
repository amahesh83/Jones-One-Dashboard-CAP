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
const options = { settings: { age_basis: 'invoice_date' }, as_of: '2026-06-30', currencyDecimals: { EUR: 2, JPY: 0 } };

test('4.18 parity: open vendor items are grouped by explicit invoice age, basis, company and currency', () => {
  assert.deepEqual(calculatePayablesAgeing(ledger, options), expected);
  const keys = expected.groups.flatMap((group) => group.row_keys);
  assert.equal(new Set(keys).size, keys.length, 'each open item contributes exactly once');
  assert.equal(keys.includes('1900000003/001'), false, 'cleared items are excluded');
});

test('Finance 0.9 basis is required and never silently defaults', () => {
  assert.throws(() => calculatePayablesAgeing(ledger, { ...options, settings: {} }), /Finance decision 0\.9 must set/);
  assert.throws(() => calculatePayablesAgeing(ledger, { ...options, settings: { age_basis: 'due_date' } }), /unsupported age basis/);
});

test('explicit basis selects its matching date and amount remains exact', () => {
  const row = { ...ledger[0], dates: { invoice_date: '2026-06-30', document_date: '2026-05-01', posting_date: '2026-04-01' }, open_amount: '999999999999999999.99' };
  const byInvoice = calculatePayablesAgeing([row], options);
  const byPosting = calculatePayablesAgeing([row], { ...options, settings: { age_basis: 'posting_date' } });
  assert.equal(byInvoice.groups[0]?.bucket, '0-30');
  assert.equal(byInvoice.groups[0]?.total, '999999999999999999.99');
  assert.equal(byPosting.groups[0]?.bucket, '61-90');
});

test('unknown required age date fails instead of dropping the open item or showing zero', () => {
  const missing = { ...ledger[0], dates: { document_date: '2026-05-01' } };
  assert.throws(() => calculatePayablesAgeing([missing], options), /invoice_date for/);
  const invalidAmount = { ...ledger[0], open_amount: 'unknown' };
  assert.throws(() => calculatePayablesAgeing([invalidAmount], options), /finite plain decimal/);
});

test('duplicate keys and future-dated source rows are rejected', () => {
  assert.throws(() => calculatePayablesAgeing([ledger[0], ledger[0]], options), /Duplicate/);
  const future = { ...ledger[0], dates: { invoice_date: '2026-07-01' } };
  assert.throws(() => calculatePayablesAgeing([future], options), /after the as-of date/);
});
