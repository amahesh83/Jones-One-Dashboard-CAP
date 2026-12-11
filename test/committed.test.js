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
    ['DOCUMENT', '90.125', [['4500000001', '00010'], ['4500000001', '00020']]],
    ['LOCAL', '900', [['4500000001', '00010'], ['4500000001', '00020']]],
  ]);
});
test('deleted lines use consumed values only and keep observed zero groups', () => {
  const consumed = calculateCommitted(rows, options({ date_from: '2026-01-12', date_to: '2026-01-12' }));
  assert.deepEqual(consumed.map(({ basis, total }) => [basis, total]), [['DOCUMENT', '20.000'], ['LOCAL', '200']]);
  assert.ok(consumed.every(({ row_keys }) => JSON.stringify(row_keys) === '[["4500000002","00010"]]'));

  const noHistory = calculateCommitted(rows, options({ date_from: '2026-02-10', date_to: '2026-02-10' }));
  assert.deepEqual(noHistory.map(({ total, row_keys }) => [total, row_keys]), [
    ['0', [['4500000007', '00010']]], ['0.000', [['4500000007', '00010']]],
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
  const unreleased = calculateCommitted(rows, options({ settings: {
    metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE', 'UNRELEASED'],
  } }));
  assert.deepEqual(unreleased.filter(({ company_code }) => company_code === 'S001').map(({ basis, total, row_keys }) =>
    [basis, total, row_keys]), [
    ['DOCUMENT', '115.125', [['4500000001', '00010'], ['4500000001', '00020'], ['4500000002', '00010'], ['4500000005', '00010']]],
    ['LOCAL', '1150', [['4500000001', '00010'], ['4500000001', '00020'], ['4500000002', '00010'], ['4500000005', '00010']]],
  ]);
});
test('unknown LOEKZ values refuse instead of becoming a known state or zero', () => {
  const unknown = rows.map((row, index) => index === 0 ? { ...row, loekz: 'Q' } : row);
  assert.throws(() => calculateCommitted(unknown, options()), /LOEKZ/);
  const contradictory = rows.map((row, index) => index === 0 ? { ...row, loekz: 'L' } : row);
  assert.throws(() => calculateCommitted(contradictory, options()), /LOEKZ and canonical state/);
  const blockedOnActive = rows.map((row, index) => index === 0 ? { ...row, loekz: 'S' } : row);
  assert.throws(() => calculateCommitted(blockedOnActive, options()), /LOEKZ and canonical state/);
  const blockedWithBlankLoekz = rows.map((row, index) => index === 4 ? { ...row, loekz: '' } : row);
  assert.throws(() => calculateCommitted(blockedWithBlankLoekz, options()), /LOEKZ and canonical state/);
  const blockedWithS = rows.map((row, index) => index === 4 ? { ...row, loekz: 'S' } : row);
  assert.doesNotThrow(() => calculateCommitted(blockedWithS, options()));
});
test('the complete ledger controls are checked before scope or filters', () => {
  const changed = rows.map((row) => row.document_key === '4500000001'
    ? { ...row, net_local: '999' } : row);
  assert.throws(() => calculateCommitted(changed, options({ companies: ['S002'] })), /control/);
  assert.throws(() => calculateCommitted([rows[0], rows[0]], options()), /duplicate/);
  assert.throws(() => calculateCommitted(rows, options({ date_from: '2026-01-10' })), /bounds/);
  const countOnly = options();
  countOnly.controls[0] = { ...countOnly.controls[0], count: countOnly.controls[0].count + 1 };
  assert.throws(() => calculateCommitted(rows, countOnly), /control/);
  assert.deepEqual(calculateCommitted(rows, options({ companies: ['S002'] })),
    expected.groups.filter(({ company_code }) => company_code === 'S002'));
  const partialConsumed = rows.map((row, index) => index === 0 ? { ...row, consumed_document: '1.00' } : row);
  assert.throws(() => calculateCommitted(partialConsumed, options()), /consumed/);
});
test('currency inputs must already match declared precision', () => {
  const excessPrecision = rows.map((row, index) => index === 0 ? { ...row, net_document: '100.1255' } : row);
  assert.throws(() => calculateCommitted(excessPrecision, options()), /precision/);
});

test('same-company document currencies stay separate and keep exact tuple row keys', () => {
  const changedRows = rows.map((row, index) => index === 0
    ? { ...row, currency_document: 'EUR', net_document: '99.00' } : row);
  const adjusted = options({ currency_decimals: { ...controls.currency_decimals, EUR: 2 } });
  adjusted.controls = adjusted.controls.map((control) => {
    if (control.basis === 'DOCUMENT' && control.company_code === 'S001' && control.currency === 'BHD') {
      return { ...control, count: 7, total: '1095.000' };
    }
    return control;
  });
  adjusted.controls.push({ basis: 'DOCUMENT', company_code: 'S001', currency: 'EUR', count: 1, total: '99.00' });
  const result = calculateCommitted(changedRows, adjusted);
  assert.deepEqual(result.filter(({ basis, company_code }) => basis === 'DOCUMENT' && company_code === 'S001'), [
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', category: 'PO', total: '10.000',
      row_keys: [['4500000001', '00020'], ['4500000002', '00010']] },
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'EUR', category: 'PO', total: '99.00',
      row_keys: [['4500000001', '00010']] },
  ]);

  const collidingTextKeys = rows.map((row, index) => index === 0
    ? { ...row, document_key: 'A/B', line_key: 'C' }
    : index === 1 ? { ...row, document_key: 'A', line_key: 'B/C' } : row);
  const collisionGroup = calculateCommitted(collidingTextKeys, options())
    .find(({ basis, company_code }) => basis === 'DOCUMENT' && company_code === 'S001');
  assert.deepEqual(collisionGroup.row_keys, [
    ['4500000002', '00010'], ['A', 'B/C'], ['A/B', 'C'],
  ]);
  for (const field of ['document_key', 'line_key']) {
    for (const badKey of ['', ' leading', 'trailing ', 'line\nfeed', 'null\0byte', 'line\u00a0break']) {
      const paddedOrNonprintable = rows.map((row, index) => index === 0 ? { ...row, [field]: badKey } : row);
      assert.throws(() => calculateCommitted(paddedOrNonprintable, options()), /line keys/);
    }
  }
});

test('deleted return lines negate consumed value', () => {
  const returned = rows.map((row, index) => index === 2 ? { ...row, return_item: 'Y' } : row);
  const result = calculateCommitted(returned, options({ date_from: '2026-01-12', date_to: '2026-01-12' }));
  assert.deepEqual(result.map(({ basis, total, row_keys }) => [basis, total, row_keys]), [
    ['DOCUMENT', '-20.000', [['4500000002', '00010']]],
    ['LOCAL', '-200', [['4500000002', '00010']]],
  ]);
});
