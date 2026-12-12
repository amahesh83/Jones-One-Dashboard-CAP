// Query shapes unsupported by the database fail before SQL or audit writes. Production 500s hide
// database diagnostics, even when the driver includes SQL text in its error.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { addUser, grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({ alice: { roles: ['DASH_Viewer'] } }, { access: 'table' });
after(stop);
await publishSynthetic(db);
await addUser(db, 'alice', 'viewer');
await grant(db, 'alice', 'S001');

test('all unsupported $apply ranking functions are refused directly before SQL or audit', async () => {
  const originalRun = db.run;
  let sqlCalls = 0;
  db.run = async function (...args) {
    sqlCalls += 1;
    return originalRun.apply(this, args);
  };

  try {
    for (const ranking of ['topcount', 'bottomcount', 'toppercent', 'bottompercent']) {
      const response = await call('alice', `invoiced/Lines?companies=all&$apply=${ranking}(1,net_document)`);
      assert.equal(response.status, 400, `${ranking}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.error.code, 'UnsupportedQueryShape', ranking);
    }
  } finally {
    db.run = originalRun;
  }

  assert.equal(sqlCalls, 0, 'unsupported direct requests must not execute any SQL');
  const events = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));
  assert.equal(events.length, 0, 'refused direct requests must not leave audit rows');
});

test('all unsupported ranking functions in JSON $batch are refused before SQL or audit', async () => {
  const originalRun = db.run;
  const observed = [];
  let sqlCalls = 0;
  db.run = async function (...args) {
    sqlCalls += 1;
    return originalRun.apply(this, args);
  };

  try {
    for (const ranking of ['topcount', 'bottomcount', 'toppercent', 'bottompercent']) {
      const batch = await call('alice', 'invoiced/$batch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requests: [
          { id: '1', method: 'GET', url: `Lines?companies=all&$apply=${ranking}(1,net_document)` },
        ] }),
      });
      observed.push({ ranking, status: batch.status, body: batch.body });
    }
  } finally {
    db.run = originalRun;
  }

  assert.deepEqual(observed.map(({ ranking, status, body }) => [ranking, status, body.error?.code]),
    ['topcount', 'bottomcount', 'toppercent', 'bottompercent'].map((ranking) => [ranking, 400, 'UnsupportedQueryShape']),
    JSON.stringify(observed));
  assert.equal(sqlCalls, 0, 'unsupported batch requests must not execute any SQL');
  const events = await db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));
  assert.equal(events.length, 0, 'refused batch requests must not leave audit rows');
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
