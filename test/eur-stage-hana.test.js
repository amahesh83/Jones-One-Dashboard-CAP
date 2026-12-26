// The EUR staging checks (srv/eur-stage.ts) send no CASE expression to HANA: its client refuses one inside an
// aggregate ("Cannot set parameter at row: 9. Argument must be a string"), which used to fail every rate type.
// Made-up zero lines only, with the fake database raising on any CASE expression in a query.
import assert from 'node:assert/strict';
import test from 'node:test';
import { stageEurLines } from '../srv/eur-stage.ts';
import { containsCase, fakeEurDb } from './eur-fake-db.js';

const LOAD = 'load-stage-1';
const AT = {
  measure: 'invoiced', version: 1, load_id: LOAD, table: 'jod.core.InvoiceLines',
  local: 'net_local', document: 'net_document',
};
const STAGE = { load_id: LOAD, table: AT.table, local: AT.local, document: AT.document };

const states = (db) => db.tables['jod.mart.EurStatus'].map((row) => `${row.rate_type} ${row.state} ${row.reason}`).sort();

test('E4 counts lines that need no rate by simple grouped queries, not a CASE aggregate, and its zeros merge into the check', async () => {
  const db = fakeEurDb({ stage: STAGE });
  await stageEurLines(db, AT);
  assert.ok(db.queries.every((query) => !containsCase(query)), 'no query sends a CASE expression');
  assert.ok(!db.queries.some((query) => JSON.stringify(query).includes('zeros_')), 'no CASE count alias is requested');
  assert.deepEqual(states(db), ['EURX ready ', 'M ready ', 'P ready ']);
  assert.equal(db.queries.filter((query) => JSON.stringify(query.SELECT?.where ?? []).includes('no_rate_needed')).length, 6,
    'the lines that need no rate are counted by a grouped query for each source and rate type');
});

test('E4 sees a stored line whose EUR reason does not say it needs no rate: the zeros count is per rate type', async () => {
  const db = fakeEurDb({ stage: { ...STAGE, line: { eur_eurx_reason: null } } });
  await stageEurLines(db, AT);
  assert.deepEqual(states(db), ['EURX failed check E4', 'M ready ', 'P ready ']);
});
