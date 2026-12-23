import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { recordAccessChange, recordExport } from '../srv/audit.ts';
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
  assert.deepEqual(rows.map((r) => [r.user_id, r.action, r.subject]), [['alice', 'query', 'InvoicedService.Lines'], ['alice', 'query', 'InvoicedService.summary']]);
  // AUD-37: a filtered read names what was filtered on, never the value; the hash tells requests apart.
  assert.equal(rows[0].filter, '/Lines?companies=all&$filter&fields:origin');
  assert.match(rows[0].filter_hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(rows[1].filter), { companies: 'S001' });
  for (const row of rows) {
    assert.ok(row.at);
    assert.deepEqual([row.row_count, row.version], [null, null]);
    assert.ok(!JSON.stringify(row).includes('5100000001'), 'no document from the result');
  }
});

test('only an admin can read the audit trail', async () => {
  assert.equal((await call('alice', 'audit/Events')).status, 403);
  assert.equal((await call(null, 'audit/Events')).status, 401);
  assert.equal((await call('admin', 'audit/Events')).status, 200);
});

test('access changes preserve a full-length user ID in the audit subject', async () => {
  const target = 'U'.repeat(255);
  await recordAccessChange(db, 'admin', target, { roles: ['DASH_Viewer'] });

  const row = (await events()).find((entry) => entry.action === 'access');
  assert.equal(row.user_id, 'admin');
  assert.equal(row.subject, target);
  assert.equal(row.subject.length, 255);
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

test('only an admin can reach an entry by key, count, property, metadata or batch', async () => {
  const [{ ID }] = await events();
  for (const path of [`audit/Events(${ID})`, `audit/Events(${ID})/user_id`, 'audit/Events/$count', 'audit/$metadata', 'audit/']) {
    assert.equal((await call('alice', path)).status, 403, path);
    assert.equal((await call('admin', path)).status, 200, path);
  }
  const batch = { requests: [{ id: '1', method: 'GET', url: 'Events' }] };
  const post = (user) => call(user, 'audit/$batch', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch),
  });
  assert.equal((await post('alice')).status, 403);
  assert.equal((await post('admin')).body.responses[0].status, 200);
});

test('an export writes who, how many rows, which version and a hash of the filter, and no data', async () => {
  const filter = { companies: ['S001'], range: { from: '2026-01-01', to: '2026-01-31' } };
  await recordExport(db, 'alice', 'Lines', filter, 4, 7);
  const row = (await events()).find((r) => r.action === 'export');
  assert.deepEqual([row.user_id, row.subject, row.row_count, row.version], ['alice', 'Lines', 4, 7]);
  assert.match(row.filter_hash, /^[0-9a-f]{64}$/);
  assert.equal(row.filter, null);
  assert.ok(!JSON.stringify(row).includes('2026-01-31'), 'the filter itself is not stored');
});

test('the filter hash is the same for the same filter in any key order and differs when any value does', async () => {
  // Each call has its own row count, so its row can be found whatever order the timestamps give.
  let calls = 1000;
  const hash = async (filter) => {
    await recordExport(db, 'alice', 'Lines', filter, ++calls, 1);
    return (await events()).find((r) => r.row_count === calls).filter_hash;
  };
  const base = await hash({ companies: ['S001', 'S002'], range: { from: '2026-01-01', to: '2026-01-31' }, names: false });
  assert.equal(await hash({ names: false, range: { to: '2026-01-31', from: '2026-01-01' }, companies: ['S001', 'S002'] }), base);
  for (const other of [
    { companies: ['S001', 'S002'], range: { from: '2026-01-01', to: '2026-02-28' }, names: false },
    { companies: ['S001', 'S002'], range: { from: '2026-02-01', to: '2026-01-31' }, names: false },
    { companies: ['S001'], range: { from: '2026-01-01', to: '2026-01-31' }, names: false },
    { companies: ['S001', 'S002'], range: { from: '2026-01-01', to: '2026-01-31' }, names: true },
  ]) {
    assert.notEqual(await hash(other), base, JSON.stringify(other));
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

test('the subject column holds a service and entity name of any sensible length', () => {
  // SQLite does not enforce the length and HANA does: a short column would fail every export of a long name.
  const { length } = cds.model.definitions['jod.audit.Events'].elements.subject;
  assert.ok(length >= 'IncompleteInvoiceOriginService.ExpectedOriginRows'.length && length >= 255);
});
