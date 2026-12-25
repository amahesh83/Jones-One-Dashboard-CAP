// Order statuses in group currency EUR (decisions 37 and 38): each PO line at its order date, added up into its delivery
// and invoice status, the view held to the administrator's rate type and the export. Made-up rates and orders only.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildLifecycleFromLoad } from '../srv/core-lifecycle.ts';
import { openLedgerInput } from '../srv/core-open-commitment.ts';
import { publishLifecycle, stageLifecycle } from '../srv/lifecycle-publish.ts';
import { calculatePoLineStatuses } from '../srv/measures/lifecycle.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ alice: viewer, bob: viewer, root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
after(stop);
const { INSERT, SELECT, UPDATE } = cds.ql;
await grant(db, 'alice', 'S003');
await grant(db, 'bob', 'S003', 'S004');

const gdatu = (day) => String(99_999_999 - Number(day));

// The net and progress controls, worked out from the ledger rows: the status groups are what is under test.
function sourceTotals(rows, decimals) {
  const sums = new Map();
  for (const row of rows) {
    for (const [basis, currency, net, received, invoiced] of [
      ['DOCUMENT', row.currency_document, row.net_document, row.received_document, row.invoiced_document],
      ['LOCAL', row.currency_local, row.net_local, row.received_local, row.invoiced_local],
    ]) {
      const key = [basis, row.company_code, currency].join('\0');
      const group = sums.get(key) ?? { basis, company_code: row.company_code, currency, count: 0,
        total: parseDecimal('0'), received: parseDecimal('0'), invoiced: parseDecimal('0') };
      group.count += 1;
      group.total = addDecimal(group.total, parseDecimal(net));
      group.received = addDecimal(group.received, parseDecimal(received));
      group.invoiced = addDecimal(group.invoiced, parseDecimal(invoiced));
      sums.set(key, group);
    }
  }
  const fixed = (value, currency) => toFixedDecimal(value, decimals[currency]);
  const all = [...sums.values()];
  return {
    controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency, count: g.count,
      total: fixed(g.total, g.currency) })),
    progress_controls: all.map((g) => ({ basis: g.basis, company_code: g.company_code, currency: g.currency,
      received: fixed(g.received, g.currency), invoiced: fixed(g.invoiced, g.currency) })),
  };
}

// S003 keeps its books in EUR; S004 keeps them and orders in BHD. S003's second line is a return.
async function publish({ rates = true, damage } = {}) {
  const load_id = await loadSynthetic(db, 'committed');
  await db.run(UPDATE('jod.raw.T001').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', BUKRS: 'S004' }));
  await db.run(UPDATE('jod.raw.EKKO').set({ WAERS: 'BHD' }).where({ load_id, MANDT: '300', EBELN: '4500000092' }));
  if (rates) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({
      load_id, source: 'synthetic', MANDT: '300', KURST: 'EURX', FCURR: 'BHD', TCURR: 'EUR', GDATU: gdatu('20260101'),
      UKURS: '2.5', FFACT: 1, TFACT: 1,
    }));
  }
  const { rows, base } = await openLedgerInput(db, load_id, '2026');
  const controls = sourceTotals(rows, base.currency_decimals);
  const statuses = calculatePoLineStatuses(rows, { ...base, ...controls }).map((g) => ({
    company_code: g.company_code, category: g.category, dimension: g.dimension, status: g.status, currency: g.currency,
    lines: g.line_count, total: g.document_net,
  }));
  const built = await buildLifecycleFromLoad(db, load_id, '2026', controls, statuses);
  if (damage) await damage(load_id);
  const staged = await stageLifecycle(db, load_id, built);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishLifecycle(db, staged.version);
  return { load_id, version: staged.version };
}

const inEur = (user, more = '') => call(user,
  `lifecycle/StatusesEur?companies=all&$orderby=company_code,dimension${more}`);
const cells = (rows) => rows.map((row) => [row.company_code, row.dimension,
  row.amount_eur === null ? null : Number(row.amount_eur), row.line_count, row.lines_without_rate, row.eur_status]);
const set = (value) => call('root', 'settings/set', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }),
});
const states = (version) => db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'lifecycle', version }))
  .then((rows) => rows.map((row) => `${row.rate_type} ${row.state}`).sort());

let version;

test('a load without rates shows no EUR status, and document currency as before', async () => {
  const before = await publish({ rates: false });
  assert.deepEqual(await states(before.version), []);
  const answer = await inEur('bob');
  assert.deepEqual([answer.status, answer.body.error.code], [424, 'EurNotAvailable']);
  assert.equal((await call('bob', 'lifecycle/Statuses?companies=all')).status, 200);
});

test('each order line is converted once, at its order date, and added up into both of its statuses', async () => {
  const plain = (await call('bob', 'lifecycle/Statuses?companies=all&$orderby=company_code,dimension')).body.value;
  const published = await publish();
  version = published.version;
  assert.deepEqual(await states(version), ['EURX ready', 'M incomplete', 'P incomplete']);
  const now = (await call('bob', 'lifecycle/Statuses?companies=all&$orderby=company_code,dimension')).body.value;
  const unversioned = (rows) => rows.map((row) => ({ ...row, version: 0 }));
  assert.deepEqual(unversioned(now), unversioned(plain), 'document currency does not change');
  const { body } = await inEur('bob');
  // S003: 15 less the return of 5. S004: 2.750 BHD at 2.5.
  assert.deepEqual(cells(body.value), [
    ['S003', 'DELIVERY', 10, 2, 0, 'ready'], ['S003', 'INVOICE', 10, 2, 0, 'ready'],
    ['S004', 'DELIVERY', 6.88, 1, 0, 'ready'], ['S004', 'INVOICE', 6.88, 1, 0, 'ready'],
  ]);
  assert.deepEqual([...new Set(body.value.map((row) => `${row.currency} ${row.rate_type}`))], ['EUR EURX']);
  // The rate record names each order line once, though the line has two status rows.
  const gaps = await db.run(SELECT.from('jod.core.EurGaps').where({ load_id: published.load_id, rate_type: 'M' }));
  assert.deepEqual(gaps.map((gap) => [gap.company_code, gap.currency, gap.lines]), [['S004', 'BHD', 1]]);
  assert.deepEqual(cells((await inEur('alice')).body.value).map((row) => row[0]), ['S003', 'S003']);
});

test('the reader gets the set rate type, and a line without a rate is counted, never zero', async () => {
  const stale = await inEur('bob', '&expected_rate_type=M');
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);
  assert.equal((await set('M')).status, 204);
  assert.deepEqual(cells((await inEur('bob')).body.value).filter((row) => row[0] === 'S004'), [
    ['S004', 'DELIVERY', null, 1, 1, 'none'], ['S004', 'INVOICE', null, 1, 1, 'none'],
  ]);
  const file = await call('bob', `lifecycle/exportStatusesEur(companies='all',format='csv',expected_version=${version})`);
  assert.equal(file.status, 200, String(file.body));
  for (const line of [/rate_type,M/, /date_rule,order date/, /row_count,4\b/]) assert.match(file.body, line);
  assert.equal((await set('EURX')).status, 204);
});

test('a failed check holds EUR back, and document currency is still published', async () => {
  for (const damage of [
    // A stored group that is not the sum of its lines.
    (load_id) => db.run(UPDATE('jod.core.LifecycleStatusGroupsEur').set({ amount: '1' }).where({ load_id, company_code: 'S003' })),
    // A euro company whose EUR is not its books amount.
    (load_id) => db.run(UPDATE('jod.core.LifecycleLines').set({ eur_eurx: '1' }).where({ load_id, company_code: 'S003' })),
  ]) {
    await publish({ damage });
    const held = await inEur('bob');
    assert.deepEqual([held.status, held.body.error.code], [424, 'EurHeldBack']);
    assert.equal((await call('bob', 'lifecycle/Statuses?companies=all')).status, 200);
  }
});
