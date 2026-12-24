// Down Payment Chains summary + chain list: shared typed exact values, state
// wording and source regressions. Synthetic values only; no business data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  COVERAGE_COUNTS, DPC_ACTIVITY_LABEL, DPC_NOT_CLOSING, MEASURES, PERIOD_MEASURES,
  RUNNING_TOTAL_MEASURE, coverageDatesFor, dpcAmount, dpcCount, dpcIdentifier,
} from '../app/dashboard/pages/down-payment-summary/present.js';
import {
  CHAIN_MEASURES, chainAmount, chainCount, chainIdentifier,
} from '../app/dashboard/pages/dpc-chain-list/present.js';

const readPage = (folder, name) => readFileSync(
  new URL(`../app/dashboard/pages/${folder}/${name}`, import.meta.url), 'utf8',
);

test('DPC summary exact amounts: grouped ISO, accounting negatives, zero, long decimals and null never zero', () => {
  const meta = { iso: 'EUR', company: 'S001', effectiveDates: '2025-01-01 to 2025-12-31' };
  const ready = dpcAmount('100.000000', meta);
  assert.equal(ready.ok, true);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.display, 'EUR 100.00');
  assert.match(ready.ariaLabel, /company S001/);
  assert.match(ready.ariaLabel, /basis DOCUMENT/);
  assert.match(ready.ariaLabel, /effective 1 Jan 2025 to 31 Dec 2025/);
  assert.match(ready.ariaLabel, /exact source 100\.000000/);

  const negative = dpcAmount('-155245.800000', meta);
  assert.equal(negative.display, 'EUR (155,245.80)');
  assert.equal(negative.isZero, false);

  const zero = dpcAmount('0.000000', meta);
  assert.equal(zero.state, 'zero');
  assert.equal(zero.display, 'EUR 0.00');
  assert.match(zero.ariaLabel, /status Published zero/);

  const long = dpcAmount('9007199254740993.01', meta);
  assert.equal(long.display, 'EUR 9,007,199,254,740,993.01');

  const missing = dpcAmount(null, meta);
  assert.equal(missing.ok, false);
  assert.equal(missing.state, 'null');
  assert.notEqual(missing.display, 'EUR 0.00');

  const noCurrency = dpcAmount('10.00', { company: 'S001' });
  assert.equal(noCurrency.ok, false);
  assert.equal(noCurrency.state, 'unsupported');
  assert.match(noCurrency.reason, /currency is missing/i);
});

test('DPC counts stay integers, identifiers stay verbatim and activity labels stay separate from closing balance', () => {
  assert.equal(dpcCount('100100100').display, '100,100,100');
  assert.equal(dpcCount('1.5').ok, false);
  assert.equal(dpcCount(null).state, 'null');
  assert.equal(dpcIdentifier('00010').display, '00010');
  assert.equal(dpcIdentifier('4500001').display, '4500001');
  assert.match(DPC_ACTIVITY_LABEL, /1 January to 31 December 2025/);
  assert.match(DPC_NOT_CLOSING, /not a balance at 31 December 2025/);

  // Seven period measures plus one separately labelled running total, in table order.
  assert.equal(PERIOD_MEASURES.length, 7);
  assert.equal(MEASURES.length, 8);
  assert.equal(MEASURES.filter(([key]) => key === 'certified_running_total').length, 1);
  assert.deepEqual(MEASURES[1], RUNNING_TOTAL_MEASURE);
  assert.deepEqual(COVERAGE_COUNTS.map(([key]) => key), ['chain_rows', 'document_rows', 'segment_rows']);
  assert.deepEqual(coverageDatesFor([{ company_code: 'S001', period_from: '2025-01-01', period_through: '2025-12-31' }], 'S001'), '2025-01-01 to 2025-12-31');
  assert.equal(coverageDatesFor([], 'S001'), undefined);
});

test('chain list exact amounts use the same renderer and keep running total labelled separately', () => {
  const ready = chainAmount('165.000000', { iso: 'EUR', company: 'S001', label: 'Certified running total' });
  assert.equal(ready.display, 'EUR 165.00');
  assert.match(ready.ariaLabel, /Certified running total: /);
  assert.match(ready.ariaLabel, /exact source 165\.000000/);
  assert.equal(chainAmount('-2.500000', { iso: 'JPY', company: 'S002' }).display, 'JPY (2.50)');
  assert.equal(chainAmount('0.000000', { iso: 'EUR', company: 'S001' }).state, 'zero');
  assert.equal(chainAmount(null, { iso: 'EUR', company: 'S001' }).state, 'null');
  assert.equal(chainAmount('10.00', { company: 'S001' }).state, 'unsupported');
  assert.equal(chainIdentifier('C100').display, 'C100');
  assert.equal(chainIdentifier('00010').display, '00010');
  assert.equal(chainCount('100100').display, '100,100');
  assert.equal(CHAIN_MEASURES.find(([key]) => key === 'certified_running_total')[1], 'Certified running total');
});

test('DPC pages use the shared typed renderer and state panel, with no local Number money coercion', () => {
  for (const [folder, panel] of [['down-payment-summary', 'index.jsx'], ['dpc-chain-list', 'index.jsx']]) {
    const source = readPage(folder, panel);
    assert.match(source, /ReportNumber/, `${folder} uses ReportNumber`);
    assert.match(source, /ReportStatePanel/, `${folder} uses ReportStatePanel`);
    assert.doesNotMatch(source, /\bparseFloat\b/, `${folder} has no parseFloat`);
    assert.doesNotMatch(source, /Number\([^)]*(?:amount|total|paid|certified)/i, `${folder} does not coerce money through Number`);
    assert.match(source, /FY2025|1 January to 31 December 2025|not a total|not a balance/i, `${folder} states activity or loaded-scope wording`);
  }
  const summary = readPage('down-payment-summary', 'index.jsx');
  assert.doesNotMatch(summary, /valueText\(row\.(?:certified|awaiting|released|payable|retention|paid|still)/);
  assert.match(summary, /FY2025 activity: 1 January to 31 December 2025/);
  assert.match(summary, /not a balance at 31 December 2025/);
  const list = readPage('dpc-chain-list', 'index.jsx');
  assert.match(list, /ReportStatePanel[\s\S]*state="truncated"/);
  assert.match(list, /loaded from version/);
});
