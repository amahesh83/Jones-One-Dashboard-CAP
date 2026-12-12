import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateIncompleteOrigin } from '../srv/measures/incomplete-origin.ts';
import { parseCsv } from '../srv/measures/csv.ts';

const folder = new URL('../parity/incomplete-origin/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, folder), 'utf8'));
const parsed = parseCsv(readFileSync(new URL('input/ledger.csv', folder), 'utf8'));
const fields = parsed[0];
const rows = parsed.slice(1).map((line) => Object.fromEntries(fields.map((field, index) => [field, line[index]])));
const controls = json('input/controls.json');
const settings = json('input/settings.json');
const options = { ...controls, settings };

test('incomplete origin parity reports missing origins and contributing keys without inventing zero', () => {
  assert.deepEqual(calculateIncompleteOrigin(rows, options), json('expected.json'));
});

test('opposite origin gaps stay separate by currency and company', () => {
  const groups = calculateIncompleteOrigin(rows, options);
  const byKey = new Map(groups.map((group) => [`${group.basis}/${group.company_code}/${group.currency}`, group]));
  assert.deepEqual(byKey.get('DOCUMENT/S001/EUR'), {
    basis: 'DOCUMENT', company_code: 'S001', currency: 'EUR', po_total: null, non_po_total: '0.00', total: null,
    missing_origins: ['PO'], contributing_rows: [{ origin: 'NON_PO', row_keys: ['00000000000000000007/001'] }],
  });
  assert.deepEqual(byKey.get('DOCUMENT/S001/USD'), {
    basis: 'DOCUMENT', company_code: 'S001', currency: 'USD', po_total: '12.34', non_po_total: null, total: null,
    missing_origins: ['NON_PO'], contributing_rows: [{ origin: 'PO', row_keys: ['00000000000000000006/001'] }],
  });
  assert.deepEqual(byKey.get('DOCUMENT/S002/USD'), {
    basis: 'DOCUMENT', company_code: 'S002', currency: 'USD', po_total: null, non_po_total: '9.87', total: null,
    missing_origins: ['PO'], contributing_rows: [{ origin: 'NON_PO', row_keys: ['00000000000000000006/001'] }],
  });
});

test('company scope must be explicit, valid, and assigned before values or keys are returned', () => {
  const withoutScope = { ...options };
  delete withoutScope.companies;
  assert.throws(() => calculateIncompleteOrigin(rows, withoutScope), /explicit assigned company scope/i);

  const badCode = { ...rows[0], company_code: 'BAD CODE', document_key: '00000000000000000008' };
  assert.throws(() => calculateIncompleteOrigin([...rows, badCode], {
    ...options,
    companies: [...options.companies, 'BAD CODE'],
    company_currencies: { ...options.company_currencies, 'BAD CODE': 'BHD' },
  }), /invalid assigned company code/i);

  const unassigned = { ...rows[0], company_code: 'S003', document_key: '00000000000000000009' };
  assert.throws(() => calculateIncompleteOrigin([...rows, unassigned], {
    ...options,
    company_currencies: { ...options.company_currencies, S003: 'BHD' },
  }), /outside assigned scope/i);
  assert.throws(() => calculateIncompleteOrigin([...rows, unassigned], {
    ...options,
    companies: [...options.companies, 'S003'],
  }), /assigned company currency/i);
});

test('Finance expected-origin settings are mandatory and have no implicit default', () => {
  const withoutSettings = { ...options };
  delete withoutSettings.settings;
  assert.throws(() => calculateIncompleteOrigin(rows, withoutSettings), /required Finance settings missing/);
  assert.throws(() => calculateIncompleteOrigin(rows, { ...options, settings: { metric_revision: 'incomplete-origin-v1' } }), /expected_origins/);
  assert.throws(() => calculateIncompleteOrigin(rows, { ...options, settings: { ...settings, expected_origins: [] } }), /expected_origins/);
});

test('a fully present expected-origin group is not reported', () => {
  const onlyNonPoExpected = { ...settings, expected_origins: ['NON_PO'] };
  assert.deepEqual(calculateIncompleteOrigin(rows, { ...options, settings: onlyNonPoExpected }), [{
    basis: 'DOCUMENT', company_code: 'S001', currency: 'USD', po_total: '12.34', non_po_total: null, total: null,
    missing_origins: ['NON_PO'], contributing_rows: [{ origin: 'PO', row_keys: ['00000000000000000006/001'] }],
  }]);
});

test('currency groups stay separate; missing origins never become zero', () => {
  const incomplete = calculateIncompleteOrigin(rows, options);
  assert.ok(incomplete.every((group) => group.total === null));
  assert.ok(incomplete.every((group) => group.contributing_rows.length > 0));
  assert.ok(incomplete.every((group) => ['BHD', 'JPY', 'EUR', 'USD'].includes(group.currency)));
});
