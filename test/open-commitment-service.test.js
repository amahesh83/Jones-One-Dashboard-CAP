import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildOpenCommitment } from '../srv/core-open-commitment.ts';
import { ledgerMarkers } from '../srv/po-reconciliation.ts';
import { publishOpenCommitment, stageOpenCommitment } from '../srv/open-commitment-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const golden = JSON.parse(readFileSync(new URL('../parity/open-commitment/expected.json', import.meta.url), 'utf8'));

function expectedControls() {
  const grouped = new Map();
  for (const row of golden.groups) {
    const key = [row.company_code, row.basis, row.currency].join('\0');
    const group = grouped.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, total: '0' };
    group.lines += row.row_keys.length;
    group.total = toFixedDecimal(addDecimal(parseDecimal(group.total), parseDecimal(row.total)), 6);
    grouped.set(key, group);
  }
  return [...grouped.values()];
}

async function seedLoad(db, { source = 'synthetic', omitCompany, precisionOverrides = {} } = {}) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source, client: '300', loaded_at: new Date().toISOString(),
  }));
  if (source === 'synthetic') {
    await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies)
      .filter(([BUKRS]) => BUKRS !== omitCompany)
      .map(([BUKRS, WAERS]) => ({ load_id, source, MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
    await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
      .map(([CURRKEY, CURRDEC]) => ({ load_id, source, CURRKEY, CURRDEC: precisionOverrides[CURRKEY] ?? CURRDEC }))));
  }
  return load_id;
}

test('Open Commitment builds from canonical synthetic v2 rows, publishes groups, scopes reads and exports', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedLoad(app.db);
  const options = {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: scenario.settings,
    companies: scenario.companies,
  };
  await buildOpenCommitment(app.db, load_id, scenario.rows, options);
  const staged = await stageOpenCommitment(app.db, load_id, expectedControls());
  assert.equal(staged.status, 'checked');
  await publishOpenCommitment(app.db, staged.version);

  const result = await app.call('viewer', 'open-commitment/Groups?companies=S001');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.value.map(({ basis, company_code, currency, category, open_commitment, line_count }) =>
    [basis, company_code, currency, category, open_commitment, line_count]).sort(),
  golden.groups.filter(({ company_code }) => company_code === 'S001').map(({ basis, company_code, currency, category, total, row_keys }) =>
    [basis, company_code, currency, category, toFixedDecimal(parseDecimal(total), 6), row_keys.length]).sort());
  assert.equal((await app.call('viewer', 'open-commitment/Groups?companies=S002')).status, 403);

  const exported = await app.call('viewer', "open-commitment/exportGroups(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  const csv = exported.bytes.toString('utf8');
  assert.match(csv, /S001,DOCUMENT,BHD,PO,90\.125,9/);
  assert.match(csv, /S001,LOCAL,JPY,PO,12500,10/);
  assert.doesNotMatch(csv, /S002/);
});

test('Open Commitment reconciles listed rows after subtraction (build, progress, open) and exchanges count-only markers', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const line = (document_key, netDocument, netLocal) => ({
    company_code: 'S001', document_key, line_key: '00010', document_date: '2026-01-10', document_category: 'PO', item_state: 'ACTIVE',
    return_item: 'N', net_document: netDocument, currency_document: 'BHD', net_local: netLocal, currency_local: 'JPY',
    delivery_completed: 'N', final_invoice: 'N', invoice_expected: 'Y',
    received_document: netDocument, received_local: netLocal, invoiced_document: '0', invoiced_local: '0',
    consumed_document: '', consumed_local: '' });
  const options = {
    currency_decimals: { BHD: 3, JPY: 0 }, company_currencies: { S001: 'JPY' },
    controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', count: 2, total: '150.000' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 2, total: '15000' },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', received: '150.000', invoiced: '0' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', received: '15000', invoiced: '0' },
    ],
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] }, companies: ['S001'],
  };
  const openControls = [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'BHD', lines: 2, total: '150.000' },
    { company_code: 'S001', period: 'ALL', basis: 'LOCAL', currency: 'JPY', lines: 2, total: '15000' },
  ];
  // B is listed: it leaves the canonical rows but the source controls still hold it. Its net (build and
  // progress controls) and its open amount (the stage control) are both exact.
  const adjustments = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '50.000', open: '50.000', received: '50.000', invoiced: '0' },
    { company_code: 'S001', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '5000', open: '5000', received: '5000', invoiced: '0' },
  ];
  const load = await seedLoad(app.db);
  await buildOpenCommitment(app.db, load, [line('1', '100.000', '10000')], { ...options, control_adjustments: adjustments });
  const staged = await stageOpenCommitment(app.db, load, openControls, { adjustments });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  await publishOpenCommitment(app.db, staged.version);

  // One unit too much in the counted group, after the subtraction: the version fails and the live one stays.
  const wrongLoad = await seedLoad(app.db);
  await buildOpenCommitment(app.db, wrongLoad, [line('1', '100.000', '10000')], { ...options, control_adjustments: adjustments });
  const wrong = await stageOpenCommitment(app.db, wrongLoad,
    openControls.map((row, i) => (i ? row : { ...row, total: '151.000' })), { adjustments });
  assert.equal(wrong.status, 'failed');
  assert.match(wrong.problem, /Control totals differ: S001 ALL DOCUMENT BHD/);
  assert.equal(await activeVersion(app.db, 'open-commitment'), staged.version, 'last good stays live');

  // A listed row with no known currency is exchanged as a count-only UNVALUED/XXX group on both sides.
  // The valued controls hold only the valued row; the marker carries the counted one, never a value.
  const markerLoad = await seedLoad(app.db);
  const markerValued = [
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', count: 1, total: '100.000' },
    { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 1, total: '10000' },
  ];
  const markerProgress = [
    { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', received: '100.000', invoiced: '0' },
    { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', received: '10000', invoiced: '0' },
  ];
  const buildMarker = { company_code: 'S001', basis: 'UNVALUED', currency: 'XXX', count: 1, total: '0' };
  const progressMarker = { company_code: 'S001', basis: 'UNVALUED', currency: 'XXX', received: '0', invoiced: '0' };
  const periodMarker = { company_code: 'S001', period: 'ALL', basis: 'UNVALUED', currency: 'XXX', lines: 1, total: '0' };
  await buildOpenCommitment(app.db, markerLoad, [line('1', '100.000', '10000')], { ...options,
    controls: markerValued, progress_controls: markerProgress,
    control_markers: [buildMarker], progress_markers: [progressMarker] });
  const markerStaged = await stageOpenCommitment(app.db, markerLoad,
    markerValued.map((row) => ({ company_code: row.company_code, period: 'ALL', basis: row.basis, currency: row.currency,
      lines: row.count, total: row.total })), { markers: [periodMarker] });
  assert.deepEqual([markerStaged.status, markerStaged.problem], ['checked', '']);
  const controlRows = await app.db.run(cds.ql.SELECT.from('jod.mart.ControlTotals').where({ measure: 'open-commitment', version: markerStaged.version }));
  assert.deepEqual(controlRows.filter((row) => row.basis === 'UNVALUED').map((row) => [row.company_code, row.period, row.currency, row.lines, row.total]),
    [['S001', 'ALL', 'XXX', 1, '0.000000']]);
});

test('Open Commitment exchanges its stage markers in the ALL shape, one row per company, not one per month', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const line = (document_key, netDocument, netLocal) => ({
    company_code: 'S001', document_key, line_key: '00010', document_date: '2026-01-10', document_category: 'PO', item_state: 'ACTIVE',
    return_item: 'N', net_document: netDocument, currency_document: 'BHD', net_local: netLocal, currency_local: 'JPY',
    delivery_completed: 'N', final_invoice: 'N', invoice_expected: 'Y',
    received_document: netDocument, received_local: netLocal, invoiced_document: '0', invoiced_local: '0',
    consumed_document: '', consumed_local: '' });
  const options = {
    currency_decimals: { BHD: 3, JPY: 0 }, company_currencies: { S001: 'JPY' },
    controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', count: 1, total: '100.000' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', count: 1, total: '10000' },
    ],
    progress_controls: [
      { basis: 'DOCUMENT', company_code: 'S001', currency: 'BHD', received: '100.000', invoiced: '0' },
      { basis: 'LOCAL', company_code: 'S001', currency: 'JPY', received: '10000', invoiced: '0' },
    ],
    settings: { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] }, companies: ['S001'],
  };
  const openControls = [
    { company_code: 'S001', period: 'ALL', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '100.000' },
    { company_code: 'S001', period: 'ALL', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '10000' },
  ];
  // Two listed lines in two different PO months: the ALL stage shape aggregates them into one counted row.
  const exclusions = [
    { company_code: 'S001', document_key: '9', line_key: '00010', reason: 'blank PO currency', period: '2026-01' },
    { company_code: 'S001', document_key: '8', line_key: '00010', reason: 'blank PO currency', period: '2026-02' },
  ];
  const markers = ledgerMarkers(exclusions, 'all');
  assert.deepEqual(markers.map((m) => [m.company_code, m.period, m.basis, m.currency, m.lines, m.total]),
    [['S001', 'ALL', 'UNVALUED', 'XXX', 2, '0']]);

  const load = await seedLoad(app.db);
  await buildOpenCommitment(app.db, load, [line('1', '100.000', '10000')], options);
  const staged = await stageOpenCommitment(app.db, load, openControls, { markers });
  assert.deepEqual([staged.status, staged.problem], ['checked', '']);
  const controlRows = await app.db.run(cds.ql.SELECT.from('jod.mart.ControlTotals').where({ measure: 'open-commitment', version: staged.version }));
  assert.deepEqual(controlRows.filter((row) => row.basis === 'UNVALUED').map((row) => [row.company_code, row.period, row.currency, row.lines, row.total]),
    [['S001', 'ALL', 'XXX', 2, '0.000000']], 'one ALL marker for the company, its two months counted together');

  // The month shape keeps the two months apart: it is not what an ALL stage exchanges.
  assert.deepEqual(ledgerMarkers(exclusions, 'period').map((m) => [m.period, m.lines]),
    [['2026-01', 1], ['2026-02', 1]], 'only the ALL shape counts the months together');
});

test('Open Commitment refuses a non-synthetic load without writing groups', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db, { source: 'sap' });
  await assert.rejects(buildOpenCommitment(app.db, load_id, scenario.rows, {}), /synthetic canonical ledger only/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.OpenCommitmentGroups').where({ load_id }));
  assert.equal(rows.length, 0);
});

test('Open Commitment refuses canonical rows when load masters disagree or the input is date-bounded', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const options = {
    currency_decimals: scenario.currency_decimals, company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: scenario.settings, companies: scenario.companies,
  };
  const missingCompanyLoad = await seedLoad(app.db, { omitCompany: 'S002' });
  await assert.rejects(buildOpenCommitment(app.db, missingCompanyLoad, scenario.rows, options), /company currency does not match/);
  const precisionLoad = await seedLoad(app.db, { precisionOverrides: { BHD: 2 } });
  await assert.rejects(buildOpenCommitment(app.db, precisionLoad, scenario.rows, options), /precision does not match/);
  const boundedLoad = await seedLoad(app.db);
  await assert.rejects(buildOpenCommitment(app.db, boundedLoad, scenario.rows,
    { ...options, date_from: '2026-01-10', date_to: '2026-01-20' }), /full-period canonical ledger/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.OpenCommitmentGroups'));
  assert.equal(rows.length, 0);
});
