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

const KNOWN = 'FI-2026-1700000001';
const rows = async (user, query) => {
  const { status, body } = await read(user, query);
  assert.equal(status, 200, `${user} ${query}: ${JSON.stringify(body)}`);
  return body;
};

test('a viewer cannot find a name by searching for it; an administrator can', async () => {
  for (const term of ['SECRETNAME', 'SECRET', 'NOPEXYZ']) {
    for (const query of [`$search=${term}`, `$apply=search(${term})`, `$apply=filter(document_key ne null)/search(${term})`,
      `$apply=search(${term})/groupby((company_code))`]) {
      assert.deepEqual((await rows('viewer', query)).value, [], query);
    }
    // No count of the matches gives the name away either.
    assert.equal((await rows('viewer', `$search=${term}&$count=true&$top=1`))['@odata.count'], 0, term);
    assert.equal(Number((await rows('viewer', `$apply=search(${term})/aggregate($count as n)`)).value[0].n), 0, term);
    const counted = await call('viewer', `invoiced/Lines/$count?companies=all&$search=${term}`);
    assert.equal(Number(counted.body), 0, term);
  }
  assert.deepEqual((await rows('admin', '$search=SECRETNAME')).value.map((row) => row.document_key), [KNOWN]);
  assert.equal((await rows('admin', '$search=SECRETNAME&$count=true'))['@odata.count'], 1);
});

test('a viewer can search the other text columns, and gets no name column back', async () => {
  for (const query of [`$search=${KNOWN}`, `$apply=search(${KNOWN})`,
    `$search=${KNOWN}&$filter=document_key eq 'x' or document_key ne null`]) {
    const { value } = await rows('viewer', query);
    assert.ok(value.length >= 1 && value.every((row) => row.document_key === KNOWN && !('reversal_document' in row)), query);
  }
  assert.equal((await rows('viewer', `$search=${KNOWN}&$count=true`))['@odata.count'],
    (await rows('admin', `$search=${KNOWN}&$count=true`))['@odata.count']);
  // Beside other words, a right guess at a name reads the same as a wrong one.
  const keys = async (user, term) => (await rows(user, `$search=${term}`)).value.map((row) => `${row.document_key}/${row.line_key}`);
  for (const [secret, wrong] of [['SECRETNAME FI-2026', 'NOPEXYZ FI-2026'], ['SECRETNAME OR S001', 'NOPEXYZ OR S001']]) {
    assert.deepEqual(await keys('viewer', secret), await keys('viewer', wrong), secret);
  }
  // Words that are no name find the same rows for both roles.
  for (const term of ['FI-2026', 'S001 1700000001', 'S002']) assert.deepEqual(await keys('viewer', term), await keys('admin', term), term);
  // A search never widens what the filter allows.
  assert.deepEqual((await rows('viewer', `$search=${KNOWN}&$filter=document_key eq 'x'`)).value, []);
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
