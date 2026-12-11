import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({
  alice: { roles: ['DASH_Viewer'] }, admin: { roles: ['DASH_Admin', 'DASH_Viewer'] },
});
after(stop);
await publishSynthetic(db);
await grant(db, 'alice', 'S001');

const events = async () => (await call('admin', 'audit/Events?$orderby=at')).body.value;

test('each query writes who asked and what filter, and nothing of the result', async () => {
  assert.equal((await call('alice', "invoiced/Lines?companies=all&$filter=origin eq 'PO'")).status, 200);
  assert.equal((await call('alice', "invoiced/summary(companies='S001')")).status, 200);
  const rows = await events();
  assert.deepEqual(rows.map((r) => [r.user_id, r.action, r.subject]), [['alice', 'query', 'Lines'], ['alice', 'query', 'summary']]);
  assert.ok(rows[0].filter.includes("$filter=origin eq 'PO'"), rows[0].filter);
  assert.deepEqual(JSON.parse(rows[1].filter), { companies: 'S001' });
  for (const row of rows) {
    assert.ok(row.at);
    assert.deepEqual([row.row_count, row.filter_hash, row.version], [null, null, null]);
    assert.ok(!JSON.stringify(row).includes('5100000001'), 'no document from the result');
  }
});

test('only an admin can read the audit trail', async () => {
  assert.equal((await call('alice', 'audit/Events')).status, 403);
  assert.equal((await call(null, 'audit/Events')).status, 401);
  assert.equal((await call('admin', 'audit/Events')).status, 200);
});

test('not even an admin can change or remove an entry', async () => {
  const [{ ID }] = await events();
  for (const method of ['DELETE', 'PATCH']) {
    const { status } = await call('admin', `audit/Events(${ID})`, {
      method, headers: { 'content-type': 'application/json' }, body: method === 'PATCH' ? '{"user_id":"x"}' : undefined,
    });
    assert.equal(status, 405, method);
  }
});

test('if the entry cannot be written, no data is returned', async () => {
  await db.run('DROP TABLE jod_audit_Events');
  for (const path of ['invoiced/Lines?companies=all', "invoiced/summary(companies='all')"]) {
    const { status, body } = await call('alice', path);
    assert.equal(status, 500, path);
    assert.equal(body.value, undefined, path);
    assert.equal(body.totals, undefined, path);
  }
  assert.ok(cds.db);
});
