import { Buffer } from 'node:buffer';
// Navigation through OData (`Heads(1)/link`) over a real served service: it is refused, because the shared
// rules would filter the rows arrived at and not the row navigated from.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import express from 'express';
import { scopeReads } from '../srv/scoped-service.ts';

cds.env.requires.auth = { kind: 'mocked', users: { bob: {} } };
cds.log('odata', { level: 'silent' });
const source = `
  namespace t;
  entity Rows { key id : Integer; company_code : String(4); version : Integer; }
  entity Heads { key id : Integer; company_code : String(4); version : Integer; link : Association to Rows; lines : Association to many Rows on lines.id = id; }
  service TestService { entity Rows as projection on t.Rows; entity Heads as projection on t.Heads; }
`;
const model = cds.compile.for.nodejs(cds.parse.cdl(source));
cds.model = model;
const db = await cds.deploy(cds.parse.cdl(source)).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = model;
cds.db = cds.services.db = db;
const app = express();
const services = await cds.serve('t.TestService').from(model).in(app);
// cds.serve gives back the services by name, or the one service itself.
const service = services.before ? services : services['t.TestService'] ?? cds.services['t.TestService'];
scopeReads(service, 'paid', 'Rows');
const server = app.listen(0);
after(() => server.close());

const get = async (path) => {
  const response = await globalThis.fetch(`http://localhost:${server.address().port}/odata/v4/test/${path}`, {
    headers: { authorization: `Basic ${Buffer.from('bob:').toString('base64')}` },
  });
  return { status: response.status, text: await response.text() };
};

test('navigating from one entity to another is refused before anything is read', async () => {
  for (const path of ['Heads(1)/link', 'Heads(1)/lines', 'Heads(1)/lines(2)']) {
    const { status, text } = await get(path);
    assert.equal(status, 400, `${path}: ${text}`);
    assert.match(text, /association/, path);
  }
});

test('a read of one entity by its key is not navigation', async () => {
  // It goes on to the company rule, which this user has no companies for.
  assert.doesNotMatch((await get('Rows(1)')).text, /association/);
});