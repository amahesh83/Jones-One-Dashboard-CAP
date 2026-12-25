// One published pair written by hand, for the drill-down tests: the RAW rows the lines were calculated from and the
// published lines, groups and coverage, so that each case can damage exactly one thing. Synthetic data only.
import { randomUUID } from 'node:crypto';
import cds from '@sap/cds';

const { SELECT, INSERT, UPDATE, UPSERT, DELETE } = cds.ql;
const model = await cds.load('db');
export const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);

export const BUSINESS_DATE = '2025-12-31';
export const LOCAL = 'GBP';
// Order, company, currency, order date, days to the business date, band, open amount. The local amount is twice it:
// the order's rate is 2. C is a return. A and B are worth the same in two bands, C and D cancel out, E differs from A
// only in currency, and G only in company.
export const ORDERS = [
  ['A', 'S001', 'USD', '2025-12-20', 11, '0-30', 100],
  ['B', 'S001', 'USD', '2025-11-01', 60, '31-60', 100],
  ['C', 'S001', 'USD', '2025-12-20', 11, '0-30', -40],
  ['D', 'S001', 'USD', '2025-12-25', 6, '0-30', 40],
  ['E', 'S001', 'EUR', '2025-12-20', 11, '0-30', 100],
  ['F', 'S001', 'USD', '2025-12-20', 11, '0-30', 70],
  ['G', 'S002', 'USD', '2025-12-20', 11, '0-30', 100],
].map(([document_key, company_code, currency, document_date, age_days, bucket, open]) =>
  ({ document_key, company_code, currency, document_date, age_days, bucket, open }));

const summed = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const id = JSON.stringify(key(row));
    const group = groups.get(id) ?? { ...key(row), lines: 0, total: 0 };
    group.lines += 1;
    group.total += row.amount;
    groups.set(id, group);
  }
  return [...groups.values()];
};

let version = 0;

/**
 * A new load holding the given orders, one line each, published as one version of each measure. An order may name its
 * line (`line_key`), and may say what differs in its RAW item (`item`). One with `invoiced` (local value) is fully
 * invoiced in its own currency at that local value, so it is open on the local basis only. One with `open: 0` and no
 * invoice expects none, and has no published line.
 */
export async function published(orders = ORDERS, target = db) {
  const load_id = randomUUID();
  version += 1;
  const own = version;
  const raw = { load_id, source: 'synthetic', MANDT: '300' };
  const companies = [...new Set(orders.map((order) => order.company_code))];
  const net = (order) => Math.abs(order.net ?? order.open);
  const line = (order) => order.line_key ?? '00010';
  const openLocal = (order) => (order.invoiced === undefined ? order.open * 2 : net(order) * 2 - order.invoiced);
  const openDocument = (order) => (order.invoiced === undefined ? order.open : 0);
  const stored = orders.filter((order) => openDocument(order) !== 0 || openLocal(order) !== 0);

  await target.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  await target.run(INSERT.into('jod.load.LoadHeader').entries({ load_id, year: '2025', client: '300', source: 'synthetic',
    plan: 'fixture', started_at: new Date().toISOString(), state: 'complete' }));
  await target.run(INSERT.into('jod.raw.T001').entries(companies.map((BUKRS) => ({ ...raw, BUKRS, WAERS: LOCAL, BUTXT: `Synthetic ${BUKRS}` }))));
  await target.run(INSERT.into('jod.raw.TCURX').entries(['USD', 'EUR', LOCAL, 'JPY'].map((CURRKEY) => ({ load_id, source: 'synthetic',
    CURRKEY, CURRDEC: CURRKEY === 'JPY' ? 0 : 2 }))));
  await target.run(INSERT.into('jod.raw.TCURF').entries(['USD', 'EUR'].map((FCURR) => ({ ...raw, KURST: 'M', FCURR, TCURR: LOCAL,
    GDATU: '79799898', FFACT: 1, TFACT: 1 }))));
  const headers = [...new Map(orders.map((order) => [order.document_key, order])).values()];
  await target.run(INSERT.into('jod.raw.EKKO').entries(headers.map((order) => ({ ...raw, EBELN: order.document_key,
    BUKRS: order.company_code, BSTYP: 'F', WAERS: order.currency, BEDAT: order.document_date.replaceAll('-', ''), WKURS: 2, LIFNR: '0000900001', EKGRP: 'P01' }))));
  await target.run(INSERT.into('jod.raw.LFA1').entries({ ...raw, LIFNR: '0000900001', NAME1: 'Synthetic Supplier One' }));
  await target.run(INSERT.into('jod.raw.EKPO').entries(orders.map((order) => ({ ...raw, EBELN: order.document_key,
    EBELP: line(order), NETWR: String(net(order)), NETPR: String(net(order)), PEINH: 1, MENGE: '1', LOEKZ: '', ELIKZ: '', EREKZ: '',
    REPOS: order.open === 0 && order.invoiced === undefined ? '' : 'X', RETPO: order.open < 0 ? 'X' : '', ...order.item }))));
  const invoices = orders.filter((order) => order.invoiced !== undefined);
  if (invoices.length) {
    await target.run(INSERT.into('jod.raw.EKBE').entries(invoices.map((order, i) => ({ ...raw, EBELN: order.document_key,
      EBELP: line(order), ZEKKN: '00', VGABE: '2', GJAHR: '2025', BELNR: String(5100000000 + i), BUZEI: '0001',
      BUDAT: '20251230', SHKZG: 'S', WAERS: order.currency, WRBTR: String(net(order)), DMBTR: String(order.invoiced),
      HSWAE: LOCAL, BPMNG: '1', MENGE: '1' }))));
  }
  if (stored.length) {
    await target.run(INSERT.into('jod.core.CommitmentAgeingLines').entries(stored.map((order) => ({ load_id,
      company_code: order.company_code, document_key: order.document_key, line_key: line(order), category: 'PO',
      currency_document: order.currency, currency_local: LOCAL, document_date: order.document_date,
      age_days: order.age_days, bucket: order.bucket, open_document: String(openDocument(order)),
      open_local: String(openLocal(order)) }))));
  }

  const rows = stored.flatMap((order) => [
    { ...order, basis: 'DOCUMENT', amount: openDocument(order) },
    { ...order, basis: 'LOCAL', currency: LOCAL, amount: openLocal(order) },
  ]);
  const key = ({ company_code, basis, currency }) => ({ load_id, company_code, basis, currency, category: 'PO' });
  await target.run(INSERT.into('jod.core.CommitmentAgeingGroups').entries(summed(rows, (row) => ({ ...key(row), bucket: row.bucket }))
    .map(({ total, ...group }) => ({ ...group, open_commitment: String(total) }))));
  // S001 also has a yen group of exactly zero with no line: the real zero.
  await target.run(INSERT.into('jod.core.OpenCommitmentGroups').entries([...summed(rows, key),
    { load_id, company_code: 'S001', basis: 'DOCUMENT', currency: 'JPY', category: 'PO', lines: 0, total: 0 }]
    .map(({ total, lines, ...group }) => ({ ...group, open_commitment: String(total), line_count: lines }))));
  await target.run(INSERT.into('jod.core.CommitmentAgeingCoverage').entries(companies.map((company_code) => ({ load_id,
    company_code, business_date: BUSINESS_DATE, time_zone: 'Europe/London', metric_revision: 'commitment-ageing-v1',
    max_lookback_days: 730, categories: '["PO"]', included_states: '["ACTIVE"]',
    included_lines: stored.filter((order) => order.company_code === company_code).length,
    lines_outside_window: 0, lines_truncated: false }))));
  await target.run(INSERT.into('jod.mart.Versions').entries(['open-commitment', 'commitment-ageing'].map((measure) => ({
    measure, version: own, load_id, status: 'checked', problem: '', staged_at: new Date().toISOString() }))));

  // What makes each version live and says which companies it holds.
  for (const measure of ['open-commitment', 'commitment-ageing']) {
    await target.run(UPSERT.into('jod.mart.Active').entries({ measure, version: own, changed_at: '2026-01-02T03:04:05.000Z' }));
  }
  await target.run(INSERT.into('jod.mart.ControlTotals').entries(companies.map((company_code) => ({
    measure: 'open-commitment', version: own, company_code, period: 'ALL', basis: 'DOCUMENT', currency: 'USD', lines: 1, total: '0' }))));

  const clicked = { company_code: 'S001', basis: 'DOCUMENT', currency: 'USD', category: 'PO',
    open: { version: own, load_id }, ageing: { version: own, load_id } };
  return {
    load_id,
    clicked,
    line: (document_key, set) => target.run(UPDATE('jod.core.CommitmentAgeingLines').set(set).where({ load_id, document_key })),
    lineOf: async (document_key) => (await target.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id, document_key })))[0],
    change: (entity, set, where = {}) => target.run(UPDATE(entity).set(set).where({ load_id, ...where })),
    drop: (entity, where) => target.run(DELETE.from(entity).where({ load_id, ...where })),
  };
}
