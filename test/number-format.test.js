// Shared exact financial formatter: acceptance examples, grouping/precision
// combinations, rounding ties/carry, compact/exact modes, distinct typed
// roles, missing vs zero states and exact decimal presentation sorting.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTOMATIC_COMPACT_THRESHOLD, CURRENCY_DECIMALS, CURRENCY_SYMBOLS, NUMBER_FORMAT_DEFAULTS,
  compareExactDecimal, compareExactValues, currencyDecimals, formatAmount, formatCount,
  formatIdentifier, formatNumber, formatPercentage, formatPercentagePoints, formatRatio,
  numberFormatPreview, parseExactDecimal, roundDecimalString, sortByExact,
} from '../app/dashboard/number-format.js';

test('acceptance examples under defaults', () => {
  assert.equal(formatAmount('4307094.84').text, '4,307,094.84');
  assert.equal(formatAmount('4307094.84', { grouping: 'point' }).text, '4.307.094,84');
  assert.equal(formatAmount('100100100').text, '100,100,100.00');
  assert.equal(formatAmount('-155245.800000').text, '(155,245.80)');
  assert.equal(formatAmount('999.999').text, '1,000.00');
  const huge = formatAmount('9007199254740993.01');
  assert.equal(huge.text, '9,007,199,254,740,993.01');
  assert.ok(huge.text.endsWith('993.01'));
  assert.equal(formatAmount('0').text, '0.00');
  assert.equal(formatAmount('0').status, 'zero');
  const tiny = formatAmount('0.004');
  assert.equal(tiny.text, '0.00');
  assert.equal(tiny.status, 'ok');
  assert.notEqual(tiny.status, 'zero');
  assert.equal(tiny.exactText, '0.004');
  assert.equal(tiny.fullText, '0.004');
  assert.equal(tiny.sourceValue, '0.004');
  assert.equal(tiny.unrounded, '0.004');
  assert.equal(tiny.residualNonZero, true);
  assert.equal(tiny.accessibleText, '0.00 (exact 0.004)');
  const roundedMore = formatAmount('4307094.8456');
  assert.equal(roundedMore.text, '4,307,094.85');
  assert.equal(roundedMore.fullText, '4,307,094.8456');
  assert.equal(roundedMore.exactText, '4,307,094.8456');
  assert.equal(roundedMore.accessibleText, '4,307,094.85 (exact 4,307,094.8456)');
  const hugeFull = formatAmount('9007199254740993.01');
  assert.equal(hugeFull.fullText, '9,007,199,254,740,993.01');
  assert.equal(hugeFull.accessibleText, '9,007,199,254,740,993.01');
  assert.equal(formatIdentifier('00010').text, '00010');
  assert.equal(formatNumber('00010', { role: 'fiscalYear' }).text, '00010');
  assert.equal(formatNumber('00010', { role: 'companyKey' }).text, '00010');
  assert.equal(formatRatio('.1715').text, '17.15%');
  assert.equal(formatPercentage('17.15').text, '17.15%');
  assert.equal(formatPercentagePoints('-2').text, '-2.00 pp');
});

test('null, blank, invalid and zero stay distinct and never become zero', () => {
  for (const value of [null, undefined]) {
    const result = formatAmount(value);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'null');
    assert.equal(result.text, null);
    assert.match(result.reason, /No value/);
  }
  for (const value of ['', '   ']) {
    const result = formatAmount(value);
    assert.equal(result.ok, false);
    assert.equal(result.status, 'blank');
    assert.equal(result.text, null);
  }
  for (const value of ['1,234.56', '+5', '1e3', '1.', '.', '-', 'abc', 12, 1.5, true]) {
    const result = formatAmount(value);
    assert.equal(result.ok, false, String(value));
    assert.equal(result.status, 'invalid', String(value));
    assert.equal(result.text, null, String(value));
  }
  assert.equal(formatIdentifier(null).status, 'null');
  assert.equal(formatIdentifier('  ').status, 'blank');
  assert.equal(formatIdentifier(10).status, 'invalid');
  assert.equal(formatNumber('5', { role: 'unknown' }).status, 'invalid');
  assert.equal(formatNumber(null, { role: 'identifier' }).status, 'null');
  assert.equal(formatAmount('-0').status, 'zero');
  assert.equal(formatAmount('-0').text, '0.00');
  assert.equal(formatAmount('-0').negative, false);
});

test('grouping styles include comma, point, nonbreaking space, Indian and off', () => {
  assert.equal(formatAmount('1234567.89', { grouping: 'comma' }).text, '1,234,567.89');
  assert.equal(formatAmount('1234567.89', { grouping: 'point' }).text, '1.234.567,89');
  assert.equal(
    formatAmount('1234567.89', { grouping: 'space' }).text,
    `1\u00A0234\u00A0567,89`,
  );
  assert.equal(formatAmount('1234567.89', { grouping: 'indian' }).text, '12,34,567.89');
  assert.equal(formatAmount('1234567.89', { grouping: 'none' }).text, '1234567.89');
  assert.equal(formatAmount('1234567.89', { group: false }).text, '1234567.89');
  assert.equal(formatAmount('999.5', { grouping: 'indian' }).text, '999.50');
  assert.equal(formatAmount('12345678.9', { grouping: 'indian' }).text, '1,23,45,678.90');
  assert.equal(
    formatNumber('1234567', { role: 'companyKey', grouping: 'indian' }).text,
    '1234567',
  );
  assert.equal(
    formatNumber('00010', { role: 'identifier', grouping: 'space' }).text,
    '00010',
  );
});

test('supports 0, 1, 2, 3, 4, 6 dp, original precision and currency precision', () => {
  const value = '1234567.891';
  assert.deepEqual(
    [0, 1, 2, 3, 4, 6].map((decimalPlaces) => formatAmount(value, { decimalPlaces }).text),
    ['1,234,568', '1,234,567.9', '1,234,567.89', '1,234,567.891',
      '1,234,567.8910', '1,234,567.891000'],
  );
  assert.equal(formatAmount(value, { decimalPlaces: 'original' }).text, '1,234,567.891');
  assert.equal(formatAmount('1.5', { scale: 6, decimalPlaces: 'original' }).text, '1.500000');
  assert.equal(formatAmount('1234.5678', { iso: 'BHD', precision: 'currency' }).text,
    'BHD 1,234.568');
  assert.equal(formatAmount('1234.5', { iso: 'JPY', precision: 'currency' }).text,
    'JPY 1,235');
  assert.equal(formatAmount('1234.5', { iso: 'EUR', precision: 'currency' }).text,
    'EUR 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'BHD' }).text, 'BHD 1,234.50');
  assert.equal(currencyDecimals('BHD'), 3);
  assert.equal(currencyDecimals('jpy'), 0);
  assert.equal(currencyDecimals('EUR'), 2);
  assert.equal(currencyDecimals(null), 2);
  assert.equal(CURRENCY_DECIMALS.BHD, 3);
  assert.equal(CURRENCY_DECIMALS.JPY, 0);
});

test('ISO before/after, unambiguous symbol and mixed-context ISO visibility', () => {
  assert.equal(formatAmount('1234.5', { iso: 'AED' }).text, 'AED 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'AED', currencyDisplay: 'iso-after' }).text,
    '1,234.50 AED');
  assert.equal(formatAmount('1234.5', { iso: 'EUR', currencyDisplay: 'symbol' }).text,
    '\u20AC1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'USD', currencyDisplay: 'symbol' }).text,
    'US$1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'AED', currencyDisplay: 'symbol' }).text,
    'AED 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'USD', currencyDisplay: 'symbol', mixed: true }).text,
    'USD 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'USD', currencyDisplay: 'plain', mixed: true }).text,
    'USD 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'EUR', currencyDisplay: 'symbol', context: 'mixed' }).text,
    'EUR 1,234.50');
  assert.equal(formatAmount('1234.5', {
    iso: 'USD', currencyDisplay: 'symbol', metadata: { role: 'mixed' },
  }).text, 'USD 1,234.50');
  assert.equal(formatAmount('1234.5', {
    iso: 'USD', currencyDisplay: 'plain', metadata: { role: 'mixed' },
  }).text, 'USD 1,234.50');
  assert.equal(formatAmount('1234.5', { iso: 'USD', currencyDisplay: 'iso-after', mixed: true }).text,
    '1,234.50 USD');
  assert.equal(formatAmount('1234.5', {
    currencyDisplay: 'symbol', metadata: { role: 'mixed' },
  }).text, '1,234.50');
  assert.equal(formatAmount('1234.5', { currencyDisplay: 'symbol' }).text, '1,234.50');
  assert.equal(Object.keys(CURRENCY_SYMBOLS).every((code) => /^[A-Z]{3}$/.test(code)), true);
});

test('accounting negatives, minus style, plus sign and negative rounded zero suppression', () => {
  assert.equal(formatAmount('-155245.800000').text, '(155,245.80)');
  assert.equal(formatAmount('-155245.80', { iso: 'BHD' }).text, 'BHD (155,245.80)');
  assert.equal(formatAmount('-155245.80', { iso: 'EUR', currencyDisplay: 'symbol' }).text,
    '(\u20AC155,245.80)');
  assert.equal(formatAmount('-155245.80', { negativeStyle: 'minus' }).text, '-155,245.80');
  assert.equal(formatAmount('-155245.80', { iso: 'BHD', negativeStyle: 'minus' }).text,
    '-BHD 155,245.80');
  assert.equal(formatAmount('12.3', { signDisplay: 'always' }).text, '+12.30');
  assert.equal(formatAmount('0', { signDisplay: 'always' }).text, '0.00');
  const tinyNegative = formatAmount('-0.004');
  assert.equal(tinyNegative.text, '0.00');
  assert.equal(tinyNegative.negative, false);
  assert.equal(tinyNegative.sourceNegative, true);
  assert.equal(tinyNegative.roundedToZero, true);
  assert.equal(tinyNegative.accessibleText, '0.00 (exact -0.004)');
  const trueNegative = formatAmount('-5.00');
  assert.equal(trueNegative.text, '(5.00)');
  assert.equal(trueNegative.negative, true);
  assert.equal(formatAmount('-0.004', { grouping: 'point' }).text, '0,00');
});

test('decimal half away from zero rounding, ties, carry and exact source exposure', () => {
  assert.equal(formatAmount('2.5', { decimalPlaces: 0 }).text, '3');
  assert.equal(formatAmount('-2.5', { decimalPlaces: 0 }).text, '(3)');
  assert.equal(formatAmount('0.005', { decimalPlaces: 2 }).text, '0.01');
  assert.equal(formatAmount('-0.005', { decimalPlaces: 2 }).text, '(0.01)');
  assert.equal(formatAmount('999.995', { decimalPlaces: 2 }).text, '1,000.00');
  assert.equal(formatAmount('999.994', { decimalPlaces: 2 }).text, '999.99');
  assert.equal(formatAmount('999.999', { decimalPlaces: 2 }).accessibleText,
    '1,000.00 (exact 999.999)');
  assert.equal(formatAmount('1.5', { decimalPlaces: 0 }).residualNonZero, true);
  assert.equal(formatAmount('1.0', { decimalPlaces: 2 }).residualNonZero, false);
  assert.equal(roundDecimalString('999.995', 2), '1000.00');
  assert.equal(roundDecimalString('999.999', 2), '1000.00');
  assert.equal(roundDecimalString('-0.004', 2), '0.00');
  assert.equal(roundDecimalString('-2.5', 0), '-3');
  assert.equal(roundDecimalString('bad', 2), null);
  assert.deepEqual(parseExactDecimal('-0012.340'), {
    negative: true, magnitude: 12340n, scale: 3,
  });
  assert.equal(parseExactDecimal('1,000'), null);
});

test('ratio, percentage and percentage points are distinct typed renderers', () => {
  assert.equal(formatRatio('0.1715').text, '17.15%');
  assert.equal(formatRatio('.1715').text, '17.15%');
  assert.equal(formatRatio('0.17155').text, '17.16%');
  assert.equal(formatRatio('0.17155', { precision: 'original' }).text, '17.155%');
  assert.equal(formatPercentage('17.15').text, '17.15%');
  assert.equal(formatPercentage('17.15', { percentDigits: 0 }).text, '17%');
  assert.equal(formatPercentage('17.15', { percentDigits: 3 }).text, '17.150%');
  assert.equal(formatPercentagePoints('2').text, '2.00 pp');
  assert.equal(formatPercentagePoints('-2').text, '-2.00 pp');
  assert.equal(formatRatio('0.1', { percentDigits: 0 }).text, '10%');
  assert.equal(formatNumber('17.15', { role: 'percentage', iso: 'AED' }).text, '17.15%');
  assert.equal(formatNumber('0.1715', { role: 'ratio', percentDigits: 2 }).text, '17.15%');
  assert.equal(formatRatio('0.00004').text, '0.00%');
  assert.equal(formatRatio('-0.00004').text, '0.00%');
  assert.equal(formatRatio('-0.00004').sourceNegative, true);
  assert.equal(formatRatio('-0.005').text, '-0.50%');
  assert.equal(formatNumber('-2', { ...NUMBER_FORMAT_DEFAULTS, role: 'percentagePoints' }).text,
    '-2.00 pp');
  assert.equal(formatNumber('-2', { ...NUMBER_FORMAT_DEFAULTS, role: 'percentage' }).text, '-2.00%');
  assert.equal(formatNumber('-2', { ...NUMBER_FORMAT_DEFAULTS, role: 'ratio' }).text, '-200.00%');
  assert.equal(formatNumber('-2', { ...NUMBER_FORMAT_DEFAULTS, role: 'count' }).text, '-2');
});

test('counts stay whole integers and reject fractional values', () => {
  assert.equal(formatCount('0').text, '0');
  assert.equal(formatCount('1000000').text, '1,000,000');
  assert.equal(formatCount('1000000', { grouping: 'point' }).text, '1.000.000');
  assert.equal(formatCount('1000000', { grouping: 'indian' }).text, '10,00,000');
  assert.equal(formatCount('1000000', { grouping: 'none' }).text, '1000000');
  assert.equal(formatCount('1.0').text, '1');
  for (const bad of ['1.5', '0.1', '10.00.1']) {
    assert.equal(formatCount(bad).status, 'invalid', bad);
  }
  assert.equal(formatCount('42', { display: 'compact' }).text, '42');
  assert.equal(formatCount('10000').precision, 0);
});

test('Exact, Compact and Automatic modes with K/M/B, full text and carry promotion', () => {
  assert.equal(formatAmount('4307094.84', { display: 'compact' }).text, '4.31M');
  assert.equal(formatAmount('4307094.84', { display: 'compact' }).fullText, '4,307,094.84');
  assert.equal(formatAmount('4307094.84', { display: 'compact' }).exactText, '4,307,094.84');
  assert.equal(formatAmount('4307094.84', { display: 'compact' }).accessibleText,
    '4.31M (exact 4,307,094.84)');
  assert.equal(formatAmount('4307094.84', { display: 'automatic' }).text, '4.31M');
  assert.equal(formatAmount('999999.99', { display: 'automatic' }).text, '999,999.99');
  assert.equal(formatAmount('1000000', { display: 'automatic' }).text, '1.00M');
  assert.equal(formatAmount('4307094.8456', { display: 'compact' }).text, '4.31M');
  assert.equal(formatAmount('4307094.8456', { display: 'compact' }).fullText, '4,307,094.8456');
  assert.equal(formatAmount('4307094.8456', { display: 'compact' }).accessibleText,
    '4.31M (exact 4,307,094.8456)');
  assert.equal(formatAmount('999999.99', { display: 'compact' }).text, '1.00M');
  assert.equal(formatAmount('999999999999', { display: 'compact' }).text, '1000.00B');
  assert.equal(formatAmount('999999999999', { display: 'compact', grouping: 'point' }).text,
    '1000,00B');
  assert.equal(formatAmount('1000', { display: 'compact' }).text, '1.00K');
  assert.equal(formatAmount('999.99', { display: 'compact' }).text, '999.99');
  assert.equal(formatAmount('1500', { display: 'compact', decimalPlaces: 0 }).text, '2K');
  assert.equal(formatAmount('-4307094.84', { display: 'compact' }).text, '(4.31M)');
  assert.equal(formatAmount('-4307094.84', { display: 'compact' }).accessibleText,
    '(4.31M) (exact -4,307,094.84)');
  assert.equal(formatAmount('4307094.84', { display: 'compact', iso: 'AED' }).text,
    'AED 4.31M');
  assert.equal(formatAmount('0', { display: 'compact' }).text, '0.00');
  assert.equal(formatAmount('0.004', { display: 'compact' }).text, '0.00');
  assert.equal(AUTOMATIC_COMPACT_THRESHOLD, 1000000n);
  assert.equal(NUMBER_FORMAT_DEFAULTS.display, 'exact');
});

test('exact decimal comparison handles large/precise values and presentation sorting', () => {
  assert.equal(compareExactDecimal('9007199254740993.01', '9007199254740993.00'), 1);
  assert.equal(compareExactDecimal('-0.000', '0'), 0);
  assert.equal(compareExactDecimal('1.5', '1.50000'), 0);
  assert.equal(compareExactDecimal('0.1', '0.09999999999999999'), 1);
  assert.equal(compareExactDecimal('bad', '1'), null);
  assert.equal(compareExactValues(null, '1'), 1);
  assert.equal(compareExactValues('', '1'), 1);
  assert.equal(compareExactValues(null, ''), 0);

  const counts = ['9', '100', '1000', '10000'].map((value) => ({ value }));
  assert.deepEqual(
    sortByExact(counts, 'value').map((row) => row.value),
    ['9', '100', '1000', '10000'],
  );
  assert.deepEqual(
    sortByExact(counts, 'value', 'desc').map((row) => row.value),
    ['10000', '1000', '100', '9'],
  );
  const amounts = ['-10.50', '10.5', '-0.01', '0', '2', '-2'].map((value, id) => ({ id, value }));
  assert.deepEqual(
    sortByExact(amounts, (row) => row.value).map((row) => row.value),
    ['-10.50', '-2', '-0.01', '0', '2', '10.5'],
  );
  const mixed = [{ value: '9' }, { value: null }, { value: '100' }, { value: '' },
    { value: '-2' }, { value: '1000' }, { value: 'bad' }, { value: '100' }];
  assert.deepEqual(
    sortByExact(mixed, 'value').map((row) => row.value),
    ['-2', '9', '100', '100', '1000', null, '', 'bad'],
  );
  assert.deepEqual(
    sortByExact(mixed, 'value', 'desc').map((row) => row.value),
    ['1000', '100', '100', '9', '-2', null, '', 'bad'],
  );
  const ties = [{ id: 1, value: '2.0' }, { id: 2, value: '2' }, { id: 3, value: '1' }];
  assert.deepEqual(sortByExact(ties, 'value').map((row) => row.id), [3, 1, 2]);
  assert.deepEqual(sortByExact(ties, 'value', 'desc').map((row) => row.id), [1, 2, 3]);
});

test('metadata is echoed without changing values and defaults are exposed', () => {
  const result = formatAmount('1234.5', {
    iso: 'bhd', basis: 'LOCAL', company: 'S001', precision: 'currency',
  });
  assert.equal(result.text, 'BHD 1,234.500');
  assert.equal(result.iso, 'BHD');
  assert.equal(result.basis, 'LOCAL');
  assert.equal(result.company, 'S001');
  assert.equal(result.role, 'amount');
  assert.equal(result.sourceValue, '1234.5');
  const prefs = { ...NUMBER_FORMAT_DEFAULTS };
  const snapshot = JSON.stringify(prefs);
  formatAmount('1234.5', prefs);
  assert.equal(JSON.stringify(prefs), snapshot);
});

test('quantity and rate roles have distinct documented defaults', () => {
  assert.equal(formatNumber('1234.5', { role: 'quantity' }).text, '1,234.50');
  assert.equal(formatNumber('1234.5', { role: 'quantity', precision: 'original' }).text, '1,234.5');
  assert.equal(formatNumber('1234.5', { role: 'quantity', iso: 'EUR' }).text, '1,234.50');
  assert.equal(formatNumber('1234.5', { role: 'quantity', display: 'compact' }).text, '1.23K');
  assert.equal(formatNumber('-1234.5', { role: 'quantity' }).text, '-1,234.50');
  assert.equal(formatNumber('1234.56789', { role: 'rate' }).text, '1,234.56789');
  assert.equal(formatNumber('1234.56789', { role: 'rate', decimalPlaces: 4 }).text, '1,234.5679');
  assert.equal(formatNumber('1234.56789', { role: 'rate', grouping: 'point', iso: 'EUR' }).text,
    '1.234,56789');
  assert.equal(formatNumber('1234.5', { role: 'rate', display: 'compact' }).text, '1,234.5');
  assert.equal(formatNumber('-0.1234', { role: 'rate' }).text, '-0.1234');
  assert.equal(formatNumber('-0.1234', { role: 'rate', negativeStyle: 'accounting' }).text, '-0.1234');
});

test('settings preview samples cover draft changes immediately across all roles', () => {
  const defaults = numberFormatPreview(NUMBER_FORMAT_DEFAULTS);
  assert.deepEqual(
    Object.fromEntries(defaults.samples.map((sample) => [sample.key, sample.result.text])),
    {
      positive: 'AED 4,307,094.84',
      negative: 'AED (155,245.80)',
      zero: 'AED 0.00',
      count: '100,100',
      ratio: '17.15%',
      residual: 'AED 0.00',
      key: '00010',
    },
  );
  assert.equal(defaults.samples.find((sample) => sample.key === 'residual').result.exactText,
    'AED 0.004');
  assert.equal(defaults.samples.find((sample) => sample.key === 'residual').result.accessibleText,
    'AED 0.00 (exact AED 0.004)');
  assert.match(defaults.note, /2 decimal places/);

  const pointDraft = numberFormatPreview({
    grouping: 'point', decimalPlaces: 3, negativeStyle: 'minus', percentDigits: 0,
  });
  assert.deepEqual(
    Object.fromEntries(pointDraft.samples.map((sample) => [sample.key, sample.result.text])),
    {
      positive: 'AED 4.307.094,840',
      negative: '-AED 155.245,800',
      zero: 'AED 0,000',
      count: '100.100',
      ratio: '17%',
      residual: 'AED 0,004',
      key: '00010',
    },
  );
  assert.equal(pointDraft.samples.find((sample) => sample.key === 'residual').result.exactText,
    'AED 0,004');
  assert.match(pointDraft.note, /3 decimal places/);

  const compactDraft = numberFormatPreview({ display: 'compact' });
  assert.equal(compactDraft.samples.find((sample) => sample.key === 'positive').result.text,
    'AED 4.31M');
  assert.equal(compactDraft.samples.find((sample) => sample.key === 'positive').result.exactText,
    'AED 4,307,094.84');
  assert.equal(compactDraft.samples.find((sample) => sample.key === 'negative').result.text,
    'AED (155.25K)');
  assert.equal(numberFormatPreview({ display: 'automatic', decimalPlaces: 0 })
    .samples.find((sample) => sample.key === 'positive').result.text, 'AED 4M');
  assert.equal(numberFormatPreview({ grouping: 'none' })
    .samples.find((sample) => sample.key === 'count').result.text, '100100');
  assert.equal(numberFormatPreview({ decimalPlaces: 'currency' }).note.includes('BHD'), true);
  assert.equal(numberFormatPreview({ decimalPlaces: 'currency' }).note.includes('JPY'), true);
  assert.match(numberFormatPreview({ decimalPlaces: 'original' }).note, /Original precision/);
  assert.match(numberFormatPreview({ decimalPlaces: 1 }).note, /1 decimal place;/);
  assert.equal(numberFormatPreview(null).samples.length, 7);
  assert.equal(numberFormatPreview({ grouping: 'comma', currencyDisplay: 'symbol' })
    .samples.find((sample) => sample.key === 'positive').result.text, 'AED 4,307,094.84');
});
