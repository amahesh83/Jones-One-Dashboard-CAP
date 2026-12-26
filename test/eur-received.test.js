// Received in group currency EUR (decisions 37 and 38): each goods receipt at its posting date, from an order currency
// that is not the company's. Made-up rates and rows only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { buildReceived } from '../srv/core-received.ts';
import { publishReceived, stageReceived } from '../srv/received-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002', 'S003');

const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});

// S001 keeps its books in JPY, S002 in EUR and S003 in BHD; all order in BHD. M has no rate for BHD before February.
const COMPANIES = [['S001', 'JPY'], ['S002', 'EUR'], ['S003', 'BHD']];
const RATES = [['EURX', '20260101', '2.5'], ['EURX', '20260201', '2'], ['P', '20260101', '3'], ['M', '20260201', '2.2']];

async function publish({ rates = RATES, free = false } = {}) {
  const load_id = randomUUID();
  const own = { load_id, source: 'synthetic', MANDT: '300' };
  const insert = (table, entries) => db.run(INSERT.into(`jod.raw.${table}`).entries(entries));
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  await insert('T001', COMPANIES.map(([BUKRS, WAERS]) => ({ ...own, BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` })));
  await insert('TCURX', [['JPY', 0], ['BHD', 3], ['EUR', 2]].map(([CURRKEY, CURRDEC]) => ({ load_id, source: 'synthetic', CURRKEY, CURRDEC })));
  await insert('EKKO', COMPANIES.map(([BUKRS], i) => ({ ...own, EBELN: `450000000${i + 1}`, BUKRS, BSTYP: 'F', WAERS: 'BHD', BEDAT: '20260110', WKURS: '2.00000' })));
  await insert('EKPO', COMPANIES.map((_, i) => ({ ...own, EBELN: `450000000${i + 1}`, EBELP: '00010', NETWR: '1000.00', NETPR: '100.00', PEINH: 1 })));
  await insert('TCURF', ['JPY', 'EUR'].map((TCURR) => ({ ...own, KURST: 'M', FCURR: 'BHD', TCURR, GDATU: '79739898', FFACT: 1, TFACT: 1 })));
  await insert('TCURR', rates.map(([KURST, from, UKURS]) => ({ ...own, KURST, FCURR: 'BHD', TCURR: 'EUR',
    GDATU: String(99_999_999 - Number(from)), UKURS, FFACT: 1, TFACT: 1 })));
  const event = (order, BELNR, BUDAT, BPMNG, HSWAE, SHKZG = 'S') => ({ ...own, EBELN: order, EBELP: '00010', ZEKKN: '00', VGABE: '1',
    GJAHR: '2026', BELNR, BUZEI: '0001', BUDAT, SHKZG, WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00', HSWAE, BPMNG, MENGE: BPMNG });
  await insert('EKBE', [
    event('4500000001', '5000000001', '20260120', '2.000', 'JPY'),
    event('4500000001', '5000000002', '20260205', '0.500', 'JPY', 'H'),
    event('4500000002', '5000000003', '20260121', '1.000', 'EUR'),
    event('4500000003', '5000000004', '20260122', '1.000', 'BHD'),
    // Free: a receipt of nothing, on a day for which M has no rate.
    ...free ? [event('4500000001', '5000000005', '20260125', '0.000', 'JPY')] : [],
  ]);
  await buildReceived(db, load_id);
  // The source's own totals, taken from the built rows: the EUR figures are what is under test.
  const totals = new Map();
  for (const row of await db.run(SELECT.from('jod.core.ReceivedEvents').where({ load_id }))) {
    for (const [basis, currency, amount] of [['DOCUMENT', row.currency_document, row.amount_document], ['LOCAL', row.currency_local, row.amount_local]]) {
      const at = { company_code: row.company_code, period: String(row.posting_date).slice(0, 7), basis, currency };
      const group = totals.get(JSON.stringify(at)) ?? { ...at, lines: 0, total: 0 };
      group.lines += 1;
      group.total += Number(amount);
      totals.set(JSON.stringify(at), group);
    }
  }
  const staged = await stageReceived(db, load_id, [...totals.values()].map((group) => ({ ...group, total: group.total.toFixed(3) })));
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishReceived(db, staged.version);
  return { load_id, version: staged.version };
}

const lines = async (user, more = '') => call(user, `received/LinesEur?companies=all${more}`);
const shown = (body) => body.value.map((row) => [row.company_code, row.posting_date, row.amount_eur === null ? null : Number(row.amount_eur),
  Number(row.original_amount), row.original_currency, row.eur_status]).sort();
const failed = async (version) => (await db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'received', version, state: 'failed' })));

test('nothing published for the selection is refused, not zero', async () => {
  for (const url of ["received/totalsEur(companies='all')", "received/Events?companies=all", "received/LinesEur?companies=all"]) {
    const refused = await call('bob', url);
    assert.deepEqual([refused.status, refused.body.error?.code], [424, 'SourceNotPublished'], url);
  }
});

test('a load without rates gives no EUR figure, and company currency as before', async () => {
  await publish({ rates: [] });
  const eur = await lines('bob');
  assert.equal(eur.status, 424, JSON.stringify(eur.body));
  assert.equal((await call('bob', 'received/Events?companies=all')).body.value.length, 4);
});

test('each receipt is converted at its posting date; a company with books in EUR keeps its amount', async () => {
  const { version } = await publish();
  assert.deepEqual(await failed(version), []);
  const { status, body } = await lines('bob');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(shown(body), [
    ['S001', '2026-01-20', 50, 20, 'BHD', 'converted'], ['S001', '2026-02-05', -10, -5, 'BHD', 'converted'],
    ['S002', '2026-01-21', 20, 20, 'EUR', 'converted'], ['S003', '2026-01-22', 25, 10, 'BHD', 'converted'],
  ]);
  assert.deepEqual([...new Set(body.value.map((row) => `${row.rate_type} ${row.eur_date_source} ${row.currency}`))],
    ['EURX receipt EUR']);
  // A screen adds them by company, always with the currency in the grouping.
  const sums = (await lines('bob', '&$apply=groupby((company_code,currency),aggregate(amount_eur with sum as total))&$orderby=company_code')).body.value;
  assert.deepEqual(sums.map((row) => [row.company_code, Number(row.total)]), [['S001', 40], ['S002', 20], ['S003', 25]]);

  assert.equal((await set('P')).status, 204);
  assert.deepEqual(shown((await lines('bob')).body).map((row) => row[2]), [60, -15, 20, 30]);
  const stale = await lines('bob', '&expected_rate_type=EURX');
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('EURX')).status, 204);

  assert.deepEqual([...new Set((await lines('alice')).body.value.map((row) => row.company_code))], ['S001']);
  assert.equal((await call('alice', 'received/LinesEur?companies=S002')).status, 403);
});

test('a receipt without a rate has no amount and says why', async () => {
  const { load_id, version } = await publish();
  assert.equal((await set('M')).status, 204);
  const { body } = await lines('bob');
  assert.deepEqual(shown(body).map((row) => [row[2], row[5]]),
    [[null, 'missing_rate'], [-11, 'converted'], [20, 'converted'], [null, 'missing_rate']]);
  const states = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'received', version }));
  assert.deepEqual(states.map((row) => [row.rate_type, row.state]).sort(), [['EURX', 'ready'], ['M', 'incomplete'], ['P', 'ready']]);
  const gaps = await db.run(SELECT.from('jod.core.EurGaps').where({ load_id, measure: 'received' }));
  assert.deepEqual(gaps.map((row) => [row.company_code, row.rate_type, row.currency, row.reason]).sort(),
    [['S001', 'M', 'BHD', 'first_rate_later'], ['S003', 'M', 'BHD', 'first_rate_later']]);
  assert.equal((await set('EURX')).status, 204);
  const file = await call('bob', `received/exportLinesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,EURX/, /date_rule,posting date/]) assert.match(file.body, line);
});

// The EUR figures are columns of the report's own rows, so the two lists must name the same receipts with the same
// amounts: a view that lost a row would show a smaller sum in EUR.
test('the EUR lines are the receipts of the report, none lost and none added', async () => {
  await publish();
  const keys = ['company_code', 'document_key', 'line_key', 'year_key', 'receipt_key', 'receipt_line', 'account_assignment', 'posting_date'];
  const named = (rows) => rows.map((row) => keys.map((key) => row[key]).join('|')).sort();
  const own = (await call('bob', 'received/Events?companies=all')).body.value;
  assert.equal(own.length, 4);
  assert.deepEqual(named((await lines('bob')).body.value), named(own));
});

test('a receipt of zero needs no rate: 0.00 EUR under a type that has no rate for its day', async () => {
  const { load_id, version } = await publish({ free: true });
  assert.equal((await set('M')).status, 204);
  const rows = (await lines('bob', "&$filter=posting_date eq 2026-01-25")).body.value;
  assert.deepEqual(rows.map((row) => [Number(row.amount_eur), row.eur_status, row.missing_reason, row.rate, row.rate_type_used]),
    [[0, 'no_rate_needed', null, null, null]]);
  assert.deepEqual(await failed(version), []);
  const gaps = await db.run(SELECT.from('jod.core.EurGaps').where({ load_id, measure: 'received', rate_type: 'M' }));
  assert.deepEqual(gaps.map((row) => [row.company_code, row.lines]).sort(), [['S001', 1], ['S003', 1]]);
  assert.equal((await set('EURX')).status, 204);
});

const totals = (user, more = '') => call(user, `received/totalsEur(companies='all'${more})`);
const cells = (body) => body.totals.map((row) => [row.company_code, row.state, row.total, row.lines, row.lines_without_rate]);

test('the EUR totals are one figure for each company and one over them, and keep the company access', async () => {
  const { version } = await publish();
  const { status, body } = await totals('bob', `,expected_version=${version}`);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(cells(body), [['S001', 'ready', '40.00', 2, 0], ['S002', 'ready', '20.00', 1, 0],
    ['S003', 'ready', '25.00', 1, 0], ['', 'ready', '85.00', 4, 0]]);
  assert.deepEqual([body.version, body.readiness, body.covered_from, body.covered_to, body.not_published],
    [version, 'ready', '2026-01-20', '2026-02-05', []]);
  assert.deepEqual([body.eur.rate_type, body.eur.date_rule, body.eur.total, body.eur.oldest_rate, body.eur.not_converted],
    ['EURX', 'posting date', '85.00', '2026-01-01', []]);

  // Only the February return is in these dates: the others received nothing, which is 0.00.
  const feb = (await totals('bob', ',date_from=2026-02-01,date_to=2026-02-28')).body;
  assert.deepEqual(cells(feb), [['S001', 'ready', '-10.00', 1, 0], ['S002', 'ready', '0.00', 0, 0],
    ['S003', 'ready', '0.00', 0, 0], ['', 'ready', '-10.00', 1, 0]]);
  assert.equal(feb.readiness, 'partial', 'the range ends after the last published day');
  const outside = (await totals('bob', ',date_from=2027-01-01,date_to=2027-01-31')).body;
  assert.deepEqual([outside.readiness, outside.totals, outside.eur.total ?? null], ['wrong-period', [], null]);

  assert.deepEqual(cells((await totals('alice')).body), [['S001', 'ready', '40.00', 2, 0], ['', 'ready', '40.00', 2, 0]]);
  assert.equal((await call('alice', "received/totalsEur(companies='S002')")).status, 403);
  const stale = await totals('bob', ",expected_rate_type='M'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await totals('bob', `,expected_version=${version + 1}`)).status, 409);
  assert.equal((await totals('bob', ',date_from=2026-02-01')).status, 400);
  const audit = await db.run(SELECT.from('jod.audit.Events').where({ subject: 'ReceivedService.totalsEur' }));
  assert.ok(audit.length, 'the read is recorded');
});

test('an EUR total with a receipt without a rate says so and names what is left', async () => {
  await publish();
  assert.equal((await set('M')).status, 204);
  const { body } = await totals('bob');
  assert.deepEqual(cells(body), [['S001', 'incomplete', '-11.00', 2, 1], ['S002', 'ready', '20.00', 1, 0],
    ['S003', 'none', null, 1, 1], ['', 'incomplete', '9.00', 4, 2]]);
  assert.equal(body.eur.state, 'incomplete');
  assert.deepEqual(body.eur.not_converted.filter((row) => !row.company_code)
    .map((row) => [row.currency, row.amount, row.lines, row.reason]), [['BHD', '30.000', 2, 'first_rate_later']]);
  assert.equal((await set('EURX')).status, 204);
});

test('a load without rates gives no EUR total', async () => {
  await publish({ rates: [] });
  assert.equal((await totals('bob')).status, 424);
});
