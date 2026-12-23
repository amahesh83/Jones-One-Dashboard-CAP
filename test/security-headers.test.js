// AUD-22: the live app sent only X-Frame-Options.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import '../srv/server.ts';
import { startServer } from './server.js';

test('the router adds the browser security headers, with the content policy in report-only', () => {
  const config = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url)));
  const headers = Object.fromEntries((config.responseHeaders ?? []).map(({ name, value }) => [name, value]));
  assert.match(headers['Strict-Transport-Security'] ?? '', /^max-age=\d{7,}/);
  assert.equal(headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(headers['Referrer-Policy'], 'strict-origin-when-cross-origin');
  const policy = headers['Content-Security-Policy-Report-Only'] ?? '';
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /object-src 'none'/);
  assert.doesNotMatch(policy, /unsafe-eval|\*/);
  assert.equal(headers['Content-Security-Policy'], undefined, 'enforcing needs a clean report-only run on DEV first');
});

test('data answers, refusals included, are not to be stored', async () => {
  const users = { bob: { roles: ['DASH_Viewer'] } };
  cds.env.requires.auth = { kind: 'mocked', users }; // before the hook below, which builds the sign-in step
  await cds.emit('bootstrap'); // what cds-serve does: server.ts installs its request handling here
  const { call, stop } = await startServer(users);
  try {
    const answers = [
      await call('bob', 'companies/myAccess()'),
      await call('bob', 'invoiced/$metadata'),
      await call(null, 'invoiced/summary(companies=\'all\')'),
      await call('bob', 'invoiced/summary(companies=\'all\')'),
    ];
    assert.deepEqual(answers.map((a) => a.status), [200, 200, 401, 403]);
    for (const answer of answers) assert.match(answer.headers.get('cache-control') ?? '', /\bno-store\b/, String(answer.status));
  } finally {
    stop();
  }
});
