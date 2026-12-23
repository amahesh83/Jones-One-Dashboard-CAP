// The shared test server must survive a test that keeps the process busy between two requests.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { startServer } from './server.js';

const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
after(app.stop);

test('a request made straight after a long synchronous step does not reuse a closed connection', async () => {
  assert.equal((await app.call('viewer', 'companies/myAccess()')).status, 200);
  await pause(20);
  // Longer than the 5 s default idle timeout, with no timer turn before the next request.
  const until = Date.now() + 6500;
  while (Date.now() < until) { /* busy, as a large synthetic publication is */ }
  assert.equal((await app.call('viewer', 'companies/myAccess()')).status, 200);
});
