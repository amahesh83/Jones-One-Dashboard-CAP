// AUD-37: the audit trail kept the whole request address, filter values and keys included.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';

test('a read is recorded with the names it filtered on, never the values or a hash of them', async () => {
  const { db, call, base, stop } = await startServer({ bob: { roles: ['DASH_Viewer'] } });
  try {
    await publishSynthetic(db);
    await grant(db, 'bob', 'S001', 'S002');
    const path = "invoiced/Lines?companies=S001&$filter=document_key eq 'SECRET-5000000008' and origin eq 'SECRETORIGIN'&$top=5";
    assert.equal((await call('bob', path)).status, 200);
    // An encoded `&` inside a value: the words around it are part of the value, not option names. Sent directly,
    // as `call` would encode the `%` again.
    const inside = `${base}invoiced/Lines?companies=S001&$filter=document_key%20eq%20%27A%26SECRETNAME%26B%27`;
    const authorization = `Basic ${Buffer.from('bob:').toString('base64')}`;
    assert.equal((await globalThis.fetch(inside, { headers: { authorization } })).status, 200);
    const rows = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }).orderBy('at'));
    assert.equal(rows.length, 2);
    assert.doesNotMatch(JSON.stringify(rows.map((row) => row.filter)), /SECRET|500000000/);
    assert.equal(rows[0].filter, '/Lines?companies=S001&$filter&$top&fields:document_key,origin');
    assert.equal(rows[1].filter, '/Lines?companies=S001&$filter&fields:document_key');
    assert.deepEqual(rows.map((row) => row.filter_hash), [null, null]);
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
