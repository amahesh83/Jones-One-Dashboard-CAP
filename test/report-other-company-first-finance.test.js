// Group finance + Information report contracts: exact typed amounts and counts,
// company parent/origin/ISO grouping, fiscal-period labels and shared states.
// Synthetic values only; no business or SAP data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  FISCAL_VARIANT_LABEL, isSpecialPeriodNumber, periodAmount, periodCount, periodLabelOf, periodLinesLabel,
} from '../app/dashboard/pages/fiscal-trend/present.js';
import {
  companyAmount, companyCount, groupByCompany,
} from '../app/dashboard/pages/invoiced-by-company/present.js';

const readPage = (folder, name) => readFileSync(
  new URL(`../app/dashboard/pages/${folder}/${name}`, import.meta.url), 'utf8',
);

test('fiscal period values use explicit currency, basis, company and period metadata', () => {
  const meta = { iso: 'BHD', basis: 'DOCUMENT', company: 'S001', fiscalYear: '2026', fiscalPeriod: 3 };
  const ready = periodAmount('80.000', { ...meta, label: '2026 / 03' });
  assert.equal(ready.ok, true);
  assert.equal(ready.display, 'BHD 80.00');
  assert.match(ready.ariaLabel, /company S001/);
  assert.match(ready.ariaLabel, /basis DOCUMENT/);
  assert.match(ready.ariaLabel, /effective FY 2026 period 3/);
  assert.match(ready.ariaLabel, /exact source 80\.000/);

  const negative = periodAmount('-50.000', { ...meta, fiscalPeriod: 1 });
  assert.equal(negative.display, 'BHD (50.00)');
  assert.equal(negative.isZero, false);

  const zero = periodAmount('0.000', meta);
  assert.equal(zero.state, 'zero');
  assert.match(zero.ariaLabel, /status Published zero/);

  const long = periodAmount('9007199254740993.01', { ...meta, iso: 'BHD' });
  assert.equal(long.display, 'BHD 9,007,199,254,740,993.01');

  const missing = periodAmount(null, meta);
  assert.equal(missing.state, 'null');
  assert.notEqual(missing.display, 'BHD 0.00');

  const noCurrency = periodAmount('10.00', { company: 'S001' });
  assert.equal(noCurrency.state, 'unsupported');
  assert.match(noCurrency.reason, /currency is missing/i);

  assert.equal(periodLabelOf({ fiscal_year: '2026', fiscal_period: 2 }), '2026 / 02');
  assert.equal(periodCount(3, { label: 'Lines' }).display, '3');
  assert.equal(periodCount('100100').display, '100,100');
  assert.equal(periodCount('1.5').ok, false);
  assert.equal(periodLinesLabel(3), '3 lines');
  assert.equal(periodLinesLabel(null), 'lines not available');
  assert.equal(periodLinesLabel(undefined), 'lines not available');
  assert.equal(periodLinesLabel('1.5'), 'lines not available');
  assert.ok(!periodLinesLabel(null).includes('null'));
  assert.equal(isSpecialPeriodNumber(13), true);
  assert.equal(isSpecialPeriodNumber(12), false);
  assert.match(FISCAL_VARIANT_LABEL, /K4/);
});

test('invoiced by company values stay signed per origin and group one company parent with children', () => {
  const meta = { iso: 'BHD', basis: 'DOCUMENT', company: 'S001', effectiveDates: '2026-01-01 to 2026-01-31' };
  const ready = companyAmount('-9007199254740993.125', { ...meta, label: 'PO invoiced' });
  assert.equal(ready.display, 'BHD (9,007,199,254,740,993.13)');
  assert.equal(ready.residualNonZero, true);
  assert.match(ready.ariaLabel, /company S001/);
  assert.match(ready.ariaLabel, /basis DOCUMENT/);
  assert.match(ready.ariaLabel, /effective 1 Jan 2026 to 31 Jan 2026/);
  assert.match(ready.ariaLabel, /exact source -9007199254740993\.125/);

  const zero = companyAmount('0', meta);
  assert.equal(zero.state, 'zero');
  assert.equal(zero.display, 'BHD 0.00');
  assert.equal(companyAmount(null, meta).state, 'null');
  assert.equal(companyAmount('10.00', { company: 'S001' }).state, 'unsupported');

  assert.equal(companyCount(2, { label: 'Lines' }).display, '2');
  assert.equal(companyCount('100100').display, '100,100');
  assert.equal(companyCount('1.5').ok, false);
  assert.equal(companyCount(null).state, 'null');

  const groups = groupByCompany([
    { company_code: 'S001', origin: 'PO', basis: 'DOCUMENT', currency: 'BHD' },
    { company_code: 'S001', origin: 'NON_PO', basis: 'DOCUMENT', currency: 'BHD' },
    { company_code: 'S002', origin: 'PO', basis: 'LOCAL', currency: 'EUR' },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].company_code, 'S001');
  assert.equal(groups[0].rows.length, 2);
  assert.equal(groups[1].rows.length, 1);
});

test('finance and information pages use shared typed values and state panels without Number money coercion', () => {
  for (const [folder, panels] of [
    ['fiscal-trend', ['index.jsx']],
    ['invoiced-by-company', ['index.jsx']],
    ['information', ['index.jsx']],
  ]) {
    for (const panel of panels) {
      const source = readPage(folder, panel);
      assert.match(source, /ReportNumber/, `${folder}/${panel} uses ReportNumber`);
      assert.match(source, /ReportStatePanel/, `${folder}/${panel} uses ReportStatePanel`);
      assert.doesNotMatch(source, /\bparseFloat\b/, `${folder}/${panel} has no parseFloat`);
      assert.doesNotMatch(source, /Number\([^)]*(?:amount|total|invoiced|net)/i, `${folder}/${panel} no Number money`);
    }
  }
  const fiscal = readPage('fiscal-trend', 'index.jsx');
  assert.match(fiscal, /K4 fiscal variant/);
  assert.match(fiscal, /Returned periods only/);
  const invoiced = readPage('invoiced-by-company', 'index.jsx');
  assert.match(invoiced, /groupByCompany/);
  assert.match(invoiced, /no mixed or cross-currency total/);
  assert.match(invoiced, /Open these company, source and currency lines in Invoiced/);
  const information = readPage('information', 'index.jsx');
  assert.match(information, /decimalPlaces: 'original'/);
  assert.match(information, /not SAP or Finance certification/);
  assert.match(information, /generated measure catalogue/);
  assert.match(information, /Search measures/);
});
