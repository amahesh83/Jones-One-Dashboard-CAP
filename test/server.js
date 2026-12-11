// An in-memory app server with mocked users, for tests that go through OData.
import { Buffer } from 'node:buffer';
import cds from '@sap/cds';
import express from 'express';

export async function startServer(users) {
  cds.env.requires.auth = { kind: 'mocked', users };
  cds.log('odata', { level: 'silent' });
  const model = await cds.load(['db', 'srv']);
  cds.model = cds.compile.for.nodejs(model);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.model;
  cds.db = cds.services.db = db;
  const app = express();
  await cds.serve('all').from(cds.model).in(app);
  const server = app.listen(0);
  const base = `http://localhost:${server.address().port}/odata/v4/`;

  async function call(user, path, options = {}) {
    const headers = { ...options.headers };
    if (user) headers.authorization = `Basic ${Buffer.from(`${user}:`).toString('base64')}`;
    const response = await globalThis.fetch(base + encodeURI(path), { ...options, headers });
    const text = await response.text();
    const json = response.headers.get('content-type')?.includes('json');
    return { status: response.status, headers: response.headers, body: json ? JSON.parse(text) : text };
  }

  return { db, call, stop: () => server.close() };
}
