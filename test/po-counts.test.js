import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculatePoCounts, calculateVendorPoCounts } from '../srv/measures/po-counts.ts';
import { parseCsv } from '../srv/measures/csv.ts';

const folder = new URL('../parity/po-counts/', import.meta.url);
const csv = parseCsv(readFileSync(new URL('input/lines.csv', folder), 'utf8'));
const fields = csv[0];
const rows = csv.slice(1).map((line) => Object.fromEntries(fields.map((field, index) => [field, line[index]])));
const expected = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const vendorCsv = parseCsv(readFileSync(new URL('input/vendor-lines.csv', folder), 'utf8'));
const vendorFields = vendorCsv[0];
const vendorRows = vendorCsv.slice(1).map((line) => Object.fromEntries(vendorFields.map((field, index) => [field, line[index]])));
const options = {
  companies: ['S001', 'S002'],
  date_from: '2025-01-01',
  date_to: '2025-01-31',
  settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] },
};
const vendorOptions = { ...options, vendors: ['V1', 'V2'] };

test('PO counts match reference parity by company', () => {
  assert.deepEqual(calculatePoCounts(rows, options), expected.groups);
});

test('vendor PO counts match reference distinct ORDERED documents by company, vendor, and currency', () => {
  assert.deepEqual(calculateVendorPoCounts(vendorRows, vendorOptions), expected.vendor_po_counts);
});

test('vendor ORDERED counts exclude deleted items while F07 retains its Committed exception', () => {
  const deleted = { ...vendorRows[0], document_key: '2025/DELETED', item_state: 'DELETED' };
  assert.deepEqual(calculatePoCounts([deleted], { ...options, companies: ['S001'] }), [
    { company_code: 'S001', po_headers: 1, po_lines: 1 },
  ]);
  assert.deepEqual(calculateVendorPoCounts([deleted], { ...vendorOptions, companies: ['S001'], vendors: ['V1'] }), []);
});

test('vendor count deduplicates PO lines but keeps the same document identity separate by company', () => {
  const sameDocument = vendorRows.filter((row) => row.document_key === '2025/D1' && row.vendor_code === 'V1' && row.currency === 'EUR');
  assert.deepEqual(calculateVendorPoCounts(sameDocument, vendorOptions), [
    { company_code: 'S001', vendor_code: 'V1', currency: 'EUR', po_count: 1 },
    { company_code: 'S002', vendor_code: 'V1', currency: 'EUR', po_count: 1 },
  ]);
});

test('forty lines for one vendor PO still count as one document', () => {
  const fortyLines = Array.from({ length: 40 }, (_, index) => ({
    company_code: 'S001', vendor_code: 'V1', currency: 'EUR', document_key: '2025/D40',
    line_key: String(index + 1).padStart(5, '0'), document_date: '2025-01-15',
    document_category: 'PO', item_state: 'ACTIVE',
  }));
  assert.deepEqual(calculateVendorPoCounts(fortyLines, { ...vendorOptions, companies: ['S001'] }), [
    { company_code: 'S001', vendor_code: 'V1', currency: 'EUR', po_count: 1 },
  ]);
});

test('forty joined line rows for one PO still count as one header', () => {
  const fortyLines = Array.from({ length: 40 }, (_, index) => ({
    company_code: 'S001', document_key: 'D40', line_key: String(index + 1).padStart(5, '0'),
    document_date: '2025-01-15', document_category: 'PO', item_state: 'ACTIVE',
  }));
  assert.deepEqual(calculatePoCounts(fortyLines, { ...options, companies: ['S001'] }), [
    { company_code: 'S001', po_headers: 1, po_lines: 40 },
  ]);
});

test('bounds are inclusive; category and state selection follow Committed settings', () => {
  assert.deepEqual(calculatePoCounts(rows, { ...options, date_from: '2025-01-31', date_to: '2025-01-31' }), [
    { company_code: 'S001', po_headers: 2, po_lines: 2 },
  ]);
  assert.deepEqual(calculatePoCounts(rows, { ...options, companies: ['S001'], settings: {
    ...options.settings, included_states: ['ACTIVE', 'BLOCKED'],
  } }), [
    { company_code: 'S001', po_headers: 3, po_lines: 5 },
  ]);
});

test('Committed settings reject categories or states that cannot be selected', () => {
  assert.throws(() => calculatePoCounts(rows, { ...options, settings: {
    ...options.settings, categories: ['CONTRACT'],
  } }), /category settings/i);
  assert.throws(() => calculatePoCounts(rows, { ...options, settings: {
    ...options.settings, included_states: ['ACTIVE', 'HELD'],
  } }), /state settings/i);
  assert.throws(() => calculatePoCounts(rows, { ...options, settings: {
    ...options.settings, included_states: ['BLOCKED'],
  } }), /active must be included/i);
});

test('unknown canonical classifications are refused instead of silently filtered out', () => {
  assert.throws(() => calculatePoCounts(rows.map((row, index) => index === 0
    ? { ...row, item_state: 'CANCELED' } : row), options), /canonical PO item state/i);
  assert.throws(() => calculatePoCounts(rows.map((row, index) => index === 0
    ? { ...row, document_category: 'OTHER' } : row), options), /canonical PO document category/i);
});

test('empty input and an empty eligible slice have no groups; duplicate lines are refused', () => {
  assert.deepEqual(calculatePoCounts([], options), []);
  assert.deepEqual(calculatePoCounts(rows, { ...options, companies: ['S009'] }), []);
  assert.throws(() => calculatePoCounts([...rows, rows[0]], options), /duplicate/i);
});

test('missing or nonstring company keys are refused before pattern matching', () => {
  for (const company_code of [undefined, null, 12]) {
    assert.throws(() => calculatePoCounts(rows.map((row, index) => index === 0
      ? { ...row, company_code } : row), options), /company/i);
    assert.throws(() => calculatePoCounts(rows, { ...options, companies: [company_code] }), /scope/i);
  }
});

test('vendor document identity must not drift across lines', () => {
  assert.throws(() => calculateVendorPoCounts(vendorRows.map((row, index) => index === 1
    ? { ...row, vendor_code: 'V2' } : row), vendorOptions), /inconsistent ordered PO document/i);
  assert.throws(() => calculateVendorPoCounts(vendorRows.map((row, index) => index === 0
    ? { ...row, currency: 'eur' } : row), vendorOptions), /ordered PO currency/i);
});
