// The one-off EUR recheck task (load/eur-recheck.ts): it replaces the failed status rows of a live version with the
// answer of its stored-line checks, and leaves every other measure alone. Made-up rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { recheckEur, STAGE_EUR } from '../load/eur-recheck.ts';
import { fakeEurDb } from './eur-fake-db.js';

const LOAD = 'load-received';
const MEASURES = [
  'allocation', 'commitment-ageing', 'committed', 'fiscal-periods', 'incomplete-origin', 'intercompany',
  'invoiced', 'lifecycle', 'open-commitment', 'paid', 'payables-ageing', 'people', 'received',
];

const state = (measure, version, rate_type, value, reason = '') => ({ measure, version, rate_type, state: value, reason });

test('only the measures whose EUR checks run over stored lines are in the recheck map', () => {
  assert.deepEqual(Object.keys(STAGE_EUR).sort(), [...MEASURES].sort());
  for (const measure of ['down-payment-chains', 'po-counts', 'invoice-timing', 'recoverable-money', 'project-costs']) {
    assert.equal(STAGE_EUR[measure], undefined, measure);
  }
  for (const stage of Object.values(STAGE_EUR)) assert.equal(typeof stage, 'function');
});

test('a live version with failed checks is recomputed on its stored lines; measures without line checks stay alone', async () => {
  const failed = 'the checks could not run';
  const db = fakeEurDb({
    active: [
      { measure: 'received', version: 3 },
      { measure: 'paid', version: 2 },
      { measure: 'down-payment-chains', version: 7 },
      { measure: 'po-counts', version: 1 },
      { measure: 'invoice-timing', version: 1 },
      { measure: 'recoverable-money', version: 1 },
      { measure: 'project-costs', version: 4 },
    ],
    versions: [
      { measure: 'received', version: 3, load_id: LOAD },
      { measure: 'paid', version: 2, load_id: 'load-paid' },
    ],
    status: [
      ...['EURX', 'M', 'P'].map((rate_type) => state('received', 3, rate_type, 'failed', failed)),
      state('paid', 2, 'EURX', 'ready'), state('paid', 2, 'M', 'incomplete', '2 lines without a rate'),
      state('paid', 2, 'P', 'ready'),
      ...['EURX', 'M', 'P'].map((rate_type) => state('down-payment-chains', 7, rate_type, 'ready')),
      state('po-counts', 1, 'EURX', 'failed', failed),
      state('invoice-timing', 1, 'EURX', 'failed', failed),
      state('recoverable-money', 1, 'EURX', 'failed', failed),
      state('project-costs', 4, 'EURX', 'failed', failed),
    ],
    stage: {
      load_id: LOAD, table: 'jod.core.ReceivedEvents', local: 'amount_local', document: 'amount_document',
    },
  });

  const lines = await recheckEur(db);

  // The zero line that needs no rate passes every check without a stored rate: its status rows replace the failed ones.
  assert.deepEqual(db.tables['jod.mart.EurStatus']
    .filter((row) => row.measure === 'received' && row.version === 3)
    .map((row) => `${row.rate_type} ${row.state} ${row.reason}`).sort(),
  ['EURX ready ', 'M ready ', 'P ready ']);
  assert.equal(db.counts.transactions, 1, 'one transaction for the one rechecked measure');
  assert.deepEqual(db.deleted.map((entry) => [entry.table, entry.rows]), [['jod.mart.EurStatus', 3]]);
  assert.ok(JSON.stringify(db.queries).includes(LOAD), 'the active version load id was passed to the checks');
  assert.ok(!JSON.stringify(db.queries).includes('load-paid'), 'a measure with no failed row is not recomputed');

  const statesOf = (measure, version) => db.tables['jod.mart.EurStatus']
    .filter((row) => row.measure === measure && row.version === version)
    .map((row) => `${row.rate_type} ${row.state}`).sort();
  assert.deepEqual(statesOf('paid', 2), ['EURX ready', 'M incomplete', 'P ready']);
  for (const [measure, version] of [['down-payment-chains', 7], ['po-counts', 1], ['invoice-timing', 1],
    ['recoverable-money', 1], ['project-costs', 4]]) {
    assert.ok(db.tables['jod.mart.EurStatus'].some((row) => row.measure === measure && row.version === version),
      `${measure} status left alone`);
  }
  assert.deepEqual(statesOf('down-payment-chains', 7), ['EURX ready', 'M ready', 'P ready']);
  for (const measure of ['po-counts', 'invoice-timing', 'recoverable-money', 'project-costs']) {
    assert.ok(db.tables['jod.mart.EurStatus'].some((row) => row.measure === measure && row.state === 'failed'),
      `${measure} failed row left alone`);
  }

  assert.deepEqual(lines, [
    'down-payment-chains v7: left alone (no staged EUR checks)',
    'invoice-timing v1: left alone (no staged EUR checks)',
    'paid v2: unchanged (EURX ready, M incomplete, P ready)',
    'po-counts v1: left alone (no staged EUR checks)',
    'project-costs v4: left alone (no staged EUR checks)',
    'received v3: rechecked (EURX ready, M ready, P ready)',
    'recoverable-money v1: left alone (no staged EUR checks)',
  ]);
  const report = lines.join('\n');
  for (const privateValue of ['S001', 'BHD', '0.00', LOAD, '2026-01-15']) {
    assert.ok(!report.includes(privateValue), `no amounts or business rows in the report: ${privateValue}`);
  }
});
