// Down-payment chains in group currency EUR (decisions 37 and 38): every figure from document currency at the rate of
// the period end, and the columns still adding up. Made-up chains and rates only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { publishDpc, stageDpc } from '../srv/dpc-publish.ts';
import { chainsInEur } from '../srv/eur-dpc.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({
  alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003', 'S004');
await grant(db, 'bob', 'S003');

const gdatu = (day) => String(99_999_999 - Number(day));
// S003 keeps its books in EUR. Chain 11 is moved to BHD: 100.000 certified, 95.000 payable and 5.000 retention. The
// period ends on 31 January 2025, so the rate of 1 January is used and the one of February is not. There is no M rate.
const RATES = [['20250101', '2.333'], ['20250201', '9']];
const source_counts = [{ company_code: 'S003', chain_rows: 2, document_rows: 8, segment_rows: 16 }];
const windows = {
  period: { from: '2025-01-01', through: '2025-01-31' },
  running_total: { from: '2025-01-01', through: '2025-01-31' },
};
const FIGURES = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay'];

// The third-currency case: the books of S003 are in BHD and chain 11 is in GBP, which has a P rate of its own.
const GBP = [['EURX', '1.2'], ['P', '1.25']];
// The made-up rows of chain 10 again, as a chain of company S004.
async function secondCompany(load_id) {
  for (const table of ['SAPPCE_TDPC01', 'SAPPCE_TDPC20', 'SAPPCE_TDPC21']) {
    const rows = await db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10' }));
    await db.run(INSERT.into(`jod.raw.${table}`).entries(rows.map((row) => ({ ...row, BUKRS: 'S004' }))));
  }
}
async function publish({ rates = true, damage, third = false, second = false, raw } = {}) {
  const load_id = await loadSynthetic(db, 'down-payments');
  await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: third ? 'GBP' : 'BHD' })
    .where({ load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11' }));
  if (third) await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S003' }));
  if (rates) {
    const rate = (KURST, FCURR, day, UKURS) => ({ load_id, source: 'synthetic', MANDT: '300', KURST, FCURR,
      TCURR: 'EUR', GDATU: gdatu(day), UKURS, FFACT: 1, TFACT: 1 });
    await db.run(INSERT.into('jod.raw.TCURR').entries([
      ...RATES.map(([day, UKURS]) => rate('EURX', 'BHD', day, UKURS)),
      ...(third ? GBP.map(([KURST, UKURS]) => rate(KURST, 'GBP', '20250101', UKURS)) : []),
    ]));
  }
  if (second) await secondCompany(load_id);
  if (raw) await raw(load_id);
  const counts = second
    ? [...source_counts, { company_code: 'S004', chain_rows: 1, document_rows: 3, segment_rows: 6 }] : source_counts;
  const calculated = await buildDpc(db, load_id, { windows, source_counts: counts, fi_controls: [] });
  if (damage) await damage(load_id);
  const staged = await stageDpc(db, load_id, { ...calculated, windows, source_counts: counts });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishDpc(db, staged.version);
  return staged.version;
}

const figures = (row) => FIGURES.map((field) => (row[field] === null ? null : Number(row[field])));
const read = async (entity, order) => (await call('bob',
  `down-payment-chains/${entity}?companies=all&$orderby=${order}`)).body.value;
const totals = (more = '') => call('bob', `down-payment-chains/totalsEur(companies='all'${more})`);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'down-payment-chains', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

let version;

test('a version built from a load without rates shows no EUR figure, and document currency as before', async () => {
  const before = await publish({ rates: false });
  assert.deepEqual(await states(before), []);
  const answer = await totals();
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'down-payment-chains/ChainsEur?companies=all')).status, 424);
  assert.equal((await read('Chains', 'chain_id')).length, 2);
});

test('each chain is converted at the period end, and its columns still add up', async () => {
  version = await publish();
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  const chains = await read('ChainsEur', 'chain_id');
  assert.deepEqual(chains.map((row) => [row.chain_id, row.original_currency, figures(row), Number(row.original_amount),
    row.eur_date, row.rate === null ? null : Number(row.rate), row.eur_status]), [
    // A chain in EUR keeps its amounts.
    ['10', 'EUR', [1000, 1000, 0, 1000, 950, 50, 950, 0], 1000, '2025-01-31', null, 'converted'],
    // 95.000 and 5.000 BHD at 2.333 are 221.64 and 11.67; certified is their sum. The running total is converted
    // from its own amount, 100.000, which gives a cent less.
    ['11', 'BHD', [233.31, 233.3, 0, 233.31, 221.64, 11.67, 0, 221.64], 100, '2025-01-31', 2.333, 'converted'],
  ]);
  const groups = await read('GroupsEur', 'company_code');
  assert.deepEqual(groups.map((row) => [row.company_code, figures(row), row.line_count, row.lines_without_rate,
    row.eur_status]), [['S003', [1233.31, 1233.3, 0, 1233.31, 1171.64, 61.67, 950, 221.64], 2, 0, 'ready']]);
});

test('the totals in EUR are one row for each company and one over them', async () => {
  const { body } = await totals();
  assert.deepEqual(body.figures.map((row) => [row.company_code, row.state, row.lines, row.certified_period, row.still_to_pay]),
    [['S003', 'ready', 2, '1233.31', '221.64'], ['', 'ready', 2, '1233.31', '221.64']]);
  assert.deepEqual([body.eur.rate_type, body.eur.date_rule, body.eur.state, body.eur.total, body.eur.not_converted],
    ['EURX', 'period end', 'ready', '1233.31', []]);
  const stale = await totals(",expected_rate_type='M'");
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
});

test('a chain without a rate has no EUR figure, never zero', async () => {
  assert.equal((await set('M')).status, 204);
  const { body } = await totals();
  assert.deepEqual(body.figures.map((row) => [row.company_code, row.state, row.lines_without_rate, row.certified_period]),
    [['S003', 'incomplete', 1, '1000.00'], ['', 'incomplete', 1, '1000.00']]);
  assert.deepEqual(body.eur.not_converted.map((row) => [row.company_code, row.currency, row.lines, row.reason]),
    [['S003', 'BHD', 1, 'no_rate'], ['', 'BHD', 1, 'no_rate']]);
  const chains = await read('ChainsEur', 'chain_id');
  assert.deepEqual([chains[1].eur_status, chains[1].missing_reason, figures(chains[1])],
    ['missing_rate', 'no_rate', FIGURES.map(() => null)]);
  for (const entity of ['ChainsEur', 'GroupsEur']) {
    const file = await call('bob',
      `down-payment-chains/export${entity}(companies='all',format='csv',expected_version=${version})`);
    assert.equal(file.status, 200, String(file.body));
    for (const line of [/rate_type,M/, /date_rule,period end/]) assert.match(file.body, line);
  }
  assert.equal((await set('EURX')).status, 204);
});

test('a chain in a third currency is converted from that currency, each rate type at its own rate', async () => {
  const version = await publish({ third: true });
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P ready']);
  const own = async () => {
    const [, chain] = await read('ChainsEur', 'chain_id');
    return [chain.original_currency, figures(chain), Number(chain.original_amount), Number(chain.rate)];
  };
  // 950 and 50 GBP at 1.2, then at 1.25. The BHD of the books is not what is converted.
  assert.deepEqual(await own(), ['GBP', [1200, 1200, 0, 1200, 1140, 60, 0, 1140], 1000, 1.2]);
  assert.equal((await set('P')).status, 204);
  assert.deepEqual(await own(), ['GBP', [1250, 1250, 0, 1250, 1187.5, 62.5, 0, 1187.5], 1000, 1.25]);
  assert.deepEqual((await totals()).body.figures.map((row) => [row.company_code, row.state, row.certified_period]),
    [['S003', 'ready', '2250.00'], ['', 'ready', '2250.00']]);
  assert.equal((await set('EURX')).status, 204);
});

test('a column that no longer adds up holds EUR back, and document currency is still published', async () => {
  await publish({
    damage: (load_id) => db.run(UPDATE('jod.core.DpcChainsEur').set({ released: '1' })
      .where({ load_id, chain_id: '11', rate_type: 'EURX' })),
  });
  const held = await totals();
  assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
  assert.equal((await read('Chains', 'chain_id')).length, 2);
});

test('a chain with a figure too long in EUR cannot stop the document currency figures', async () => {
  // Chain 10 gets a small certified amount beside a payment that is too long only once converted at 1.2.
  const version = await publish({
    third: true,
    raw: async (load_id) => {
      const chain = { load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '10' };
      await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ CURRENCY: 'GBP' }).where(chain));
      await db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '900000000000000.00' })
        .where({ ...chain, DCPNR: '0000000003' }));
    },
  });
  assert.equal((await read('Chains', 'chain_id')).length, 2);
  const [{ load_id }] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: 'down-payment-chains', version }));
  const stored = await db.run(SELECT.from('jod.core.DpcChainsEur').where({ load_id, rate_type: 'EURX' }).orderBy('chain_id'));
  assert.deepEqual(stored.map((row) => [row.chain_id, figures(row).every((value) => value === null), row.missing_reason]),
    [['10', true, 'unreadable'], ['11', false, null]]);
  // The checks then hold EUR back, as for a line too long among others in the other reports.
  assert.equal((await totals()).body.error.code, 'EurHeldBack');
});

test('the totals in EUR hold only the companies the reader has', async () => {
  await publish({ second: true });
  const of = async (user, companies = 'all') => (await call(user,
    `down-payment-chains/totalsEur(companies='${companies}')`));
  const figuresOf = (body) => body.figures.map((row) => [row.company_code, row.lines, row.certified_period]);
  const one = (await of('bob')).body;
  assert.deepEqual(figuresOf(one), [['S003', 2, '1233.31'], ['', 2, '1233.31']]);
  assert.deepEqual([one.eur.total, one.eur.companies.map((row) => row.company_code)], ['1233.31', ['S003']]);
  const both = (await of('alice')).body;
  assert.deepEqual(figuresOf(both), [['S003', 2, '1233.31'], ['S004', 1, '1000.00'], ['', 3, '2233.31']]);
  assert.deepEqual([both.eur.total, both.eur.companies.map((row) => row.company_code)], ['2233.31', ['S003', 'S004']]);
  assert.equal((await of('bob', 'S004')).status, 403);
});

test('a chain of nothing but zeros needs no rate: 0.00 EUR, complete, and the checks agree', async () => {
  let load_id;
  // Chain 11, in BHD, for which there is no M rate, with every amount zero.
  const zeroed = await publish({ second: true, raw: (id) => {
    load_id = id;
    return db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '0.00' })
      .where({ load_id, MANDT: '300', BUKRS: 'S003', DPCNR: '11' }));
  } });
  assert.deepEqual(await states(zeroed), ['EURX ready', 'M ready', 'P ready']);
  assert.equal((await set('M')).status, 204);
  const { body } = await totals();
  assert.deepEqual([body.eur.state, body.eur.not_converted, body.eur.oldest_rate], ['ready', [], null]);
  assert.deepEqual(body.figures.map((row) => [row.company_code, row.state, row.lines, row.lines_without_rate]),
    [['S003', 'ready', 2, 0], ['', 'ready', 2, 0]]);
  const chain = (await read('ChainsEur', 'chain_id'))[1];
  assert.deepEqual([chain.eur_status, chain.missing_reason, chain.rate, figures(chain)],
    ['no_rate_needed', null, null, FIGURES.map(() => 0)]);
  assert.equal((await set('EURX')).status, 204);

  // A chain whose period figure is zero, and another figure is not, still needs its rate.
  const made = { company_code: 'S003', currency: 'BHD', chain_id: '99', certified_period: '0.00',
    certified_running_total: '100.000', awaiting_release: '0.00', released: '0.00', payable: '0.00',
    retention_held: '0.00', paid: '0.00', still_to_pay: '0.00' };
  const built = await chainsInEur(db, load_id, [made], '2025-01-31');
  assert.deepEqual(built.chains.map((row) => [row.rate_type, row.certified_running_total, row.missing_reason]),
    [['EURX', '233.30', null], ['M', null, 'no_rate'], ['P', null, 'no_rate']]);
});

test('a company whose chain adds up to nothing shows 0.00 EUR, not no figure', async () => {
  await publish({
    second: true,
    raw: (load_id) => db.run(UPDATE('jod.raw.SAPPCE_TDPC21').set({ AMT_DOCCUR_NET: '0.00', AMT_DOCCUR_GROSS: '0.00' })
      .where({ load_id, MANDT: '300', BUKRS: 'S004' })),
  });
  const { body } = await call('alice', "down-payment-chains/totalsEur(companies='all')");
  assert.deepEqual(body.figures.filter((row) => row.company_code === 'S004')
    .map((row) => [row.state, row.lines, ...FIGURES.map((field) => row[field])]), [['ready', 1, ...FIGURES.map(() => '0.00')]]);
  const groups = (await call('alice', "down-payment-chains/GroupsEur?companies=all&$orderby=company_code")).body.value;
  assert.deepEqual(groups.map((row) => [row.company_code, row.eur_status, Number(row.certified_period) === 0]),
    [['S003', 'ready', false], ['S004', 'ready', true]]);
});
