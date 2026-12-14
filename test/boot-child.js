// Starts the app the way `cds-serve` does, so that srv/server.ts runs, with mocked users: all but `rowed` claim to be admins,
// and `rowed` claims no role at all, so only the access table can grant it access. Table mode. Used by test/access.test.js;
// prints `READY <url>` when it is listening.
import { createRequire } from 'node:module';
import cds from '@sap/cds';

// serve.js starts a second server on its own when it is imported as an ES module (it checks `module.parent`, which is
// unset then), and the two share cds' global state. Loading it with require runs only the explicit call below.
const serve = createRequire(import.meta.url)('@sap/cds/bin/serve.js');

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] };
cds.env.requires.auth = { kind: 'mocked', users: { ghost: claim, rowed: { roles: [] }, off: claim, anonymous: claim } };
cds.env.jod = { access: 'table', admins: ['rowed'] };
const { url } = await serve([], { port: 0, 'in-memory': true });
// `rowed` is on the named list, so the start-up bootstrap may already have made it an admin: UPSERT, not INSERT.
await cds.db.run(cds.ql.UPSERT.into('jod.access.AppUsers').entries([
  { user_id: 'rowed', role: 'admin', enabled: true }, { user_id: 'off', role: 'admin', enabled: false }]));
console.log(`READY ${url}`);
