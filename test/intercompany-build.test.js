// The report built from a load's copied rows: two made-up companies that trade with each other, one pound invoice and
// one yen invoice, a payment, and a supplier that is not of the group. All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { buildIntercompany, intercompanyInput } from '../srv/intercompany-build.ts';
import { listVersion, replaceList } from '../srv/intercompany-account-list.ts';
import { stagePaid } from '../srv/paid-publish.ts';
import { intercompanyTotals, stageIntercompany } from '../srv/intercompany-publish.ts';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;
const load_id = 'made-up-load';
const M = '300';

// What the made-up source says Paid should come to. A total other than the lines' own makes the check refuse it.
const control = (basis, currency, lines, total, more = {}) =>
  ({ company_code: 'BB01', period: '2025-03', basis, currency, lines, total, ...more });
const checkPaid = (db, total = '100', payment = '100') => stagePaid(db, load_id,
  [control('DOCUMENT', 'GBP', 2, total), control('LOCAL', 'EUR', 2, '120')],
  [control('DOCUMENT', 'GBP', 1, payment, { entry_class: 'VENDOR_PAYMENT' }), control('LOCAL', 'EUR', 1, '120', { entry_class: 'VENDOR_PAYMENT' }),
    control('DOCUMENT', 'GBP', 1, '100', { entry_class: 'UNCLASSIFIED' }), control('LOCAL', 'EUR', 1, '120', { entry_class: 'UNCLASSIFIED' })]);

// `paid`: 'checked' as a good run leaves it, 'stored' with its lines alone, or '' when Paid was not built.
async function database(paid = 'checked') {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  const raw = (table, ...rows) => db.run(INSERT.into(`jod.raw.${table}`)
    .entries(rows.map((row) => ({ load_id, source: 'synthetic', ...(table === 'TCURX' ? {} : { MANDT: M }), ...row }))));
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: M, loaded_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), seconds: 0, slices: 1,
    source_rows: 1, loaded_rows: 1, status: 'ok',
  }));
  await raw('TCURX', { CURRKEY: 'JPY', CURRDEC: 0 });
  await raw('TBSL', { BSCHL: '25', XZAHL: 'X' }, { BSCHL: '31', XZAHL: '' });
  await raw('T001', { BUKRS: 'BB01', WAERS: 'EUR', RCOMP: 'BB0001', KTOPL: 'CHRT' }, { BUKRS: 'SS01', WAERS: 'EUR', RCOMP: 'SS0001', KTOPL: 'CHRT' });
  await raw('LFA1', { LIFNR: 'ICSS01', NAME1: 'made up', VBUND: 'SS0001' }, { LIFNR: 'OTHER1', NAME1: 'made up' });
  await raw('KNA1', { KUNNR: 'ICBB01', NAME1: 'made up', VBUND: 'BB0001' });
  const head = (BUKRS, BELNR, BUDAT, more = {}) => ({ BUKRS, BELNR, GJAHR: '2025', BLART: 'KR', BUDAT, WAERS: 'GBP', AWTYP: 'BKPF', WWERT: BUDAT, ...more });
  await raw('BKPF', head('BB01', '1900000001', '20250110', { XBLNR: '1800000001' }), head('SS01', '1800000001', '20250109', { BLART: 'DR' }),
    head('BB01', '1900000002', '20250111', { WAERS: 'JPY' }), head('BB01', '2000000001', '20250301', { BLART: 'KZ', WWERT: '20250228' }),
    head('BB01', '1900000003', '20250112'));
  const line = (BUKRS, BELNR, BUZEI, KOART, SHKZG, WRBTR, DMBTR, more = {}) =>
    ({ BUKRS, BELNR, GJAHR: '2025', BUZEI, KOART, SHKZG, WRBTR, DMBTR, ...more });
  await raw('BSEG', line('BB01', '1900000001', '001', 'K', 'H', '100.00', '120.00'),
    line('BB01', '1900000001', '002', 'S', 'S', '100.00', '120.00', { HKONT: '0000400000' }),
    line('SS01', '1800000001', '001', 'D', 'S', '100.00', '120.00'),
    line('SS01', '1800000001', '002', 'S', 'H', '100.00', '120.00', { HKONT: '0000600000' }),
    // Yen are stored a hundredth of their value.
    line('BB01', '1900000002', '001', 'K', 'H', '50.00', '30.00'), line('BB01', '1900000002', '002', 'S', 'S', '50.00', '30.00', { HKONT: '0000400000' }));
  const item = (BUKRS, BELNR, BSCHL, SHKZG, WRBTR, DMBTR, more = {}) =>
    ({ BUKRS, BELNR, GJAHR: '2025', BUZEI: '001', BSCHL, SHKZG, WRBTR, DMBTR, WAERS: 'GBP', ...more });
  await raw('BSAK', item('BB01', '1900000001', '31', 'H', '100.00', '120.00', { LIFNR: 'ICSS01', AUGBL: '2000000001' }),
    item('BB01', '2000000001', '25', 'S', '100.00', '120.00', { LIFNR: 'ICSS01', AUGBL: '2000000001' }));
  await raw('BSIK', item('BB01', '1900000002', '31', 'H', '50.00', '30.00', { LIFNR: 'ICSS01', WAERS: 'JPY' }),
    item('BB01', '1900000003', '31', 'H', '7.00', '8.00', { LIFNR: 'OTHER1' }));
  await raw('BSID', item('SS01', '1800000001', '01', 'S', '100.00', '120.00', { KUNNR: 'ICBB01' }));
  await raw('TCURR', { KURST: 'EURX', FCURR: 'GBP', TCURR: 'EUR', GDATU: String(99999999 - 20250101), UKURS: 1.2, FFACT: 1, TFACT: 1 });
  if (paid) {
    const lineOf = (basis, currency, amount, more = {}) => ({
      load_id, company_code: 'BB01', basis, currency, month: '2025-03', entry_class: 'VENDOR_PAYMENT', source_year: '2025',
      payment_key: '2000000001', line_key: '001', event_key: '2000000001', amount, ...more,
    });
    // The Paid measure also lists the cleared invoice, as not classified: that is no payment.
    const cleared = { entry_class: 'UNCLASSIFIED', payment_key: '1900000001' };
    await db.run(INSERT.into('jod.core.PaidLines').entries([
      lineOf('DOCUMENT', 'GBP', '100.00'), lineOf('LOCAL', 'EUR', '120.00'),
      lineOf('DOCUMENT', 'GBP', '100.00', cleared), lineOf('LOCAL', 'EUR', '120.00', cleared),
    ]));
  }
  if (paid === 'checked') assert.equal((await checkPaid(db)).status, 'checked');
  return db;
}

test('the report is built from the copied rows, with shifted amounts, accounts, links, payments and EUR', async () => {
  const db = await database();
  await buildIntercompany(db, load_id);
  const of = (entity) => db.run(SELECT.from(`jod.core.${entity}`).where({ load_id }));
  const lines = (await of('IntercompanyLines')).sort((a, b) => (`${a.figure}${a.document_number}` < `${b.figure}${b.document_number}` ? -1 : 1));
  assert.deepEqual(lines.map((row) => [row.figure, row.company_code, row.document_number, row.currency_code, Number(row.amount),
    row.match_label, row.eur_eurx === null ? null : Number(row.eur_eurx), row.eur_date]), [
    ['BOUGHT', 'BB01', '1900000001', 'GBP', 100, 'REFERENCE', 120, '2025-01-10'],
    ['BOUGHT', 'BB01', '1900000002', 'JPY', 5000, 'NONE', null, '2025-01-11'],
    ['PAID', 'BB01', '2000000001', 'GBP', 100, null, 120, '2025-02-28'],
    ['SOLD', 'SS01', '1800000001', 'GBP', 100, 'REFERENCE', 120, '2025-01-09'],
  ]);
  const accounts = (await of('IntercompanyAccounts')).map((row) => `${row.kind} ${row.account} ${Number(row.amount)}`).sort();
  assert.deepEqual(accounts, ['NET 0000400000 100', 'NET 0000400000 5000', 'NET 0000600000 100']);
  assert.deepEqual((await of('IntercompanyPartners')).map((row) => `${row.side} ${row.partner_number} ${row.partner_company}`).sort(),
    ['CUSTOMER ICBB01 BB01', 'SUPPLIER ICSS01 SS01']);
  const [pounds] = (await of('IntercompanyPairs')).filter((row) => row.currency_code === 'GBP');
  // The app holds no account list yet: the accounts are not on it, so bought and sold are not known.
  assert.deepEqual([pounds.seller, pounds.buyer, Number(pounds.bought), Number(pounds.not_known_bought), Number(pounds.not_known_sold),
    Number(pounds.paid), pounds.outcome], ['SS01', 'BB01', 0, 100, 100, 100, 'SMALL']);
});

test('the account list in the app names the natures, its version is kept, and one party may hold several lines', async () => {
  const db = await database();
  // The yen invoice gets a second, retention line of the same supplier.
  await db.run(cds.ql.UPDATE('jod.raw.BSEG').set({ WRBTR: '60.00', DMBTR: '36.00' }).where({ BELNR: '1900000002', BUZEI: '002' }));
  await db.run(INSERT.into('jod.raw.BSEG').entries({
    load_id, source: 'synthetic', MANDT: M, BUKRS: 'BB01', BELNR: '1900000002', GJAHR: '2025', BUZEI: '003', KOART: 'K', SHKZG: 'H', WRBTR: '10.00', DMBTR: '6.00',
  }));
  await db.run(INSERT.into('jod.raw.BSIK').entries({
    load_id, source: 'synthetic', MANDT: M, BUKRS: 'BB01', BELNR: '1900000002', GJAHR: '2025', BUZEI: '003', BSCHL: '31', SHKZG: 'H', WRBTR: '10.00', DMBTR: '6.00', WAERS: 'JPY', LIFNR: 'ICSS01',
  }));
  await db.run(cds.ql.UPDATE('jod.raw.BSEG').set({ KOART: 'K' }).where({ BUZEI: '001', KOART: '' }));
  await replaceList(db, 'admin', 'chart,account,nature,direction,state\nCHRT,400000,GOODS_SERVICES,,CONFIRMED\nCHRT,600000,GOODS_SERVICES,,CONFIRMED');
  await buildIntercompany(db, load_id);
  const of = (entity) => db.run(SELECT.from(`jod.core.${entity}`).where({ load_id }));
  const yen = (await of('IntercompanyLines')).filter((row) => row.currency_code === 'JPY');
  assert.deepEqual(yen.map((row) => [Number(row.amount), row.nature, row.nature_reason ?? '']).sort(),
    [[1000, 'GOODS_SERVICES', ''], [5000, 'GOODS_SERVICES', '']]);
  const [pounds] = (await of('IntercompanyPairs')).filter((row) => row.currency_code === 'GBP');
  assert.deepEqual([Number(pounds.bought), Number(pounds.sold), pounds.outcome], [100, 100, 'SMALL']);
  const [built] = await of('IntercompanyBuilds');
  assert.equal(built.account_list_version, listVersion(['400000', '600000'].map((account) =>
    ({ chart: 'CHRT', account: account.padStart(10, '0'), nature: 'GOODS_SERVICES', direction: '', state: 'CONFIRMED' }))));
  assert.equal(Boolean(built.account_groups_set), false); // none was configured for this build
});

test('every supplier and customer line reaches the calculation with its number, group company or not', async () => {
  const db = await database();
  // An ordinary supplier has a line in the group supplier's invoice.
  await db.run(INSERT.into('jod.raw.BSEG').entries({
    load_id, source: 'synthetic', MANDT: M, BUKRS: 'BB01', BELNR: '1900000001', GJAHR: '2025', BUZEI: '003', KOART: 'K', SHKZG: 'H', WRBTR: '5.00', DMBTR: '6.00',
  }));
  await db.run(INSERT.into('jod.raw.BSIK').entries({
    load_id, source: 'synthetic', MANDT: M, BUKRS: 'BB01', BELNR: '1900000001', GJAHR: '2025', BUZEI: '003', BSCHL: '31', SHKZG: 'H', WRBTR: '5.00', DMBTR: '6.00', WAERS: 'GBP', LIFNR: 'OTHER1',
  }));
  const { input } = await intercompanyInput(db, load_id);
  const partnerLines = input.ledger.filter((line) => line.account_type === 'K' || line.account_type === 'D');
  assert.deepEqual(partnerLines.map((line) => `${line.document} ${line.account_type} ${line.party}`).sort(), [
    '1800000001 D ICBB01', '1900000001 K ICSS01', '1900000001 K OTHER1', '1900000002 K ICSS01',
  ]);
});
test('staging checks the EUR amounts from the document amounts, and a missing rate is incomplete, not failed', async () => {
  const db = await database();
  await db.run(cds.ql.UPDATE('jod.raw.TCURR').set({ UKURS: 1.5 }).where({ FCURR: 'GBP' }));
  // A yen item with nothing in either amount: there is no yen rate, and none is needed.
  await db.run(INSERT.into('jod.raw.BSIK').entries({
    load_id, source: 'synthetic', MANDT: M, BUKRS: 'BB01', BELNR: '1900000002', GJAHR: '2025', BUZEI: '002', BSCHL: '31',
    SHKZG: 'H', WRBTR: '0.00', DMBTR: '0.00', WAERS: 'JPY', LIFNR: 'ICSS01',
  }));
  await buildIntercompany(db, load_id);
  const lines = await db.run(SELECT.from('jod.core.IntercompanyLines').where({ load_id }));
  const of = (number, item = '001') => lines.find((line) => line.document_number === number && line.item === item);
  // The pounds are converted, not the books amount of 120.00.
  assert.equal(Number(of('1900000001').eur_eurx), 150);
  assert.deepEqual([Number(of('1900000002', '002').eur_eurx), of('1900000002', '002').eur_eurx_reason], [0, null]);
  assert.equal(of('1900000002').eur_eurx, null);
  const staged = await stageIntercompany(db, load_id, intercompanyTotals(lines.map((line) => ({ ...line, currency: line.currency_code }))));
  assert.equal(staged.status, 'checked');
  const states = await db.run(SELECT.from('jod.mart.EurStatus').where({ measure: 'intercompany', version: staged.version }));
  assert.deepEqual(states.map((row) => [row.rate_type, row.state]).sort(), [['EURX', 'incomplete'], ['M', 'incomplete'], ['P', 'incomplete']]);
});

test('without the Paid measure nothing is built', async () => {
  const db = await database('');
  await assert.rejects(buildIntercompany(db, load_id), /needs a checked Paid figure/);
  assert.equal((await db.run(SELECT.from('jod.core.IntercompanyLines'))).length, 0);
});

test('a Paid figure its check refused is not built on, although its lines stay stored', async () => {
  const refused = async (db, reason) => {
    assert.equal((await db.run(SELECT.from('jod.core.PaidLines'))).length, 4);
    await assert.rejects(buildIntercompany(db, load_id), reason);
    for (const entity of ['jod.core.IntercompanyLines', 'jod.core.IntercompanyBuilds']) {
      assert.equal((await db.run(SELECT.from(entity))).length, 0, entity);
    }
  };
  // The source totals differ: a version is kept, marked failed.
  const totals = await database('stored');
  assert.equal((await checkPaid(totals, '999')).status, 'failed');
  await refused(totals, /refused by its check/);
  // The entry classes differ: the check stops before it keeps a version.
  const classes = await database('stored');
  await assert.rejects(checkPaid(classes, '100', '999'), /Paid class/);
  await refused(classes, /needs a checked Paid figure/);
});
