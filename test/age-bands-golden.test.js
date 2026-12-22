// Wave 2 golden preparation for Commitment Ageing age.bands (tests only, no
// calculation change). The fixture is proposed and awaits owner approval of the
// financial rule contract. This test checks the fixture's arithmetic invariants
// and the CURRENT calculator baseline at [30, 60, 90] only. It deliberately
// does not assert a 30->20 calculator result until the owner approves the
// financial rule contract and the platform changes land.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  calculateCommitmentAgeing, commitmentAgeBucket,
} from '../srv/measures/commitmentAgeing.ts';

const fixture = JSON.parse(readFileSync(
  new URL('./fixtures/age-bands-wave2.json', import.meta.url), 'utf8'));
const config = JSON.parse(readFileSync(
  new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));

const parseExact = (value, decimals, label) => {
  assert.equal(typeof value, 'string', `${label}: decimal string`);
  assert.match(value, new RegExp(`^-?\\d+\\.\\d{${decimals}}$`), `${label}: exact ${decimals}-place decimal`);
  const negative = value.startsWith('-');
  const [whole, fraction] = value.replace('-', '').split('.');
  const minor = BigInt(whole) * (10n ** BigInt(decimals)) + BigInt(fraction);
  return negative ? -minor : minor;
};

const formatExact = (minor, decimals) => {
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = String(absolute % scale).padStart(decimals, '0');
  return `${negative ? '-' : ''}${whole}.${fraction}`;
};

const labelsFor = (bounds) => {
  const lows = [0, ...bounds.map((bound) => bound + 1)];
  return [...bounds.map((bound, index) => `${lows[index]}-${bound}`), `${lows.at(-1)}+`];
};

const bucketForAge = (age, bounds, labels, lookback) => {
  if (age < 0 || age > lookback) return { inWindow: false, bucket: 'outside' };
  const index = bounds.findIndex((bound) => age <= bound);
  return { inWindow: true, bucket: labels[index === -1 ? labels.length - 1 : index] };
};

const sumBuckets = (bounds, labels, lines, decimals, lookback) => {
  const totals = labels.map(() => 0n);
  for (const line of lines) {
    const { inWindow, bucket } = bucketForAge(line.age_days, bounds, labels, lookback);
    assert.equal(inWindow, true, `line age ${line.age_days} is inside the look-back window`);
    totals[labels.indexOf(bucket)] += parseExact(line.amount, decimals, `amount age ${line.age_days}`);
  }
  return totals;
};

const AE01_DECIMALS = 2;

test('fixture is marked proposed and keeps the current default, proposed bounds and look-back', () => {
  assert.equal(fixture.status, 'proposed-awaiting-owner-financial-rule-approval');
  assert.deepEqual(fixture.rule.rule_id, 'age.bands');
  assert.deepEqual(fixture.rule.current_upper_days, [30, 60, 90]);
  assert.deepEqual(fixture.rule.proposed_upper_days, [20, 60, 90]);
  assert.equal(fixture.rule.inclusive_upper_limits, true);
  assert.equal(fixture.rule.final_interval_automatic, true);
  assert.equal(fixture.rule.max_lookback_days, 730);
  assert.match(fixture.rule.proposed_change, /30 -> 20/);
  assert.equal(fixture.business_date, '2026-02-15');
  assert.equal(fixture.time_zone, 'Europe/London');
  assert.deepEqual(fixture.currency_decimals, { AED: 2, EUR: 2, BHD: 3 });
});

test('AE01 lines age into the exact before, after and delta bucket totals', () => {
  const ae01 = fixture.ae01;
  assert.equal(ae01.company_code, 'AE01');
  assert.equal(ae01.currency, 'AED');
  assert.equal(ae01.currency_decimals, AE01_DECIMALS);
  assert.deepEqual(ae01.lines.map((line) => line.age_days), [8, 19, 28, 30, 42, 96]);
  assert.deepEqual(ae01.lines.map((line) => line.amount),
    ['150000.00', '82000.00', '23000.00', '45000.00', '30000.00', '70000.00']);

  const total = ae01.lines.reduce(
    (sum, line) => sum + parseExact(line.amount, AE01_DECIMALS, `AE01 line age ${line.age_days}`), 0n);
  assert.equal(formatExact(total, AE01_DECIMALS), ae01.total);
  assert.equal(ae01.total, '400000.00');

  assert.deepEqual(ae01.before.upper_days, [30, 60, 90]);
  assert.deepEqual(ae01.before.buckets, labelsFor([30, 60, 90]));
  assert.deepEqual(ae01.after.upper_days, [20, 60, 90]);
  assert.deepEqual(ae01.after.buckets, labelsFor([20, 60, 90]));

  const before = sumBuckets([30, 60, 90], ae01.before.buckets, ae01.lines, AE01_DECIMALS, 730);
  const after = sumBuckets([20, 60, 90], ae01.after.buckets, ae01.lines, AE01_DECIMALS, 730);
  assert.deepEqual(before.map((value) => formatExact(value, AE01_DECIMALS)), ae01.before.amounts);
  assert.deepEqual(after.map((value) => formatExact(value, AE01_DECIMALS)), ae01.after.amounts);
  assert.deepEqual(ae01.before.amounts, ['300000.00', '30000.00', '0.00', '70000.00']);
  assert.deepEqual(ae01.after.amounts, ['232000.00', '98000.00', '0.00', '70000.00']);

  const delta = after.map((value, index) => value - before[index]);
  assert.deepEqual(delta.map((value) => formatExact(value, AE01_DECIMALS)), ae01.delta);
  assert.deepEqual(ae01.delta, ['-68000.00', '68000.00', '0.00', '0.00']);
  assert.equal(delta.reduce((sum, value) => sum + value, 0n), 0n, 'deltas sum to zero');
  assert.equal(before.reduce((sum, value) => sum + value, 0n), total, 'before total is unchanged');
  assert.equal(after.reduce((sum, value) => sum + value, 0n), total, 'after total is unchanged');

  const bandIndex = (age, bounds) => {
    const index = bounds.findIndex((bound) => age <= bound);
    return index === -1 ? bounds.length : index;
  };
  const moved = ae01.lines.filter((line) =>
    bandIndex(line.age_days, [30, 60, 90]) !== bandIndex(line.age_days, [20, 60, 90]))
    .map((line) => line.age_days);
  assert.deepEqual(moved, [28, 30]);
  assert.deepEqual(ae01.lines_moved, moved);
  assert.equal(moved.length, 2, 'exactly two lines move');
});

test('IE01, BH02 and cross-currency invariants stay honest', () => {
  const ie01 = fixture.ie01;
  assert.equal(ie01.currency, 'EUR');
  assert.equal(parseExact(ie01.total, 2, 'IE01 total'), parseExact('156000.00', 2, 'IE01 expected'));
  assert.equal(ie01.before_total, '156000.00');
  assert.equal(ie01.after_total, '156000.00');
  assert.equal(ie01.total, '156000.00');
  assert.equal(parseExact(ie01.delta, 2, 'IE01 delta'), 0n);
  assert.equal(ie01.before_total, ie01.after_total);
  assert.equal(ie01.change, 'unchanged');

  const bh02 = fixture.bh02;
  assert.equal(bh02.published, false);
  assert.match(bh02.status, /unpublished|missing/i);
  assert.equal(bh02.total, null, 'BH02 has no fabricated total');
  assert.notEqual(bh02.total, '0.00');
  assert.notEqual(bh02.total, '0');
  assert.match(bh02.note, /zero/i);

  assert.equal(fixture.no_common_cross_currency_total, true);
  assert.equal(fixture.cross_currency_total, null, 'no common total across AED and EUR');
  assert.notEqual(fixture.ae01.currency, fixture.ie01.currency);
});

test('the boundary table classifies -1,0,20,21,30,31,60,61,90,91,730,731 exactly', () => {
  const expected = [
    { age_days: -1, before: 'outside', after: 'outside', in_window: false },
    { age_days: 0, before: '0-30', after: '0-20', in_window: true },
    { age_days: 20, before: '0-30', after: '0-20', in_window: true },
    { age_days: 21, before: '0-30', after: '21-60', in_window: true },
    { age_days: 30, before: '0-30', after: '21-60', in_window: true },
    { age_days: 31, before: '31-60', after: '21-60', in_window: true },
    { age_days: 60, before: '31-60', after: '21-60', in_window: true },
    { age_days: 61, before: '61-90', after: '61-90', in_window: true },
    { age_days: 90, before: '61-90', after: '61-90', in_window: true },
    { age_days: 91, before: '91+', after: '91+', in_window: true },
    { age_days: 730, before: '91+', after: '91+', in_window: true },
    { age_days: 731, before: 'outside', after: 'outside', in_window: false },
  ];
  assert.deepEqual(fixture.boundaries, expected);
  const beforeLabels = labelsFor([30, 60, 90]);
  const afterLabels = labelsFor([20, 60, 90]);
  for (const row of expected) {
    const before = bucketForAge(row.age_days, [30, 60, 90], beforeLabels, 730);
    const after = bucketForAge(row.age_days, [20, 60, 90], afterLabels, 730);
    assert.deepEqual({ before: before.bucket, after: after.bucket, in_window: before.inWindow },
      { before: row.before, after: row.after, in_window: row.in_window },
      `age ${row.age_days}`);
  }
});

test('BHD currency precision stays three decimal places', () => {
  const example = fixture.bhd_precision_example;
  assert.equal(example.currency, 'BHD');
  assert.equal(example.places, 3);
  assert.equal(fixture.currency_decimals.BHD, 3);
  assert.equal(parseExact(example.amount, 3, 'BHD example'), 1000125n);
  assert.equal(formatExact(1000125n, 3), example.amount);
  assert.match(example.amount, /^-?\d+\.\d{3}$/);
});

test('current calculator with config [30, 60, 90] gives the AE01 before buckets and #427 contract', () => {
  assert.deepEqual(config, {
    metric_revision: 'commitment-ageing-v1',
    bucket_upper_days: [30, 60, 90],
    max_lookback_days: 730,
  });

  const ae01 = fixture.ae01;
  const businessDate = Date.parse(`${fixture.business_date}T00:00:00.000Z`);
  const rows = ae01.lines.map((line, index) => ({
    company_code: 'AE01',
    document_key: String(9000000001 + index),
    line_key: '00010',
    document_date: new Date(businessDate - line.age_days * 86_400_000).toISOString().slice(0, 10),
    document_category: 'PO',
    item_state: 'ACTIVE',
    return_item: 'N',
    net_document: line.amount,
    currency_document: 'AED',
    net_local: line.amount,
    currency_local: 'AED',
    consumed_document: '',
    consumed_local: '',
    delivery_completed: 'N',
    final_invoice: 'N',
    invoice_expected: 'Y',
    received_document: '0.00',
    received_local: '0.00',
    invoiced_document: '0.00',
    invoiced_local: '0.00',
  }));

  const total = ae01.total;
  const controls = [
    { basis: 'DOCUMENT', company_code: 'AE01', currency: 'AED', count: 6, total },
    { basis: 'LOCAL', company_code: 'AE01', currency: 'AED', count: 6, total },
  ];
  const progressControls = [
    { basis: 'DOCUMENT', company_code: 'AE01', currency: 'AED', received: '0.00', invoiced: '0.00' },
    { basis: 'LOCAL', company_code: 'AE01', currency: 'AED', received: '0.00', invoiced: '0.00' },
  ];
  const options = {
    currency_decimals: { ...fixture.currency_decimals },
    company_currencies: { AE01: 'AED' },
    controls,
    progress_controls: progressControls,
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] },
    companies: ['AE01'],
    business_date: fixture.business_date,
    time_zone: fixture.time_zone,
    ageing: { ...config },
  };

  const result = calculateCommitmentAgeing(rows, options);
  assert.deepEqual(result.buckets, ae01.before.buckets);
  assert.equal(result.max_lookback_days, 730);
  assert.equal(result.lines_truncated, false, 'current #427 contract: lines_truncated is always false');
  assert.equal(result.included_lines, 6);
  assert.equal(result.lines_outside_window, 0);
  assert.equal(result.lines.length, 6, 'current #427 contract: complete line list is returned');
  assert.deepEqual(result.lines.map((line) => line.age_days), [8, 19, 28, 30, 42, 96]);
  assert.deepEqual(result.lines.map((line) => line.open_document), ae01.lines.map((line) => line.amount));

  for (const basis of ['DOCUMENT', 'LOCAL']) {
    const groups = result.groups
      .filter((group) => group.basis === basis && group.company_code === 'AE01' &&
        group.currency === 'AED' && group.category === 'PO');
    const byBucket = new Map(groups.map((group) => [group.bucket, group]));
    const amounts = ae01.before.buckets.map((bucket) => byBucket.get(bucket)?.open_commitment ?? '0.00');
    assert.deepEqual(amounts, ae01.before.amounts, `${basis} bucket totals match the before example`);
    const totalFromGroups = amounts.reduce(
      (sum, amount) => sum + parseExact(amount, AE01_DECIMALS, `${basis} bucket`), 0n);
    assert.equal(formatExact(totalFromGroups, AE01_DECIMALS), ae01.total, `${basis} total unchanged`);
    assert.equal(byBucket.get('61-90'), undefined, `${basis}: no line ages 61-90 in the example`);
  }

  for (const [age, expectedBucket] of [[0, '0-30'], [20, '0-30'], [21, '0-30'], [30, '0-30'],
    [31, '31-60'], [60, '31-60'], [61, '61-90'], [90, '61-90'], [91, '91+'], [730, '91+']]) {
    assert.equal(commitmentAgeBucket(age, config, result.buckets), expectedBucket, `age ${age}`);
  }
});
