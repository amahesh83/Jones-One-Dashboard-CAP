import { expect, test } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// AUD-68: after signing out, one click on "Sign in again" reaches the sign-in. This stands in for the app router as far as
// the browser's copy is concerned: "/" redirects to the welcome file, files carry an old Last-Modified and no
// Cache-Control unless the route in xs-app.json sets one, and a signed-out request for a protected file gets the sign-in.
const resources = fileURLToPath(new URL('../approuter/resources/', import.meta.url));
const router = JSON.parse(readFileSync(new URL('../approuter/xs-app.json', import.meta.url), 'utf8'));
const types = {
  'index.html': 'text/html; charset=utf-8', 'logout.html': 'text/html; charset=utf-8',
  'styles.css': 'text/css; charset=utf-8', 'dist/main.js': 'text/javascript; charset=utf-8',
};
const builtAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toUTCString();

// The shared sign-in setting answers requests from inside Playwright, which turns the browser's own cache off.
// Passing undefined would give back the config's value; only this form clears it.
// Playwright wants the empty pattern there.
// eslint-disable-next-line no-empty-pattern
test.use({ httpCredentials: [async ({}, use) => use(undefined), { scope: 'test' }] });

let signedIn;
let cacheRules; // false: as served before AUD-68, when no route set Cache-Control

const server = createServer(async (incoming, outgoing) => {
  const { pathname } = new URL(incoming.url, 'http://localhost');
  if (pathname === '/') {
    outgoing.writeHead(302, { Location: router.welcomeFile });
    outgoing.end();
    return;
  }
  const file = pathname.slice(1);
  if (!Object.hasOwn(types, file)) {
    outgoing.writeHead(signedIn ? 404 : 401);
    outgoing.end();
    return;
  }
  const route = router.routes.find((candidate) => new RegExp(candidate.source).test(pathname));
  if (route.authenticationType !== 'none' && !signedIn) {
    outgoing.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate' });
    outgoing.end('<!doctype html><title>Sign in</title><h1>Stand-in sign-in page</h1>');
    return;
  }
  const headers = { 'Content-Type': types[file], 'Last-Modified': builtAt };
  if (cacheRules && route.cacheControl) headers['Cache-Control'] = route.cacheControl;
  if (incoming.headers['if-modified-since'] === builtAt) {
    outgoing.writeHead(304, headers);
    outgoing.end();
    return;
  }
  outgoing.writeHead(200, headers);
  outgoing.end(await readFile(`${resources}${file}`));
});

let origin;
test.beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

async function useThenSignOut(page) {
  await page.goto(`${origin}/`);
  await expect(page.locator('#app > *').first()).toBeAttached();
  signedIn = false;
  await page.goto(`${origin}/logout.html`);
  await page.getByRole('link', { name: 'Sign in again' }).click();
}

test('one click on "Sign in again" reaches the sign-in', async ({ page }) => {
  signedIn = true;
  cacheRules = true;
  await useThenSignOut(page);
  await expect(page.getByRole('heading', { name: 'Stand-in sign-in page' })).toBeVisible();
  // The welcome address too: the browser asks before using the copy it holds.
  await page.goto(`${origin}/`);
  await expect(page.getByRole('heading', { name: 'Stand-in sign-in page' })).toBeVisible();
});

test('it also does for a browser that kept a copy from before the cache rule', async ({ page }) => {
  signedIn = true;
  cacheRules = false;
  await page.goto(`${origin}/`);
  await expect(page.locator('#app > *').first()).toBeAttached();
  cacheRules = true;
  await useThenSignOut(page);
  await expect(page.getByRole('heading', { name: 'Stand-in sign-in page' })).toBeVisible();
});
