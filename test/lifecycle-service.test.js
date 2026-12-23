import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { parseCsv } from '../srv/measures/csv.ts';
import { buildLifecycle, buildLifecycleFromLoad } from '../srv/core-lifecycle.ts';
import { openLedgerInput } from '../srv/core-open-commitment.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { publishLifecycle, stageLifecycle } from '../srv/lifecycle-publish.ts';
import { loadSynthetic } from '../load/synthetic.ts';
import { grant, startServer } from './server.js';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const csv = (path) => {
  const [header, ...values] = parseCsv(readFileSync(new URL(path, import.meta.url), 'utf8'));
  return values.map((value) => Object.fromEntries(header.map((field, index) => [field, value[index]])));
};
const scenario = json('../parity/open-commitment/input/scenario.json');
const invoiceRows = csv('../parity/lifecycle/input/invoices.csv');
const paymentRows = csv('../parity/lifecycle/input/payments.csv');
const invoiceOptions = {
  currency_decimals: { USD: 2, EUR: 2, JPY: 0 }, company_currencies: { S001: 'JPY' },
  controls: [['DOCUMENT', 'S001', 'USD', 11, '630.00'], ['LOCAL', 'S001', 'JPY', 11, '630']],
};
const paymentOptions = {
  source_id: 'lifecycle-synthetic-v1', complete_companies: ['S001'],
  currency_decimals: { USD: 2, EUR: 2, JPY: 0 }, company_currencies: { S001: 'JPY' },
  controls: [
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'USD', count: 7, gross: '540.00', net: '540.00' },
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'EUR', count: 1, gross: '100.00', net: '100.00' },
    { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 8, gross: '640', net: '640' },
  ],
};
const poOptions = {
  currency_decimals: scenario.currency_decimals, company_currencies: scenario.company_currencies,
  controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
  progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
    ({ basis, company_code, currency, received, invoiced })),
  settings: scenario.settings, companies: scenario.companies,
};

async function seedLoad(db, { source = 'synthetic', precisionOverrides = {} } = {}) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source, client: '300', loaded_at: new Date().toISOString() }));
  if (source === 'synthetic') {
    await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies).map(([BUKRS, WAERS]) =>
      ({ load_id, source, MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
    const precision = { ...scenario.currency_decimals, USD: 2, EUR: 2, JPY: 0, ...precisionOverrides };
    await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(precision)
      .map(([CURRKEY, CURRDEC]) => ({ load_id, source, CURRKEY, CURRDEC }))));
  }
  return load_id;
}

async function build(db, load_id) {
  return buildLifecycle(db, load_id, scenario.rows, poOptions, invoiceRows, invoiceOptions, paymentRows, paymentOptions);
}

test('lifecycle builds and publishes checked synthetic status groups for scoped reads and exports', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedLoad(app.db);
  const expected = await build(app.db, load_id);
  const staged = await stageLifecycle(app.db, load_id, expected);
  assert.equal(staged.status, 'checked');
  await publishLifecycle(app.db, staged.version);

  const statuses = await app.call('viewer', 'lifecycle/Statuses?companies=S001');
  assert.equal(statuses.status, 200);
  const rows = statuses.body.value;
  assert.ok(rows.some((row) => row.group_kind === 'PO_LINE' && row.dimension === 'DELIVERY' &&
    row.status === 'PARTIALLY_DELIVERED' && row.company_code === 'S001'));
  assert.ok(rows.some((row) => row.group_kind === 'PAYMENT' && row.status === 'SETTLED_WITHOUT_CASH' &&
    row.category === 'PO' && row.currency === 'USD'));
  assert.equal((await app.call('viewer', 'lifecycle/Statuses?companies=S002')).status, 403);

  const downPayments = await app.call('viewer', 'lifecycle/DownPayments?companies=S001');
  assert.equal(downPayments.status, 200);
  assert.deepEqual(downPayments.body.value.map(({ company_code, count }) => [company_code, count]), [['S001', 1]]);

  const exported = await app.call('viewer', "lifecycle/exportStatuses(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  const statusRows = exported.bytes.toString('utf8').replace(/^\uFEFF/, '').split('\r\n')
    .filter((line) => line && !line.startsWith('# '));
  assert.ok(statusRows.includes('S001,PAYMENT,PO,PAYMENT,SETTLED_WITHOUT_CASH,USD,1,100.00'));
  assert.doesNotMatch(exported.bytes.toString('utf8'), /S002/);
  const downPaymentExport = await app.call('viewer', "lifecycle/exportDownPayments(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(downPaymentExport.status, 200, JSON.stringify(downPaymentExport.body));
  const downPaymentRows = downPaymentExport.bytes.toString('utf8').replace(/^\uFEFF/, '').split('\r\n')
    .filter((line) => line && !line.startsWith('# '));
  assert.ok(downPaymentRows.includes('S001,1'));
});

test('lifecycle refuses non-synthetic, unaligned currency precision and date-bounded snapshots before writes', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const external = await seedLoad(app.db, { source: 'sap' });
  await assert.rejects(build(app.db, external), /synthetic canonical ledgers only/);
  const precision = await seedLoad(app.db, { precisionOverrides: { BHD: 2 } });
  await assert.rejects(build(app.db, precision), /precision does not match this load/);
  const bounded = await seedLoad(app.db);
  await assert.rejects(buildLifecycle(app.db, bounded, scenario.rows, { ...poOptions, date_from: '2026-01-01' },
    invoiceRows, invoiceOptions, paymentRows, paymentOptions), /full-period canonical ledgers/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.LifecycleStatusGroups'));
  assert.equal(rows.length, 0);
});

test('lifecycle refuses invoices from a company without independently declared payment coverage', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const s002Invoice = { ...invoiceRows[0], company_code: 'S002', document_key: 'S002-I1',
    currency_local: 'JPY', net_local: '100' };
  const rows = [...invoiceRows, s002Invoice];
  const controls = [
    ...invoiceOptions.controls,
    ['DOCUMENT', 'S002', 'USD', 1, '100.00'], ['LOCAL', 'S002', 'JPY', 1, '100'],
  ];
  const options = { ...invoiceOptions, company_currencies: { S001: 'JPY', S002: 'JPY' },
    currency_decimals: { ...invoiceOptions.currency_decimals, ...scenario.currency_decimals }, controls };
  await assert.rejects(buildLifecycle(app.db, load_id, scenario.rows, poOptions, rows, options, paymentRows, paymentOptions), /coverage/);
  const groups = await app.db.run(cds.ql.SELECT.from('jod.core.LifecycleStatusGroups').where({ load_id }));
  assert.equal(groups.length, 0);
});

test('an all-listed lifecycle population stages and publishes; an unexplained empty status set still refuses', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'committed');
  // Every PO line is listed (unknown category): no valued status group and no source status group.
  await app.db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id }));
  const result = await buildLifecycleFromLoad(app.db, load_id, '2026', { controls: [], progress_controls: [] }, []);
  assert.deepEqual([result.po_line_statuses.length, result.empty_explained], [0, true]);
  const staged = await stageLifecycle(app.db, load_id, result);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishLifecycle(app.db, staged.version);

  // The same empty status set without the all-listed explanation is still refused at the stage.
  const other = await loadSynthetic(app.db, 'committed');
  const refused = await stageLifecycle(app.db, other, { po_line_statuses: [], payment_statuses: [], down_payments: [] });
  assert.deepEqual([refused.status, refused.problem], ['failed', 'No control totals from the source']);
});

test('a valued ledger with no selected status refuses at the build, not only at the stage', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await loadSynthetic(app.db, 'committed');
  // Valued lines, but all of them contracts: no selected PO line, so the status set is empty and no listing explains it.
  await app.db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'K' }).where({ load_id }));
  const { rows, base } = await openLedgerInput(app.db, load_id, '2026');
  assert.ok(rows.length > 0, 'the ledger is not empty');
  // The net and progress controls are worked out from those rows, so only the empty status set is under test.
  const sums = new Map();
  const add = (basis, row, currency, net, received, invoiced) => {
    const key = [basis, row.company_code, currency].join('\0');
    const group = sums.get(key) ?? { basis, company_code: row.company_code, currency, count: 0,
      total: parseDecimal('0'), received: parseDecimal('0'), invoiced: parseDecimal('0') };
    group.count += 1; group.total = addDecimal(group.total, parseDecimal(net));
    group.received = addDecimal(group.received, parseDecimal(received)); group.invoiced = addDecimal(group.invoiced, parseDecimal(invoiced));
    sums.set(key, group);
  };
  for (const row of rows) {
    add('DOCUMENT', row, row.currency_document, row.net_document, row.received_document, row.invoiced_document);
    add('LOCAL', row, row.currency_local, row.net_local, row.received_local, row.invoiced_local);
  }
  const fixed = (value, currency) => toFixedDecimal(value, base.currency_decimals[currency]);
  const controls = [...sums.values()].map((group) => ({ basis: group.basis, company_code: group.company_code,
    currency: group.currency, count: group.count, total: fixed(group.total, group.currency) }));
  const progress_controls = [...sums.values()].map((group) => ({ basis: group.basis, company_code: group.company_code,
    currency: group.currency, received: fixed(group.received, group.currency), invoiced: fixed(group.invoiced, group.currency) }));
  await assert.rejects(buildLifecycleFromLoad(app.db, load_id, '2026', { controls, progress_controls }, []),
    /No lifecycle statuses from the source/);
});

// A driver read-back shape: upper-case column names, counts as strings, decimal amounts at the CORE
// column's nine places, codes padded, fields reordered. The stage must compare value for value, never
// by the raw representation a driver happens to return.
function hanaShapedDb(db) {
  return {
    run: async (...args) => {
      const rows = await db.run(...args);
      if (!Array.isArray(rows) || !/LifecycleStatusGroups|LifecycleDownPayments|LifecycleLines/.test(JSON.stringify(args[0] ?? ''))) return rows;
      // A row count keeps its own alias, as CAP quotes it.
      return rows.map((row) => 'total' in row ? row : Object.fromEntries(Object.entries(row).reverse().map(([key, value]) => [
        key.toUpperCase(),
        key === 'load_id' ? value
          : key === 'line_count' || key === 'count' ? String(value)
            : key === 'document_net' ? Number(value).toFixed(9)
              : typeof value === 'string' ? `${value}  ` : value,
      ])));
    },
    tx: (...args) => db.tx(...args),
  };
}

test('lifecycle staging accepts equivalent driver-shaped CORE read-backs (upper-case keys, padded codes, string counts and 9-place amounts)', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const expected = await build(app.db, load_id);
  const staged = await stageLifecycle(hanaShapedDb(app.db), load_id, expected);
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishLifecycle(app.db, staged.version);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.mart.LifecycleStatusGroups').where({ version: staged.version }));
  assert.ok(rows.length > 0);
  const downPayments = await app.db.run(cds.ql.SELECT.from('jod.mart.LifecycleDownPayments').where({ version: staged.version }));
  assert.deepEqual(downPayments.map(({ company_code, count }) => [company_code, Number(count)]), [['S001', 1]]);
});

test('lifecycle staging rejects status groups that differ from the calculated result', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db);
  const expected = await build(app.db, load_id);
  const altered = { ...expected, payment_statuses: expected.payment_statuses.map((row, index) => index === 0
    ? { ...row, status: 'UNPAID' } : row) };
  await assert.rejects(stageLifecycle(app.db, load_id, altered), /groups do not match/);
  const alteredDownPayments = { ...expected, down_payments: expected.down_payments.map((row) => ({ ...row, count: row.count + 1 })) };
  await assert.rejects(stageLifecycle(app.db, load_id, alteredDownPayments), /down-payment counts do not match/);
  const versions = await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'lifecycle' }));
  assert.equal(versions.length, 0);
});

const storedLines = (db, load_id) => db.run(cds.ql.SELECT.from('jod.core.LifecycleLines').where({ load_id })
  .orderBy('company_code', 'dimension', 'document_key', 'line_key'));

test('lifecycle stores one row per order line and status, signed, and the rows add up to every status group', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedLoad(app.db);
  const expected = await build(app.db, load_id);
  const lines = await storedLines(app.db, load_id);
  // The scenario carries a return item and several currencies, so both are really under test.
  assert.ok(new Set(lines.map((line) => line.currency)).size > 1, 'more than one currency');
  assert.ok(lines.some((line) => Number(line.document_net) < 0), 'a return item counts against');
  const units = (value) => BigInt(Math.round(Number(value) * 1000));
  for (const group of expected.po_line_statuses) {
    const own = lines.filter((line) => ['company_code', 'category', 'dimension', 'status', 'currency']
      .every((field) => line[field] === group[field]));
    assert.equal(own.length, group.line_count);
    assert.equal(own.reduce((sum, line) => sum + units(line.document_net), 0n), units(group.document_net));
  }
  assert.equal(lines.length, expected.po_line_statuses.reduce((sum, group) => sum + group.line_count, 0));
  const delivery = lines.filter((line) => line.dimension === 'DELIVERY').map((line) => [line.document_key, line.line_key]);
  assert.deepEqual(lines.filter((line) => line.dimension === 'INVOICE').map((line) => [line.document_key, line.line_key]), delivery);

  const staged = await stageLifecycle(app.db, load_id, expected);
  assert.equal(staged.status, 'checked');
  await publishLifecycle(app.db, staged.version);
  // A version published without the rows (every one before this table) reads as it did.
  const before = (await app.call('viewer', 'lifecycle/Statuses?companies=S001')).body.value;
  await app.db.run(cds.ql.DELETE.from('jod.core.LifecycleLines').where({ load_id }));
  assert.deepEqual((await app.call('viewer', 'lifecycle/Statuses?companies=S001')).body.value, before);
});

test('lifecycle is not staged when a stored order line is missing or changed', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const spoilt = async (spoil, message) => {
    const load_id = await seedLoad(app.db);
    const expected = await build(app.db, load_id);
    const [line] = await storedLines(app.db, load_id);
    const where = { load_id, company_code: line.company_code, dimension: line.dimension,
      document_key: line.document_key, line_key: line.line_key };
    await spoil(where, line);
    await assert.rejects(stageLifecycle(app.db, load_id, expected), message);
  };
  await spoilt((where) => app.db.run(cds.ql.DELETE.from('jod.core.LifecycleLines').where(where)), /do not match the status groups/);
  await spoilt((where, line) => app.db.run(cds.ql.UPDATE('jod.core.LifecycleLines')
    .set({ document_net: Number(line.document_net) + 1 }).where(where)), /do not match the calculated result/);
  await spoilt((where) => app.db.run(cds.ql.UPDATE('jod.core.LifecycleLines').set({ status: 'UNKNOWN' }).where(where)),
    /do not match the calculated result/);
  assert.equal((await app.db.run(cds.ql.SELECT.from('jod.mart.Versions').where({ measure: 'lifecycle' }))).length, 0);
});
