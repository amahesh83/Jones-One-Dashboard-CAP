import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ageOfLine, calculateCommitmentAgeing, commitmentAgeBucket, openOfLine, outsideWindow } from '../srv/measures/commitmentAgeing.ts';
import { calculateOpenCommitment } from '../srv/measures/openCommitment.ts';
import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';

const folder = new URL('../parity/commitment-ageing/', import.meta.url);
const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const config = JSON.parse(readFileSync(new URL('../config/commitment-ageing.json', import.meta.url), 'utf8'));

function options(overrides = {}) {
  return {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) =>
      ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: { ...scenario.settings, categories: [...scenario.settings.categories],
      included_states: [...scenario.settings.included_states] },
    companies: [...scenario.companies], business_date: expected.business_date,
    time_zone: expected.time_zone, ageing: { ...config }, ...overrides,
  };
}

test('commitment ageing matches reference groups and full included/outside counts', () => {
  const result = calculateCommitmentAgeing(scenario.rows, options());
  assert.deepEqual(result.groups, expected.groups);
  assert.deepEqual([result.business_date, result.time_zone, result.buckets,
    result.included_lines, result.lines_outside_window], [expected.business_date, expected.time_zone,
    expected.buckets, 7, 0]);
  assert.deepEqual(result.lines.filter(({ document_key }) =>
    ['5000000008', '5000000012'].includes(document_key)), expected.line_samples);
  assert.equal(result.lines.length, 7);
  assert.equal(result.lines_truncated, false);
});

test('one line worked out on its own gives the amounts, age and band it has in the whole calculation', () => {
  const result = calculateCommitmentAgeing(scenario.rows, options());
  const places = (currency) => scenario.currency_decimals[currency];
  const own = scenario.rows.flatMap((row) => {
    const amounts = openOfLine(row, scenario.settings);
    const age = ageOfLine(row.document_date, expected.business_date);
    if (!amounts || (amounts.document.coefficient === 0n && amounts.local.coefficient === 0n) || outsideWindow(age, config)) return [];
    return [{ document_key: row.document_key, line_key: row.line_key, age_days: age,
      bucket: commitmentAgeBucket(age, config, expected.buckets),
      open_document: toFixedDecimal(amounts.document, places(row.currency_document)),
      open_local: toFixedDecimal(amounts.local, places(row.currency_local)) }];
  });
  const key = (line) => `${line.document_key}/${line.line_key}`;
  assert.deepEqual(own.sort((a, b) => key(a).localeCompare(key(b))), result.lines
    .filter((line) => scenario.companies.includes(line.company_code))
    .map(({ document_key, line_key, age_days, bucket, open_document, open_local }) =>
      ({ document_key, line_key, age_days, bucket, open_document, open_local }))
    .sort((a, b) => key(a).localeCompare(key(b))));
});

test('one line: left out by its state, category or invoice flags; a return turns the sign; nothing below zero', () => {
  const rules = { categories: ['PO'], included_states: ['ACTIVE'] };
  const row = { document_category: 'PO', item_state: 'ACTIVE', return_item: 'N', delivery_completed: 'N', final_invoice: 'N',
    invoice_expected: 'Y', net_document: '100.00', net_local: '200.00', received_document: '40.00', received_local: '80.00',
    invoiced_document: '10.00', invoiced_local: '220.00' };
  const shown = (changes) => {
    const amounts = openOfLine({ ...row, ...changes }, rules);
    return amounts && [toFixedDecimal(amounts.document, 2), toFixedDecimal(amounts.local, 2)];
  };
  assert.deepEqual(shown({}), ['90.00', '0.00']);
  assert.deepEqual(shown({ delivery_completed: 'Y' }), ['30.00', '0.00']);
  assert.deepEqual(shown({ return_item: 'Y' }), ['-90.00', '0.00']);
  for (const changes of [{ item_state: 'DELETED' }, { item_state: 'BLOCKED' }, { document_category: 'CONTRACT' },
    { final_invoice: 'Y' }, { invoice_expected: 'N' }]) {
    assert.equal(shown(changes), null, JSON.stringify(changes));
  }
  assert.equal(ageOfLine('2026-01-31', '2026-03-01'), 29);
  assert.deepEqual([outsideWindow(-1, config), outsideWindow(0, config), outsideWindow(730, config), outsideWindow(731, config)],
    [true, false, false, true]);
});

test('all four bucket boundaries use whole calendar days', () => {
  const names = expected.buckets;
  for (const [age, bucket] of [[0, '0-30'], [30, '0-30'], [31, '31-60'], [60, '31-60'],
    [61, '61-90'], [90, '61-90'], [91, '91+']]) {
    assert.equal(commitmentAgeBucket(age, config, names), bucket);
  }
});

test('730-day look-back counts old and future open rows; does not silently drop them', () => {
  const old = calculateCommitmentAgeing(scenario.rows, options({ business_date: '2028-02-15' }));
  assert.deepEqual([old.included_lines, old.lines_outside_window, old.groups.length, old.lines.length], [0, 7, 0, 0]);
  const future = calculateCommitmentAgeing(scenario.rows, options({ business_date: '2026-01-09' }));
  assert.equal(future.lines_outside_window, 7);
});

test('the 730-day edge is included, while day 731 is counted outside the window', () => {
  const dateAtAge = (age) => new Date(Date.parse(`${expected.business_date}T00:00:00.000Z`) -
    age * 86_400_000).toISOString().slice(0, 10);
  const rows = scenario.rows.map((row) => row.document_key === '5000000001'
    ? { ...row, document_date: dateAtAge(730) }
    : row.document_key === '5000000002' ? { ...row, document_date: dateAtAge(731) } : row);
  const result = calculateCommitmentAgeing(rows, options());
  assert.equal(result.lines_outside_window, 1);
  assert.equal(result.included_lines, 6);
  assert.ok(result.lines.some(({ document_key }) => document_key === '5000000001'));
  assert.ok(!result.lines.some(({ document_key }) => document_key === '5000000002'));
});

test('a line list longer than the former 5,000-row cap is returned in full without trimming aggregates or included counts', () => {
  const rows = [...scenario.rows];
  const first = scenario.rows.find(({ document_key }) => document_key === '5000000001');
  for (let i = 0; i < 5_001; i += 1) rows.push({ ...first, document_key: String(6000000000 + i) });
  const controls = options().controls.map((control) => control.basis === 'DOCUMENT' &&
    control.company_code === 'S001' && control.currency === 'BHD'
    ? { ...control, count: control.count + 5_001, total: '502375.250' }
    : control.basis === 'LOCAL' && control.company_code === 'S001' && control.currency === 'JPY'
      ? { ...control, count: control.count + 5_001, total: '50179000' } : control);
  const progress_controls = options().progress_controls.map((control) => control.company_code === 'S001' &&
    control.currency === (control.basis === 'DOCUMENT' ? 'BHD' : 'JPY')
    ? { ...control, received: control.basis === 'DOCUMENT' ? '401480.000' : '40150000',
      invoiced: control.basis === 'DOCUMENT' ? '150204.000' : '15020900' } : control);
  const uncapped = calculateCommitmentAgeing(rows, options({ controls, progress_controls }));
  assert.equal(uncapped.included_lines, 5_008);
  assert.equal(uncapped.lines.length, 5_008);
  assert.equal(uncapped.lines_truncated, false);
  assert.equal(uncapped.groups.find(({ basis, bucket }) => basis === 'DOCUMENT' && bucket === '31-60').lines, 5_003);
  assert.equal(uncapped.groups.find(({ basis, bucket }) => basis === 'DOCUMENT' && bucket === '31-60').open_commitment,
    '350795.250');
});

test('a line open only on the local basis ages in LOCAL and adds up to open commitment (issue #58)', () => {
  const rows = [{
    company_code: 'BH02', document_key: '5000000100', line_key: '00010',
    document_date: '2026-01-20', document_category: 'PO', item_state: 'ACTIVE', return_item: 'N',
    net_document: '100.00', currency_document: 'EUR', net_local: '50.000', currency_local: 'BHD',
    consumed_document: '', consumed_local: '',
    delivery_completed: 'N', final_invoice: 'N', invoice_expected: 'Y',
    received_document: '0.00', received_local: '0.000',
    // Document over-invoiced so its open value floors to zero; local still open by 30.000 BHD.
    invoiced_document: '120.00', invoiced_local: '20.000',
  }];
  const ledger = {
    currency_decimals: { EUR: 2, BHD: 3 }, company_currencies: { BH02: 'BHD' },
    controls: [
      { basis: 'DOCUMENT', company_code: 'BH02', currency: 'EUR', count: 1, total: '100.00' },
      { basis: 'LOCAL', company_code: 'BH02', currency: 'BHD', count: 1, total: '50.000' },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: 'BH02', currency: 'EUR', received: '0.00', invoiced: '120.00' },
      { basis: 'LOCAL', company_code: 'BH02', currency: 'BHD', received: '0.000', invoiced: '20.000' },
    ],
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] },
    companies: ['BH02'],
  };
  const ageing = { ...config };
  const result = calculateCommitmentAgeing(rows,
    { ...ledger, business_date: '2026-02-15', time_zone: 'Europe/London', ageing });
  assert.deepEqual([result.included_lines, result.lines_outside_window], [1, 0]);
  const localGroup = result.groups.find(({ basis }) => basis === 'LOCAL');
  assert.deepEqual([localGroup.bucket, localGroup.open_commitment, localGroup.lines], ['0-30', '30.000', 1]);
  const documentGroup = result.groups.find(({ basis }) => basis === 'DOCUMENT');
  assert.deepEqual([documentGroup.open_commitment, documentGroup.lines], ['0.00', 1]);
  assert.equal(result.lines[0].open_document, '0.00');
  assert.equal(result.lines[0].open_local, '30.000');
  // The build's final check sums buckets per company/basis/currency and compares with the source
  // open commitment groups; they must agree for LOCAL even when DOCUMENT is zero.
  const sumByGroup = (groups, amount) => {
    const totals = new Map();
    for (const group of groups) {
      const key = `${group.company_code}/${group.basis}/${group.currency}`;
      totals.set(key, addDecimal(totals.get(key) ?? parseDecimal('0'), parseDecimal(group[amount])));
    }
    return totals;
  };
  const open = calculateOpenCommitment(rows, ledger);
  const ours = sumByGroup(result.groups, 'open_commitment');
  const theirs = sumByGroup(open, 'total');
  assert.deepEqual([...ours.keys()].sort(), [...theirs.keys()].sort());
  assert.deepEqual([...ours.keys()].filter((key) =>
    compareDecimal(ours.get(key), theirs.get(key)) !== 0), []);
  // A line closed on both bases stays out of the buckets and the drill-through list.
  const zeroBothRows = [...rows, {
    ...rows[0], document_key: '5000000101',
    net_document: '10.00', invoiced_document: '12.00', net_local: '5.000', invoiced_local: '6.000',
  }];
  const zeroBothLedger = {
    ...ledger,
    controls: [
      { basis: 'DOCUMENT', company_code: 'BH02', currency: 'EUR', count: 2, total: '110.00' },
      { basis: 'LOCAL', company_code: 'BH02', currency: 'BHD', count: 2, total: '55.000' },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: 'BH02', currency: 'EUR', received: '0.00', invoiced: '132.00' },
      { basis: 'LOCAL', company_code: 'BH02', currency: 'BHD', received: '0.000', invoiced: '26.000' },
    ],
  };
  const zeroBoth = calculateCommitmentAgeing(zeroBothRows,
    { ...zeroBothLedger, business_date: '2026-02-15', time_zone: 'Europe/London', ageing });
  assert.deepEqual([zeroBoth.included_lines, zeroBoth.lines.length], [1, 1]);
  assert.ok(!zeroBoth.lines.some(({ document_key }) => document_key === '5000000101'));
  assert.deepEqual(zeroBoth.groups.map(({ basis, lines }) => [basis, lines]), [['DOCUMENT', 1], ['LOCAL', 1]]);
  assert.deepEqual(zeroBoth.groups.map(({ basis, open_commitment }) => [basis, open_commitment]),
    [['DOCUMENT', '0.00'], ['LOCAL', '30.000']]);
  // Outside the look-back window the local-only line is still an open line: counted, never dropped silently.
  const old = calculateCommitmentAgeing(rows,
    { ...ledger, business_date: '2028-02-15', time_zone: 'Europe/London', ageing });
  assert.deepEqual([old.included_lines, old.lines_outside_window, old.groups.length], [0, 1, 0]);
});

test('configuration requires the workspace business date, valid time zone, and fixed ageing policy', () => {
  assert.throws(() => calculateCommitmentAgeing(scenario.rows, options({ time_zone: 'Not/AZone' })), /time zone/);
  assert.throws(() => calculateCommitmentAgeing(scenario.rows, options({ business_date: '2026-02-30' })), /business date/);
  assert.throws(() => calculateCommitmentAgeing(scenario.rows, options({ business_date: undefined })), /business date/);
  assert.throws(() => calculateCommitmentAgeing(scenario.rows, options({ ageing: { ...config, max_lookback_days: 365 } })), /settings/);
  assert.throws(() => calculateCommitmentAgeing(scenario.rows,
    options({ date_from: '2026-02-01', date_to: '2026-02-15' })), /date ranges are not supported/);
});
