// Names are withheld on the read path too, not only in the export: the same entity read through OData by a
// viewer and by an administrator. A column is a name when its element is marked @jod.name.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({
  viewer: { roles: ['DASH_Viewer'] },
  admin: { roles: ['DASH_Viewer', 'DASH_Admin'] },
});
after(stop);
await publishSynthetic(db);
await grant(db, 'viewer', 'S001', 'S002');
await grant(db, 'admin', 'S001', 'S002');

// Mark a column as a name for these tests only, the way a wiring PR marks one in its .cds file.
const element = cds.model.definitions['InvoicedService.Lines'].elements.reversal_document;
element['@jod.name'] = true;
after(() => { delete element['@jod.name']; });

const read = (user, query) => call(user, `invoiced/Lines?companies=all&${query}`);

// One line carries a name nobody could guess from the other columns.
await db.run(cds.ql.UPDATE.entity('jod.core.InvoiceLines').set({ reversal_document: 'SECRETNAME' }).where({ document_key: 'FI-2026-1700000001' }));

test('a viewer reading everything gets no name column; an administrator does', async () => {
  const viewer = await read('viewer', '$top=5');
  assert.equal(viewer.status, 200);
  assert.equal(viewer.body.value.length, 5);
  assert.ok(viewer.body.value.every((row) => !('reversal_document' in row) && 'document_key' in row));
  const admin = await read('admin', '$top=5');
  assert.ok(admin.body.value.every((row) => 'reversal_document' in row));
});

test('a viewer cannot find a name by searching for it; an administrator can', async () => {
  for (const query of ['$search=SECRETNAME', '$search=NOPEXYZ', '$apply=search(SECRETNAME)', '$apply=filter(document_key ne null)/search(SECRETNAME)']) {
    assert.equal((await read('viewer', query)).status, 403, query);
  }
  const found = await read('admin', '$search=SECRETNAME');
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.value.map((row) => row.document_key), ['FI-2026-1700000001']);
});

test('a viewer who selects, filters, sorts or groups by a name is refused; an administrator is not', async () => {
  for (const query of [
    '$select=document_key,reversal_document',
    "$filter=reversal_document eq 'x'",
    '$orderby=reversal_document',
    '$apply=groupby((reversal_document))',
  ]) {
    assert.equal((await read('viewer', query)).status, 403, query);
  }
  assert.equal((await read('admin', "$filter=reversal_document eq 'x'")).status, 200);
});

test('a viewer cannot test a guessed name by reading it as a key', async () => {
  // A key marked as a name, for this test: a keyed read is a filter written on the step of the path.
  const key = cds.model.definitions['InvoicedService.Lines'].elements.document_key;
  key['@jod.name'] = true;
  try {
    for (const guess of ['FI-2026-1700000001', 'NOPEXYZ']) {
      const path = `invoiced/Lines(version=1,company_code='S001',document_key='${guess}',line_key='1')?companies=all`;
      assert.equal((await call('viewer', path)).status, 403, guess);
      assert.notEqual((await call('admin', path)).status, 403, `${guess} as admin`);
    }
  } finally {
    delete key['@jod.name'];
  }
});

test('a viewer keeps the results of $compute when names are left out', async () => {
  for (const user of ['viewer', 'admin']) {
    const { status, body } = await read(user, '$compute=version add 1 as next_version&$top=2');
    assert.equal(status, 200, user);
    assert.ok(body.value.every((row) => row.next_version === 2 && row.document_key), user);
    assert.equal(body.value.some((row) => 'reversal_document' in row), user === 'admin', user);
  }
});
