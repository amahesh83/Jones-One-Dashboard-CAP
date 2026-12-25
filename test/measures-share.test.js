// AUD-31, AUD-57: the shell and the report page of one screen ask for the measures list once between them.
/* global Response */
import assert from 'node:assert/strict';
import test from 'node:test';

const listeners = [];
globalThis.location = { hash: '#/report/invoiced' };
globalThis.addEventListener = (type, listener) => { if (type === 'hashchange') listeners.push(listener); };
const open = (hash) => { globalThis.location.hash = hash; listeners.forEach((listener) => listener()); };

const { forgetMeasures, isPublished } = await import('../app/dashboard/data-origin.js');

test('the answer is kept for the screen and read afresh when a screen is opened', async (t) => {
  let asked = 0;
  let version = null;
  let fails = false;
  t.mock.method(globalThis, 'fetch', async () => {
    asked += 1;
    if (fails) return new Response('', { status: 503 });
    return new Response(JSON.stringify({ value: [{ measure: 'incomplete-origin', live_version: version }] }),
      { headers: { 'content-type': 'application/json' } });
  });

  // The first answer has arrived before the second part of the screen asks.
  assert.equal(await isPublished('incomplete-origin'), false);
  assert.equal(await isPublished('incomplete-origin'), false);
  assert.equal(asked, 1);

  // A change of filters is the same screen.
  open('#/report/invoiced?companies=all');
  await isPublished('incomplete-origin');
  assert.equal(asked, 1);

  // A publication is seen when a screen is opened, also the same one after another.
  version = 4;
  open('#/admin/data-feeds');
  open('#/report/invoiced');
  assert.equal(await isPublished('incomplete-origin'), true);
  assert.equal(asked, 2);

  // And on Retry.
  forgetMeasures();
  await isPublished('incomplete-origin');
  assert.equal(asked, 3);

  // A failed read is not kept.
  forgetMeasures();
  fails = true;
  assert.equal(await isPublished('incomplete-origin'), true);
  fails = false;
  await isPublished('incomplete-origin');
  assert.equal(asked, 5);
});
