import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculatePoCounts, calculateVendorPoCounts } from '../srv/measures/po-counts.ts';
import { vendorCountsDiffer } from '../srv/core-po-counts.ts';
import { canonicalPoCountRow, poCountRowsMatch, poCountsMismatchDiagnostic } from '../srv/po-counts-publish.ts';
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

test('a blank vendor is the NO_SUPPLIER bucket, in the scope list and the groups, and the counts still add up', () => {
  const options = { companies: ['S001'], date_from: '2026-01-01', date_to: '2026-12-31',
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] } };
  const line = (document_key, vendor_code) =>
    ({ company_code: 'S001', document_key, line_key: '10', document_date: '2026-03-01', document_category: 'PO', item_state: 'ACTIVE', vendor_code, currency: 'EUR' });
  const lines = [line('1', ''), line('2', 'A')];
  // F07 counts both PO headers and lines: it never looks at the vendor.
  assert.deepEqual(calculatePoCounts(lines, options), [{ company_code: 'S001', po_headers: 2, po_lines: 2 }]);
  // A blank in the vendor scope is the same bucket as a blank on a row, so it is accepted and counted once.
  const vendors = calculateVendorPoCounts(lines, { ...options, vendors: ['', 'A'] });
  assert.deepEqual(vendors.map((v) => [v.vendor_code, v.po_count]), [['A', 1], ['NO_SUPPLIER', 1]]);
  assert.deepEqual(vendorCountsDiffer(lines, options, calculatePoCounts(lines, options), vendors), []);
});

test('vendor counts add up to the checked PO headers, with a PO that has only deleted lines as the one difference', () => {
  const options = { companies: ['S001'], date_from: '2026-01-01', date_to: '2026-12-31',
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] } };
  const line = (document_key, line_key, item_state, vendor_code, document_date = '2026-03-01') =>
    ({ company_code: 'S001', document_key, line_key, document_date, document_category: 'PO', item_state, vendor_code, currency: 'EUR' });
  // PO 1: two active lines, vendor A. PO 2: one active, one deleted line, vendor B. PO 3: deleted line only. PO 4: blocked (not selected).
  const lines = [line('1', '10', 'ACTIVE', 'A'), line('1', '20', 'ACTIVE', 'A'), line('2', '10', 'ACTIVE', 'B'), line('2', '20', 'DELETED', 'B'),
    line('3', '10', 'DELETED', 'C'), line('4', '10', 'BLOCKED', 'A'), line('5', '10', 'ACTIVE', 'A', '2025-12-31')];
  const groups = calculatePoCounts(lines, options);
  const vendors = calculateVendorPoCounts(lines, { ...options, vendors: ['A', 'B', 'C'] });
  assert.deepEqual(groups.map((g) => [g.po_headers, g.po_lines]), [[3, 5]]);
  assert.deepEqual(vendors.map((v) => [v.vendor_code, v.po_count]), [['A', 1], ['B', 1]]);
  assert.deepEqual(vendorCountsDiffer(lines, options, groups, vendors), []);

  // A PO counted under two vendors, or a PO dropped from the vendor counts, breaks the sum.
  assert.deepEqual(vendorCountsDiffer(lines, options, groups, [...vendors, { company_code: 'S001', vendor_code: 'C', currency: 'EUR', po_count: 1 }]), ['S001']);
  assert.deepEqual(vendorCountsDiffer(lines, options, groups, vendors.slice(1)), ['S001']);
});

test('stage canonicalization reads HANA-shaped CORE rows as the calculated rows, value for value', () => {
  // A driver may answer counts as strings, a Date column as a JS Date, codes padded, fields reordered.
  // PO counts carry no amounts, so exact integer canonicalization is the whole rounding story.
  const coverage = { company_code: 'S001', date_from: '2025-01-01', date_to: '2025-12-31', f07_source_rows: 12, vendor_source_rows: 9 };
  const hanaCoverage = { vendor_source_rows: '9', date_to: new Date('2025-12-31T00:00:00.000Z'), f07_source_rows: '12',
    date_from: new Date('2025-01-01T00:00:00.000Z'), company_code: 'S001  ' };
  assert.deepEqual(canonicalPoCountRow(hanaCoverage), canonicalPoCountRow(coverage));
  assert.equal(poCountRowsMatch([hanaCoverage], [coverage]), true);
  const vendor = { company_code: 'S001', vendor_code: 'NO_SUPPLIER', currency: 'EUR', po_count: 3 };
  assert.equal(poCountRowsMatch([{ po_count: '3', currency: 'EUR ', vendor_code: 'NO_SUPPLIER  ', company_code: 'S001' }], [vendor]), true);
  // Canonicalization is not a weakening: a different count still differs, whichever shape it arrives in.
  assert.equal(poCountRowsMatch([{ ...coverage, f07_source_rows: '13' }], [coverage]), false);
  assert.equal(poCountRowsMatch([{ ...vendor, po_count: 4 }], [vendor]), false);
});

test('stage canonicalization is exact for invalid/blank counts and dates, never Number("") = 0 or NaN = null', () => {
  // #258 left Number(value): '' and null became 0 and two different non-numeric strings both became
  // NaN -> JSON null, so genuinely different CORE counts compared equal. Each invalid value keeps an
  // invalid marker of its own type and text, so it never equals a real count nor another invalid one.
  const coverage = { company_code: 'S001', date_from: '2025-01-01', date_to: '2025-12-31', f07_source_rows: 0, vendor_source_rows: 9 };
  for (const blank of ['', '   ', null, undefined]) {
    assert.equal(poCountRowsMatch([{ ...coverage, f07_source_rows: blank }], [coverage]), false, `blank ${String(blank)} is not zero`);
  }
  assert.equal(poCountRowsMatch([{ ...coverage, f07_source_rows: 'abc' }], [{ ...coverage, f07_source_rows: 'def' }]), false);
  assert.equal(poCountRowsMatch([{ ...coverage, f07_source_rows: 1.5 }], [{ ...coverage, f07_source_rows: '1.5' }]), false);
  const canonicalBlank = canonicalPoCountRow({ ...coverage, f07_source_rows: '' }).f07_source_rows;
  assert.notEqual(canonicalBlank, 0);
  assert.notDeepEqual(canonicalPoCountRow({ ...coverage, f07_source_rows: 'abc' }).f07_source_rows,
    canonicalPoCountRow({ ...coverage, f07_source_rows: 'def' }).f07_source_rows);
  // An ISO timestamp still ends at its UTC day, but a malformed date no longer slices to a matching day.
  assert.equal(poCountRowsMatch([{ ...coverage, date_from: '2025-01-01T00:00:00.000Z' }], [coverage]), true);
  assert.equal(poCountRowsMatch([{ ...coverage, date_from: '2025-01-01junk' }], [coverage]), false);
  assert.equal(poCountRowsMatch([{ ...coverage, date_to: new Date('not a date') }], [coverage]), false);
  for (const bad of ['2025-01-01Tjunk', '2025-01-01T99:99:99Z', '2025-01-01 junk', '2025-01-01 ', '2025-02-30T00:00:00Z']) {
    assert.equal(poCountRowsMatch([{ ...coverage, date_from: bad }], [coverage]), false, `${bad} is not a valid timestamp`);
  }
  // The whole timestamp is parsed as an instant: zone offsets and zone-less times (UTC) resolve to
  // the same UTC day as the equivalent Date object.
  const nextDay = { ...coverage, date_from: '2025-01-02' };
  const sameInstant = new Date('2025-01-02T04:00:00.000Z');
  assert.equal(poCountRowsMatch([{ ...coverage, date_from: '2025-01-01T23:00:00-05:00' }], [nextDay]), true);
  assert.equal(poCountRowsMatch([{ ...coverage, date_from: '2025-01-01T23:00:00-05:00' }], [{ ...coverage, date_from: sameInstant }]), true);
  assert.equal(poCountRowsMatch([{ ...coverage, date_from: '2025-01-02 04:00:00' }], [nextDay]), true);
  assert.equal(canonicalPoCountRow({ ...coverage, date_from: '2025-01-01T23:00:00-05:00' }).date_from, '2025-01-02');
  // Keys differing only by case never silently overwrite each other (last-wins): a collision is invalid.
  assert.equal(poCountRowsMatch([{ company_code: 'S001', PO_COUNT: 4, po_count: 4 }], [{ company_code: 'S001', po_count: 4 }]), false);
  assert.equal(poCountRowsMatch([{ company_code: 'S001', PO_COUNT: 3, po_count: 4 }], [{ company_code: 'S001', po_count: 4 }]), false);
  assert.deepEqual(canonicalPoCountRow({ company_code: 'S001', PO_COUNT: 3, po_count: 4 }).po_count,
    { collision: [{ invalid: 'number:3' }, { invalid: 'number:4' }] });
});

test('stage canonicalization accepts HANA upper-case column names as the model row keys', () => {
  // Plain HANA SQL answers upper-case column names; normalizing key case keeps a CORE read-back
  // with upper-case keys equal to the calculated lower-case shape, and drops LOAD_ID as well.
  const expected = { company_code: 'S001', vendor_code: 'V1', currency: 'EUR', po_count: 3 };
  const upper = { LOAD_ID: 'abc', COMPANY_CODE: 'S001  ', VENDOR_CODE: ' V1', CURRENCY: 'EUR ', PO_COUNT: '3' };
  assert.equal(poCountRowsMatch([upper], [expected]), true);
  assert.deepEqual(canonicalPoCountRow(upper), { company_code: 'S001', currency: 'EUR', po_count: 3, vendor_code: 'V1' });
});

test('mismatch diagnostic counts groups by category and duplicates, never printing codes or values', () => {
  const expected = {
    coverage: [{ company_code: 'S001', date_from: '2025-01-01', date_to: '2025-12-31', f07_source_rows: 12, vendor_source_rows: 9 }],
    groups: [{ company_code: 'S001', po_headers: 2, po_lines: 3 }, { company_code: 'S002', po_headers: 1, po_lines: 1 }],
    vendor_po_counts: [
      { company_code: 'S001', vendor_code: 'SECRET_VENDOR', currency: 'EUR', po_count: 777 },
      { company_code: 'S001', vendor_code: 'SECRET_VENDOR', currency: 'EUR', po_count: 777 },
    ],
  };
  const core = {
    coverage: expected.coverage,
    groups: [{ company_code: 'S001', po_headers: 2, po_lines: 3 }],
    vendors: [{ company_code: 'S001', vendor_code: 'SECRET_VENDOR', currency: 'EUR', po_count: 999 }],
  };
  const diagnostic = poCountsMismatchDiagnostic(core, expected);
  assert.match(diagnostic, /coverage: coreRows=1 calcRows=1 onlyCore=0 onlyCalc=0 differing=0 dupCore=0 dupCalc=0/);
  assert.match(diagnostic, /groups: coreRows=1 calcRows=2 onlyCore=0 onlyCalc=1 differing=0 dupCore=0 dupCalc=0/);
  assert.match(diagnostic, /vendors: coreRows=1 calcRows=2 onlyCore=0 onlyCalc=0 differing=1 dupCore=0 dupCalc=1/);
  assert.doesNotMatch(diagnostic, /SECRET_VENDOR|777|999|S001|S002/);
});
