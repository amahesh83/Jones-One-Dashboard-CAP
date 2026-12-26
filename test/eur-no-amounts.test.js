// Reports without amounts in group currency EUR: the EUR choice stays on and the report says
// 'No amounts in this report', never a rate, a fake zero or stale unavailable wording. Made-up data only.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { EUR_PAGES } from '../app/dashboard/eur-choice.js';
import { basisControl } from '../app/dashboard/report-notes.js';
import {
  EUR_NO_AMOUNTS, EUR_NO_AMOUNT_REPORTS, eurDateText, eurLabel,
} from '../app/dashboard/eur-view.js';

test('reports without amounts keep the Group EUR choice and have no rate date or rate label', () => {
  assert.equal(EUR_NO_AMOUNTS, 'No amounts in this report');
  assert.deepEqual([...EUR_NO_AMOUNT_REPORTS], ['invoice-timing', 'po-counts', 'supplier-po-counts']);
  for (const id of EUR_NO_AMOUNT_REPORTS) {
    assert.ok(EUR_PAGES.includes(id), `${id}: the EUR choice stays on the page`);
    assert.equal(eurDateText(id), null, `${id}: no rate date`);
    assert.equal(eurLabel({ reportId: id, rateType: 'EURX' }), null, `${id}: no rate label`);
  }
});

test('a report with no amounts says so, never Group EUR unavailable', () => {
  const none = basisControl({ currencyModes: [] });
  assert.equal(none.kind, 'none');
  assert.equal(none.note, 'No amounts in this report');
  assert.doesNotMatch(none.note, /Group EUR unavailable|no approved server-side conversion contract/i);
});

test('the three no-amount pages wire the shared EUR choice and drop stale unavailable wording', () => {
  const pages = {
    'invoice-timing': readFileSync(new URL('../app/dashboard/pages/timing/index.jsx', import.meta.url), 'utf8'),
    'po-counts': readFileSync(new URL('../app/dashboard/pages/po-counts/index.jsx', import.meta.url), 'utf8'),
    'supplier-po-counts': readFileSync(new URL('../app/dashboard/pages/supplier-po-counts/index.jsx', import.meta.url), 'utf8'),
  };
  for (const [id, source] of Object.entries(pages)) {
    assert.match(source, /<EurNoAmounts\b/, `${id}: shows the shared no-amounts EUR choice`);
    assert.match(source, /groupEur = false, onGroupEurChange/, `${id}: takes the app EUR choice`);
    assert.doesNotMatch(source, /Group EUR unavailable/, `${id}: no stale unavailable wording`);
    assert.doesNotMatch(source, /0\.00 EUR|EUR 0\.00/, `${id}: no fake zero`);
    assert.doesNotMatch(source, /EurLabelLine|eurLabel\(\{ reportId/, `${id}: no rate label`);
  }
});
