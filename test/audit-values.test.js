// AUD-37: the audit trail kept the whole request address, filter values and keys included.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';

test('a read is recorded with the names it filtered on and a hash, never the values', async () => {
  const { db, call, stop } = await startServer({ bob: { roles: ['DASH_Viewer'] } });
  try {
    await publishSynthetic(db);
    await grant(db, 'bob', 'S001', 'S002');
    const path = "invoiced/Lines?companies=S001&$filter=document_key eq 'SECRET-5000000008' and origin eq 'SECRETORIGIN'&$top=5";
    assert.equal((await call('bob', path)).status, 200);
    await call('bob', "invoiced/Lines?companies=S001&$filter=document_key eq 'SECRET-5000000009'");
    const rows = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }).orderBy('at'));
    assert.equal(rows.length, 2);
    assert.doesNotMatch(JSON.stringify(rows.map((row) => row.filter)), /SECRET|500000000/);
    assert.equal(rows[0].filter, '/Lines?companies=S001&$filter&$top&fields:document_key,origin');
    assert.match(rows[0].filter_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(rows[0].filter_hash, rows[1].filter_hash, 'two different requests stay distinguishable');
  } finally {
    stop();
  }
});

test('key values in the path, an unexpected scope value and a value used as a name are all left out', async () => {
  const { recordRead } = await import('../srv/audit.ts');
  const rows = [];
  const db = { run: async (query) => rows.push(...query.INSERT.entries) };
  await recordRead(db, 'bob', 'X.Lines', "/Lines(document_key='SECRET1',line_key='SECRET2')?companies=SECRET3&5000000008&x=SECRET4", []);
  await recordRead(db, 'bob', 'X.Lines', '/Lines/SECRET5/SECRET6?expected_version=SECRET7', []);
  await recordRead(db, 'bob', 'X.Lines', '/Lines/$count?companies=all&expected_version=3', []);
  assert.deepEqual(rows.map((row) => row.filter),
    ['/Lines/…?companies&?&x', '/Lines/…?expected_version', '/Lines/$count?companies=all&expected_version=3']);
});
