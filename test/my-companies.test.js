import test from 'node:test';
import assert from 'node:assert/strict';
import { readMyCompanies } from '../app/dashboard/my-companies.js';

const reply = (status, body) => new globalThis.Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json' },
});

test('the company list is read once, again when asked fresh, and again after a failure', async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  let calls = 0;
  let status = 500;
  globalThis.fetch = async () => { calls += 1; return reply(status, { value: [{ code: 'S001' }] }); };

  await assert.rejects(readMyCompanies());
  status = 200;
  const [first, second] = await Promise.all([readMyCompanies(), readMyCompanies()]);
  assert.equal(calls, 2);
  assert.deepEqual(first, second);
  await readMyCompanies();
  assert.equal(calls, 2);
  await readMyCompanies({ fresh: true });
  assert.equal(calls, 3);
  // Home joins a read under way, but asks again once it has been answered.
  await Promise.all([readMyCompanies({ current: true }), readMyCompanies({ current: true })]);
  assert.equal(calls, 4);
  await readMyCompanies({ current: true });
  assert.equal(calls, 5);
});
