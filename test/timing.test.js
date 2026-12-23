import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildTiming, buildTimingFromLoad } from '../srv/core-timing.ts';
import { coverageHints, publishTiming, stageTiming } from '../srv/timing-publish.ts';
import { calculateInvoiceTiming, invoiceLag, isOverdue, parseTimingSettings } from '../srv/measures/timing.ts';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const input = json('../parity/timing/input/pairs.json');
const expected = json('../parity/timing/expected.json');
const settingsText = readFileSync(new URL('../config/timing-settings.json', import.meta.url), 'utf8');

async function companyControls(db, load_id, counts = {}) {
  const companies = await db.run(cds.ql.SELECT.from('jod.raw.T001').where({ load_id, source: 'synthetic', MANDT: '300' }));
  return companies.map(({ BUKRS }) => ({ company_code: BUKRS,
    source_invoice_count: counts[BUKRS]?.source_invoice_count ?? 0, ambiguous_invoices: counts[BUKRS]?.ambiguous_invoices ?? 0 }));
}

test('B9 invoice lag matches the reference example, including unknown dates and a negative exception', () => {
  assert.deepEqual(calculateInvoiceTiming(input.pairs, input.ambiguous_invoices), expected);
});

test('invoice lag uses calendar days across leap day and year boundaries', () => {
  assert.deepEqual(invoiceLag('2024-02-28', '2024-03-01'), { days: 2, exception: false });
  assert.deepEqual(invoiceLag('2025-12-31', '2026-01-01'), { days: 1, exception: false });
  assert.deepEqual(invoiceLag('2024-03-01', '2024-02-28'), { days: -2, exception: true });
  assert.deepEqual(invoiceLag('00000000', '2026-01-12'), { days: null, exception: false });
  assert.equal(isOverdue('00000000', '2026-01-12', 3), null);
});

test('unknown dates are counted but never treated as zero or included in the median', () => {
  assert.deepEqual(calculateInvoiceTiming([[null, '2026-01-12'], ['2026-01-10', null]], 0), {
    metric_revision: 'invoice-timing-v1',
    definition: 'Days from an unambiguous goods-receipt posting date to invoice posting date; negative lags are kept as exceptions, while ambiguous multi-receipt invoices are unscored and counted.',
    status: 'no_data', measured: 0, unknown: 2, ambiguous_invoices: 0, median_days: null,
    exception_count: 0, earliest_exception_days: null, latest_exception_days: null,
  });
});

test('even medians retain half days and negative exceptions keep their sign and extremes', () => {
  const half = calculateInvoiceTiming([['2026-01-01', '2026-01-02'], ['2026-01-01', '2026-01-05']], 0);
  assert.equal(half.median_days, '2.5');
  const negative = calculateInvoiceTiming([
    ['2026-01-10', '2026-01-05'], ['2026-01-10', '2026-01-08'], ['2026-01-10', '2026-01-11'],
  ], 0);
  assert.deepEqual([negative.exception_count, negative.earliest_exception_days, negative.latest_exception_days], [2, -5, -2]);
});

test('empty input is no data, not a zero-day result', () => {
  const result = calculateInvoiceTiming([], 0);
  assert.equal(result.status, 'no_data');
  assert.equal(result.measured, 0);
  assert.equal(result.ambiguous_invoices, 0);
  assert.equal(result.median_days, null);
});

test('ambiguous multi-GR invoices stay out of lag statistics and are counted separately', () => {
  const result = calculateInvoiceTiming([
    ['2026-01-01', '2026-01-04'], ['2026-01-01', '2026-01-06'],
  ], 3);
  assert.deepEqual([result.measured, result.ambiguous_invoices, result.median_days], [2, 3, '4']);
  const onlyAmbiguous = calculateInvoiceTiming([], 2);
  assert.deepEqual([onlyAmbiguous.status, onlyAmbiguous.measured, onlyAmbiguous.ambiguous_invoices, onlyAmbiguous.median_days],
    ['no_data', 0, 2, null]);
});

test('00000000 is an empty date and does not become a zero-day lag', () => {
  const result = calculateInvoiceTiming([['00000000', '2026-01-12'], ['2026-01-10', '00000000']], 0);
  assert.deepEqual([result.measured, result.unknown, result.median_days], [0, 2, null]);
});

test('date strings and pair shapes are validated as real ISO calendar dates', () => {
  for (const bad of ['2026-2-01', '2026-02-30', '2025-02-29', '0000-01-01', '2026-01-01T00:00:00Z', '']) {
    assert.throws(() => invoiceLag('2026-01-01', bad), /date/i, bad);
  }
  for (const badPairs of [null, {}, [['2026-01-01']], [['2026-01-01', '2026-01-02', 'extra']], [['bad', null]]]) {
    assert.throws(() => calculateInvoiceTiming(badPairs, 0), /pair|date/i);
  }
});

test('invoice timing takes the size of the real FY2025 population (373,185 invoices, 53,705 of them ambiguous)', () => {
  const pairs = Array.from({ length: 373_185 - 53_705 }, () => ['2026-01-01', '2026-01-04']);
  const result = calculateInvoiceTiming(pairs, 53_705);
  assert.deepEqual([result.status, result.measured, result.ambiguous_invoices, result.median_days], ['available', 319_480, 53_705, '3']);
});

test('invoice timing accepts counts above the former 1,000,000-row limit', () => {
  const ambiguous = calculateInvoiceTiming([], 1_000_001);
  assert.deepEqual([ambiguous.status, ambiguous.ambiguous_invoices, ambiguous.measured], ['no_data', 1_000_001, 0]);
  const mixed = calculateInvoiceTiming([['2026-01-01', '2026-01-01']], 1_000_000);
  assert.deepEqual([mixed.status, mixed.ambiguous_invoices, mixed.measured], ['available', 1_000_000, 1]);
  assert.throws(() => calculateInvoiceTiming([], -1), /ambiguous invoice count/i);
  assert.throws(() => calculateInvoiceTiming([], 1.5), /ambiguous invoice count/i);
});

test('overdue uses a strict whole-day tolerance from the shipped timing settings', () => {
  const settings = parseTimingSettings(settingsText);
  assert.equal(settings.metric_revision, 'timing-v1');
  assert.equal(settings.overdue_tolerance_days, 3);
  assert.equal(isOverdue('2026-01-27', '2026-01-30', settings.overdue_tolerance_days), false);
  assert.equal(isOverdue('2026-01-26', '2026-01-30', settings.overdue_tolerance_days), true);
  assert.equal(isOverdue('2026-02-01', '2026-01-30', settings.overdue_tolerance_days), false);
});

test('timing settings and overdue dates refuse invalid values rather than guessing', () => {
  for (const raw of [
    '', '{}', '{"metric_revision":"timing-v2","overdue_tolerance_days":3}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":-1}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":31}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":3.5}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":true}',
    '{"metric_revision":"timing-v1","overdue_tolerance_days":3,"extra":1}',
  ]) assert.throws(() => parseTimingSettings(raw), /settings/i);
  assert.throws(() => isOverdue('2026-02-30', '2026-03-01', 3), /date/i);
  for (const tolerance of [-1, 31, 1.5, true]) assert.throws(() => isOverdue('2026-01-01', '2026-01-10', tolerance), /tolerance/i);
});

test('synthetic Timing publication preserves parity, company coverage and unscored ambiguity', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const pairs = input.pairs.map(([received_date, invoice_date], index) => ({ company_code: 'S001', pair_key: `I${index + 1}`, received_date, invoice_date }));
  const controls = await companyControls(db, load_id, {
    S001: { source_invoice_count: 7, ambiguous_invoices: input.ambiguous_invoices },
    S002: { source_invoice_count: 2, ambiguous_invoices: 2 },
  });
  const built = await buildTiming(db, load_id, pairs, controls);
  assert.deepEqual(built.groups[0], { load_id, company_code: 'S001', ...expected });
  assert.deepEqual([built.coverage[0].source_invoice_count, built.coverage[0].pair_rows, built.coverage[0].ambiguous_invoices], [7, 5, 2]);
  assert.deepEqual([built.groups[1].status, built.groups[1].measured, built.groups[1].unknown,
    built.groups[1].ambiguous_invoices, built.groups[1].median_days], ['no_data', 0, 0, 2, null]);

  const staged = await stageTiming(db, load_id, built);
  assert.equal(staged.status, 'checked');
  await publishTiming(db, staged.version);
  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.TimingCoverage').orderBy('company_code'));
  const groups = await db.run(cds.ql.SELECT.from('jod.mart.TimingGroups').orderBy('company_code'));
  assert.deepEqual(coverage.filter((row) => ['S001', 'S002'].includes(row.company_code))
    .map((row) => [row.company_code, Number(row.source_invoice_count), Number(row.ambiguous_invoices)]), [['S001', 7, 2], ['S002', 2, 2]]);
  assert.deepEqual(groups.filter((row) => ['S001', 'S002'].includes(row.company_code))
    .map((row) => [row.company_code, row.status, Number(row.measured), Number(row.ambiguous_invoices), row.median_days === null ? null : String(row.median_days)]), [
      ['S001', 'available', 3, 2, '0.0'], ['S002', 'no_data', 0, 2, null],
    ]);
});

test('Timing refuses mismatched source coverage and duplicate pair keys before writing CORE rows', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const pairs = [{ company_code: 'S001', pair_key: 'same', received_date: '2026-01-10', invoice_date: '2026-01-15' }];
  await assert.rejects(buildTiming(db, load_id, pairs, await companyControls(db, load_id, {
    S001: { source_invoice_count: 3, ambiguous_invoices: 1 },
  })), /coverage does not reconcile/);
  await assert.rejects(buildTiming(db, load_id, [], [
    { company_code: 'S001', source_invoice_count: 0, ambiguous_invoices: 0 },
  ]), /every company in the load/);
  await assert.rejects(buildTiming(db, load_id, [...pairs, ...pairs], await companyControls(db, load_id, {
    S001: { source_invoice_count: 3, ambiguous_invoices: 1 },
  })), /pair key is duplicated/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.TimingCoverage').where({ load_id }))).length, 0);
});

test('Timing publication preserves 00000000 as an unknown source date', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const expected = await buildTiming(db, load_id,
    [{ company_code: 'S001', pair_key: 'I1', received_date: '00000000', invoice_date: '2026-01-15' }],
    await companyControls(db, load_id, { S001: { source_invoice_count: 1, ambiguous_invoices: 0 } }));
  const row = expected.groups.find(({ company_code }) => company_code === 'S001');
  assert.deepEqual([row.status, row.measured, row.unknown, row.median_days], ['no_data', 0, 1, null]);
  const staged = await stageTiming(db, load_id, expected);
  assert.equal(staged.status, 'checked');
});

test('Timing accepts declared source populations above the former row limit before storing rows', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const pairs = [
    { company_code: 'S001', pair_key: 'I1', received_date: '2026-01-01', invoice_date: '2026-01-01' },
    { company_code: 'S001', pair_key: 'I2', received_date: '2026-01-02', invoice_date: '2026-01-02' },
  ];
  const sourceTotal = 1_500_000;
  const ambiguous = sourceTotal - pairs.length;
  const built = await buildTiming(db, load_id, pairs, await companyControls(db, load_id, {
    S001: { source_invoice_count: sourceTotal, ambiguous_invoices: ambiguous },
  }));
  const coverage = built.coverage.find((row) => row.company_code === 'S001');
  assert.deepEqual([coverage.source_invoice_count, coverage.pair_rows, coverage.ambiguous_invoices], [sourceTotal, 2, ambiguous]);
  const group = built.groups.find((row) => row.company_code === 'S001');
  assert.deepEqual([group.measured, group.ambiguous_invoices], [2, ambiguous]);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.TimingCoverage').where({ load_id }))).length, built.coverage.length);
});

test('Timing staging detects a changed CORE summary before creating a checked version', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const built = await buildTiming(db, load_id,
    [{ company_code: 'S001', pair_key: 'I1', received_date: '2026-01-10', invoice_date: '2026-01-15' }],
    await companyControls(db, load_id, { S001: { source_invoice_count: 2, ambiguous_invoices: 1 } }));
  await db.run(cds.ql.UPDATE('jod.core.TimingGroups').set({ measured: 0 }).where({ load_id, company_code: 'S001' }));
  await assert.rejects(stageTiming(db, load_id, built), /CORE groups differ from the calculated results: S001: measured 0\/\d+ \(stored\/calculated\)/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'invoice-timing' }))).length, 0);
});

test('a failed Timing coverage check names the companies and the counts that differ, never more than eight', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const built = await buildTiming(db, load_id,
    [{ company_code: 'S001', pair_key: 'I1', received_date: '2026-01-10', invoice_date: '2026-01-15' }],
    await companyControls(db, load_id, { S001: { source_invoice_count: 2, ambiguous_invoices: 1 } }));
  await db.run(cds.ql.UPDATE('jod.core.TimingCoverage').set({ pair_rows: 5 }).where({ load_id, company_code: 'S001' }));
  await assert.rejects(stageTiming(db, load_id, built), /coverage differs from the calculated results: S001 pair_rows 5\/1 \(stored\/calculated\)/);

  const row = (company_code, pair_rows) => ({ company_code, source_invoice_count: 9, pair_rows, ambiguous_invoices: 0 });
  assert.equal(coverageHints([row('A', 1), row('B', 2)], [row('A', 1), row('C', 2)]), 'B only stored; C only calculated (stored/calculated)');
  assert.equal(coverageHints([row('A', 1)], [row('A', 1)]), 'no company differs by value (1 stored, 1 calculated rows; columns stored company_code,source_invoice_count,pair_rows,ambiguous_invoices / calculated company_code,source_invoice_count,pair_rows,ambiguous_invoices; rows equal after ordering)');
  const many = 'ABCDEFGHIJ'.split('');
  assert.match(coverageHints(many.map((c) => row(c, 1)), many.map((c) => row(c, 2))), /^A pair_rows 1\/2; .*H pair_rows 1\/2; and 2 more \(stored\/calculated\)$/);
});

test('Timing staging accepts the stored rows whatever column order the database returns them in', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const built = await buildTiming(db, load_id,
    [{ company_code: 'S001', pair_key: 'I1', received_date: '2026-01-10', invoice_date: '2026-01-15' }],
    await companyControls(db, load_id, { S001: { source_invoice_count: 2, ambiguous_invoices: 1 } }));
  // The same rows with the columns in reverse order, and the calculated rows in the opposite company order.
  const reversed = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row).reverse()));
  const original = db.run.bind(db);
  db.run = async (query, ...rest) => {
    const rows = await original(query, ...rest);
    return Array.isArray(rows) ? reversed(rows) : rows;
  };
  const staged = await stageTiming(db, load_id,
    { coverage: [...built.coverage].reverse(), groups: [...built.groups].reverse(), pairs: [...built.pairs].reverse() });
  assert.equal(staged.status, 'checked');
});

// A load whose purchase order history is written here: one company with two currencies, a second company, a return item,
// a reversed invoice, an invoice with no receipt, one with two receipts, and dates on both sides of the year.
async function historyLoad(t) {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const [load] = await db.run(cds.ql.SELECT.from('jod.raw.Loads').where({ load_id }));
  const base = { load_id, source: load.source, MANDT: load.client };
  for (const table of ['EKKO', 'EKPO', 'EKBE']) await db.run(cds.ql.DELETE.from(`jod.raw.${table}`).where({ load_id }));
  const orders = [['4500000001', 'S001', 'EUR'], ['4500000002', 'S001', 'USD'], ['4500000003', 'S001', 'EUR'],
    ['4500000004', 'S001', 'EUR'], ['4500000005', 'S001', 'EUR'], ['4500000006', 'S002', 'GBP']];
  await db.run(cds.ql.INSERT.into('jod.raw.EKKO').entries(orders.map(([EBELN, BUKRS, WAERS]) => ({ ...base, EBELN, BUKRS, WAERS }))));
  await db.run(cds.ql.INSERT.into('jod.raw.EKPO').entries(orders.map(([EBELN]) =>
    ({ ...base, EBELN, EBELP: '00010', RETPO: EBELN === '4500000003' ? 'X' : '' }))));
  let line = 0;
  const event = (EBELN, VGABE, SHKZG, BUDAT) => ({ ...base, EBELN, EBELP: '00010', ZEKKN: '00', VGABE, GJAHR: BUDAT.slice(0, 4),
    BELNR: String(5_000_000_000 + (line += 1)), BUZEI: '000001', SHKZG, BUDAT });
  await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
    event('4500000001', '1', 'S', '20260110'), event('4500000001', '2', 'S', '20260115'), event('4500000001', '2', 'H', '20260120'),
    event('4500000002', '1', 'S', '20260220'), event('4500000002', '2', 'S', '20260215'),
    event('4500000003', '1', 'H', '20260301'), event('4500000003', '2', 'H', '20260305'),
    event('4500000004', '2', 'S', '20260401'),
    event('4500000005', '1', 'S', '20260501'), event('4500000005', '1', 'S', '20260502'), event('4500000005', '2', 'S', '20260510'),
    event('4500000006', '1', 'S', '20251228'), event('4500000006', '2', 'S', '20260102'), event('4500000006', '2', 'S', '20270102'),
  ]));
  const source = [{ company_code: 'S001', invoices: 4, ambiguous: 1 }, { company_code: 'S002', invoices: 1, ambiguous: 0 }];
  return { db, load_id, built: await buildTimingFromLoad(db, load_id, '2026', source) };
}

const pairRows = (db, load_id) => db.run(cds.ql.SELECT.from('jod.core.TimingPairs').where({ load_id })
  .orderBy('company_code', 'document_key'));

test('Timing stores one row per invoice and receipt pair, and the rows add up to the published figures', async (t) => {
  const { db, load_id, built } = await historyLoad(t);
  const rows = await pairRows(db, load_id);
  assert.deepEqual(rows.map((row) => [row.company_code, row.document_key, row.received_date, row.invoice_date, row.days]), [
    ['S001', '4500000001', '2026-01-10', '2026-01-15', 5],
    ['S001', '4500000002', '2026-02-20', '2026-02-15', -5],
    ['S001', '4500000004', null, '2026-04-01', null],
    ['S002', '4500000006', '2025-12-28', '2026-01-02', 5],
  ]);
  assert.deepEqual(rows.map((row) => [row.line_key, row.account_key, row.fiscal_year, row.document_item]),
    rows.map(() => ['00010', '00', '2026', '000001']));
  assert.ok(rows.every((row) => /^5\d{9}$/.test(row.document_number)));
  const staged = await stageTiming(db, load_id, built);
  assert.equal(staged.status, 'checked');
  await publishTiming(db, staged.version);
  const groups = await db.run(cds.ql.SELECT.from('jod.mart.TimingGroups').orderBy('company_code'));
  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.TimingCoverage').orderBy('company_code'));
  for (const group of groups.filter((row) => ['S001', 'S002'].includes(row.company_code))) {
    const own = rows.filter((row) => row.company_code === group.company_code);
    const again = calculateInvoiceTiming(own.map((row) => [row.received_date, row.invoice_date]), Number(group.ambiguous_invoices));
    assert.deepEqual([again.measured, again.unknown, again.exception_count, Number(again.median_days)],
      [Number(group.measured), Number(group.unknown), Number(group.exception_count), Number(group.median_days)]);
    assert.equal(Number(coverage.find((row) => row.company_code === group.company_code).pair_rows), own.length);
  }

  // A version published without the rows (every one before this table) reads as it did.
  await db.run(cds.ql.DELETE.from('jod.core.TimingPairs').where({ load_id }));
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.mart.TimingGroups').orderBy('company_code')), groups);
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.mart.TimingCoverage').orderBy('company_code')), coverage);
});

test('Timing is not staged when a stored pair is missing or changed', async (t) => {
  for (const [spoil, message] of [
    [(db, where) => db.run(cds.ql.DELETE.from('jod.core.TimingPairs').where(where)), /3 stored rows, 4 calculated rows/],
    [(db, where) => db.run(cds.ql.UPDATE('jod.core.TimingPairs').set({ days: 6 }).where(where)), /pairs differ .* company S001/],
    [(db, where) => db.run(cds.ql.UPDATE('jod.core.TimingPairs').set({ received_date: '2026-01-09' }).where(where)), /pairs differ .* company S001/],
  ]) {
    const { db, load_id, built } = await historyLoad(t);
    await spoil(db, { load_id, document_key: '4500000001' });
    await assert.rejects(stageTiming(db, load_id, built), message);
  }
});
