// The words of the group currency EUR view. All figures are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  eurDateText, eurIncompleteText, eurLabel, eurLineRateText, eurRateTypeChanged,
} from '../app/dashboard/eur-view.js';

test('the label names the rate type and the date rule of the report', () => {
  assert.equal(eurLabel({ reportId: 'invoiced', rateType: 'EURX' }), 'EUR, rate type EURX, translation date');
  assert.equal(eurLabel({ reportId: 'open-commitment', rateType: 'P' }), 'EUR, rate type P, rate at key date');
  assert.equal(eurDateText('received'), 'posting date');
  assert.equal(eurDateText('committed'), 'order date');
  assert.equal(eurDateText('incomplete-origin'), 'translation date');
  assert.equal(eurLabel({ reportId: 'incomplete-origin', rateType: 'EURX' }), 'EUR, rate type EURX, translation date');
  assert.equal(eurDateText('dpc-chain-list'), 'rate at period end');
});

test('the label says which type a rate is really taken from, and how many lines use the posting date', () => {
  assert.equal(
    eurLabel({
      reportId: 'paid', rateType: 'M', postingDateLines: 12,
      usedTypes: [{ rateType: 'M', currencies: ['QAR'] }, { rateType: 'EURX', currencies: ['GBP', 'SEK'] }],
    }),
    'EUR, rate type M (taken from EURX for GBP, SEK), translation date, posting date for 12 lines',
  );
  assert.match(eurLabel({ reportId: 'invoiced', rateType: 'EURX', postingDateLines: 1 }), /posting date for 1 line$/);
  assert.equal(eurLabel({ reportId: 'committed', rateType: 'EURX', postingDateLines: 3 }), 'EUR, rate type EURX, order date');
});

test('no label without a known report and rate type', () => {
  assert.equal(eurLabel({ reportId: 'po-counts', rateType: 'EURX' }), null);
  assert.equal(eurLabel({ reportId: 'invoiced', rateType: 'X' }), null);
  assert.equal(eurLabel(), null);
});

test('one line names its rate, and a EUR amount has none', () => {
  assert.equal(eurLineRateText({ rateType: 'M', usedType: 'EURX', currency: 'GBP' }), 'M, taken from EURX');
  assert.equal(eurLineRateText({ rateType: 'P', currency: 'SEK', fromEur: true }), 'P, rate from EUR to SEK');
  assert.equal(eurLineRateText({ rateType: 'EURX', currency: 'EUR' }), 'already EUR');
});

test('an incomplete total shows the converted part and what was left out, never as a total', () => {
  const notConverted = [{ amount: 'SEK 500.00', lines: 3 }];
  const some = eurIncompleteText({ rateType: 'EURX', converted: 'EUR 1,200.00', notConverted });
  assert.equal(some, 'EUR 1,200.00 converted. Not converted: SEK 500.00 (3 lines), no EURX rate for this date');
  assert.doesNotMatch(some, /total/i);
  assert.equal(eurIncompleteText({ rateType: 'P', notConverted }), 'No EUR amount: no P rate. Not converted: SEK 500.00 (3 lines)');
  assert.equal(eurIncompleteText({ rateType: 'P' }), null);
  assert.equal(eurRateTypeChanged('M'), 'The EUR rate type was changed to M. Figures were refreshed.');
});
