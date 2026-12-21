// Starts the real server (cds serve, so CAP's own handlers are in place) on a FILE database, adds a run that is `running`,
// then throws an error nobody catches. Used by test/crash-real-server.test.js; prints READY once the run exists.
import { createRequire } from 'node:module';
import { setTimeout } from 'node:timers';
import cds from '@sap/cds';
import { runContext } from '../load/events.ts';
import { instanceId } from '../load/lock.ts';

const serve = createRequire(import.meta.url)('@sap/cds/bin/serve.js');
const file = process.env.CRASH_DB;
const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: file } });
db.model = cds.compile.for.nodejs(model);
cds.env.requires.auth = { kind: 'mocked', users: { admin: { roles: ['DASH_Admin'] } } };
await serve([], { port: 0 });
await cds.db.run(cds.ql.INSERT.into('jod.load.Runs').entries({ run_id: '77777777-7777-4777-8777-777777777777', started_at: new Date().toISOString(), requested_by: 'admin', year: '2025', status: 'running', owner: instanceId() }));
await cds.db.run(cds.ql.INSERT.into('jod.load.RunLock').entries({ name: 'run', run_id: '77777777-7777-4777-8777-777777777777', since: new Date().toISOString() }));
runContext.set({ run_id: '77777777-7777-4777-8777-777777777777', phase: 'loading', table: 'EKPO' });  // what the crash line must report
console.log('READY');
setTimeout(() => { throw new Error('boom from the test\nsecond line must not reach the screen'); }, 300);
