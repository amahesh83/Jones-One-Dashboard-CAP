// AUD-14: counts inside a sentence carry the reader's separators, and screens
// that are not handed the number format use the saved one (AUD-29).
import test from 'node:test';
import assert from 'node:assert/strict';
import { countText, noPoIndicator } from '../app/dashboard/compare-model.js';
import { NUMBER_FORMAT_DEFAULTS, setSavedNumberFormat } from '../app/dashboard/number-format.js';
import { resolveReportValue } from '../app/dashboard/report-values.js';

const invoiced = {
  loading: false, error: null,
  data: {
    readiness: 'ready', version: 5, not_published: [],
    totals: [
      { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', origin: 'NON_PO', total: '1.00', lines: 35578 },
      { company_code: 'AE01', basis: 'LOCAL', currency: 'AED', origin: 'PO', total: '1.00', lines: 168356 },
    ],
  },
};

test('the no-PO indicator writes large counts with separators and keeps the exact values', () => {
  const indicator = noPoIndicator(invoiced, ['AE01']);
  assert.equal(indicator.text, '35,578 of 203,934 invoice lines');
  assert.equal(indicator.numerator, '35578');
  assert.equal(indicator.denominator, '203934');
  assert.equal(countText(203934), '203,934');
});

test('a screen that is not handed a format uses the saved one', () => {
  setSavedNumberFormat({ ...NUMBER_FORMAT_DEFAULTS, grouping: 'point', decimalPlaces: 'currency' });
  try {
    assert.equal(resolveReportValue('1234.5', { role: 'amount', iso: 'BHD' }).display, 'BHD 1.234,500');
    assert.equal(resolveReportValue('1234', { role: 'amount', iso: 'JPY' }).display, 'JPY 1.234');
    assert.equal(countText(203934), '203.934');
  } finally {
    setSavedNumberFormat(null);
  }
  assert.equal(resolveReportValue('1234.5', { role: 'amount', iso: 'BHD' }).display, 'BHD 1,234.50');
});
