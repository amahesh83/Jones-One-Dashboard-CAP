import { expect, test } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const resources = fileURLToPath(new URL('../approuter/resources/', import.meta.url));
const demoAuthorization = `Basic ${Buffer.from('demo:').toString('base64')}`;
const contentTypes = {
  'index.html': 'text/html; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8',
  'dist/main.js': 'text/javascript; charset=utf-8',
};

const approuter = createServer(async (incoming, outgoing) => {
  if (incoming.headers.authorization !== demoAuthorization) {
    outgoing.writeHead(401, { 'WWW-Authenticate': 'Basic realm="jod-local-smoke"' });
    outgoing.end();
    return;
  }

  const pathname = new URL(incoming.url, 'http://localhost').pathname;
  if (pathname.startsWith('/odata/')) {
    const upstream = request({
      hostname: '127.0.0.1',
      port: 4321,
      path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, host: 'localhost:4321' },
    }, (response) => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.pipe(outgoing);
    });
    upstream.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(upstream);
    return;
  }

  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  if (!Object.hasOwn(contentTypes, file)) {
    outgoing.writeHead(404);
    outgoing.end();
    return;
  }

  const body = await readFile(`${resources}${file}`);
  outgoing.writeHead(200, { 'Content-Type': contentTypes[file] });
  outgoing.end(body);
});

let origin;
test.beforeAll(async () => {
  await new Promise((resolve) => approuter.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${approuter.address().port}`;
});

test.afterAll(async () => new Promise((resolve, reject) => {
  approuter.close((error) => error ? reject(error) : resolve());
}));

test('protected App Router entry loads every registered page from approuter resources', async ({ page }) => {
  const unauthenticatedPage = await globalThis.fetch(`${origin}/`);
  const unauthenticatedOdata = await globalThis.fetch(`${origin}/odata/v4/companies/myCompanies()`);
  expect(unauthenticatedPage.status).toBe(401);
  expect(unauthenticatedOdata.status).toBe(401);

  await page.setExtraHTTPHeaders({ authorization: demoAuthorization });
  await page.goto(origin);
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Good work starts with a clear view.' })).toBeVisible();
  expect(page.url()).toBe(`${origin}/`);

  const companies = page.getByRole('checkbox', { name: 'S001' });
  await expect(companies).toBeVisible();
  await companies.check();
  await page.getByRole('button', { name: 'Show' }).click();

  const reports = page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button');
  for (const report of await reports.all()) {
    const title = (await report.innerText()).trim();
    await report.click();
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
  }

  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Information' }).click();
  await expect(page.getByRole('heading', { name: 'Information', exact: true })).toBeVisible();

  const entry = await readFile(`${resources}index.html`, 'utf8');
  expect(entry).toContain('href="styles.css"');
  expect(entry).toContain('src="dist/main.js"');
});
