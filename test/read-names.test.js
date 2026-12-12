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

test('a viewer reading everything gets no name column; an administrator does', async () => {
  const viewer = await read('viewer', '$top=5');
  assert.equal(viewer.status, 200);
  assert.equal(viewer.body.value.length, 5);
  assert.ok(viewer.body.value.every((row) => !('reversal_document' in row) && 'document_key' in row));
  const admin = await read('admin', '$top=5');
  assert.ok(admin.body.value.every((row) => 'reversal_document' in row));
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