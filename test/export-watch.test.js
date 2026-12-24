// AUD-74: an export that fails after the reader left its report is still said.
/* global Response, ReadableStream, DOMException, setImmediate */
import assert from 'node:assert/strict';
import test from 'node:test';

import { followExport, isExportCall, subscribeExportFailures } from '../app/dashboard/export-watch.js';
import { odataFetch } from '../app/dashboard/request-guard.js';

const page = () => {
  const listeners = new Set();
  return {
    location: { hash: '#/report/committed', origin: 'https://dash.example' },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
    go(hash) { this.location.hash = hash; for (const listener of listeners) listener(); },
    watching: () => listeners.size,
  };
};

function heard(t) {
  const said = [];
  t.after(subscribeExportFailures((failure) => said.push(failure)));
  return said;
}

test('only export calls are followed', () => {
  assert.equal(isExportCall('odata/v4/committed/exportLines(companies=%27S001%27)'), true);
  assert.equal(isExportCall('/odata/v4/po-overview/exportGroups(companies=%27S001%27)'), true);
  assert.equal(isExportCall('odata/v4/committed/Lines?$filter=name%20eq%20%27export(%27'), false);
  assert.equal(isExportCall('odata/v4/information/measures()'), false);
});

test('a failure is said only when the reader has been elsewhere', (t) => {
  const said = heard(t);
  const here = page();
  const onItsOwnPage = followExport(here);
  here.go('#/report/committed/exports');
  onItsOwnPage.failed('Refused.');
  const moved = page();
  const following = followExport(moved);
  moved.go('#/report/committed/rows?slice=a%2Fb');
  moved.go('#/home');
  moved.go('#/report/committed');
  following.failed('Refused.');
  assert.deepEqual(said, [{ page: '#/report/committed', message: 'Refused.' }]);
  assert.equal(here.watching() + moved.watching(), 0);
});

// The guard follows the browser's own address, so the test stands in for it.
function browser(t) {
  const window = page();
  const before = ['location', 'addEventListener', 'removeEventListener'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  Object.defineProperty(globalThis, 'location', { configurable: true, value: window.location });
  globalThis.addEventListener = window.addEventListener;
  globalThis.removeEventListener = window.removeEventListener;
  t.after(() => {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  return window;
}

const URL_OF_EXPORT = 'odata/v4/committed/exportLines(companies=%27S001%27)';
const settle = () => new Promise((resolve) => setImmediate(resolve));
const refusal = (code, message, status = 400) => new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json' } });

test('a refusal that arrives after leaving is said with the server message, and the report can still read it', async (t) => {
  const said = heard(t);
  const window = browser(t);
  const response = await odataFetch(URL_OF_EXPORT, {}, async () => { window.go('#/home'); return refusal('ExportTooLarge', 'Narrow the selection.'); }, window.location);
  assert.equal((await response.json()).error.code, 'ExportTooLarge');
  await settle();
  assert.deepEqual(said, [{ page: '#/report/committed', message: 'Narrow the selection.' }]);
});

test('a busy refusal and a file cut off on the way are said too', async (t) => {
  const said = heard(t);
  const window = browser(t);
  await odataFetch(URL_OF_EXPORT, {}, async () => { window.go('#/home'); return refusal('ExportBusy', 'busy', 429); }, window.location);
  await settle();
  window.go('#/report/committed');
  const response = await odataFetch(URL_OF_EXPORT, {}, async () => new Response(new ReadableStream({ pull(controller) { controller.error(new TypeError('connection lost')); } }), { status: 200 }), window.location);
  window.go('#/home');
  await assert.rejects(response.blob(), /connection lost/);
  await settle();
  assert.equal(said.length, 2);
  assert.match(said[0].message, /Another large export is running/);
  assert.equal(said[1].message, 'connection lost');
});

test('nothing is said for a cancelled export, a file that arrived, or a failure the report shows itself', async (t) => {
  const said = heard(t);
  const window = browser(t);
  await assert.rejects(odataFetch(URL_OF_EXPORT, {}, async () => { window.go('#/home'); throw new DOMException('stopped', 'AbortError'); }, window.location));
  window.go('#/report/committed');
  const file = await odataFetch(URL_OF_EXPORT, {}, async () => new Response('a,b', { status: 200, headers: { 'content-type': 'text/csv' } }), window.location);
  await file.blob();
  await odataFetch(URL_OF_EXPORT, {}, async () => refusal('ExportTooLarge', 'Narrow the selection.'), window.location);
  await settle();
  assert.deepEqual(said, []);
  assert.equal(window.watching(), 0);
});
