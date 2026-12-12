// Amounts are in different currencies, so the read refuses to add, average or compare them unless they are
// grouped by their currency: 80 BHD and 100 JPY are not 180.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { grant, publishSynthetic, startServer } from './server.js';

const { db, call, stop } = await startServer({ bob: { roles: ['DASH_Viewer'] } });
after(stop);
await publishSynthetic(db);
await grant(db, 'bob', 'S001', 'S002');
const read = (apply) => call('bob', `invoiced/Lines?companies=all&$apply=${apply}`);

test('a total, average or extreme of amounts without their currency is refused', async () => {
  for (const apply of [
    'aggregate(net_document with sum as t)',
    'aggregate(net_local with max as t)',
    'groupby((company_code),aggregate(net_document with average as t))',
    // Grouped by the other basis's currency: still mixed.
    'groupby((currency_document),aggregate(net_local with sum as t))',
    // A total of totals, and totals over a renamed result.
    'groupby((currency_document),aggregate(net_document with sum as t))/aggregate(t with sum as u)',
    'filter(origin eq \'PO\')/aggregate(net_document with min as t)',
  ]) {
    const { status, body } = await read(apply);
    assert.equal(status, 400, apply);
    assert.equal(body.value, undefined, apply);
    assert.match(body.error.message, /currenc|total/i, apply);
  }
});

test('grouped by its currency an amount adds up; counting needs no currency', async () => {
  const totals = await read('groupby((currency_document),aggregate(net_document with sum as t))');
  assert.equal(totals.status, 200);
  assert.deepEqual(totals.body.value.map((row) => [row.currency_document, Number(row.t)]).sort(),
    [['BHD', 80], ['JPY', 100]]);
  const local = await read('groupby((company_code,currency_local),aggregate(net_local with sum as t))');
  assert.equal(local.status, 200);
  assert.equal((await read('aggregate($count as n)')).body.value[0].n, 5);
  assert.equal((await read('groupby((company_code),aggregate($count as n))')).status, 200);
});