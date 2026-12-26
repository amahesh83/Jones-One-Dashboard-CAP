// The drill-down of Open Commitment in group currency EUR (decisions 37 and 38): the company's figure with its lines,
// each at the recorded rate of the key date, orders in a third currency and another rate type. Made-up rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { commitmentAgeingEur } from '../srv/commitment-ageing-eur.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { openCommitmentEur } from '../srv/open-commitment-eur.ts';
import { forgetProofs } from '../srv/open-commitment-detail-check.ts';
import { BUSINESS_DATE, LOCAL, ORDERS, published } from './detail-fixture.js';
import { grant, startServer } from './server.js';

const { INSERT, SELECT, UPDATE, DELETE } = cds.ql;
// The books are in GBP and the orders in USD and EUR: the order currency is a third one. No M rate for USD.
const RATES = [['EURX', 'USD', '0.5'], ['P', 'USD', '0.7']];
const gdatu = String(99_999_999 - 20250101);
const SETTINGS = { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] };
const DECIMALS = { USD: 2, EUR: 2, GBP: 2, JPY: 0 };

/** The EUR columns, groups, rates and status of a published pair, made by the build's own functions. */
async function inEur(db, load_id, version, orders = ORDERS) {
  for (const [KURST, FCURR, UKURS] of RATES) {
    await db.run(INSERT.into('jod.raw.TCURR').entries({ load_id, source: 'synthetic', MANDT: '300', KURST, FCURR, TCURR: 'EUR',
      GDATU: gdatu, UKURS, FFACT: 1, TFACT: 1 }));
  }
  const lines = await db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id })
    .orderBy('company_code', 'document_key', 'line_key'));
  const eur = await commitmentAgeingEur(db, load_id, BUSINESS_DATE, lines);
  for (const [at, line] of lines.entries()) {
    await db.run(UPDATE('jod.core.CommitmentAgeingLines').set(eur.lines[at])
      .where({ load_id, company_code: line.company_code, document_key: line.document_key, line_key: line.line_key }));
  }
  await db.run(INSERT.into('jod.core.CommitmentAgeingGroupsEur').entries(eur.groups));

  // Open Commitment over the same lines: its build writes EUR lines, groups and used rates too, and
  // the EUR summary reads those lines. Without them the summary says no lines while the groups hold rows.
  const lineOf = (order) => order.line_key ?? '00010';
  const net = (order) => Math.abs(order.net ?? order.open);
  const openDocument = (order) => (order.invoiced === undefined ? order.open : 0);
  const openLocal = (order) => (order.invoiced === undefined ? order.open * 2 : net(order) * 2 - order.invoiced);
  const stored = orders.filter((order) => openDocument(order) !== 0 || openLocal(order) !== 0);
  const rows = stored.map((order) => ({
    company_code: order.company_code, document_key: order.document_key, line_key: lineOf(order),
    document_date: order.document_date, document_category: 'PO',
    item_state: 'ACTIVE', return_item: order.open < 0 ? 'Y' : '',
    net_document: String(net(order)), currency_document: order.currency,
    net_local: String(net(order) * 2), currency_local: LOCAL,
    consumed_document: '0', consumed_local: '0', delivery_completed: '', final_invoice: '', invoice_expected: '',
    received_document: '0', received_local: '0',
    invoiced_document: order.invoiced === undefined ? '0' : String(net(order)),
    invoiced_local: order.invoiced === undefined ? '0' : String(order.invoiced),
  }));
  const groups = [];
  for (const [basis, currencyOf, amountOf] of [
    ['DOCUMENT', (order) => order.currency, openDocument],
    ['LOCAL', () => LOCAL, openLocal],
  ]) {
    const byCompany = new Map();
    for (const order of stored) {
      const currency = currencyOf(order);
      const key = `${order.company_code}\0${currency}`;
      const group = byCompany.get(key) ?? { basis, company_code: order.company_code,
        currency, category: 'PO', total: '0', row_keys: [] };
      group.row_keys.push([order.document_key, lineOf(order)]);
      group.total = toFixedDecimal(addDecimal(parseDecimal(group.total), parseDecimal(String(amountOf(order)))), 2);
      byCompany.set(key, group);
    }
    groups.push(...byCompany.values());
  }
  const eurOpen = await openCommitmentEur(db, load_id, BUSINESS_DATE, rows, groups, SETTINGS, DECIMALS);
  await db.run(INSERT.into('jod.core.OpenCommitmentEurLines').entries(eurOpen.lines));
  await db.run(INSERT.into('jod.core.OpenCommitmentGroupsEur').entries(eurOpen.groups));
  await db.run(INSERT.into('jod.core.EurRatesUsed').entries([...eur.used, ...eurOpen.used]));
  await db.run(INSERT.into('jod.mart.EurStatus').entries(['open-commitment', 'commitment-ageing'].flatMap((measure) =>
    [['EURX', 'ready'], ['M', 'incomplete'], ['P', 'ready']].map(([rate_type, state]) => ({ measure, version, rate_type, state, reason: '' })))));
}

async function server(t, orders = ORDERS) {
  forgetProofs();
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] }, other: { roles: ['DASH_Viewer'] },
    root: { roles: ['DASH_Viewer', 'DASH_Admin'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  await grant(app.db, 'other', 'S002');
  const load = await published(orders, app.db);
  const version = load.clicked.open.version;
  await inEur(app.db, load.load_id, version, orders);
  const post = (action) => (over = {}, user = 'viewer') => app.call(user, `open-commitment-detail/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ companies: 'all', company_code: 'S001', category: 'PO', currency_view: 'EUR',
      expected_version: version, ...over }) });
  const set = (value) => app.call('root', 'settings/set', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'currency.eur_rate_type', value: JSON.stringify(value) }) });
  return { app, load, version, explore: post('explore'), document: post('document'), history: post('history'), set };
}

const shown = (rows) => rows.map((row) => [row.document_key, row.open, row.original_open, row.original_currency, row.rate]);

test('the figure of a company in EUR with its lines, each at the recorded rate of the key date', async (t) => {
  const { explore, version } = await server(t);
  const { status, body } = await explore();
  assert.equal(status, 200, JSON.stringify(body));
  // S001: 100 + 100 - 40 + 40 + 70 USD at 0.5, and 100 EUR as it is.
  assert.deepEqual([body.state, body.rate_type, body.key_date, body.parent_total, body.population_total,
    body.population_rows, body.lines_without_rate, body.ties],
  ['READY', 'EURX', BUSINESS_DATE, '235.00', '235.00', 6, 0, true]);
  assert.deepEqual(shown(body.rows), [
    ['A', '50.00', '100.00', 'USD', '0.5'], ['B', '50.00', '100.00', 'USD', '0.5'], ['C', '-20.00', '-40.00', 'USD', '0.5'],
    ['D', '20.00', '40.00', 'USD', '0.5'], ['E', '100.00', '100.00', 'EUR', null], ['F', '35.00', '70.00', 'USD', '0.5'],
  ]);
  assert.deepEqual([body.rows[0].currency, body.rows[0].ordered, body.rows[0].rate_valid_from, body.rows[0].rate_type_used,
    body.rows[0].row_check], ['EUR', '50.00', '2025-01-01', 'EURX', true]);
  const filtered = await explore({ open_min: '35', sort: 'open desc', top: 25, expected_detail_version: version });
  assert.deepEqual([filtered.body.filtered_total, filtered.body.filtered_rows, filtered.body.rows.map((row) => row.document_key)],
    ['235.00', 4, ['E', 'A', 'B', 'F']]);
});

test('another rate type has its own amounts, and a line without a rate has none, in the pages too', async (t) => {
  // Thirty more lines, so that the lines without a rate run over two pages.
  const more = Array.from({ length: 30 }, (_, i) => ({ ...ORDERS[0], document_key: `H${String(i + 10)}`, open: 2 }));
  const { explore, set } = await server(t, [...ORDERS, ...more]);
  assert.equal((await set('P')).status, 204);
  // 270 + 60 USD at 0.7, and 100 EUR as it is.
  const p = (await explore()).body;
  assert.deepEqual([p.parent_total, p.rows[0].open, p.rows[0].rate], ['331.00', '70.00', '0.7']);

  assert.equal((await set('M')).status, 204);
  const { body } = await explore({ sort: 'open desc', top: 25 });
  assert.deepEqual([body.state, body.rate_type, body.parent_total, body.population_total, body.lines_without_rate],
    ['READY', 'M', '100.00', '100.00', 35]);
  assert.deepEqual(body.rows.slice(0, 3).map((row) => [row.document_key, row.open, row.rate]),
    [['E', '100.00', null], ['A', null, null], ['B', null, null]]);
  const stale = await explore({ expected_rate_type: 'EURX' });
  assert.deepEqual([stale.status, stale.body.error.code], [409, 'RateTypeChanged']);

  // Page by page the same rows in the same order, also over those without an amount.
  for (const [rate_type, first, last] of [['M', ['A', 'B', 'C'], ['H39', 'E']], ['EURX', ['C', 'H10', 'H11'], ['B', 'E']]]) {
    assert.equal((await set(rate_type)).status, 204);
    const paged = [];
    let marker;
    let version_of_detail;
    do {
      const next = (await explore({ sort: 'open', top: 25, expected_rate_type: rate_type,
        ...(marker ? { marker, expected_detail_version: version_of_detail } : {}) })).body;
      version_of_detail = next.detail_version;
      paged.push(...next.rows.map((row) => row.document_key));
      marker = next.next_marker;
    } while (marker && paged.length < 100);
    assert.deepEqual([paged.length, new Set(paged).size, paged.slice(0, 3), paged.slice(-2)], [36, 36, first, last], rate_type);
  }
  const filtered = (await explore({ open_min: '35', top: 25 })).body;
  assert.deepEqual([filtered.filtered_total, filtered.filtered_rows], ['235.00', 4]);
});

test('the company a reader may not see, a missing rate type on a later page and a damaged EUR group are refused', async (t) => {
  const { explore, app, load } = await server(t);
  assert.equal((await explore({}, 'other')).status, 403);
  assert.equal((await explore({ company_code: 'S002' }, 'other')).body.parent_total, '50.00');
  assert.equal((await explore({ marker: 'abc', expected_detail_version: 1 })).status, 400);
  await app.db.run(UPDATE('jod.core.OpenCommitmentGroupsEur').set({ open_commitment: '1' })
    .where({ load_id: load.load_id, company_code: 'S001' }));
  const { body } = await explore();
  assert.deepEqual([body.state, body.parent_total, body.rows, body.ties], ['WAITING', '1.00', [], false]);
  await app.db.run(DELETE.from('jod.mart.EurStatus').where({ measure: 'commitment-ageing' }));
  assert.equal((await explore()).status, 424);
});

test('the Open Commitment summary in EUR reads the same lines as the drill-down pair', async (t) => {
  const { app, version } = await server(t);
  const { status, body } = await app.call('viewer', "open-commitment/summary(companies='all',currency_view='EUR')");
  assert.equal(status, 200, JSON.stringify(body));
  // S001: 100 + 100 - 40 + 40 + 70 USD at 0.5, and 100 EUR as it is; S002: 100 USD at 0.5.
  assert.deepEqual([body.readiness, body.version, body.key_date, body.eur.rate_type, body.eur.date_rule, body.eur.state,
    body.eur.total, body.eur.lines, body.eur.lines_without_rate],
  ['ready', version, BUSINESS_DATE, 'EURX', 'rate at key date', 'ready', '285.00', 7, 0]);
  assert.deepEqual(body.eur.companies.map((row) => [row.company_code, row.state, row.total, row.lines, row.lines_without_rate]),
    [['S001', 'ready', '235.00', 6, 0], ['S002', 'ready', '50.00', 1, 0]]);
  assert.deepEqual(body.totals.map((row) => [row.company_code, row.basis, row.currency, row.total, row.lines]),
    [['S001', 'EUR', 'EUR', '235.00', 6], ['S002', 'EUR', 'EUR', '50.00', 1]]);
  const groups = (await app.call('viewer', 'open-commitment/GroupsEur?companies=all')).body.value;
  assert.deepEqual(groups.map((row) => `${row.company_code} ${row.category} ${row.rate_type} ${row.amount_eur} ${row.lines} ${row.eur_status}`).sort(),
    ['S001 PO EURX 235.000000 6 ready', 'S002 PO EURX 50.000000 1 ready']);
});

test('one line and its history in EUR', async (t) => {
  const { document, history, explore } = await server(t);
  await explore();
  const line = await document({ document_key: 'A', line_key: '00010', expected_detail_version: (await explore()).body.detail_version });
  assert.equal(line.status, 200, JSON.stringify(line.body));
  assert.deepEqual([line.body.state, line.body.rate_type, line.body.rate, line.body.original_open, line.body.original_currency],
    ['READY', 'EURX', '0.5', '100.00', 'USD']);
  assert.deepEqual(line.body.amounts.map((row) => [row.basis, row.currency, row.open, row.ordered]),
    [['EUR', 'EUR', '50.00', '50.00'], ['DOCUMENT', 'USD', '100.00', '100.00'], ['LOCAL', 'GBP', '200.00', '200.00']]);
  const records = await history({ document_key: 'A', line_key: '00010', expected_detail_version: line.body.detail_version });
  assert.deepEqual([records.status, records.body.state, records.body.rate_type], [200, 'NO_ROWS', 'EURX']);
});

test('a record of an order in a third currency has its value in EUR at the rate of the key date', async (t) => {
  // Fully invoiced in USD, and by its books value still open in GBP: in EUR, from USD, nothing is open.
  const billed = { document_key: 'H', company_code: 'S001', currency: 'USD', document_date: '2025-12-20', age_days: 11,
    bucket: '0-30', open: 100, invoiced: 150 };
  const { explore, document, history } = await server(t, [...ORDERS, billed]);
  const row = (await explore()).body.rows.find((found) => found.document_key === 'H');
  assert.deepEqual([row.open, row.ordered, row.invoiced, row.original_open], ['0.00', '50.00', '50.00', '0.00']);
  const version = (await explore()).body.detail_version;
  const line = (await document({ document_key: 'H', line_key: '00010', expected_detail_version: version })).body;
  assert.deepEqual(line.amounts.map((found) => [found.basis, found.open, found.invoiced]),
    [['EUR', '0.00', '50.00'], ['DOCUMENT', '0.00', '100.00'], ['LOCAL', '50.00', '150.00']]);
  const records = (await history({ document_key: 'H', line_key: '00010', expected_detail_version: version })).body;
  assert.deepEqual(records.rows.map((found) => [found.currency_document, found.value_document, found.currency_local,
    found.value_local, found.value_eur]), [['USD', '100.00', 'GBP', '150.00', '50.00']]);
});

test('company currency is answered as before', async (t) => {
  const { explore } = await server(t);
  const { body } = await explore({ currency_view: '', basis: 'DOCUMENT', currency: 'USD' });
  assert.deepEqual([body.parent_total, body.population_total, body.population_rows, !body.rate_type, body.rows[0].rate ?? null],
    ['270.00', '270.00', 5, true, null]);
});

// Thirty more lines in USD, so that the figure has a second page.
const many = () => [...ORDERS, ...Array.from({ length: 30 }, (_, i) => ({ ...ORDERS[0], document_key: `H${String(i + 10)}`, open: 2 }))];

test('age bands that differ only in the lines without a rate hold the figure back', async (t) => {
  const { explore, app, load } = await server(t);
  await app.db.run(UPDATE('jod.core.CommitmentAgeingGroupsEur').set({ lines_without_rate: 1 })
    .where({ load_id: load.load_id, company_code: 'S001', rate_type: 'EURX' }));
  const { body } = await explore();
  assert.deepEqual([body.state, body.rows, body.ties], ['WAITING', [], false]);
});

test('a marker of one rate type is refused at another', async (t) => {
  const { explore, set } = await server(t, many());
  const first = (await explore({ top: 25 })).body;
  const next = { top: 25, marker: first.next_marker, expected_detail_version: first.detail_version };
  assert.equal((await explore({ ...next, expected_rate_type: 'EURX' })).status, 200);
  assert.equal((await set('P')).status, 204);
  assert.equal((await explore({ ...next, expected_rate_type: 'P' })).status, 400);
});

test('a rate type changed while the answer is made up is refused', async (t) => {
  const { explore, set, app } = await server(t);
  assert.equal((await set('P')).status, 204);
  assert.equal((await set('EURX')).status, 204);
  assert.equal((await explore()).status, 200);
  // The setting changes after the request has read it, while it reads the lines.
  let changed = false;
  app.db.after('READ', 'jod.core.CommitmentAgeingLines', async () => {
    if (changed) return;
    changed = true;
    await app.db.run(UPDATE('jod.settings.Values').set({ value: '"P"' }).where({ name: 'currency.eur_rate_type' }));
  });
  const { status, body } = await explore();
  assert.deepEqual([changed, status, body.error?.code], [true, 409, 'RateTypeChanged']);
});

test('the lines without a rate under a filter are counted apart from all of them', async (t) => {
  const { explore, set } = await server(t);
  assert.equal((await set('M')).status, 204);
  // M has no rate for USD: five of the six lines of the company, one of which starts with A, and E is in EUR.
  for (const [search, rows, without] of [['A', 1, 1], ['E', 1, 0]]) {
    const { body } = await explore({ search });
    assert.deepEqual([body.lines_without_rate, body.filtered_rows, body.filtered_without_rate], [5, rows, without], search);
  }
});
