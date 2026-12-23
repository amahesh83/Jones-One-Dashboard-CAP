// An in-memory app server with mocked users, for tests that go through OData.
import { Buffer } from 'node:buffer';
import cds from '@sap/cds';
import express from 'express';
import { loadSynthetic } from '../load/synthetic.ts';
import { accessMode, installAccess } from '../srv/access.ts';
import { installQueryOptionGuard } from '../srv/query-options.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { publishInvoiced, stageInvoiced } from '../srv/publish.ts';

// The source system's totals for the synthetic invoiced load: 4 lines in S001, 1 in S002.
const total = (company_code, basis, currency, lines, amount) =>
  ({ company_code, period: '2026-01', basis, currency, lines, total: amount });
export const CONTROLS = [
  total('S001', 'DOCUMENT', 'BHD', 4, '80.000'),
  total('S001', 'LOCAL', 'JPY', 4, '800'),
  total('S002', 'DOCUMENT', 'JPY', 1, '100'),
  total('S002', 'LOCAL', 'BHD', 1, '0.250'),
];

// Loads, checks and publishes the synthetic invoiced data; returns the new live version.
export async function publishSynthetic(db) {
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const { version, problem } = await stageInvoiced(db, load_id, CONTROLS);
  if (problem) throw new Error(problem);
  await publishInvoiced(db, version);
  return version;
}

export async function grant(db, user_id, ...companies) {
  await db.run(cds.ql.INSERT.into('jod.access.UserCompanies')
    .entries(companies.map((company_code) => ({ user_id, company_code }))));
}

// `files` also serves the built screen from app/dashboard/, as the browser test needs.
// A person with a table role (step 2.4), for servers started with `access: 'table'`.
export async function addUser(db, user_id, role, enabled = true) {
  await db.run(cds.ql.INSERT.into('jod.access.AppUsers').entries({ user_id, role, enabled }));
}

// `access: 'table'` takes roles from the app access table; the default keeps the roles the mocked user claims.
export async function startServer(users, { port = 0, files = false, access = 'token' } = {}) {
  cds.env.requires.auth = { kind: 'mocked', users };
  cds.env.jod = { ...cds.env.jod, access, admins: Object.keys(users) }; // every mocked admin is a named one
  if (access === 'token' && accessMode() !== 'token') {
    throw new Error('These tests need token mode, which production never allows: unset NODE_ENV=production and CDS_ENV.');
  }
  installAccess();
  installQueryOptionGuard();
  cds.log('odata', { level: 'silent' });
  const model = await cds.load(['db', 'srv']);
  cds.model = cds.compile.for.nodejs(model);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.model;
  cds.db = cds.services.db = db;
  const app = express();
  if (files) app.use(express.static('app/dashboard'));
  await cds.serve('all').from(cds.model).in(app);
  const server = app.listen(port);
  // Tests and this server share one process. A long data build can hold the event loop past the
  // default 5 s idle timeout; the server then closes a connection the client is about to reuse and
  // the next request fails with 'fetch failed' (ECONNRESET). Idle connections therefore stay open;
  // close() still ends them.
  server.keepAliveTimeout = 0;
  const base = `http://localhost:${server.address().port}/odata/v4/`;

  async function call(user, path, options = {}) {
    const headers = { ...options.headers };
    if (user) headers.authorization = `Basic ${Buffer.from(`${user}:`).toString('base64')}`;
    const response = await globalThis.fetch(base + encodeURI(path), { ...options, headers });
    const bytes = Buffer.from(await response.arrayBuffer());
    const json = response.headers.get('content-type')?.includes('json');
    const body = json ? JSON.parse(bytes.toString('utf8')) : bytes.toString('utf8');
    return { status: response.status, headers: response.headers, body, bytes };
  }

  return { db, call, base, stop: () => server.close() };
}
