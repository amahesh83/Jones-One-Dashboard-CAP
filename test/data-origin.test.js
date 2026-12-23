// AUD-07: practice wording follows the publication's source, never a fixed label.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { originOf, originText } from '../app/dashboard/data-origin.js';

const rows = [
  { measure: 'paid', source: 'synthetic' },
  { measure: 'committed', source: 'qas-extract' },
  { measure: 'received', source: null },
];

test('the source of each published measure decides the origin', () => {
  assert.equal(originOf(rows, ['paid']), 'synthetic');
  assert.equal(originOf(rows, ['committed']), 'real');
  assert.equal(originOf(rows, ['paid', 'committed']), 'mixed');
  assert.equal(originOf([], ['paid']), 'unknown');
});

test('a measure with no publication of its own goes by the ones that are published', () => {
  assert.equal(originOf([rows[0], rows[2]], ['received']), 'synthetic');
  assert.equal(originOf([rows[1], rows[2]], ['received']), 'real');
  assert.equal(originOf(rows, ['received']), 'mixed');
  assert.equal(originOf([rows[2]], ['received']), 'unknown');
});

test('only practice data is called synthetic', () => {
  const text = (origin) => originText(origin, 'Synthetic calculation · not reconciled', 'Not reconciled');
  assert.equal(text('synthetic'), 'Synthetic calculation · not reconciled');
  assert.equal(text('real'), 'Not reconciled');
  assert.equal(text('unknown'), 'Not reconciled');
  assert.equal(text('mixed'), 'Includes synthetic data · Not reconciled');
});

test('a label inside a sentence has its own mixed wording', () => {
  assert.equal(originText('mixed', 'Synthetic totals', 'Totals', 'Totals, some synthetic'), 'Totals, some synthetic');
  assert.equal(originText('synthetic', 'Synthetic totals', 'Totals', 'Totals, some synthetic'), 'Synthetic totals');
  assert.equal(originText('real', 'Synthetic totals', 'Totals', 'Totals, some synthetic'), 'Totals');
});
