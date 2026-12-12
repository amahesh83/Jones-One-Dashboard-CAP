// Starts the app the way `cds-serve` does, so that srv/server.ts runs, with mocked users that all claim to be admins
// and the access table in table mode. Used by test/access.test.js; prints `READY <url>` when it is listening.
import cds from '@sap/cds';
import serve from '@sap/cds/bin/serve.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] };
cds.env.requires.auth = { kind: 'mocked', users: { ghost: claim, rowed: claim, off: claim, anonymous: claim } };
cds.env.jod = { access: 'table' };
const { url } = await serve([], { port: 0, 'in-memory': true });
await cds.db.run(cds.ql.INSERT.into('jod.access.AppUsers').entries([
  { user_id: 'rowed', role: 'admin', enabled: true }, { user_id: 'off', role: 'admin', enabled: false }]));
console.log(`READY ${url}`);
