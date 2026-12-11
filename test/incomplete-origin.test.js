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

test('Finance expected-origin settings are mandatory and have no implicit default', () => {
  const withoutSettings = { ...options };
  delete withoutSettings.settings;
  assert.throws(() => calculateIncompleteOrigin(rows, withoutSettings), /required Finance settings missing/);
  assert.throws(() => calculateIncompleteOrigin(rows, { ...options, settings: { metric_revision: 'incomplete-origin-v1' } }), /expected_origins/);
  assert.throws(() => calculateIncompleteOrigin(rows, { ...options, settings: { ...settings, expected_origins: [] } }), /expected_origins/);
});

test('a fully present expected-origin group is not reported', () => {
  const onlyNonPoExpected = { ...settings, expected_origins: ['NON_PO'] };
  assert.deepEqual(calculateIncompleteOrigin(rows, { ...options, settings: onlyNonPoExpected }), []);
});

test('unknown origin and currency totals stay separate and exact', () => {
  const incomplete = calculateIncompleteOrigin(rows, options);
  assert.ok(incomplete.every((group) => group.total === null));
  assert.ok(incomplete.every((group) => group.contributing_rows.length > 0));
  assert.ok(incomplete.every((group) => group.currency === 'JPY' || group.currency === 'BHD'));
});
