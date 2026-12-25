// Allocation in group currency EUR (decisions 37 and 38): each PO line at the rate of its order date, split over its
// account lines as the line itself is. Made-up rates, orders and accounts only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildAllocationFromLoad } from '../srv/core-allocation.ts';
import { publishAllocation, stageAllocation } from '../srv/allocation-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');

// S003 keeps its books in EUR. S004 keeps them in BHD and orders in BHD, on 11 January. There is no M rate for BHD.
const RATE = { KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: String(99_999_999 - 20260111), UKURS: '2.5', FFACT: 1, TFACT: 1 };
// Two order lines are split 1 to 2 over two account lines; the returned one has a single account.
const ACCOUNTS = [
  ['4500000091', '00010', '01', '1'], ['4500000091', '00010', '02', '2'], ['4500000091', '00020', '01', '1'],
  ['4500000092', '00010', '01', '1'], ['4500000092', '00010', '02', '2'],
];
const committed = (company_code, currency, total) => ['DOCUMENT', 'LOCAL']
  .map((basis) => ({ company_code, basis, currency, lines: company_code === 'S003' ? 2 : 1, total }));
const CONTROLS = [...committed('S003', 'EUR', '10.00'), ...committed('S004', 'BHD', '2.750')];
const SOURCE_ACCOUNTS = [
  { company_code: 'S003', account_rows: 3, assigned_lines: 2 }, { company_code: 'S004', account_rows: 2, assigned_lines: 1 },
];

// The third-currency case: S004 orders in GBP at 2 BHD for one, and GBP has a P rate of its own.
const gbp = (KURST, UKURS) => ({ ...RATE, KURST, FCURR: 'GBP', UKURS });
async function publish({ rates = true, damage, third = false, closed = false } = {}) {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  await db.run(INSERT.into('jod.raw.EKKN').entries(ACCOUNTS.map(([EBELN, EBELP, ZEKKN, MENGE]) => ({
    load_id, source: 'synthetic', MANDT: '300', EBELN, EBELP, ZEKKN, MENGE, KOSTL: `CC${ZEKKN}`, SAKTO: '600000',
  }))));
  if (third) {
    await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'GBP', WKURS: '2' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
    await db.run(INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300', KURST: 'M',
      FCURR: 'GBP', TCURR: 'BHD', GDATU: String(99_999_999 - 20250101), FFACT: 1, TFACT: 1 }));
  }
  const added = third ? [gbp('EURX', '1.2'), gbp('P', '1.25')] : [RATE];
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(added.map((row) => ({ load_id, source: 'synthetic', MANDT: '300', ...row }))));
  }
  // Closed: the only order of S004 is deleted with nothing received, so nothing of it is left.
  if (closed) await db.run(UPDATE('jod.raw.EKPO').set({ LOEKZ: 'L' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  let controls = third ? CONTROLS.map((row) => (row.company_code !== 'S004' ? row
    : row.basis === 'DOCUMENT' ? { ...row, currency: 'GBP', total: '27.50' } : { ...row, total: '55.000' })) : CONTROLS;
  if (closed) controls = controls.map((row) => (row.company_code === 'S004' ? { ...row, total: '0.000' } : row));
  const built = await buildAllocationFromLoad(db, load_id, '2026', controls, SOURCE_ACCOUNTS);
  if (damage) await damage(load_id);
  const staged = await stageAllocation(db, load_id, built);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishAllocation(db, staged.version);
  return staged.version;
}

const summary = (user, more = '') => call(user, `allocation/summary(companies='all'${more})`);
const inEur = (user, more = '') => summary(user, `,currency_view='EUR'${more}`);
const lines = async (user) => (await call(user,
  'allocation/LinesEur?companies=all&$orderby=company_code,document_key,line_key,account_line')).body.value;
const groups = async (user) => (await call(user, 'allocation/GroupsEur?companies=all&$orderby=company_code,category')).body.value;
const cells = (rows) => rows.map((row) => [row.company_code, row.state, row.source_total ?? null,
  row.source_line_count, row.allocated_share_count, row.lines_without_rate]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'allocation', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

let version;

test('a version built from a load without rates shows no EUR figure, and company currency as before', async () => {
  const before = await publish({ rates: false });
  assert.deepEqual(await states(before), []);
  const answer = await inEur('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'allocation/LinesEur?companies=all')).status, 424);
  assert.equal((await summary('bob')).status, 200);
});

test('a line is converted once and split as the line itself is, so the shares add up to it', async () => {
  const plain = await publish({ rates: false });
  const before = (await summary('bob')).body.totals;
  version = await publish();
  assert.notEqual(version, plain);
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  assert.deepEqual((await summary('bob')).body.totals, before, 'company and document currency do not change');
  const rows = await lines('bob');
  assert.deepEqual(rows.map((row) => [row.company_code, row.line_key, row.account_line, Number(row.amount_eur),
    Number(row.original_amount), row.original_currency, row.rate === null ? null : Number(row.rate), row.rate_type_used]), [
    ['S003', '00010', '01', 5, 5, 'EUR', null, null],
    ['S003', '00010', '02', 10, 10, 'EUR', null, null],
    ['S003', '00020', '01', -5, -5, 'EUR', null, null],
    // 2.750 BHD at 2.5 is 6.88, and that is what is split: the shares converted on their own would give 6.87.
    ['S004', '00010', '01', 2.29, 0.917, 'BHD', 2.5, 'EURX'],
    ['S004', '00010', '02', 4.59, 1.833, 'BHD', 2.5, 'EURX'],
  ]);
  assert.deepEqual(rows.map((row) => [row.cost_center, row.eur_date, row.eur_date_source]).slice(3),
    [['CC01', '2026-01-11', 'order'], ['CC02', '2026-01-11', 'order']]);
  assert.deepEqual((await groups('bob')).map((row) => [row.company_code, row.category, Number(row.amount_eur),
    row.source_line_count, row.allocated_share_count, row.lines_without_rate, row.eur_status]), [
    ['S003', 'PO', 10, 2, 3, 0, 'ready'], ['S004', 'PO', 6.88, 1, 2, 0, 'ready'],
  ]);
});

test('the summary in EUR has one row for each company and one figure over them', async () => {
  const { body } = await inEur('bob');
  assert.deepEqual(cells(body.totals), [['S003', 'ready', '10.00', 2, 3, 0], ['S004', 'ready', '6.88', 1, 2, 0]]);
  assert.deepEqual(body.totals.map((row) => [row.basis, row.currency, row.allocated_total]),
    [['EUR', 'EUR', '10.00'], ['EUR', 'EUR', '6.88']]);
  const { eur } = body;
  assert.deepEqual([eur.rate_type, eur.date_rule, eur.state, eur.total, eur.lines, eur.lines_without_rate],
    ['EURX', 'order date', 'ready', '16.88', 3, 0]);
  assert.deepEqual([(await inEur('alice')).body.eur.total, (await groups('alice')).length], ['10.00', 1]);
  const stale = await inEur('bob', ",expected_rate_type='M'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
});

test('a line without a rate has no EUR share, never zero', async () => {
  assert.equal((await set('M')).status, 204);
  const { eur, totals } = (await inEur('bob')).body;
  assert.deepEqual(cells(totals), [['S003', 'ready', '10.00', 2, 3, 0], ['S004', 'none', null, 1, 2, 1]]);
  assert.deepEqual([eur.state, eur.total], ['incomplete', '10.00']);
  assert.deepEqual(eur.not_converted.map((row) => [row.company_code, row.currency, row.amount, row.lines, row.reason]),
    [['S004', 'BHD', '2.750', 1, 'no_rate'], ['', 'BHD', '2.750', 1, 'no_rate']]);
  assert.deepEqual((await lines('bob')).slice(3).map((row) => [row.amount_eur, row.eur_status, row.missing_reason, row.rate]),
    [[null, 'missing_rate', 'no_rate', null], [null, 'missing_rate', 'no_rate', null]]);
  assert.deepEqual((await groups('bob')).map((row) => [row.amount_eur === null, row.eur_status]),
    [[false, 'ready'], [true, 'none']]);
  const file = await call('bob', `allocation/exportLinesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,M/, /date_rule,order date/, /row_count,5\b/]) assert.match(file.body, line);
  const grouped = await call('bob', `allocation/exportGroupsEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(grouped.status, 200, String(grouped.body));
  assert.equal((await set('EURX')).status, 204);
});

test('an order in a third currency is converted from that currency, each rate type at its own rate', async () => {
  const version = await publish({ third: true });
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P ready']);
  const own = async () => (await lines('bob')).slice(3).map((row) => [row.account_line, Number(row.amount_eur),
    Number(row.original_amount), row.original_currency, Number(row.rate)]);
  // 27.50 GBP is 33.00 at 1.2 and 34.38 at 1.25; the 55.000 BHD of the books is not what is converted.
  assert.deepEqual(await own(), [['01', 11, 9.17, 'GBP', 1.2], ['02', 22, 18.33, 'GBP', 1.2]]);
  assert.equal((await set('P')).status, 204);
  assert.deepEqual(await own(), [['01', 11.46, 9.17, 'GBP', 1.25], ['02', 22.92, 18.33, 'GBP', 1.25]]);
  assert.deepEqual(cells((await inEur('bob')).body.totals), [['S003', 'ready', '10.00', 2, 3, 0], ['S004', 'ready', '34.38', 1, 2, 0]]);
  assert.equal((await set('EURX')).status, 204);
});

test('a company with nothing left shows 0.00 EUR, as it shows zero in its own currency', async () => {
  await publish({ closed: true });
  const own = (await summary('bob')).body.totals.filter((row) => row.company_code === 'S004' && row.basis === 'LOCAL');
  assert.deepEqual(own.map((row) => Number(row.source_total)), [0]);
  const { totals } = (await inEur('bob')).body;
  assert.deepEqual(cells(totals), [['S003', 'ready', '10.00', 2, 3, 0], ['S004', 'ready', '0.00', 1, 2, 0]]);
  assert.deepEqual((await groups('bob')).map((row) => [row.company_code, Number(row.amount_eur), row.eur_status]),
    [['S003', 10, 'ready'], ['S004', 0, 'ready']]);
  // Its zero lines say that they needed no rate, are not missing one, and name none.
  const zero = (await lines('bob')).filter((row) => row.company_code === 'S004');
  assert.ok(zero.length > 0);
  for (const row of zero) {
    assert.deepEqual([Number(row.amount_eur), row.eur_status, row.missing_reason, row.rate], [0, 'no_rate_needed', null, null]);
  }
});

test('a share that no longer adds up to its line holds EUR back, and company currency is still published', async () => {
  await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.AllocationLines').set({ eur_eurx: '1' })
      .where({ load_id, company_code: 'S004', account_line: '01', basis: 'LOCAL' })),
  });
  const held = await inEur('bob');
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
  assert.equal((await summary('bob')).status, 200);
});
