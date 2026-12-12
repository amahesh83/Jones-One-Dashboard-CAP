// Starts the app the way `cds-serve` does, so that srv/server.ts runs, with mocked users: all but `rowed` claim to be admins,
// and `rowed` claims no role at all, so only the access table can grant it access. Table mode. Used by test/access.test.js;
// prints `READY <url>` when it is listening. The database is a file in the folder named by BOOT_DB_DIR: an
// in-memory database gives every pooled connection its own empty copy, so a row could be missing on a busy machine.
import { join } from 'node:path';
import process from 'node:process';
import cds from '@sap/cds';
import serve from '@sap/cds/bin/serve.js';

const dbFile = join(process.env.BOOT_DB_DIR, 'app.sqlite');
const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] };
cds.env.requires.auth = { kind: 'mocked', users: { ghost: claim, rowed: { roles: [] }, off: claim, anonymous: claim } };
cds.env.requires.db = { kind: 'sqlite', impl: '@cap-js/sqlite', credentials: { url: dbFile } };
cds.env.jod = { access: 'table' };
const db = await cds.deploy(await cds.load('*')).to({ kind: 'sqlite', impl: cds.env.requires.db.impl, credentials: { url: dbFile } });
await db.run(cds.ql.INSERT.into('jod.access.AppUsers').entries([
  { user_id: 'rowed', role: 'admin', enabled: true }, { user_id: 'off', role: 'admin', enabled: false }]));
await db.disconnect?.();
const { url } = await serve([], { port: 0 });
console.log(`READY ${url}`);
