import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMonthDrill,
  fiscalPeriodMonth,
  isSpecialFiscalPeriod,
  monthLabel,
  monthWithinRange,
} from '../app/dashboard/home-drill.js';

const row = (overrides = {}) => ({
  company_code: 'S001',
  fiscal_year: '2026',
  fiscal_period: 1,
  basis: 'DOCUMENT',
  currency: 'BHD',
  origin: 'PO',
  total: '80.000',
  ...overrides,
});

test('fiscal periods 1 to 12 map to their calendar month', () => {
  assert.equal(fiscalPeriodMonth('2026', 1), '2026-01');
  assert.equal(fiscalPeriodMonth('2026', 9), '2026-09');
  assert.equal(fiscalPeriodMonth('2026', 12), '2026-12');
  assert.equal(fiscalPeriodMonth('2025', '03'), '2025-03');
  // Special periods 13 to 16 have no calendar month.
  for (const period of [13, 14, 15, 16]) {
    assert.equal(fiscalPeriodMonth('2026', period), null);
    assert.equal(isSpecialFiscalPeriod(period), true);
  }
  for (const [year, period] of [
    ['2026', 0], ['2026', 17], ['2026', -1], ['26', 1], ['abcd', 1], [null, 1],
    ['2026', 1.5], ['2026', 'x'], [undefined, undefined],
  ]) {
    assert.equal(fiscalPeriodMonth(year, period), null);
  }
});

test('buildMonthDrill builds the Invoiced Rows slice with stable key order', () => {
  const result = buildMonthDrill(
    { currency: 'BHD', basis: 'DOCUMENT', fiscal_period: 1, company_code: 'S001', fiscal_year: '2026' },
    { from: '2026-01-01', to: '2026-03-31' },
  );
  assert.equal(result.ok, true);
  assert.equal(result.month, '2026-01');
  assert.deepEqual(Object.keys(result.slice), ['month', 'company', 'basis', 'currency']);
  assert.deepEqual(result.slice, {
    month: '2026-01',
    company: 'S001',
    basis: 'DOCUMENT',
    currency: 'BHD',
  });
  assert.equal(result.serialized, 'month=2026-01;company=S001;basis=DOCUMENT;currency=BHD');
  assert.equal(
    result.hash,
    `#/report/invoiced/rows?slice=${encodeURIComponent('month=2026-01;company=S001;basis=DOCUMENT;currency=BHD')}`,
  );
  assert.equal(decodeURIComponent(result.hash), '#/report/invoiced/rows?slice=month=2026-01;company=S001;basis=DOCUMENT;currency=BHD');
});

test('buildMonthDrill uses the row currency, company and basis without summing', () => {
  const result = buildMonthDrill(
    row({ company_code: 'IE02', fiscal_year: '2025', fiscal_period: 12, basis: 'LOCAL', currency: 'JPY', total: '-125.2500' }),
    { from: '', to: '' },
  );
  assert.equal(result.ok, true);
  assert.equal(result.month, '2025-12');
  assert.equal(result.serialized, 'month=2025-12;company=IE02;basis=LOCAL;currency=JPY');
  assert.equal(JSON.stringify(result).includes('125.25'), false);
});

test('special fiscal periods 13 to 16 are refused with a plain reason', () => {
  for (const period of [13, 14, 15, 16]) {
    const result = buildMonthDrill(row({ fiscal_period: period, total: '50.000' }), { from: '2026-01-01', to: '2026-12-31' });
    assert.equal(result.ok, false);
    assert.match(result.reason, /special period with no calendar month/);
    assert.equal(result.hash, undefined);
  }
  const invalid = buildMonthDrill(row({ fiscal_period: 0 }), { from: '2026-01-01', to: '2026-12-31' });
  assert.equal(invalid.ok, false);
  assert.match(invalid.reason, /not a calendar month/);
});

test('a month outside the applied posting-date range is refused', () => {
  const february = buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), {
    from: '2026-02-01', to: '2026-02-28',
  });
  assert.equal(february.ok, false);
  assert.match(february.reason, /January 2026 is outside the applied posting-date range 2026-02-01 to 2026-02-28/);
  assert.equal(february.hash, undefined);

  const march = buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 3 }), {
    from: '2026-01-01', to: '2026-02-28',
  });
  assert.equal(march.ok, false);
  assert.match(march.reason, /March 2026 is outside the applied posting-date range/);
});

test('a month overlapping either edge of the applied range is allowed', () => {
  const january = buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), {
    from: '2026-01-15', to: '2026-03-31',
  });
  assert.equal(january.ok, true);
  const february = buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 2 }), {
    from: '2026-01-01', to: '2026-02-15',
  });
  assert.equal(february.ok, true);
  // No dates, or only one side, leaves the range open on the missing side.
  assert.equal(buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), { from: '', to: '' }).ok, true);
  assert.equal(buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), null).ok, true);
  assert.equal(buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), { from: '2026-02-01', to: '' }).ok, false);
  assert.equal(buildMonthDrill(row({ fiscal_year: '2026', fiscal_period: 1 }), { from: '', to: '2025-12-31' }).ok, false);
});

test('a row without valid company, basis or currency is refused', () => {
  for (const bad of [
    { company_code: '' }, { company_code: 'toolong' }, { basis: 'OTHER' },
    { currency: 'bhd' }, { currency: '' },
  ]) {
    const result = buildMonthDrill(row(bad), { from: '2026-01-01', to: '2026-12-31' });
    assert.equal(result.ok, false);
    assert.match(result.reason, /missing a valid company, basis or currency/);
  }
});

test('monthWithinRange and monthLabel are pure and strict', () => {
  assert.equal(monthWithinRange('2026-01', '2026-01-01', '2026-01-31'), true);
  assert.equal(monthWithinRange('2026-02', '2026-01-01', '2026-01-31'), false);
  assert.equal(monthWithinRange('2026-13', '', ''), false);
  assert.equal(monthWithinRange('bad', '', ''), false);
  assert.equal(monthLabel('2026-01'), 'January 2026');
  assert.equal(monthLabel('2026-12'), 'December 2026');
  assert.equal(monthLabel('bad'), 'bad');
  assert.equal(monthLabel(null), '');
});
