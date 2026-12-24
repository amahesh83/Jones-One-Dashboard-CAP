// The read-only DEV report of the drill-down checks, on the hand-written pair of detail-fixture.js. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { detailCheckReport } from '../load/detail-check-report.ts';
import { db, ORDERS, published } from './detail-fixture.js';

test('the DEV report gives pass or fail, the line proof, counts and times for each company, and no amount or number', async () => {
  // A third company whose two lines hold each other's amounts: only the proof sees it.
  const third = ORDERS.filter((order) => ['A', 'F'].includes(order.document_key))
    .map((order) => ({ ...order, document_key: `T${order.document_key}`, company_code: 'S003' }));
  const load = await published([...ORDERS, ...third]);
  await load.line('A', { bucket: '31-60' });
  await load.line('TA', { open_document: '70', open_local: '140' });
  await load.line('TF', { open_document: '100', open_local: '200' });
  for (const measure of ['open-commitment', 'commitment-ageing']) {
    await db.run(cds.ql.UPSERT.into('jod.mart.Active').entries({ measure, version: load.clicked.open.version,
      changed_at: new Date().toISOString() }));
  }
  const printed = [];
  // Any other statement than a read would be refused here.
  const reads = { model: db.model, run: (query) => {
    assert.ok(query.SELECT, 'the report only reads');
    return db.run(query);
  } };
  reads.tx = (work) => work(reads);
  assert.equal(await detailCheckReport(reads, (line) => printed.push(line)), true);
  const [head, first, second, last] = printed.map((line) => line.replace(/(?<=slowest |all |read, )\d+/g, 'n'));
  assert.equal(head, `Open Commitment version ${load.clicked.open.version}, Commitment Ageing version ${load.clicked.open.version}`);
  // The two groups that hold the damaged line fail its band sums.
  assert.equal(first, 'S001  fail P4 (2 of 4 checks)  lines stored 6, published 6  ms per check: slowest n, all n  proof not run');
  assert.equal(second, 'S002  pass (2 checks)  lines stored 1, published 1  ms per check: slowest n, all n  proof pass, 1 lines read, n ms');
  assert.equal(last, 'S003  pass (2 checks)  lines stored 2, published 2  ms per check: slowest n, all n  proof fail P8, 2 lines read, n ms');
  assert.equal(printed.length, 4);
});
