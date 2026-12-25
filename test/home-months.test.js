// Committed and Paid month by month for the Home page (H1): the same counting as the cards, each month over the
// chosen companies, and Committed also in group currency EUR. Made-up rates, orders and payments only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { publishMeasure, stageCommitted } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, carol: viewer, dan: viewer });
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');
await grant(db, 'carol', 'S001', 'S002');
await grant(db, 'dan', 'S001');

const gdatu = (day) => String(99_999_999 - Number(day));
const controls = (basis, company_code, currency, count, total) => ({ basis, company_code, currency, count, total });
const month = (basis, company_code, period, currency, lines, total) =>
  ({ company_code, period, basis, currency, lines, total });

// S003 orders in EUR on 10 January and S004, with books and orders in BHD, on 11 January.
async function publishCommitted() {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  await db.run(INSERT.into('jod.raw.TCURR').entries({
    load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: gdatu('20260101'),
    UKURS: '2.5', FFACT: 1, TFACT: 1,
  }));
  await buildCommitted(db, load_id, [
    controls('DOCUMENT', 'S003', 'EUR', 2, '20.00'), controls('LOCAL', 'S003', 'EUR', 2, '20.00'),
    controls('DOCUMENT', 'S004', 'BHD', 1, '2.750'), controls('LOCAL', 'S004', 'BHD', 1, '2.750'),
  ]);
  const staged = await stageCommitted(db, load_id, [
    month('DOCUMENT', 'S003', '2026-01', 'EUR', 2, '10'), month('LOCAL', 'S003', '2026-01', 'EUR', 2, '10'),
    month('DOCUMENT', 'S004', '2026-01', 'BHD', 1, '2.750'), month('LOCAL', 'S004', '2026-01', 'BHD', 1, '2.750'),
  ]);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'committed', staged.version);
  return { load_id, version: staged.version };
}

const committed = (user, more = '') => call(user, `committed/monthly(companies='all'${more})`);
const dates = (date_from, date_to) => `,date_from=${date_from},date_to=${date_to}`;
const row = (r) => [r.month, r.company_code, r.basis, r.currency, r.total, r.lines];
const sum = (r) => [r.month, r.basis, r.currency, r.total, r.lines];
// One sum for each basis and currency over the chosen companies (H3).
const over = (rows) => rows.map((r) => [r.basis, r.currency, r.total, r.lines]);
let load_id;
let version;

test('Committed by month in EUR has one figure for each company and month, and one for each month', async () => {
  ({ load_id, version } = await publishCommitted());
  const { body } = await committed('bob', ",currency_view='EUR'");
  assert.deepEqual(body.months.map(row), [
    ['2026-01', 'S003', 'EUR', 'EUR', '10.00', 2], ['2026-01', 'S004', 'EUR', 'EUR', '6.88', 1],
  ]);
  assert.deepEqual(body.eur.months.map((r) => [r.month, r.state, r.total, r.lines, r.lines_without_rate]),
    [['2026-01', 'ready', '16.88', 3, 0]]);
  assert.deepEqual(body.month_totals.map(sum), [['2026-01', 'EUR', 'EUR', '16.88', 3]]);
  assert.deepEqual([body.eur.total, body.eur.date_rule, body.version], ['16.88', 'order date', version]);
  const stale = await committed('bob', ",currency_view='EUR',expected_rate_type='M'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await committed('bob', `,currency_view='EUR',expected_version=${version - 1}`)).status, 409);
});

test('Committed by month is the card split by order month, with each month over the chosen companies', async () => {
  const own = (await committed('bob')).body;
  assert.equal(own.readiness, 'ready');
  // Two currencies are never added.
  assert.deepEqual(own.month_totals.map(sum), [
    ['2026-01', 'DOCUMENT', 'BHD', '2.750', 1], ['2026-01', 'DOCUMENT', 'EUR', '10.00', 2],
    ['2026-01', 'LOCAL', 'BHD', '2.750', 1], ['2026-01', 'LOCAL', 'EUR', '10.00', 2],
  ]);
  assert.deepEqual((await committed('alice')).body.month_totals.map(sum), [
    ['2026-01', 'DOCUMENT', 'EUR', '10.00', 2], ['2026-01', 'LOCAL', 'EUR', '10.00', 2],
  ], 'a reader sees their own companies only');

  const rows = { load_id, company_code: 'S004' };
  await db.run(UPDATE('jod.core.CommittedLines').set({ currency_document: 'EUR', currency_local: 'EUR' }).where(rows));
  const both = (await committed('bob')).body;
  assert.deepEqual(both.months.map(row), [
    ['2026-01', 'S003', 'DOCUMENT', 'EUR', '10.00', 2], ['2026-01', 'S003', 'LOCAL', 'EUR', '10.00', 2],
    ['2026-01', 'S004', 'DOCUMENT', 'EUR', '2.75', 1], ['2026-01', 'S004', 'LOCAL', 'EUR', '2.75', 1],
  ]);
  assert.deepEqual(both.month_totals.map(sum), [
    ['2026-01', 'DOCUMENT', 'EUR', '12.75', 3], ['2026-01', 'LOCAL', 'EUR', '12.75', 3],
  ]);

  await db.run(UPDATE('jod.core.CommittedLines').set({ document_date: '2026-02-11' }).where(rows));
  const two = (await committed('bob', dates('2026-01-05', '2026-02-20'))).body;
  assert.equal(two.readiness, 'partial', 'the range starts before the first published order date');
  assert.deepEqual(two.months.filter((r) => r.basis === 'LOCAL').map((r) => [r.month, r.company_code, r.date_from, r.date_to]), [
    ['2026-01', 'S003', '2026-01-05', '2026-01-31'], ['2026-02', 'S004', '2026-02-01', '2026-02-20'],
  ]);
  assert.deepEqual(two.month_totals.map((r) => `${r.month} ${r.total}`),
    ['2026-01 10.00', '2026-01 10.00', '2026-02 2.75', '2026-02 2.75']);
  const card = (await call('bob', "committed/summary(companies='all',date_from=2026-01-05,date_to=2026-02-20)")).body;
  const flat = (rows) => rows.map((r) => [r.company_code, r.basis, r.currency, r.total, r.lines]).sort();
  assert.deepEqual(flat(two.months), flat(card.totals), 'the months add up to the card');
  assert.deepEqual(over(card.currency_totals), [['DOCUMENT', 'EUR', '12.75', 3], ['LOCAL', 'EUR', '12.75', 3]]);
  const mine = (await call('alice', "committed/summary(companies='all')")).body;
  assert.deepEqual(over(mine.currency_totals), [['DOCUMENT', 'EUR', '10.00', 2], ['LOCAL', 'EUR', '10.00', 2]],
    'a company the reader does not hold is in no sum');
  const group = (await call('bob', "committed/summary(companies='all',currency_view='EUR')")).body;
  assert.deepEqual(group.currency_totals.map((r) => [r.basis, r.currency, r.state, r.total, r.lines, r.lines_without_rate]),
    [['EUR', 'EUR', 'ready', '16.88', 3, 0]]);
  const outside = (await committed('bob', dates('2027-01-01', '2027-01-31'))).body;
  assert.deepEqual([outside.readiness, outside.months, outside.month_totals], ['wrong-period', [], []]);
  assert.equal((await committed('bob', `,expected_version=${version - 1}`)).status, 409);
  assert.equal((await committed('bob', `,expected_version=${version}`)).status, 200);
});

const paidControls = [
  month('DOCUMENT', 'S001', '2026-01', 'BHD', 2, '110.000'), month('DOCUMENT', 'S001', '2026-02', 'BHD', 1, '-110.000'),
  month('DOCUMENT', 'S001', '2026-03', 'BHD', 1, '0'), month('DOCUMENT', 'S001', '2026-04', 'BHD', 1, '0'),
  month('LOCAL', 'S001', '2026-01', 'JPY', 2, '1100'), month('LOCAL', 'S001', '2026-02', 'JPY', 1, '-1100'),
  month('LOCAL', 'S001', '2026-03', 'JPY', 1, '0'), month('LOCAL', 'S001', '2026-04', 'JPY', 1, '0'),
  month('DOCUMENT', 'S002', '2026-01', 'JPY', 1, '1100'), month('LOCAL', 'S002', '2026-01', 'BHD', 1, '0.110'),
  month('DOCUMENT', 'S002', '2026-02', 'JPY', 1, '2200'), month('LOCAL', 'S002', '2026-02', 'BHD', 1, '0.220'),
];
const classed = (basis, company_code, period, currency, entry_class, total) =>
  ({ company_code, period, basis, currency, entry_class, lines: 1, total });
const paidClasses = [
  classed('DOCUMENT', 'S001', '2026-01', 'BHD', 'VENDOR_PAYMENT', '110.000'),
  classed('DOCUMENT', 'S001', '2026-01', 'BHD', 'NON_CASH_21', '11.000'),
  classed('DOCUMENT', 'S001', '2026-02', 'BHD', 'VENDOR_PAYMENT', '-110.000'),
  classed('DOCUMENT', 'S001', '2026-03', 'BHD', 'DOWN_PAYMENT', '44.000'),
  classed('DOCUMENT', 'S001', '2026-04', 'BHD', 'UNCLASSIFIED', '200.000'),
  classed('LOCAL', 'S001', '2026-01', 'JPY', 'VENDOR_PAYMENT', '1100'),
  classed('LOCAL', 'S001', '2026-01', 'JPY', 'NON_CASH_21', '110'),
  classed('LOCAL', 'S001', '2026-02', 'JPY', 'VENDOR_PAYMENT', '-1100'),
  classed('LOCAL', 'S001', '2026-03', 'JPY', 'DOWN_PAYMENT', '440'),
  classed('LOCAL', 'S001', '2026-04', 'JPY', 'UNCLASSIFIED', '2000'),
  classed('DOCUMENT', 'S002', '2026-01', 'JPY', 'VENDOR_PAYMENT', '1100'),
  classed('LOCAL', 'S002', '2026-01', 'BHD', 'VENDOR_PAYMENT', '0.110'),
  classed('DOCUMENT', 'S002', '2026-02', 'JPY', 'VENDOR_PAYMENT', '2200'),
  classed('LOCAL', 'S002', '2026-02', 'BHD', 'VENDOR_PAYMENT', '0.220'),
];

const paid = (user, more = '') => call(user, `paid/monthly(companies='all'${more})`);

test('Paid by month counts what the card counts, month by month', async () => {
  const load_id = await loadSynthetic(db, 'paid');
  await buildPaid(db, load_id);
  const staged = await stagePaid(db, load_id, paidControls, paidClasses);
  assert.equal(staged.status, 'checked');
  await publishPaid(db, staged.version);

  const { body } = await paid('dan');
  assert.equal(body.readiness, 'ready');
  // March holds a down payment only: no Paid figure. April holds an unclassified entry only: an observed zero.
  assert.deepEqual(body.months.map(row), [
    ['2026-01', 'S001', 'DOCUMENT', 'BHD', '110.000', 1], ['2026-01', 'S001', 'LOCAL', 'JPY', '1100', 1],
    ['2026-02', 'S001', 'DOCUMENT', 'BHD', '-110.000', 1], ['2026-02', 'S001', 'LOCAL', 'JPY', '-1100', 1],
    ['2026-04', 'S001', 'DOCUMENT', 'BHD', '0.000', 0], ['2026-04', 'S001', 'LOCAL', 'JPY', '0', 0],
  ]);
  assert.deepEqual([body.months[2].date_from, body.months[2].date_to], ['2026-02-01', '2026-02-28']);

  // Two companies paying in one currency in one month add up in that month's total.
  await db.run(UPDATE('jod.core.PaidLines').set({ currency: 'BHD' })
    .where({ load_id, company_code: 'S002', basis: 'DOCUMENT' }));
  const all = (await paid('carol', dates('2026-01-15', '2026-02-10'))).body;
  assert.deepEqual(all.month_totals.map(sum), [
    ['2026-01', 'DOCUMENT', 'BHD', '1210.000', 2], ['2026-01', 'LOCAL', 'BHD', '0.110', 1],
    ['2026-01', 'LOCAL', 'JPY', '1100', 1],
    ['2026-02', 'DOCUMENT', 'BHD', '2090.000', 2], ['2026-02', 'LOCAL', 'BHD', '0.220', 1],
    ['2026-02', 'LOCAL', 'JPY', '-1100', 1],
  ]);
  assert.deepEqual([all.months[0].date_from, all.months[0].date_to], ['2026-01-01', '2026-01-31'], 'a month counts in full');
  const card = (await call('carol', "paid/summary(companies='all',date_from=2026-01-15,date_to=2026-02-10)")).body;
  assert.deepEqual(card.totals.map((r) => [r.company_code, r.basis, r.currency, r.total]).sort(), [
    ['S001', 'DOCUMENT', 'BHD', '0.000'], ['S001', 'LOCAL', 'JPY', '0'],
    ['S002', 'DOCUMENT', 'BHD', '3300.000'], ['S002', 'LOCAL', 'BHD', '0.330'],
  ], 'the card still adds up to its months');
  assert.deepEqual(over(card.currency_totals),
    [['DOCUMENT', 'BHD', '3300.000', 4], ['LOCAL', 'BHD', '0.330', 2], ['LOCAL', 'JPY', '0', 2]]);

  assert.equal((await paid('carol', dates('2025-12-01', '2026-02-10'))).body.readiness, 'partial',
    'the range starts before the first published month');
  assert.equal((await paid('carol', dates('2027-01-01', '2027-01-31'))).body.readiness, 'wrong-period');
  assert.equal((await paid('carol', `,expected_version=${staged.version + 1}`)).status, 409);
  const audit = await db.run(SELECT.from('jod.audit.Events').where({ subject: 'PaidService.monthly' }));
  assert.ok(audit.length, 'the read is recorded');
});
