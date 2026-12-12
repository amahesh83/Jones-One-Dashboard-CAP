import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateOpenCommitment } from '../srv/measures/openCommitment.ts';

const folder = new URL('../parity/open-commitment/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, folder), 'utf8').replace(/^\uFEFF/, ''));
const scenario = json('input/scenario.json');
const expected = json('expected.json');

function options(overrides = {}) {
  return {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) =>
      ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings, categories: [...scenario.settings.categories],
      included_states: [...scenario.settings.included_states] },
    companies: [...scenario.companies],
    ...overrides,
  };
}

function totalsFor(rows, overrides = {}) {
  return calculateOpenCommitment(rows, options(overrides));
}

test('Open commitment matches the reference golden totals and contributing line keys', () => {
  assert.deepEqual(totalsFor(scenario.rows), expected.groups);
});

test('grouping separates currencies, companies, and selected categories and excludes out-of-scope companies', () => {
  const selected = totalsFor(scenario.rows, { companies: ['S001'] });
  assert.deepEqual(selected, expected.groups.filter(({ company_code }) => company_code === 'S001'));
  assert.equal(selected.length, 5);
});

test('decision table closes deleted, final-invoice and no-invoice lines', () => {
  const result = totalsFor(scenario.rows, { date_from: '2026-01-12', date_to: '2026-01-14' });
  assert.deepEqual(result.map(({ basis, total, row_keys }) => [basis, total, row_keys]), [
    ['DOCUMENT', '0.000', [['5000000003', '00010'], ['5000000004', '00010'], ['5000000005', '00010']]],
    ['LOCAL', '0', [['5000000003', '00010'], ['5000000004', '00010'], ['5000000005', '00010']]],
  ]);
});

test('delivery completion uses received less invoiced; otherwise net less invoiced', () => {
  const groups = totalsFor(scenario.rows, { date_from: '2026-01-10', date_to: '2026-01-11' });
  assert.deepEqual(groups.map(({ basis, total }) => [basis, total]), [
    ['DOCUMENT', '100.125'], // 70.125 open on the incomplete line + 30 on the completed line
    ['LOCAL', '10000'],
  ]);
});

test('over-invoicing floors per line before grouping and returns are negated after flooring', () => {
  const [document, local] = totalsFor(scenario.rows, { date_from: '2026-01-15', date_to: '2026-01-18' });
  assert.equal(document.total, '-10.000'); // -20 return + 10 other line; excess billing and return excess floor to zero
  assert.equal(local.total, '-1000');
});

test('this is not committed minus invoiced, and currencies stay separate', () => {
  const result = totalsFor(scenario.rows, {
    companies: ['S001'], date_from: '2026-01-10', date_to: '2026-01-20',
    settings: { ...scenario.settings, categories: ['PO'] },
  });
  assert.deepEqual(result.map(({ basis, currency, total }) => [basis, currency, total]), [
    ['DOCUMENT', 'BHD', '90.125'], ['LOCAL', 'JPY', '9000'],
  ]);
  assert.notEqual(result[0].total, '342.125'); // Reference Committed minus signed invoices would give 342.125.
  assert.equal(result.length, 2);
});

test('scope, inclusive document-date bounds, and selected states apply after ledger validation', () => {
  const selected = totalsFor(scenario.rows, {
    companies: ['S001'], date_from: '2026-01-10', date_to: '2026-01-11',
  });
  assert.deepEqual(selected.map(({ basis, total, row_keys }) => [basis, total, row_keys]), [
    ['DOCUMENT', '100.125', [['5000000001', '00010'], ['5000000002', '00010']]],
    ['LOCAL', '10000', [['5000000001', '00010'], ['5000000002', '00010']]],
  ]);
  const includeBlocked = options({ settings: { ...scenario.settings, included_states: ['ACTIVE', 'BLOCKED'] } });
  const expanded = calculateOpenCommitment(scenario.rows, includeBlocked);
  assert.equal(expanded[0].total, '1090.125');
  assert.ok(expanded[0].row_keys.some(([document]) => document === '5000000010'));
  assert.deepEqual(totalsFor(scenario.rows, { companies: ['S003'] }), []);
});

test('full v2 controls and line shape are validated before scope', () => {
  const badLine = scenario.rows.map((row, index) => index === 0 ? { ...row, received_document: '81.000' } : row);
  assert.throws(() => totalsFor(badLine, { companies: ['S001'], date_from: '2026-01-10', date_to: '2026-01-10' }),
    /progress controls differ/);
  assert.throws(() => totalsFor([scenario.rows[0], scenario.rows[0]]), /duplicate/);
  assert.throws(() => totalsFor(scenario.rows, { companies: [] }), /company scope/);
  assert.throws(() => totalsFor(scenario.rows, { companies: [null] }), /company scope/);
  assert.throws(() => totalsFor(scenario.rows, { date_from: '2026-01-11' }), /date bounds/);
  const missingConsumed = scenario.rows.map((row) => {
    const incomplete = { ...row };
    delete incomplete.consumed_document;
    delete incomplete.consumed_local;
    return incomplete;
  });
  assert.throws(() => totalsFor(missingConsumed), /line keys/);
  const activeConsumed = scenario.rows.map((row, index) => index === 0 ? { ...row, consumed_document: '0.000' } : row);
  assert.throws(() => totalsFor(activeConsumed), /consumed values/);
  const overConsumed = scenario.rows.map((row) => row.document_key === '5000000005'
    ? { ...row, consumed_document: '50.001' } : row);
  assert.throws(() => totalsFor(overConsumed), /consumed values cannot exceed/);
  const incomplete = scenario.rows.map((row, index) => index === 0 ? { ...row, invoice_expected: 'X' } : row);
  assert.throws(() => totalsFor(incomplete), /progress flag/);
  const badNet = scenario.rows.map((row, index) => index === 0 ? { ...row, net_document: '100.1255' } : row);
  assert.throws(() => totalsFor(badNet), /precision/);
});

test('row company keys must be strings even when string-keyed controls reconcile', () => {
  const rows = scenario.rows.filter(({ company_code }) => company_code === 'S001')
    .map((row, index) => ({ ...row, company_code: index === 0 ? 1000 : '1000' }));
  const controls = scenario.controls.filter(([, company_code]) => company_code === 'S001')
    .map(([basis, , currency, count, total]) => ({ basis, company_code: '1000', currency, count, total }));
  const progress_controls = scenario.progress_controls.filter(([, company_code]) => company_code === 'S001')
    .map(([basis, , currency, received, invoiced]) => ({ basis, company_code: '1000', currency, received, invoiced }));
  assert.throws(() => totalsFor(rows, {
    companies: ['1000'], company_currencies: { '1000': 'JPY' }, controls, progress_controls,
  }), /line keys/);
});
