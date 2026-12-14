import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseCsv } from '../srv/measures/csv.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { calculateInvoiced } from '../srv/invoiced.ts';
import {
  compareFiscalPeriodAmounts,
  fiscalPeriodComparisons,
  resolveFiscalPeriod,
} from '../srv/measures/fiscal-periods.ts';

const calendar = {
  companyCode: '1000',
  fiscalYearVariant: 'APRIL_START',
  periods: [
    { fiscalYear: '2024', period: 1, startDate: '2023-04-01', endDate: '2023-04-30', special: false },
    { fiscalYear: '2024', period: 2, startDate: '2023-05-01', endDate: '2023-05-31', special: false },
    { fiscalYear: '2024', period: 12, startDate: '2024-03-01', endDate: '2024-03-31', special: false },
    { fiscalYear: '2024', period: 13, startDate: null, endDate: null, special: true },
    { fiscalYear: '2025', period: 1, startDate: '2024-04-01', endDate: '2024-04-30', special: false },
    { fiscalYear: '2025', period: 2, startDate: '2024-05-01', endDate: '2024-05-31', special: false },
    { fiscalYear: '2025', period: 12, startDate: '2025-03-01', endDate: '2025-03-31', special: false },
    { fiscalYear: '2025', period: 13, startDate: null, endDate: null, special: true },
  ],
};

test('company-specific variant maps non-calendar fiscal boundaries', () => {
  assert.deepEqual(resolveFiscalPeriod(calendar, { postingDate: '2024-04-01' }), { fiscalYear: '2025', period: 1 });
  assert.deepEqual(resolveFiscalPeriod(calendar, { postingDate: '2024-03-31' }), { fiscalYear: '2024', period: 12 });
  const anotherCompany = { ...calendar, companyCode: '2000', fiscalYearVariant: 'CALENDAR', periods: [
    { fiscalYear: '2024', period: 1, startDate: '2024-01-01', endDate: '2024-01-31', special: false },
  ] };
  assert.deepEqual(resolveFiscalPeriod(anotherCompany, { postingDate: '2024-01-15' }), { fiscalYear: '2024', period: 1 });
  assert.equal(resolveFiscalPeriod(anotherCompany, { postingDate: '2024-04-01' }), null);
});

test('special periods resolve only from explicit fiscal year and period fields', () => {
  assert.deepEqual(resolveFiscalPeriod(calendar, { fiscalYear: '2025', period: 13 }), { fiscalYear: '2025', period: 13 });
  assert.equal(resolveFiscalPeriod(calendar, { postingDate: '2025-03-31' })?.period, 12);
  assert.equal(resolveFiscalPeriod(calendar, { fiscalYear: '2025', period: 14 }), null);
  const invalidSpecial = { ...calendar, periods: [
    ...calendar.periods,
    { fiscalYear: '2025', period: 14, startDate: '2025-03-31', endDate: '2025-03-31', special: true },
  ] };
  assert.throws(() => resolveFiscalPeriod(invalidSpecial, { fiscalYear: '2025', period: 14 }), /explicit.*not date boundaries/);
});

test('period comparisons cross fiscal-year boundaries and preserve missing values as unknown', () => {
  const selected = { fiscalYear: '2025', period: 1 };
  assert.deepEqual(fiscalPeriodComparisons(calendar, selected), {
    previousPeriod: { fiscalYear: '2024', period: 13 },
    samePeriodPreviousYear: { fiscalYear: '2024', period: 1 },
  });
  const noPriorYear = { ...calendar, periods: calendar.periods.filter((period) => period.fiscalYear !== '2024') };
  assert.deepEqual(fiscalPeriodComparisons(noPriorYear, selected), {
    previousPeriod: null,
    samePeriodPreviousYear: null,
  });
  assert.deepEqual(fiscalPeriodComparisons(calendar, { fiscalYear: '2025', period: 13 }), {
    previousPeriod: { fiscalYear: '2025', period: 12 },
    samePeriodPreviousYear: { fiscalYear: '2024', period: 13 },
  });
  const comparison = compareFiscalPeriodAmounts(calendar, selected, {
    currency: 'GBP',
    amounts: new Map([['2025-001', '100.00'], ['2024-012', '25.00'], ['2024-013', '10.00']]),
  });
  assert.deepEqual(comparison, {
    currency: 'GBP',
    previousPeriodAmount: '10.00',
    previousPeriodChange: '90.00',
    samePeriodPreviousYearAmount: null,
    samePeriodPreviousYearChange: null,
  });
});

test('period comparisons use exact decimal arithmetic within a single currency series', () => {
  const comparison = compareFiscalPeriodAmounts(calendar, { fiscalYear: '2025', period: 2 }, {
    currency: 'EUR',
    amounts: new Map([['2025-002', '0.10'], ['2025-001', '0.03'], ['2024-002', '12345678901234567890.01']]),
  });
  assert.deepEqual(comparison, {
    currency: 'EUR',
    previousPeriodAmount: '0.03',
    previousPeriodChange: '0.07',
    samePeriodPreviousYearAmount: '12345678901234567890.01',
    samePeriodPreviousYearChange: '-12345678901234567889.91',
  });
  assert.throws(() => compareFiscalPeriodAmounts(calendar, { fiscalYear: '2025', period: 2 }, {
    currency: '', amounts: new Map([['2025-002', '1']]),
  }), /currency is required/);
});

test('invalid or overlapping period boundaries are rejected', () => {
  const overlapping = { ...calendar, periods: [
    calendar.periods[0],
    { fiscalYear: '2024', period: 2, startDate: '2023-04-30', endDate: '2023-05-31', special: false },
  ] };
  assert.throws(() => resolveFiscalPeriod(overlapping, { postingDate: '2023-05-01' }), /must not overlap/);
  assert.throws(() => resolveFiscalPeriod(calendar, { postingDate: '2023-02-29' }), /date is invalid/);
});

test('synthetic fiscal buckets preserve signed amounts and reconcile to the same Invoiced rows', () => {
  const controls = JSON.parse(readFileSync(new URL('../parity/invoiced/input/controls.json', import.meta.url), 'utf8'));
  const [header, ...values] = parseCsv(readFileSync(new URL('../parity/invoiced/input/ledger.csv', import.meta.url), 'utf8'));
  const rows = values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])))
    .filter(({ company_code }) => company_code === 'S001');
  const companyCalendar = {
    companyCode: 'S001', fiscalYearVariant: 'FICTIONAL_APRIL_START', periods: [
      { fiscalYear: '2026', period: 10, startDate: '2026-01-01', endDate: '2026-01-01', special: false },
      { fiscalYear: '2026', period: 11, startDate: '2026-01-02', endDate: '2026-01-04', special: false },
      { fiscalYear: '2026', period: 12, startDate: '2026-01-05', endDate: '2026-01-31', special: false },
    ],
  };
  const amounts = new Map();
  const lineCounts = new Map();
  for (const row of rows) {
    const period = resolveFiscalPeriod(companyCalendar, { postingDate: row.posting_date });
    assert.ok(period, `fixture row ${row.document_key} must map to a supplied fiscal period`);
    for (const [basis, currency, amount] of [
      ['DOCUMENT', row.currency_document, row.net_document],
      ['LOCAL', row.currency_local, row.net_local],
    ]) {
      const key = JSON.stringify([period.fiscalYear, period.period, row.company_code, basis, currency, row.origin]);
      amounts.set(key, addDecimal(amounts.get(key) ?? parseDecimal('0'), parseDecimal(amount)));
      lineCounts.set(key, (lineCounts.get(key) ?? 0) + 1);
    }
  }

  const bucket = (period, basis, currency, origin) => {
    const key = JSON.stringify(['2026', period, 'S001', basis, currency, origin]);
    const amount = amounts.get(key);
    return amount === undefined ? undefined : { total: toFixedDecimal(amount, controls.currency_decimals[currency]), lines: lineCounts.get(key) };
  };
  assert.deepEqual(bucket(10, 'DOCUMENT', 'BHD', 'PO'), { total: '100.125', lines: 1 });
  assert.deepEqual(bucket(11, 'DOCUMENT', 'BHD', 'PO'), { total: '-20.125', lines: 1 });
  assert.deepEqual(bucket(11, 'DOCUMENT', 'BHD', 'NON_PO'), { total: '0.000', lines: 2 });
  assert.equal(bucket(12, 'DOCUMENT', 'BHD', 'PO'), undefined, 'no bucket is emitted for no matching rows');

  const summary = calculateInvoiced(rows, {
    currency_decimals: controls.currency_decimals,
    company_currencies: controls.company_currencies,
    date_from: '2026-01-01', date_to: '2026-01-31',
  });
  const bucketTotals = new Map();
  for (const [key, amount] of amounts) {
    const [, , company, basis, currency, origin] = JSON.parse(key);
    const totalKey = JSON.stringify([basis, company, currency, origin]);
    bucketTotals.set(totalKey, addDecimal(bucketTotals.get(totalKey) ?? parseDecimal('0'), amount));
  }
  assert.deepEqual([...bucketTotals].map(([key, amount]) => {
    const [, , currency] = JSON.parse(key);
    return [key, toFixedDecimal(amount, controls.currency_decimals[currency])];
  }).sort(), summary.groups.map(({ basis, company_code, currency, origin, total }) => [
    JSON.stringify([basis, company_code, currency, origin]), total,
  ]).sort());
});
