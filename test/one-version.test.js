// One version per view: the card, its rows, paging and the export all describe the same data version, or the
// user is asked to refresh. A publish between two pages must not mix them.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({ bob: { roles: ['DASH_Viewer'] } });
after(stop);
await publishSynthetic(db);
await grant(db, 'bob', 'S001', 'S002');

const rows = (query) => call('bob', `invoiced/Lines?companies=all&$orderby=company_code,posting_date,document_key,line_key&${query}`);
const card = async () => (await call('bob', "invoiced/summary(companies='all')")).body;
const keys = (response) => response.body.value.map((row) => row.document_key);

test('paging with the version on screen keeps to it; a publish in between asks for a refresh', async () => {
  const shown = await card();
  assert.equal(shown.version, 1);
  const first = await rows(`$top=2&$skip=0&expected_version=${shown.version}`);
  assert.equal(first.status, 200);
  assert.equal(keys(first).length, 2);

  await publishSynthetic(db); // the data moves on to version 2

  const next = await rows(`$top=2&$skip=2&expected_version=${shown.version}`);
  assert.equal(next.status, 409);
  assert.equal(next.body.error.code, 'VersionChanged');
  assert.match(next.body.error.message, /refresh/);
  assert.equal(next.body.value, undefined, 'no rows of the newer version leak into the old view');
});

test('after a refresh the card, the rows and the export agree on the new version', async () => {
  const shown = await card();
  assert.equal(shown.version, 2);
  const page = await rows(`$top=5&expected_version=${shown.version}`);
  assert.equal(page.status, 200);
  assert.equal(keys(page).length, 5);
  const file = await call('bob', `invoiced/exportLines(companies='all',format='csv',expected_version=${shown.version})`);
  assert.equal(file.status, 200);
  // The old version on screen cannot export the new data.
  const stale = await call('bob', "invoiced/exportLines(companies='all',format='csv',expected_version=1)");
  assert.equal(stale.status, 409);
});

test('a read without the version still gets the live one, and a version that is not a number is refused', async () => {
  assert.equal((await rows('$top=1')).status, 200);
  assert.equal((await rows('$top=1&expected_version=abc')).status, 409);
  assert.equal((await rows('$top=1&expected_version=')).status, 409);
});

test('a later page has to name the version it continues, so a publish between pages cannot go unnoticed', async () => {
  for (const query of ['$top=2&$skip=2', '$skip=1', '$skiptoken=2', '$apply=orderby(document_key)/skip(2)/top(2)']) {
    const refused = await rows(query);
    assert.equal(refused.status, 400, query);
    assert.match(refused.body.error.message, /expected_version/, query);
  }
  // A first page and a count start a view, and need no version.
  assert.equal((await rows('$top=2&$skip=0&$count=true')).status, 200);
  assert.equal((await rows(`$top=2&$skip=2&expected_version=${(await card()).version}`)).status, 200);
});
