import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCsv } from '../srv/measures/csv.ts';
import { calculateSupplierClasses } from '../srv/measures/supplier-classes.ts';

const inputUrl = new URL('../parity/supplier-classes/input/spend.csv', import.meta.url);
const expectedUrl = new URL('../parity/supplier-classes/expected.json', import.meta.url);

function fixtureRows() {
  const records = parseCsv(readFileSync(inputUrl, 'utf8'));
  const [header, ...rows] = records;
  return rows.map((values) => Object.fromEntries(header.map((column, index) => [column, values[index]])))
    .map((row) => ({
      ...row,
      supplier_key: row.supplier_key === '' ? null : row.supplier_key,
    }));
}

test('supplier-class parity matches the reference fold exactly', () => {
  const expected = JSON.parse(readFileSync(expectedUrl, 'utf8'));
  assert.deepEqual(calculateSupplierClasses(fixtureRows()), expected);
});

test('the six reference rules classify exclusively and unknown stays unclassified', () => {
  const input = [
    ['DOCUMENT', 'SYNTH', 'EUR', '0000100001', '10.00', 'creditor'],
    ['DOCUMENT', 'SYNTH', 'EUR', '0000800011', '20.00', 'subcontractor'],
    ['DOCUMENT', 'SYNTH', 'EUR', '4711', '30.00', 'employee'],
    ['DOCUMENT', 'SYNTH', 'EUR', 'IC00000123', '40.00', 'intercompany'],
    ['DOCUMENT', 'SYNTH', 'EUR', '0000500021', '50.00', 'other-five'],
    ['DOCUMENT', 'SYNTH', 'EUR', '0000600002', '60.00', 'other-six'],
    ['DOCUMENT', 'SYNTH', 'EUR', 'Z9', '70.00', 'unknown-key'],
    ['DOCUMENT', 'SYNTH', 'EUR', null, '80.00', 'missing-key'],
  ].map(([basis, company_code, currency, supplier_key, amount, row_key]) => ({
    basis, company_code, currency, supplier_key, amount, row_key,
  }));
  const [group] = calculateSupplierClasses(input).groups;
  assert.equal(group.invoiced, '360.00');
  assert.deepEqual(group.buckets.map(({ bucket, amount }) => [bucket, amount]), [
    ['CREDITOR', '10.00'],
    ['SUBCONTRACTOR', '20.00'],
    ['INTERNAL_EMPLOYEE', '30.00'],
    ['INTERCOMPANY', '40.00'],
    ['PROVISIONAL_OTHER', '110.00'],
    ['UNCLASSIFIED', '150.00'],
  ]);
  assert.deepEqual(group.buckets.at(-1).row_keys, ['missing-key', 'unknown-key']);
});

test('a padded four-digit key is an employee before its overlapping 1-prefix rule', () => {
  const [group] = calculateSupplierClasses([
    { basis: 'DOCUMENT', company_code: 'SYNTH', currency: 'EUR', supplier_key: '00001234', amount: '7.00', row_key: 'padded-employee' },
  ]).groups;
  assert.equal(group.invoiced, '7.00');
  assert.equal(group.buckets[0].amount, '0.00');
  assert.equal(group.buckets[0].row_keys.length, 0);
  assert.equal(group.buckets[2].amount, '7.00');
  assert.deepEqual(group.buckets[2].row_keys, ['padded-employee']);
});

test('signed mixed-scale decimal sums stay exact beyond Number precision', () => {
  const [group] = calculateSupplierClasses([
    { basis: 'DOCUMENT', company_code: 'SYNTH', currency: 'EUR', supplier_key: '0000100001', amount: '9007199254740992.01', row_key: 'large-positive' },
    { basis: 'DOCUMENT', company_code: 'SYNTH', currency: 'EUR', supplier_key: '0000100001', amount: '0.009', row_key: 'small-positive' },
    { basis: 'DOCUMENT', company_code: 'SYNTH', currency: 'EUR', supplier_key: '0000100001', amount: '-9007199254740992.00', row_key: 'large-negative' },
  ]).groups;
  assert.equal(group.invoiced, '0.019');
  assert.equal(group.buckets[0].amount, '0.019');
  assert.deepEqual(group.buckets[0].row_keys, ['large-negative', 'large-positive', 'small-positive']);
});

test('groups stay separate by basis, company and currency; empty input is no groups', () => {
  const rows = [
    { basis: 'DOCUMENT', company_code: 'A', currency: 'EUR', supplier_key: '1001', amount: '1', row_key: 'one' },
    { basis: 'LOCAL', company_code: 'A', currency: 'EUR', supplier_key: '1001', amount: '2', row_key: 'two' },
    { basis: 'DOCUMENT', company_code: 'A', currency: 'JPY', supplier_key: '1001', amount: '3', row_key: 'three' },
    { basis: 'DOCUMENT', company_code: 'B', currency: 'EUR', supplier_key: '1001', amount: '4', row_key: 'four' },
  ];
  const groups = calculateSupplierClasses(rows).groups;
  assert.equal(groups.length, 4);
  assert.deepEqual(groups.map(({ basis, company_code, currency, invoiced }) => [basis, company_code, currency, invoiced]), [
    ['DOCUMENT', 'A', 'EUR', '1'],
    ['DOCUMENT', 'A', 'JPY', '3'],
    ['DOCUMENT', 'B', 'EUR', '4'],
    ['LOCAL', 'A', 'EUR', '2'],
  ]);
  assert.deepEqual(calculateSupplierClasses([]), { groups: [] });
});

test('a zero net unknown amount retains its contributing rows and is not omitted', () => {
  const result = calculateSupplierClasses([
    { basis: 'LOCAL', company_code: 'SYNTH', currency: 'EUR', supplier_key: 'Z9', amount: '5.00', row_key: 'unknown-plus' },
    { basis: 'LOCAL', company_code: 'SYNTH', currency: 'EUR', supplier_key: null, amount: '-5.00', row_key: 'unknown-minus' },
  ]);
  const [group] = result.groups;
  assert.equal(group.invoiced, '0.00');
  const unclassified = group.buckets.at(-1);
  assert.equal(unclassified.amount, '0.00');
  assert.deepEqual(unclassified.row_keys, ['unknown-minus', 'unknown-plus']);
});

test('duplicate row keys in a group and invalid grouping fields are refused', () => {
  const row = { basis: 'DOCUMENT', company_code: 'A', currency: 'EUR', supplier_key: null, amount: '1', row_key: 'same' };
  assert.throws(() => calculateSupplierClasses([row, row]), /duplicate/i);
  assert.throws(() => calculateSupplierClasses([{ ...row, currency: 'EUR/JPY' }]), /invalid/i);
});
