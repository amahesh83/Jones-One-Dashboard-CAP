// Synthetic tests for the pure Group EUR reporting-currency policy core (build plan step 6.12;
// ADR-0028). No SAP, database, service or screen is involved, and the EUR view stays off under
// decision 10. All rates, dates and amounts below are invented fixtures.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GroupCurrencyError,
  POLICY,
  TOLERANCE,
  convertLine,
  convertLines,
  policyFor,
  selectRate,
  withinTolerance,
} from '../srv/group-currency.ts';
import {
  addDecimal,
  parseDecimal,
  roundHalfUp,
  toFixedDecimal,
} from '../srv/measures/decimal.ts';

const baseRate = (overrides = {}) => ({
  rateType: 'M',
  fromCurrency: 'USD',
  toCurrency: 'EUR',
  validFrom: '2026-01-01',
  validTo: '2026-01-31',
  rate: '0.92',
  factorFrom: '1',
  factorTo: '1',
  currencyDecimals: 2,
  rateSource: 'synthetic-fixture',
  ...overrides,
});

const refused = (fn, code) => assert.throws(fn, (error) => {
  assert.ok(error instanceof GroupCurrencyError, `expected GroupCurrencyError, got ${error}`);
  assert.equal(error.name, 'GroupCurrencyError');
  if (code !== undefined) assert.equal(error.code, code);
  return true;
});

test('policyFor names exactly the six ADR-0028 policies and refuses an unknown measure', () => {
  const expected = {
    invoiced: { rateType: 'M', dateBasis: 'posting_date', dateField: 'invoice_posting_date' },
    paid: { rateType: 'M', dateBasis: 'posting_date', dateField: 'payment_posting_date' },
    received: { rateType: 'M', dateBasis: 'posting_date', dateField: 'receipt_posting_date' },
    committed: { rateType: 'M', dateBasis: 'po_date', dateField: 'po_date' },
    'open-commitment': { rateType: 'P/EURX', dateBasis: 'as_of_date', dateField: 'as_of_date' },
    'commitment-ageing': { rateType: 'P/EURX', dateBasis: 'as_of_date', dateField: 'as_of_date' },
  };
  assert.deepEqual(Object.keys(POLICY).sort(), Object.keys(expected).sort());
  for (const [measure, fields] of Object.entries(expected)) {
    const policy = policyFor(measure);
    assert.equal(policy.measure, measure);
    assert.equal(policy.rateType, fields.rateType);
    assert.equal(policy.dateBasis, fields.dateBasis);
    assert.equal(policy.dateField, fields.dateField);
    assert.equal(policy.precision, 2);
    assert.equal(policy.tieBreaking, 'ROUND_HALF_UP');
    assert.equal(policy.reportingCurrency, 'EUR');
    assert.ok(Object.isFrozen(policy));
  }
  assert.equal(TOLERANCE, '0.01');
  assert.ok(Object.isFrozen(POLICY));
  for (const unknown of ['unknown', 'ordered', 'Invoiced', '', null, undefined]) {
    refused(() => policyFor(unknown), 'MISSING_POLICY');
  }
});

test('100 USD at M 0.92 becomes 92.00 EUR for every measure and keeps its rate evidence', () => {
  const cases = [
    ['invoiced', 'M', '2026-01-15'],
    ['paid', 'M', '2026-01-15'],
    ['received', 'M', '2026-01-15'],
    ['committed', 'M', '2026-01-15'],
    ['open-commitment', 'P/EURX', '2026-01-31'],
    ['commitment-ageing', 'P/EURX', '2026-01-31'],
  ];
  for (const [measure, rateType, basisDate] of cases) {
    const rate = baseRate({ rateType });
    const selected = selectRate([rate], measure, basisDate);
    assert.equal(selected.measure, measure);
    assert.equal(selected.rateType, rateType);
    assert.equal(selected.rateDate, basisDate);
    assert.equal(selected.rateSource, 'synthetic-fixture');
    assert.equal(selected.policy, policyFor(measure));

    const amount = '100';
    const converted = convertLine(amount, selected);
    assert.equal(converted.amount, '92.00');
    assert.equal(converted.currency, 'EUR');
    assert.equal(converted.sourceAmount, '100');
    assert.equal(converted.fromCurrency, 'USD');
    assert.equal(converted.rate, '0.92');
    assert.equal(converted.rateType, rateType);
    assert.equal(converted.rateDate, basisDate);
    assert.equal(converted.rateSource, 'synthetic-fixture');
    assert.equal(converted.measure, measure);
    assert.equal(converted.precision, 2);
    assert.equal(converted.tieBreaking, 'ROUND_HALF_UP');
    assert.equal(amount, '100', 'the source amount is never changed');
  }
  // The input row is not mutated and the selected rate is a separate evidence record.
  const row = baseRate();
  const copy = { ...row };
  const selected = selectRate([row], 'invoiced', '2026-01-15');
  assert.deepEqual(row, copy);
  assert.notEqual(selected, row);
  // A synthetic row with no source label still keeps a deterministic row identifier.
  const noSource = baseRate();
  delete noSource.rateSource;
  assert.equal(
    selectRate([noSource], 'invoiced', '2026-01-15').rateSource,
    'synthetic:M:USD->EUR:2026-01-01/2026-01-31:0.92',
  );
});

test('three 1 USD lines at 0.005 EUR each round per line to 0.03 while one 3 USD line gives 0.02', () => {
  const rate = selectRate([baseRate({ rate: '0.005' })], 'invoiced', '2026-01-15');
  const converted = convertLines(Array.from({ length: 3 }, () => ({ amount: '1', rateRow: rate })));
  assert.deepEqual(converted.lines.map((line) => line.amount), ['0.01', '0.01', '0.01']);
  assert.equal(converted.total, '0.03');
  assert.equal(converted.currency, 'EUR');
  assert.equal(converted.lineCount, 3);

  const once = convertLine('3', rate);
  assert.equal(once.amount, '0.02');
  assert.notEqual(converted.total, once.amount);
  assert.equal(withinTolerance(converted.total, once.amount), true);
  assert.equal(withinTolerance('0.04', once.amount), false);
});

test('rounding the total once would differ from per-line rounding, proving the per-line rule', () => {
  const rate = selectRate([baseRate({ rate: '0.005' })], 'invoiced', '2026-01-15');
  const perLine = convertLines(Array.from({ length: 3 }, () => ({ amount: '1', rateRow: rate })));
  // 3 * 1 USD * 0.005 = 0.015 EUR. Rounded once HALF_UP that is 0.02 EUR (convertLine('3')),
  // but ADR-0028 converts and rounds each line first: 0.01 + 0.01 + 0.01 = 0.03 EUR.
  const totalOnce = toFixedDecimal(roundHalfUp(parseDecimal('0.015'), 2), 2);
  assert.equal(totalOnce, '0.02');
  assert.equal(convertLine('3', rate).amount, totalOnce);
  assert.equal(perLine.total, '0.03');
  assert.notEqual(perLine.total, totalOnce);
  assert.equal(withinTolerance(perLine.total, totalOnce), true);
});

test('open items use the P/EURX month-end rate on the as-of date, not the M rate', () => {
  const rates = [
    baseRate({ rateType: 'M', rate: '0.92' }),
    baseRate({ rateType: 'P/EURX', rate: '1.08', rateSource: 'synthetic-month-end' }),
    baseRate({ rateType: 'P/EURX', validFrom: '2025-12-01', validTo: '2025-12-31', rate: '1.05' }),
  ];
  for (const measure of ['open-commitment', 'commitment-ageing']) {
    const selected = selectRate(rates, measure, '2026-01-31');
    assert.equal(selected.rateType, 'P/EURX');
    assert.equal(selected.rate, '1.08');
    assert.equal(selected.rateDate, '2026-01-31');
    assert.equal(selected.measure, measure);
    assert.equal(convertLine('100', selected).amount, '108.00');
  }
  // Flow measures still take M on the same date; there is no cross-type substitution.
  const invoiced = selectRate(rates, 'invoiced', '2026-01-31');
  assert.equal(invoiced.rateType, 'M');
  assert.equal(invoiced.rate, '0.92');
  refused(() => selectRate(rates, 'open-commitment', '2026-02-01'), 'RATE_NOT_FOUND');
  refused(
    () => selectRate(rates.filter((row) => row.rateType === 'M'), 'open-commitment', '2026-01-31'),
    'RATE_NOT_FOUND',
  );
});

test('Invoiced hand-written example reconciles to 100.65 EUR', () => {
  // Hand calculation (all synthetic, USD converted with M on each invoice posting date):
  //   2026-01-15  +100.00 USD at M 0.92 =  92.0000 EUR ->  92.00 EUR
  //   2026-02-10   +12.50 USD at M 0.91 =  11.3750 EUR ->  11.38 EUR  (half up: .375 -> .38)
  //   2026-02-20    -3.00 USD at M 0.91 =  -2.7300 EUR ->  -2.73 EUR  (credit memo)
  //   Per-line total: 92.00 + 11.38 - 2.73 = 100.65 EUR.
  //   Unrounded control: 92.0000 + 11.3750 - 2.7300 = 100.6450 EUR, which rounds once
  //   half up to 100.65 EUR too.
  const rates = [
    baseRate({ validFrom: '2026-01-01', validTo: '2026-01-31', rate: '0.92' }),
    baseRate({ validFrom: '2026-02-01', validTo: '2026-02-28', rate: '0.91' }),
    // A same-date P/EURX row must not be chosen for Invoiced.
    baseRate({ rateType: 'P/EURX', validFrom: '2026-01-01', validTo: '2026-02-28', rate: '1.08' }),
  ];
  const invoices = [
    { postingDate: '2026-01-15', amount: '100.00' },
    { postingDate: '2026-02-10', amount: '12.50' },
    { postingDate: '2026-02-20', amount: '-3.00' },
  ];
  const converted = convertLines(invoices.map((invoice) => ({
    amount: invoice.amount,
    rateRow: selectRate(rates, 'invoiced', invoice.postingDate),
  })));
  assert.deepEqual(converted.lines.map((line) => line.amount), ['92.00', '11.38', '-2.73']);
  assert.deepEqual(converted.lines.map((line) => line.rateDate), ['2026-01-15', '2026-02-10', '2026-02-20']);
  assert.deepEqual(converted.lines.map((line) => line.rateType), ['M', 'M', 'M']);
  assert.deepEqual(converted.lines.map((line) => line.rate), ['0.92', '0.91', '0.91']);
  assert.equal(converted.total, '100.65');

  // Independent reconciliation with the repository's decimal helpers rather than the
  // conversion code: round the unrounded hand values one at a time, then add the hand values.
  const handLines = ['92.0000', '11.3750', '-2.7300']
    .map((value) => toFixedDecimal(roundHalfUp(parseDecimal(value), 2), 2));
  assert.deepEqual(handLines, converted.lines.map((line) => line.amount));
  const handSum = toFixedDecimal(
    handLines.map((value) => parseDecimal(value)).reduce((left, right) => addDecimal(left, right), parseDecimal('0')),
    2,
  );
  assert.equal(handSum, '100.65');
  assert.equal(converted.total, handSum);
  assert.equal(
    toFixedDecimal(roundHalfUp(parseDecimal('100.6450'), 2), 2),
    '100.65',
    'the unrounded control rounds once to the same 100.65 EUR',
  );
});

test('factors apply as amount * rate * factorFrom / factorTo with exact decimal arithmetic', () => {
  const date = '2026-01-15';
  const divided = selectRate([baseRate({ rate: '1.2345', factorFrom: '1', factorTo: '10' })], 'invoiced', date);
  assert.equal(convertLine('100', divided).amount, '12.35'); // 12.345 rounds half up
  const multiplied = selectRate([baseRate({ rate: '1.2345', factorFrom: '10', factorTo: '1' })], 'invoiced', date);
  assert.equal(convertLine('100', multiplied).amount, '1234.50');
  const numericFactors = selectRate([baseRate({ factorFrom: 1, factorTo: 100 })], 'invoiced', date);
  assert.equal(convertLine('100', numericFactors).amount, '0.92');

  const tiny = selectRate([baseRate({ rate: '0.005' })], 'invoiced', date);
  assert.equal(convertLine('-1', tiny).amount, '-0.01', 'negative half rounds away from zero');
  assert.equal(convertLine('-3', tiny).amount, '-0.02');
  assert.equal(convertLine('0', tiny).amount, '0.00');

  // Beyond JavaScript Number's exact integer range: 900719925474.09 * 0.92 = 828662331436.1628.
  const large = selectRate([baseRate({ rate: '0.92' })], 'invoiced', date);
  assert.equal(convertLine('900719925474.09', large).amount, '828662331436.16');

  // convertLine also accepts an explicit synthetic row that carries its own rate date.
  const direct = convertLine('100', { ...baseRate(), rateDate: date });
  assert.equal(direct.amount, '92.00');
  assert.equal(direct.rateDate, date);
  assert.equal(direct.measure, null);
});

test('missing policy, rate, wrong rate type and out-of-validity dates are refused', () => {
  const date = '2026-01-15';
  refused(() => policyFor('unknown'), 'MISSING_POLICY');
  refused(() => selectRate([baseRate()], 'unknown', date), 'MISSING_POLICY');
  refused(() => convertLine('100', undefined), 'MISSING_RATE');
  refused(() => convertLine('100', null), 'MISSING_RATE');
  refused(() => selectRate([], 'invoiced', date), 'RATE_NOT_FOUND');
  refused(() => selectRate(undefined, 'invoiced', date), 'MISSING_RATE');
  refused(() => selectRate(null, 'invoiced', date), 'MISSING_RATE');

  // Wrong rate type: M rows never satisfy an open item, and P/EURX rows never satisfy a flow.
  refused(() => selectRate([baseRate({ rateType: 'P/EURX' })], 'invoiced', date), 'RATE_NOT_FOUND');
  refused(() => selectRate([baseRate({ rateType: 'M' })], 'open-commitment', date), 'RATE_NOT_FOUND');
  refused(() => selectRate([baseRate({ rateType: 'M' })], 'commitment-ageing', date), 'RATE_NOT_FOUND');

  // Out-of-validity dates on both sides; boundaries are inclusive.
  refused(() => selectRate([baseRate()], 'invoiced', '2026-02-01'), 'RATE_NOT_FOUND');
  refused(() => selectRate([baseRate()], 'invoiced', '2025-12-31'), 'RATE_NOT_FOUND');
  assert.equal(selectRate([baseRate()], 'invoiced', '2026-01-01').rateDate, '2026-01-01');
  assert.equal(selectRate([baseRate()], 'invoiced', '2026-01-31').rateDate, '2026-01-31');

  // Ambiguous rows of the same rate type both valid on the basis date.
  refused(() => selectRate([baseRate(), baseRate({ rate: '0.93' })], 'invoiced', date), 'AMBIGUOUS_RATE');
});

test('negative or zero rate, zero or missing factors and malformed evidence are refused', () => {
  const date = '2026-01-15';
  refused(
    () => selectRate([baseRate({ rate: '-0.92' })], 'invoiced', date),
    'INVALID_RATE',
  );
  assert.throws(
    () => selectRate([baseRate({ rate: '-0.92' })], 'invoiced', date),
    /indirect quotation/i,
  );
  refused(() => selectRate([baseRate({ rate: '0' })], 'invoiced', date), 'INVALID_RATE');
  refused(() => selectRate([baseRate({ rate: 0.92 })], 'invoiced', date), 'INVALID_RATE');
  refused(() => selectRate([baseRate({ rate: 'abc' })], 'invoiced', date), 'INVALID_RATE');

  for (const overrides of [
    { factorFrom: '0' },
    { factorTo: '0' },
    { factorFrom: 0 },
    { factorTo: 0 },
    { factorFrom: '-1' },
    { factorTo: '-1' },
    { factorFrom: 'abc' },
  ]) {
    refused(() => selectRate([baseRate(overrides)], 'invoiced', date), 'INVALID_FACTOR');
  }
  const noFactorFrom = baseRate();
  delete noFactorFrom.factorFrom;
  refused(() => selectRate([noFactorFrom], 'invoiced', date), 'MISSING_FACTOR');
  const noFactorTo = baseRate();
  delete noFactorTo.factorTo;
  refused(() => selectRate([noFactorTo], 'invoiced', date), 'MISSING_FACTOR');

  // convertLine re-checks the row: it does not trust a tampered selected rate.
  const selected = selectRate([baseRate()], 'invoiced', date);
  refused(() => convertLine('100', { ...selected, factorTo: '0' }), 'INVALID_FACTOR');
  refused(() => convertLine('100', { ...selected, rate: '-0.92' }), 'INVALID_RATE');
  refused(() => convertLine('100', { ...selected, rateType: 'P/EURX' }), 'INVALID_RATE');

  for (const overrides of [
    { currencyDecimals: 7 },
    { currencyDecimals: -1 },
    { currencyDecimals: '2' },
    { currencyDecimals: undefined },
  ]) {
    refused(() => selectRate([baseRate(overrides)], 'invoiced', date), 'INVALID_CURRENCY_DECIMALS');
  }
  refused(() => selectRate([baseRate({ toCurrency: 'USD' })], 'invoiced', date), 'INVALID_CURRENCY');
  refused(() => selectRate([baseRate({ fromCurrency: 'usd' })], 'invoiced', date), 'INVALID_CURRENCY');
});

test('missing dates, bad dates and a rate date not matching the basis are refused', () => {
  const date = '2026-01-15';
  for (const basisDate of [undefined, null, '']) {
    refused(() => selectRate([baseRate()], 'invoiced', basisDate), 'MISSING_DATE');
  }
  for (const basisDate of ['2026-02-30', '15/01/2026', '2026-1-15', 20260115]) {
    refused(() => selectRate([baseRate()], 'invoiced', basisDate), 'INVALID_DATE');
  }
  refused(() => selectRate([baseRate({ validFrom: undefined })], 'invoiced', date), 'INVALID_RATE_DATE');
  refused(() => selectRate([baseRate({ validTo: '2025-12-31' })], 'invoiced', date), 'INVALID_RATE_DATE');

  // A row that declares a rate date other than the policy basis date is refused.
  refused(
    () => selectRate([baseRate({ rateDate: '2026-01-14' })], 'invoiced', date),
    'RATE_DATE_MISMATCH',
  );
  assert.equal(
    selectRate([baseRate({ rateDate: date })], 'invoiced', date).rateDate,
    date,
    'an explicit row date equal to the basis date is accepted',
  );

  // convertLine requires the applied rate date and refuses one outside its validity range.
  refused(() => convertLine('100', baseRate()), 'MISSING_RATE_DATE');
  const selected = selectRate([baseRate()], 'invoiced', date);
  refused(() => convertLine('100', { ...selected, rateDate: '' }), 'MISSING_RATE_DATE');
  refused(() => convertLine('100', { ...selected, rateDate: '2026-02-30' }), 'INVALID_DATE');
  refused(() => convertLine('100', { ...selected, rateDate: '2026-02-01' }), 'RATE_DATE_MISMATCH');
});

test('EUR-to-EUR has no 1.0 default and is refused without an explicit non-identity rate row', () => {
  const date = '2026-01-15';
  refused(() => convertLine('100', undefined), 'MISSING_RATE');
  refused(() => convertLine('100', baseRate({ fromCurrency: 'EUR', toCurrency: 'EUR', rateDate: date })), 'IDENTITY_CONVERSION_NOT_ALLOWED');
  refused(
    () => selectRate([baseRate({ fromCurrency: 'EUR', toCurrency: 'EUR' })], 'invoiced', date),
    'IDENTITY_CONVERSION_NOT_ALLOWED',
  );
  // An EUR source with no supplied rate row fails closed rather than returning 100.00.
  refused(() => selectRate([], 'invoiced', date), 'RATE_NOT_FOUND');
  refused(() => selectRate([baseRate({ rate: undefined })], 'invoiced', date), 'MISSING_RATE');
});

test('amounts and tolerance inputs must be exact decimal text and never money Numbers', () => {
  const selected = selectRate([baseRate()], 'invoiced', '2026-01-15');
  refused(() => convertLine(100, selected), 'INVALID_AMOUNT');
  refused(() => convertLine('1e3', selected), 'INVALID_AMOUNT');
  refused(() => convertLine('abc', selected), 'INVALID_AMOUNT');
  refused(() => convertLine('', selected), 'MISSING_AMOUNT');
  refused(() => convertLine(undefined, selected), 'MISSING_AMOUNT');

  // B7 tolerance: at most one cent, exact boundary included.
  assert.equal(withinTolerance('0.03', '0.02'), true);
  assert.equal(withinTolerance('0.030000', '0.02'), true);
  assert.equal(withinTolerance('0.02', '0.030001'), false);
  assert.equal(withinTolerance('0.009999', '0.02'), false);
  assert.equal(withinTolerance('100.00', '100.01'), true);
  assert.equal(withinTolerance('-0.01', '0.01'), false);
  assert.equal(withinTolerance('0.02', '0.02'), true);
  for (const [left, right] of [
    [0.03, '0.02'],
    ['0.03', 0.02],
    [undefined, '0.02'],
    ['0.03', null],
    ['', '0.02'],
    ['abc', '0.02'],
    ['NaN', '0.02'],
  ]) {
    refused(() => withinTolerance(left, right), 'INVALID_TOLERANCE_INPUT');
  }
});

test('convertLines refuses no lines and malformed line records with named errors', () => {
  refused(() => convertLines([]), 'NO_LINES');
  refused(() => convertLines(null), 'NO_LINES');
  refused(() => convertLines('not lines'), 'NO_LINES');
  refused(() => convertLines(['not a line']), 'INVALID_LINE');
  refused(() => convertLines([{ amount: '100' }]), 'MISSING_RATE');
  refused(() => convertLines([{ rateRow: { ...baseRate(), rateDate: '2026-01-15' } }]), 'MISSING_AMOUNT');
});
