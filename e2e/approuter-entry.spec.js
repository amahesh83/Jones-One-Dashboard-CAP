import { expect, test } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { createServer, request } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const resources = fileURLToPath(new URL('../approuter/resources/', import.meta.url));
const appPort = Number(process.env.JOD_E2E_PORT || 4321);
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
      port: appPort,
      path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, host: `localhost:${appPort}` },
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

async function mockMyAccess(page, roles = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin']) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

let origin;
test.beforeAll(async () => {
  await new Promise((resolve) => approuter.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${approuter.address().port}`;
});

test.afterAll(async () => new Promise((resolve, reject) => {
  approuter.close((error) => error ? reject(error) : resolve());
}));

// Home uses the inline Report filters bar; the top-bar scope summary is hidden there.
async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('protected App Router entry loads every tree report from approuter resources', async ({ page }) => {
  const unauthenticatedPage = await globalThis.fetch(`${origin}/`);
  const unauthenticatedOdata = await globalThis.fetch(`${origin}/odata/v4/companies/myCompanies()`);
  expect(unauthenticatedPage.status).toBe(401);
  expect(unauthenticatedOdata.status).toBe(401);

  await page.setExtraHTTPHeaders({ authorization: demoAuthorization });
  await mockMyAccess(page);
  await page.goto(origin);
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
  expect(page.url()).toBe(`${origin}/`);

  const scopeDialog = await openScope(page);
  const companies = scopeDialog.getByRole('checkbox', { name: /S001/ });
  await expect(companies).toBeVisible();
  await companies.check();
  await scopeDialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(scopeDialog).toHaveCount(0);

  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
  for (const area of ['Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance']) {
    await page.getByRole('button', { name: `Expand ${area} reports` }).click();
  }
  const reports = reportsNav.locator('.report-link');
  for (const report of await reports.all()) {
    const title = (await report.innerText()).trim();
    await report.click();
    // Level 1 is the page heading: Invoiced also renders an h2 section heading.
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
  }

  await page.getByRole('button', { name: 'Help and definitions' }).click();
  await expect(page.getByRole('heading', { name: 'Information', exact: true })).toBeVisible();

  // Non-tree pages are not in the rail by design: reference pages and the
  // first admin page are reached by hash here (their remaining admin pages
  // are covered by their own specs), so "every page" is no longer claimed
  // for the tree loop alone.
  for (const [hash, title] of [
    ['#/admin', 'Data Feeds'],
  ]) {
    await page.evaluate((nextHash) => { globalThis.location.hash = nextHash; }, hash);
    // Level-1 heading: the shell page heading for reports, the page's own h1
    // for Data Feeds inside the Admin hub.
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
  }

  // UI-6 retired the Business areas page: its old route is not found, and the
  // Reports library (grouped by area) is served from the packaged entry.
  await page.evaluate(() => { globalThis.location.hash = '#/report/areas'; });
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Reports library' })
    .locator('.library-area-card')).toHaveCount(5);

  const entry = await readFile(`${resources}index.html`, 'utf8');
  expect(entry).toContain('href="styles.css"');
  expect(entry).toContain('src="dist/main.js"');
});

test('Upcoming navigation through the packaged entry keeps working reports and history distinct', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setExtraHTTPHeaders({ authorization: demoAuthorization });
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }),
  }));
  await mockMyAccess(page);
  await page.goto(origin);
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const suppliers = page.getByRole('article', { name: 'Suppliers' });
  await suppliers.locator('details > summary').click();
  const vendors = suppliers.getByRole('button', { name: /Vendors 360.*Upcoming/ });
  await expect(vendors).toBeVisible();
  await vendors.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Vendors 360', exact: true })).toBeVisible();
  await expect(page.getByText('Upcoming', { exact: true })).toBeVisible();
  await expect(page.getByText(/PO counts alone do not provide it/)).toBeVisible();
  await page.getByRole('button', { name: 'Back to All reports' }).click();
  await expect(page.getByRole('region', { name: 'Reports library' })).toBeVisible();
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('textbox', { name: 'Search pages and actions' }).fill('Vendors 360');
  await page.getByRole('dialog').getByRole('button', { name: /Vendors 360.*Upcoming/ }).click();
  await expect(page.getByRole('heading', { name: 'Vendors 360', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Administration' }).click();
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Snapshots', exact: true }).click();
  const snapshots = page.getByRole('region', { name: 'Snapshots history' });
  await expect(snapshots.getByText(/Rollback:/)).toBeVisible();
  await expect(snapshots.getByText(/Move a measure back one version/)).toBeVisible();
  await expect(snapshots.getByRole('status')).toContainText('Not loaded yet');
  await expect(snapshots.getByRole('status')).toContainText('no published-version rows');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
});
