// The load test's own stop (AUD-24), in a real browser against a small server that starts to fail: every session
// closes at once and no request follows. It does not use the app.
/* global setTimeout */
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { createMonitor, step } from '../scripts/load-test.js';

// The page asks for data every 50 ms for as long as it is open, and says when it started each request: one already on
// its way at the stop can reach the server late, and only a request started after the stop breaks the rule.
const PAGE = `<script>setInterval(() => fetch("/odata/v4/x/summary(companies='S001')?at=" + Date.now()), 50)</script>`;

// A busy machine: the browser takes its time to close a session. Playwright's own close() runs as it is.
function slowToClose(browser, held) {
  return { newContext: async (options) => {
    const context = await browser.newContext(options);
    const dispose = context.request.dispose.bind(context.request); // the first thing close() waits for
    context.request.dispose = async (reason) => {
      held.count += 1;
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      return dispose(reason);
    };
    return context;
  } };
}

const serverError = (response) => response.writeHead(500).end();

for (const [name, fail, slow] of [
  ['a server error', serverError],
  ['a redirect', (response) => response.writeHead(302, { location: '/signin' }).end()],
  ['a sign-in page', (response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>')],
  ['a server error on a busy machine', serverError, true],
]) {
  test(`${name} closes every session at once`, async ({ browser }) => {
    const held = { count: 0 };
    let asked = 0;
    let failedAt = 0;
    let stoppedAt = 0;
    let startedAfter = 0;
    const server = createServer((request, response) => {
      if (!request.url.startsWith('/odata/')) return response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
      asked += 1;
      if (stoppedAt && Number(new URL(request.url, 'http://x').searchParams.get('at')) > stoppedAt) startedAfter += 1;
      if (asked < 30) return response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      failedAt ||= Date.now();
      return fail(response);
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const result = await step(slow ? slowToClose(browser, held) : browser, 3, {
        base: `http://127.0.0.1:${server.address().port}`, pages: ['/'], monitor: createMonitor([]),
        stepMs: 20_000, thinkMs: 0,
      });
      stoppedAt = Date.now();
      expect(browser.contexts()).toHaveLength(0); // every session is closed by the time the step returns
      if (slow) expect(held.count).toBeGreaterThan(0);
      expect(result.stopped).toContain('a request failed');
      expect(result.stopped).not.toContain('S001');
      expect(Date.now() - failedAt).toBeLessThan(5_000);
      await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      expect(startedAfter).toBe(0);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}
