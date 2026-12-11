import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculatePoCounts } from '../srv/measures/po-counts.ts';
import { parseCsv } from '../srv/measures/csv.ts';

const folder = new URL('../parity/po-counts/', import.meta.url);
const csv = parseCsv(readFileSync(new URL('input/lines.csv', folder), 'utf8'));
const fields = csv[0];
const rows = csv.slice(1).map((line) => Object.fromEntries(fields.map((field, index) => [field, line[index]])));
const expected = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const options = {
  companies: ['S001', 'S002'],
  date_from: '2025-01-01',
  date_to: '2025-01-31',
  settings: { categories: ['PO'], included_states: ['ACTIVE'] },
};

test('PO counts match reference parity by company', () => {
  assert.deepEqual(calculatePoCounts(rows, options), expected.groups);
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
  assert.deepEqual(calculatePoCounts(rows, { ...options, settings: { categories: ['PO'], included_states: ['BLOCKED'] } }), [
    { company_code: 'S001', po_headers: 2, po_lines: 2 },
  ]);
});

test('empty eligible slice has no zero group and duplicate canonical lines are refused', () => {
  assert.deepEqual(calculatePoCounts(rows, { ...options, companies: ['S009'] }), []);
  assert.throws(() => calculatePoCounts([...rows, rows[0]], options), /duplicate/i);
});

