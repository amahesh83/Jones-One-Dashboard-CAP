// The load test's own stop (AUD-24), in a real browser against a small server that starts to fail: every session
// closes at once and no request follows. It does not use the app.
/* global setTimeout */
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { createMonitor, step } from '../scripts/load-test.js';

// The page asks for data every 50 ms for as long as it is open.
const PAGE = `<script>setInterval(() => fetch("/odata/v4/x/summary(companies='S001')"), 50)</script>`;

for (const [name, fail] of [
  ['a server error', (response) => response.writeHead(500).end()],
  ['a redirect', (response) => response.writeHead(302, { location: '/signin' }).end()],
  ['a sign-in page', (response) => response.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>')],
]) {
  test(`${name} closes every session at once`, async ({ browser }) => {
    let asked = 0;
    let failedAt = 0;
    const server = createServer((request, response) => {
      if (!request.url.startsWith('/odata/')) return response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
      asked += 1;
      if (asked < 30) return response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      failedAt ||= Date.now();
      return fail(response);
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const result = await step(browser, 3, {
        base: `http://127.0.0.1:${server.address().port}`, pages: ['/'], monitor: createMonitor([]),
        stepMs: 20_000, thinkMs: 0,
      });
      expect(result.stopped).toContain('a request failed');
      expect(result.stopped).not.toContain('S001');
      expect(Date.now() - failedAt).toBeLessThan(5_000);
      const after = asked;
      await new Promise((resolve) => { setTimeout(resolve, 1_000); });
      expect(asked).toBe(after);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
}
