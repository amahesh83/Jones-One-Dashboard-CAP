// Committed in group currency EUR (decisions 37 and 38): each PO line at the rate of its order date, the summary, the
// view held to the administrator's rate type and the export. Made-up rates and orders only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildCommitted } from '../srv/core-committed.ts';
import { publishMeasure, stageCommitted } from '../srv/publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');

const gdatu = (day) => String(99_999_999 - Number(day));
// S003 keeps its books in EUR. S004 keeps them in BHD and orders in BHD, on the 11th: the rate of that day is used,
// not an older or a later one. There is no M rate for BHD.
const RATES = [['20260101', '2.4'], ['20260111', '2.5'], ['20260112', '9']];
const controls = (basis, company_code, currency, count, total) => ({ basis, company_code, currency, count, total });
const month = (basis, company_code, currency, lines, total) =>
  ({ company_code, period: '2026-01', basis, currency, lines, total });

async function publish({ rates = true, damage, closed = false, free = false } = {}) {
  // Free: the order of S004 has a second line, of zero, beside the one with an amount.
  const count = free ? 2 : 1;
  // Closed: the only order line of S004 is free of charge.
  const left = closed ? '0.000' : '2.750';
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries(RATES.map(([day, UKURS]) => ({
      load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: gdatu(day), UKURS,
      FFACT: 1, TFACT: 1,
    }))));
  }
  if (closed) await db.run(UPDATE('jod.raw.EKPO').set({ NETWR: '0.00' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  if (free) {
    const [item] = await db.run(SELECT.from('jod.raw.EKPO').where({ load_id, MANDT: '300', EBELN: '4500000092' }));
    await db.run(INSERT.into('jod.raw.EKPO').entries({ ...item, EBELP: '00020', NETWR: '0.00' }));
  }
  await buildCommitted(db, load_id, [
    controls('DOCUMENT', 'S003', 'EUR', 2, '20.00'), controls('LOCAL', 'S003', 'EUR', 2, '20.00'),
    controls('DOCUMENT', 'S004', 'BHD', count, left), controls('LOCAL', 'S004', 'BHD', count, left),
  ]);
  if (damage) await damage(load_id);
  const staged = await stageCommitted(db, load_id, [
    month('DOCUMENT', 'S003', 'EUR', 2, '10'), month('LOCAL', 'S003', 'EUR', 2, '10'),
    month('DOCUMENT', 'S004', 'BHD', count, left), month('LOCAL', 'S004', 'BHD', count, left),
  ]);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishMeasure(db, 'committed', staged.version);
  return staged.version;
}

const summary = (user, more = '') => call(user, `committed/summary(companies='all'${more})`);
const inEur = (user, more = '') => summary(user, `,currency_view='EUR'${more}`);
const cells = (rows) => rows.map((row) => [row.company_code, row.state, row.total ?? null, row.lines, row.lines_without_rate]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'committed', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());
const dates = (date_from, date_to) => `,date_from=${date_from},date_to=${date_to}`;

let version;

test('a version built from a load without rates shows no EUR figure, and company currency as before', async () => {
  const before = await publish({ rates: false });
  assert.deepEqual(await states(before), []);
  const answer = await inEur('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'committed/LinesEur?companies=all')).status, 424);
  assert.equal((await summary('bob')).status, 200);
});

test('each line has its EUR amount at its order date; a company with books in EUR keeps its amount', async () => {
  const plain = await publish({ rates: false });
  const before = (await summary('bob')).body.totals;
  version = await publish();
  assert.notEqual(version, plain);
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  assert.deepEqual((await summary('bob')).body.totals, before, 'company and document currency do not change');
  const rows = (await call('bob', 'committed/LinesEur?companies=all&$orderby=company_code,document_key,line_key')).body.value;
  assert.deepEqual(rows.map((row) => [row.company_code, Number(row.amount_eur), row.original_currency, row.eur_date, row.eur_date_source]), [
    ['S003', 15, 'EUR', '2026-01-10', 'order'],
    ['S003', -5, 'EUR', '2026-01-10', 'order'],
    // 2.750 BHD (three decimals) at 2.5.
    ['S004', 6.88, 'BHD', '2026-01-11', 'order'],
  ]);
  // The rate of each line: none where the amount was EUR already.
  assert.deepEqual(rows.map((row) => [row.rate === null ? null : Number(row.rate), row.rate_valid_from, row.rate_type_used]),
    [[null, null, null], [null, null, null], [2.5, '2026-01-11', 'EURX']]);
  const { body } = await inEur('bob');
  assert.deepEqual(cells(body.totals), [['S003', 'ready', '10.00', 2, 0], ['S004', 'ready', '6.88', 1, 0]]);
  assert.deepEqual(body.totals.map((row) => [row.basis, row.currency]), [['EUR', 'EUR'], ['EUR', 'EUR']]);
  const { eur } = body;
  assert.deepEqual([body.readiness, eur.rate_type, eur.date_rule, eur.state, eur.total, eur.lines, eur.lines_without_rate],
    ['ready', 'EURX', 'order date', 'ready', '16.88', 3, 0]);
  assert.deepEqual([eur.oldest_rate, eur.posting_date_lines, eur.not_converted], ['2026-01-11', 0, []]);
  assert.deepEqual(cells(eur.companies), cells(body.totals));
});

test('the reader sees their own companies, the set rate type and the chosen dates only', async () => {
  const own = (await inEur('alice')).body;
  assert.deepEqual([own.eur.total, own.eur.companies.map((row) => row.company_code)], ['10.00', ['S003']]);
  const stale = await inEur('bob', ",expected_rate_type='M'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  const first = (await inEur('bob', dates('2026-01-10', '2026-01-10'))).body;
  assert.deepEqual([first.readiness, cells(first.totals), first.eur.total],
    ['ready', [['S003', 'ready', '10.00', 2, 0]], '10.00']);
  assert.equal((await inEur('bob', dates('2026-01-11', '2026-02-28'))).body.readiness, 'partial');
  const outside = (await inEur('bob', dates('2027-01-01', '2027-01-31'))).body;
  assert.deepEqual([outside.readiness, outside.totals, outside.eur.total ?? null, outside.eur.lines], ['wrong-period', [], null, 0]);
});

test('a line without a rate is missing, never zero, in the summary and in the export', async () => {
  assert.equal((await set('M')).status, 204);
  const { eur, totals } = (await inEur('bob')).body;
  assert.deepEqual(cells(totals), [['S003', 'ready', '10.00', 2, 0], ['S004', 'none', null, 1, 1]]);
  assert.deepEqual([eur.state, eur.total, eur.lines_without_rate], ['incomplete', '10.00', 1]);
  assert.deepEqual(eur.not_converted.map((row) => [row.company_code, row.currency, row.amount, row.lines, row.reason]),
    [['S004', 'BHD', '2.750', 1, 'no_rate'], ['', 'BHD', '2.750', 1, 'no_rate']]);
  const file = await call('bob', `committed/exportLinesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,M/, /date_rule,order date/, /lines_without_rate,1\b/, /row_count,3\b/]) {
    assert.match(file.body, line);
  }
  assert.equal((await set('EURX')).status, 204);
});

test('a failed check holds EUR back for that rate type, and company currency is still published', async () => {
  await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.CommittedLines').set({ eur_eurx: '1' })
      .where({ load_id, company_code: 'S003' })),
  });
  const held = await inEur('bob');
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
  assert.equal((await summary('bob')).status, 200);
});

test('a line of zero needs no rate: 0.00 EUR, complete, under a type that has no rate for its currency', async () => {
  const zeroed = await publish({ closed: true });
  assert.deepEqual(await states(zeroed), ['EURX ready', 'M ready', 'P ready']);
  assert.equal((await set('M')).status, 204);
  const { body } = await inEur('bob');
  assert.deepEqual(cells(body.totals), [['S003', 'ready', '10.00', 2, 0], ['S004', 'ready', '0.00', 1, 0]]);
  assert.deepEqual([body.eur.state, body.eur.total, body.eur.not_converted, body.eur.oldest_rate], ['ready', '10.00', [], null]);
  const [line] = (await call('bob', "committed/LinesEur?companies=all&$filter=company_code eq 'S004'")).body.value;
  assert.deepEqual([Number(line.amount_eur), line.eur_status, line.missing_reason, line.rate, line.rate_type_used],
    [0, 'no_rate_needed', null, null, null]);
  assert.equal((await set('EURX')).status, 204);
});

test('a zero line is converted beside a line of the same currency and date that has no rate', async () => {
  const mixed = await publish({ free: true });
  // There is no M rate for BHD: one line is missing, the zero line is not, and the checks hold.
  assert.deepEqual(await states(mixed), ['EURX ready', 'M incomplete', 'P incomplete']);
  assert.equal((await set('M')).status, 204);
  const { body } = await inEur('bob');
  assert.deepEqual(cells(body.totals), [['S003', 'ready', '10.00', 2, 0], ['S004', 'incomplete', '0.00', 2, 1]]);
  const rows = (await call('bob', "committed/LinesEur?companies=all&$filter=company_code eq 'S004'&$orderby=line_key")).body.value;
  assert.deepEqual(rows.map((row) => [row.amount_eur === null ? null : Number(row.amount_eur), row.eur_status, row.missing_reason]),
    [[null, 'missing_rate', 'no_rate'], [0, 'no_rate_needed', null]]);
  assert.equal((await set('EURX')).status, 204);
});
