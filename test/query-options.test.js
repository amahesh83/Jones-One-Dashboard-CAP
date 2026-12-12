// Query shapes unsupported by the database fail before SQL or audit writes. Production 500s hide
// database diagnostics, even when the driver includes SQL text in its error.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({ alice: { roles: ['DASH_Viewer'] } });
after(stop);
await publishSynthetic(db);
await grant(db, 'alice', 'S001');

test('database-unsupported $apply ranking is refused before SQL or an audit row', async () => {
  const originalRun = db.run;
  let sqlCalls = 0;
  db.run = async function (...args) {
    sqlCalls += 1;
    return originalRun.apply(this, args);
  };

  let response;
  try {
    response = await call('alice', 'invoiced/Lines?companies=all&$apply=topcount(1,net_document)');
  } finally {
    db.run = originalRun;
  }

  assert.equal(response.status, 400, JSON.stringify(response.body));
  assert.equal(response.body.error.code, 'UnsupportedQueryShape');
  assert.equal(sqlCalls, 0, 'the unsupported request must not execute any SQL');
  const events = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));
  assert.equal(events.length, 0, 'the refused request must not leave an audit row');
});

test('production 500 response omits SQL and driver details', async () => {
  const originalRun = db.run;
  const previousCdsEnv = process.env.CDS_ENV;
  process.env.CDS_ENV = 'prod';
  db.run = async function (query, ...args) {
    if (query?.SELECT?.from?.ref?.[0] === 'InvoicedService.Lines') {
      throw Object.assign(new Error('SQLITE_ERROR: SELECT private_column FROM secret_table'), {
        status: 500,
        code: 'SQLITE_ERROR',
        sql: 'SELECT private_column FROM secret_table',
        details: [{ message: 'private database detail' }],
      });
    }
    return originalRun.call(this, query, ...args);
  };

  try {
    const response = await call('alice', 'invoiced/Lines?companies=all');
    const body = JSON.stringify(response.body);
    assert.equal(response.status, 500, body);
    assert.equal(response.body.error.message, 'Internal Server Error');
    assert.doesNotMatch(body, /SQLITE_ERROR|SELECT|private_column|secret_table|private database detail/);
  } finally {
    db.run = originalRun;
    if (previousCdsEnv === undefined) delete process.env.CDS_ENV;
    else process.env.CDS_ENV = previousCdsEnv;
  }
});
