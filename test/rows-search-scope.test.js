// AUD-20: the search of a rows table says how much of the selection it looks through.
import assert from 'node:assert/strict';
import test from 'node:test';

import { searchScopeText } from '../app/dashboard/report-rows.js';

const ready = (count) => ({ status: 'ready', rows: Array.from({ length: count }, () => ({})) });

test('a search says whether it covers all the rows or only those on this page', () => {
  assert.equal(searchScopeText(ready(50), { totalKnown: true, total: 1250 }), 'Searches only the 50 rows on this page, not all 1250.');
  assert.equal(searchScopeText(ready(12), { totalKnown: true, total: 12 }), 'Searches all 12 rows.');
  assert.equal(searchScopeText(ready(1), { totalKnown: true, total: 1 }), 'Searches the one row.');
  assert.equal(searchScopeText(ready(50), { totalKnown: false, hasNext: true }), 'Searches only the 50 rows on this page, not the other pages.');
  assert.equal(searchScopeText(ready(8), { totalKnown: false, hasNext: false, hasPrev: false }), 'Searches all 8 rows.');
  assert.equal(searchScopeText({ status: 'loading', rows: [] }, {}), 'Searches the rows on this page.');
});
