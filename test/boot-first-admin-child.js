// Starts the app the way `cds-serve` does, with an EMPTY access table and two named super admins, to prove the
// start-up bootstrap (decision 29) makes the first admins before the first request. Prints `READY <url>`.
// Used by test/bootstrap.test.js. The first id is written in mixed case on purpose: ids match ignoring case.
import { createRequire } from 'node:module';
import cds from '@sap/cds';

const serve = createRequire(import.meta.url)('@sap/cds/bin/serve.js');
const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] };
cds.env.requires.auth = { kind: 'mocked', users: { 'First.Admin@Example.test': { roles: [] }, ghost: claim } };
cds.env.jod = { access: 'table', admins: ['first.admin@example.test', 'second.admin@example.test'],
  super_admins: ['first.admin@example.test', 'second.admin@example.test'] };
const { url } = await serve([], { port: 0, 'in-memory': true });
console.log(`READY ${url}`);
