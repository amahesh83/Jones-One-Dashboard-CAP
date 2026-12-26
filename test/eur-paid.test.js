// Paid in group currency EUR (decisions 37 and 38): each payment line at the translation date of the document that
// paid or reversed it, from a document currency that is not the company's. Made-up rates and rows only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildPaid } from '../srv/core-paid.ts';
import { publishPaid, stagePaid } from '../srv/paid-publish.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S001');
await grant(db, 'bob', 'S001', 'S002');

const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});

// S001 keeps its books in JPY and pays in BHD, S002 keeps them in BHD and pays in JPY: both order a third currency.
// M has no rate for BHD before February.
const RATES = [
  ['EURX', 'BHD', '20260101', '2.5'], ['EURX', 'BHD', '20260201', '2'], ['EURX', 'JPY', '20260101', '0.006'],
  ['P', 'BHD', '20260101', '3'], ['P', 'JPY', '20260101', '0.007'],
  ['M', 'BHD', '20260201', '2.2'], ['M', 'JPY', '20260101', '0.008'],
];

// The source's own totals, taken from the built rows: the EUR figures are what is under test.
async function sources(load_id) {
  const totals = new Map();
  const classes = new Map();
  for (const row of await db.run(SELECT.from('jod.core.PaidLines').where({ load_id }))) {
    for (const [map, extra] of [[totals, {}], [classes, { entry_class: row.entry_class }]]) {
      const at = { company_code: row.company_code, period: row.month, basis: row.basis, currency: row.currency, ...extra };
      const group = map.get(JSON.stringify(at)) ?? { ...at, lines: 0, total: 0 };
      group.lines += 1;
      if (extra.entry_class || row.entry_class === 'VENDOR_PAYMENT') group.total += Number(row.amount);
      map.set(JSON.stringify(at), group);
    }
  }
  return [totals, classes].map((map) => [...map.values()].map((group) => ({ ...group, total: group.total.toFixed(3) })));
}

async function publish({ rates = RATES, translation, damage, zero } = {}) {
  const load_id = await loadSynthetic(db, 'paid');
  for (const [BELNR, WWERT] of translation ?? []) await db.run(UPDATE('jod.raw.BKPF').set({ WWERT }).where({ load_id, BELNR }));
  for (const [KURST, FCURR, from, UKURS] of rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({ load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR',
      GDATU: String(99_999_999 - Number(from)), UKURS, FFACT: 1, TFACT: 1 }));
  }
  if (zero) {
    for (const table of ['jod.raw.BSAK', 'jod.raw.BSIK']) await db.run(UPDATE(table).set({ WRBTR: '0.00', DMBTR: '0.00' }).where({ load_id, BELNR: zero }));
  }
  await buildPaid(db, load_id);
  if (damage) await damage(load_id);
  const staged = await stagePaid(db, load_id, ...await sources(load_id));
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishPaid(db, staged.version);
  return { load_id, version: staged.version };
}

const ask = (user, more = '') => call(user, `paid/summary(companies='all',currency_view='EUR'${more})`);
const shown = (body) => body.totals.map((row) => [row.company_code, row.currency, row.total, row.lines, row.state]);

test('nothing published for the selection is refused, not zero', async () => {
  const eur = await ask('bob');
  assert.deepEqual([eur.status, eur.body.error?.code], [424, 'SourceNotPublished']);
  const own = await call('bob', "paid/summary(companies='all')");
  assert.deepEqual([own.status, own.body.error?.code], [424, 'SourceNotPublished']);
});

test('a load without rates gives no EUR figure, and company currency as before', async () => {
  await publish({ rates: [] });
  const eur = await ask('bob');
  assert.equal(eur.status, 424, JSON.stringify(eur.body));
  const own = await call('bob', "paid/summary(companies='all')");
  assert.deepEqual([own.status, own.body.totals.length > 0, !own.body.eur], [200, true, true]);
});

test('each payment is converted from its document currency at the date of its event, at the set rate type', async () => {
  const { load_id, version } = await publish();
  const states = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'paid', version }));
  assert.deepEqual(states.map((row) => row.state).filter((state) => state === 'failed'), []);
  // The reversal in February has its own rate, so company currency is zero and EUR is not.
  const { status, body } = await ask('bob');
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual([body.eur.rate_type, body.eur.date_rule, body.eur.total], ['EURX', 'translation date', '74.80']);
  assert.deepEqual(shown(body), [['S001', 'EUR', '55.00', 2, 'ready'], ['S002', 'EUR', '19.80', 2, 'ready']]);
  const lines = (await call('bob', 'paid/LinesEur?companies=all')).body.value;
  assert.deepEqual(lines.filter((row) => row.company_code === 'S001' && row.entry_class === 'VENDOR_PAYMENT')
    .map((row) => [row.month, Number(row.amount_eur), Number(row.original_amount), row.original_currency, Number(row.rate)])
    .sort(), [['2026-01', 275, 110, 'BHD', 2.5], ['2026-02', -220, -110, 'BHD', 2]]);
  assert.equal((await db.run(SELECT.from('jod.core.PaidLines').where({ load_id, basis: 'DOCUMENT', eur_eurx: { '!=': null } }))).length, 0,
    'one EUR amount for a line, on its LOCAL row');

  assert.equal((await set('P')).status, 204);
  assert.deepEqual(shown((await ask('bob')).body), [['S001', 'EUR', '0.00', 2, 'ready'], ['S002', 'EUR', '23.10', 2, 'ready']]);
  const stale = await ask('bob', ",expected_rate_type='EURX'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('EURX')).status, 204);

  assert.deepEqual(shown((await ask('alice')).body), [['S001', 'EUR', '55.00', 2, 'ready']]);
  assert.deepEqual([...new Set((await call('alice', 'paid/LinesEur?companies=all')).body.value.map((row) => row.company_code))], ['S001']);
  assert.equal((await call('alice', "paid/summary(companies='S002',currency_view='EUR')")).status, 403);
});

test('a company with nothing to convert shows 0.00, and one without a rate is incomplete, never zero', async () => {
  await publish();
  // April holds a settlement and no vendor payment: a figure of zero, as in company currency. March holds a down
  // payment alone: no figure in either.
  // S002 has no payment event in April or March: it paid nothing, which is 0.00 and not a missing company.
  const april = (await ask('bob', ",date_from=2026-04-01,date_to=2026-04-30")).body;
  assert.deepEqual([shown(april), april.eur.total, april.eur.state],
    [[['S001', 'EUR', '0.00', 0, 'ready'], ['S002', 'EUR', '0.00', 0, 'ready']], '0.00', 'ready']);
  assert.deepEqual(april.eur.companies.map((row) => row.company_code), ['S001', 'S002']);
  assert.deepEqual(april.currency_totals.map((row) => [row.basis, row.currency, row.total, row.lines, row.state]),
    [['EUR', 'EUR', '0.00', 0, 'ready']]);
  const march = (await ask('bob', ",date_from=2026-03-01,date_to=2026-03-31")).body;
  // S001 has a down payment alone: no figure and no row, and the answer names it.
  assert.deepEqual([march.down_payments_only, april.down_payments_only], [['S001'], []]);
  assert.deepEqual([shown(march), march.eur.total], [[['S002', 'EUR', '0.00', 0, 'ready']], '0.00']);
  const own = (await call('bob', "paid/summary(companies='all',date_from=2026-03-01,date_to=2026-03-31)")).body;
  assert.deepEqual(own.totals.map((row) => [row.company_code, row.basis, row.currency, Number(row.total), row.lines]),
    [['S002', 'LOCAL', 'BHD', 0, 0]]);
  assert.deepEqual(own.down_payments_only, ['S001']);

  assert.equal((await set('M')).status, 204);
  const { body } = await ask('bob');
  assert.deepEqual(shown(body), [['S001', 'EUR', '-242.00', 2, 'incomplete'], ['S002', 'EUR', '26.40', 2, 'ready']]);
  assert.deepEqual([body.totals[0].lines_without_rate, body.eur.state], [1, 'incomplete']);
  assert.deepEqual([...new Set(body.eur.not_converted.map((row) => `${row.currency} ${row.reason}`))], ['BHD first_rate_later']);
  assert.equal((await set('EURX')).status, 204);
});

test('the translation date of the document that paid gives the rate, and the month does not move', async () => {
  const { version } = await publish({ translation: [['1500000001', '20260201']] });
  const { body } = await call('bob', `paid/monthly(companies='S001',currency_view='EUR',expected_version=${version})`);
  assert.deepEqual(body.months.map((row) => [row.month, row.total, row.lines, row.date_from]), [
    ['2026-01', '220.00', 1, '2026-01-01'], ['2026-02', '-220.00', 1, '2026-02-01'], ['2026-04', '0.00', 0, '2026-04-01'],
  ]);
  assert.deepEqual(body.month_totals.map((row) => [row.month, row.currency, row.total]),
    [['2026-01', 'EUR', '220.00'], ['2026-02', 'EUR', '-220.00'], ['2026-04', 'EUR', '0.00']]);
  assert.deepEqual(body.eur.months.map((row) => row.state), ['ready', 'ready', 'ready']);
  const file = await call('bob', `paid/exportLinesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,EURX/, /date_rule,translation date/]) assert.match(file.body, line);
});

// The reversal and the clearing document each have a translation date of their own, with another rate than the date
// of their event and than the document they reverse or clear.
test('a reversal and a settlement take the translation date of their own document', async () => {
  await publish({ translation: [['1500000001', '20260201'], ['1500000007', '20260120'], ['1500000004', '20260201']] });
  const rows = (await call('bob', "paid/LinesEur?companies=all&$filter=company_code eq 'S001'")).body.value;
  assert.deepEqual(rows.filter((row) => ['VENDOR_PAYMENT', 'NON_CASH_21'].includes(row.entry_class))
    .map((row) => [row.month, row.entry_class, Number(row.amount_eur), row.eur_date]).sort(), [
    ['2026-01', 'NON_CASH_21', 22, '2026-02-01'], // cleared by a document translated on 1 February
    ['2026-01', 'VENDOR_PAYMENT', 220, '2026-02-01'],
    ['2026-02', 'VENDOR_PAYMENT', -275, '2026-01-20'], // the reversal's own date
  ]);
});

test('a line missing on the company currency side holds EUR back for every rate type', async () => {
  const { version } = await publish({ damage: async (load_id) => {
    const [line] = await db.run(SELECT.from('jod.core.PaidLines').where({ load_id, company_code: 'S002', basis: 'LOCAL' }));
    const { company_code, basis, source_year, payment_key, line_key, event_key } = line;
    await db.run(cds.ql.DELETE.from('jod.core.PaidLines')
      .where({ load_id, company_code, basis, source_year, payment_key, line_key, event_key }));
  } });
  const states = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'paid', version }));
  assert.deepEqual(states.map((row) => `${row.rate_type} ${row.state}`).sort(), ['EURX failed', 'M failed', 'P failed']);
  assert.equal((await ask('bob')).status, 424);
  assert.equal((await call('bob', "paid/summary(companies='all')")).status, 200);
});

test('a payment of zero needs no rate: 0.00 EUR under a type that has no rate for its currency', async () => {
  await publish({ zero: '1500000001' });
  assert.equal((await set('M')).status, 204);
  const rows = (await call('bob', "paid/LinesEur?companies=all&$filter=company_code eq 'S001' and entry_class eq 'VENDOR_PAYMENT'")).body.value;
  assert.deepEqual(rows.map((row) => [Number(row.amount_eur), row.eur_status, row.missing_reason, row.rate]),
    rows.map(() => [0, 'no_rate_needed', null, null]));
  assert.ok(rows.length, 'the payment and its reversal');
  assert.equal((await set('EURX')).status, 204);
});
