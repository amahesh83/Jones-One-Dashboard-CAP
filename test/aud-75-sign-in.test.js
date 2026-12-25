// AUD-75: after a deployment, a reloaded tab showed a bare "Unauthorized" page. The App Router starts a sign-in
// for any request without a session, and each start replaces the sign-in cookie, so only the latest one can finish.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { errorFromResponse, odataFetch, subscribeAuthRequired } from '../app/dashboard/request-guard.js';

const here = (relative) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const location = { origin: 'https://dashboard.example', href: 'https://dashboard.example/index.html' };

// The headers the app really puts on a data read.
async function sent(input, init) {
  let seen;
  await odataFetch(input, init, async (_url, options) => { seen = options; return new globalThis.Response('{}'); }, location);
  return seen?.headers;
}

test('every data read is marked as a background request and keeps its own headers', async () => {
  const marked = { 'X-Requested-With': 'XMLHttpRequest' };
  assert.deepEqual(await sent('odata/v4/companies/myAccess()'), marked);
  assert.deepEqual(await sent('/odata/v4/x', { headers: { 'X-CSRF-Token': 'Fetch' } }), { 'X-CSRF-Token': 'Fetch', ...marked });
  const headers = await sent('/odata/v4/x', { headers: new globalThis.Headers({ Accept: 'application/json' }) });
  assert.equal(headers.get('x-requested-with'), 'XMLHttpRequest');
  assert.equal(headers.get('accept'), 'application/json');
  assert.equal(await sent('dist/main.js'), undefined, 'other requests are left as they were');
});

test('a refused data read asks for sign-in whatever page the router sends with it', async () => {
  let asked = 0;
  const stop = subscribeAuthRequired(() => { asked += 1; });
  const page = readFileSync(here('approuter/resources/signin-failed.html'), 'utf8');
  const response = await odataFetch('odata/v4/x', {}, async () => new globalThis.Response(page, { status: 401, headers: { 'content-type': 'text/html' } }), location);
  const error = await errorFromResponse(response);
  stop();
  assert.equal(asked, 1);
  assert.equal(error.requiresSignIn, true);
});

test('the sign-in failure page never sends the reader anywhere by itself', () => {
  const page = readFileSync(here('approuter/resources/signin-failed.html'), 'utf8');
  assert.doesNotMatch(page, /<script|http-equiv/i);
  assert.match(page, /<a href="\/index\.html\?signin">Sign in again<\/a>/);
});

// The real App Router with the repository's own xs-app.json and a stand-in sign-in service on this machine.
const router = here('approuter/node_modules/@sap/approuter/approuter.js');
describe('the App Router during a sign-in', { skip: existsSync(router) ? false : 'run "npm ci --prefix approuter" first' }, () => {
  let folder; let child; let identity; let port; let log = ''; let tokenCalls = 0;

  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const freePort = async () => {
    const probe = createServer();
    const free = await listen(probe);
    await new Promise((resolve) => probe.close(resolve));
    return free;
  };
  const get = (url, headers = {}) => new Promise((resolve, reject) => {
    httpGet({ host: '127.0.0.1', port, path: url, headers: { 'user-agent': 'Mozilla/5.0', ...headers } }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on('error', reject);
  });

  before(async () => {
    identity = createServer((request, response) => {
      if (request.url.startsWith('/oauth/token')) tokenCalls += 1;
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end('{}');
    });
    const identityPort = await listen(identity);
    port = await freePort();
    folder = mkdtempSync(path.join(tmpdir(), 'jod-router-'));
    mkdirSync(path.join(folder, 'resources'));
    copyFileSync(here('approuter/xs-app.json'), path.join(folder, 'xs-app.json'));
    for (const file of ['logout.html', 'signin-failed.html']) copyFileSync(here(`approuter/resources/${file}`), path.join(folder, 'resources', file));
    child = spawn(process.execPath, [router], {
      cwd: folder,
      env: {
        SystemRoot: process.env.SystemRoot, PORT: String(port),
        destinations: JSON.stringify([{ name: 'jod-srv', url: `http://127.0.0.1:${identityPort}` }]),
        VCAP_SERVICES: JSON.stringify({ xsuaa: [{ name: 'stand-in', tags: ['xsuaa'], credentials: {
          clientid: 'sb-test', clientsecret: 'test', url: `http://localhost:${identityPort}`, uaadomain: 'localhost', xsappname: 'test!t1', identityzone: 'test', tenantid: 'test' } }] }),
      },
    });
    child.stdout.on('data', (chunk) => { log += chunk; });
    child.stderr.on('data', (chunk) => { log += chunk; });
    // Wait until the router answers. A busy machine can take far longer than a quiet one, so the limit is
    // generous; a router that has stopped fails at once.
    for (const started = Date.now(); ;) {
      try { await get('/logout.html'); return; } catch (error) {
        if (child.exitCode !== null || Date.now() - started > 120_000) {
          throw new Error(`the router did not start: ${log.slice(-500)}`, { cause: error });
        }
        await sleep(100);
      }
    }
  });
  after(async () => {
    // Windows keeps the folder locked until the router has gone.
    if (child && child.exitCode === null) {
      const gone = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await gone;
    }
    identity?.close();
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  // One browser: the last value written for a cookie name wins.
  function browser() {
    const cookies = new Map();
    const set = (pair) => cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
    return {
      async open(url, headers) {
        const response = await get(url, { ...headers, cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') });
        for (const line of response.headers['set-cookie'] ?? []) set(line.split(';')[0]);
        // The page that leads to the sign-in also writes its own cookies.
        for (const [, text] of response.body.matchAll(/document\.cookie="([^<]*?;path=\/)/g)) {
          set(text.split(';')[0].replace('"+encodeURIComponent(location.hash)+"', '').replace(/"\+encodeURIComponent\(location\.href.*$/, '%2Findex.html'));
        }
        return response;
      },
    };
  }
  const stateOf = (response) => new URL(/location="([^"]+)"/.exec(response.body)[1]).searchParams.get('state');

  // Opens the dashboard without a session, lets something else happen, then comes back from the sign-in.
  async function signIn(meanwhile) {
    const tab = browser();
    const state = stateOf(await tab.open('/index.html'));
    const other = meanwhile ? await meanwhile(tab) : null;
    const calls = tokenCalls;
    const back = await tab.open(`/login/callback?code=test&state=${state}`);
    // A token request is the step after the router has accepted the sign-in cookie.
    return { other, back, accepted: tokenCalls > calls };
  }

  test('a data read from an open tab, sent as the app sends it, leaves the sign-in alone', async () => {
    const headers = await sent('odata/v4/companies/myAccess()');
    const { other, back, accepted } = await signIn((tab) => tab.open('/odata/v4/companies/myAccess()', headers));
    assert.equal(other.status, 401);
    assert.equal(other.headers['set-cookie'], undefined);
    assert.equal(accepted, true, `sign-in refused with ${back.status}: ${log.slice(-500)}`);
  });

  test('the same read without the mark is what broke the sign-in', async () => {
    const { back, accepted } = await signIn((tab) => tab.open('/odata/v4/companies/myAccess()'));
    assert.equal(accepted, false);
    assert.equal(back.status, 401);
  });

  test('a second tab still replaces the sign-in, and the reader is offered a way back instead of a bare page', async () => {
    const { back, accepted } = await signIn((tab) => tab.open('/index.html'));
    assert.equal(accepted, false);
    assert.equal(back.status, 401);
    assert.match(back.body, /Sign in again/);
    assert.match(log, /Session cookie does not match expected value/);
  });
});
