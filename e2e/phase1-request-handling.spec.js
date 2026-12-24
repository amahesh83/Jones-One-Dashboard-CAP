// Phase 1 request handling: synthetic 200 HTML login/SSO pages, non-auth HTML,
// malformed JSON, 401/403/5xx, session expiry + reload sign-in recovery, and
// session-scoped scope restore/validation. Uses the real synthetic e2e server
// plus route-mocked auth failures; no SAP or business data is involved.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const LOGIN_HTML = '<!DOCTYPE html><html><head><title>Sign in</title><script>'
  + 'document.cookie="fragmentAfterLogin=%2Fdashboard%2F";'
  + 'location="https://authentication.eu10.hana.ondemand.com/oauth/authorize?client_id=synthetic";'
  + '</script></head><body>Sign in with your company account</body></html>';

const PROXY_HTML = '<html><body><h1>Proxy page</h1>'
  + '<p>The gateway returned a web page instead of data.</p></body></html>';

async function openOverview(page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report filters' })).toBeVisible();
}

async function fillScopeDialog(page, { companies = [], from = '', to = '' } = {}) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  for (const code of companies) {
    await dialog.getByRole('checkbox', { name: new RegExp(`\\b${code}\\b`) }).check();
  }
  if (from || to) {
    await dialog.getByLabel('Period').selectOption('Custom');
    await dialog.getByLabel('Posted from').fill(from);
    await dialog.getByLabel('Posted to').fill(to);
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function applyScope(page, options = {}) {
  await fillScopeDialog(page, options);
  await expect.poll(() => page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1')))
    .toContain(`"companies":"${options.companies?.length ? options.companies.join(',') : 'all'}"`);
}

async function reapplyScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

function storedScope(page) {
  return page.evaluate(() => {
    const raw = globalThis.sessionStorage.getItem('jod-scope-v1');
    return raw ? JSON.parse(raw) : null;
  });
}

function filterBar(page) {
  return page.getByRole('region', { name: 'Report filters' });
}

function finance(page) {
  return page.getByRole('region', { name: 'Financials', exact: true });
}

function moneyCard(page, label) {
  return finance(page).locator('.jo-moneycard').filter({ hasText: label });
}

async function noRawErrors(page) {
  const text = await page.locator('#main-content').innerText();
  expect(text).not.toMatch(/Unexpected token|is not valid JSON/i);
  expect(text).not.toContain('<html');
  expect(text).not.toContain('fragmentAfterLogin');
  expect(text).not.toContain('Sign in with your company account');
}

test('HTML login page on reload fails safely, preserves saved scope and hash, and restores after sign-in', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'], from: '2026-01-01', to: '2026-03-31' });
  const expectedScope = await storedScope(page);
  expect(expectedScope).toEqual({
    companies: 'S001', from: '2026-01-01', to: '2026-03-31', currency: 'company',
  });
  // Saved storage must contain only the four harmless scope keys.
  const storedRaw = await page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1'));
  expect(Object.keys(JSON.parse(storedRaw)).sort()).toEqual(['companies', 'currency', 'from', 'to']);
  expect(storedRaw).not.toMatch(/Synthetic|100\.125|name|token/i);

  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows?slice=month%3D2026-01'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const expectedHash = await page.evaluate(() => globalThis.location.hash);

  // Simulate AppRouter/XSUAA expiry: every OData read now gets the HTML login page.
  await page.route('**/odata/v4/**', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    headers: { 'x-correlation-id': 'synthetic-corr-login' },
    body: LOGIN_HTML,
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });

  const banner = page.locator('[data-session-expired="true"]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Your session has expired. Sign in again to reload this data.');
  await expect(banner).toHaveAttribute('data-correlation-id', 'synthetic-corr-login');
  const reloadButton = banner.getByRole('button', { name: 'Reload and sign in' });
  await expect(reloadButton).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' })).toHaveCount(0);
  await noRawErrors(page);
  // Saved scope and route/tab/slice are preserved; the stale scope is withheld.
  expect(await storedScope(page)).toEqual(expectedScope);
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);
  await expect(page.getByRole('button', { name: 'Choose scope' })).toBeVisible();
  await expect(finance(page)).toHaveCount(0);

  // Fresh sign-in: remove the expiry fixture and use the shell's reload action.
  await page.unroute('**/odata/v4/**');
  await reloadButton.click();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);
  expect(await storedScope(page)).toEqual(expectedScope);
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(filterBar(page)).toContainText('1 Jan 2026 to 31 Mar 2026');
  await expect(page.getByRole('region', { name: 'Rows', exact: true })).toBeVisible();
  await noRawErrors(page);
});

test('Reload and sign in forces a fresh navigation with _auth, preserving query, hash and scope after recovery', async ({ page }) => {
  await page.goto('/?view=keep', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
  await applyScope(page, { companies: ['S001'], from: '2026-01-01', to: '2026-03-31' });
  const expectedScope = await storedScope(page);
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced/rows?slice=month%3D2026-01'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  const expectedHash = await page.evaluate(() => globalThis.location.hash);

  await page.route('**/odata/v4/**', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: LOGIN_HTML,
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  const banner = page.locator('[data-session-expired="true"]');
  await expect(banner).toBeVisible();
  const reloadButton = banner.getByRole('button', { name: 'Reload and sign in' });
  await expect(reloadButton).toBeVisible();

  await page.unroute('**/odata/v4/**');
  const freshRequest = page.waitForRequest((request) => request.isNavigationRequest()
    && request.url().includes('_auth='));
  await reloadButton.click();
  const navigation = await freshRequest;
  const navigatedTo = new URL(navigation.url());
  expect(navigatedTo.searchParams.get('view')).toBe('keep');
  expect(navigatedTo.searchParams.get('_auth')).toMatch(/^\d+$/);

  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const current = new URL(page.url());
  expect(current.searchParams.get('view')).toBe('keep');
  expect(current.searchParams.get('_auth')).toMatch(/^\d+$/);
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);
  expect(await storedScope(page)).toEqual(expectedScope);
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(filterBar(page)).toContainText('1 Jan 2026 to 31 Mar 2026');
  await expect(page.getByRole('region', { name: 'Rows', exact: true })).toBeVisible();
  await noRawErrors(page);
});

test('direct fetch non-auth HTML and malformed JSON are concise, retryable and keep unaffected panels', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'] });
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);
  const summaryBefore = await moneyCard(page, 'Invoiced').locator('b').innerText();

  // Supplier spend is a direct fetch() caller; a proxy HTML page must not show a raw SyntaxError.
  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: PROXY_HTML,
  }));
  await reapplyScope(page);
  const supplierNotice = page.locator('[data-home-error="invoiced-supplier"]');
  await expect(supplierNotice).toBeVisible();
  await expect(supplierNotice).toContainText('The service returned a web page instead of data. Try again.');
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toHaveCount(0);
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(summaryBefore);
  await expect(moneyCard(page, 'Invoiced')).not.toContainText('Could not be loaded');
  await noRawErrors(page);
  expect(await storedScope(page)).toEqual({
    companies: 'S001', from: '', to: '', currency: 'company',
  });

  // Retrying the failed source keeps the scope and recovers when the service is back.
  await page.unroute('**/odata/v4/invoiced/supplierSpend**');
  await supplierNotice.getByRole('button', { name: /Retry/i }).click();
  await expect(supplierNotice).toHaveCount(0);
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(summaryBefore);
  expect(await storedScope(page)).toEqual({
    companies: 'S001', from: '', to: '', currency: 'company',
  });

  // Malformed JSON on another direct fetch source is invalid-json, not raw "Unexpected token".
  await page.route('**/odata/v4/paid/summary**', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: '{"value": [',
    headers: { 'x-correlation-id': 'corr-bad-json' },
  }));
  await reapplyScope(page);
  const paidNotice = page.locator('[data-home-error="paid"]');
  await expect(paidNotice).toBeVisible();
  await expect(paidNotice).toContainText('The service returned invalid data. Try again.');
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(summaryBefore);
  await noRawErrors(page);
  await page.unroute('**/odata/v4/paid/summary**');
});

test('a direct fetch receiving the HTML login page prompts sign-in from the shell and keeps saved scope', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'] });
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);
  const summaryBefore = await moneyCard(page, 'Invoiced').locator('b').innerText();

  await page.route('**/odata/v4/invoiced/supplierSpend**', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: LOGIN_HTML,
  }));
  await reapplyScope(page);
  await expect(page.locator('[data-session-expired="true"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toBeVisible();
  const supplierNotice = page.locator('[data-home-error="invoiced-supplier"]');
  await expect(supplierNotice).toBeVisible();
  await expect(supplierNotice).toContainText('Your session has expired. Sign in again to reload this data.');
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(summaryBefore);
  await noRawErrors(page);
  expect(await storedScope(page)).toEqual({
    companies: 'S001', from: '', to: '', currency: 'company',
  });
  await page.unroute('**/odata/v4/invoiced/supplierSpend**');
});

test('403 denied is distinct from sign-in; 401 on myAccess prompts sign-in and restores the saved scope after reload', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'] });
  const saved = await storedScope(page);

  // 403: access denied message, no session-expired prompt, no server detail leak.
  await page.route('**/odata/v4/invoiced/summary**', (route) => route.fulfill({
    status: 403,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'Forbidden', message: 'Restricted company Secret Client Ltd detail-secret-id' } }),
  }));
  await reapplyScope(page);
  const deniedNotice = page.locator('[data-home-error="invoiced"]');
  await expect(deniedNotice).toBeVisible();
  await expect(deniedNotice).toContainText('Access denied');
  await expect(deniedNotice).toContainText('You do not have permission to view this data.');
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload and sign in' })).toHaveCount(0);
  await expect(page.locator('#main-content')).not.toContainText('Secret Client Ltd');
  await expect(page.locator('#main-content')).not.toContainText('detail-secret-id');
  await expect(deniedNotice.getByRole('button', { name: /Retry/i })).toBeVisible();
  await page.unroute('**/odata/v4/invoiced/summary**');

  // 401 on myAccess: same sign-in prompt as the HTML login page; admin gate stays closed.
  await page.route('**/odata/v4/companies/myAccess()', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'Unauthorized', message: 'Restricted Secret detail' } }),
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-session-expired="true"]')).toBeVisible();
  await expect(page.locator('[data-session-expired="true"]')).toContainText('Your session has expired. Sign in again to reload this data.');
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' })).toHaveCount(0);
  expect(await storedScope(page)).toEqual(saved);
  // Scope is withheld until validation succeeds; no stale financial values are shown.
  await expect(page.getByRole('heading', { name: 'Choose a scope to continue' })).toBeVisible();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('Not selected');
  await expect(finance(page)).toHaveCount(0);
  await noRawErrors(page);

  await page.unroute('**/odata/v4/companies/myAccess()');
  await page.getByRole('button', { name: 'Reload and sign in' }).click();
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);
  expect(await storedScope(page)).toEqual(saved);
  await noRawErrors(page);
});

test('401 on myCompanies prompts sign-in and restores the saved scope after reload', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'] });
  const saved = await storedScope(page);
  await page.route('**/odata/v4/companies/myCompanies()', (route) => route.fulfill({
    status: 401,
    contentType: 'application/json',
    body: JSON.stringify({ error: { code: 'Unauthorized', message: 'Restricted Secret detail' } }),
  }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  const banner = page.locator('[data-session-expired="true"]');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Reload and sign in' })).toBeVisible();
  expect(await storedScope(page)).toEqual(saved);
  await expect(page.locator('#main-content')).not.toContainText('Restricted Secret');
  // No scope is applied and no stale financial data is shown while validation is blocked.
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('Not selected');
  await expect(finance(page)).toHaveCount(0);
  await noRawErrors(page);

  await page.unroute('**/odata/v4/companies/myCompanies()');
  await banner.getByRole('button', { name: 'Reload and sign in' }).click();
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);
  expect(await storedScope(page)).toEqual(saved);
});

test('revoked saved company is withheld on restore, never becomes All, and change-scope recovers', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001', 'S002'], from: '2026-01-01', to: '2026-03-31' });
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);

  // Fresh validation now only authorises S001 (S002 was revoked).
  await page.route('**/odata/v4/companies/myCompanies()', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.value = body.value.filter((company) => company.code !== 'S002');
    await route.fulfill({ response, json: body });
  });
  const allQueries = [];
  page.on('request', (request) => {
    if (!request.url().includes('/odata/')) return;
    const decoded = decodeURIComponent(request.url());
    if (/(?:^|[?(&])companies=all\b/.test(decoded)) allQueries.push(decoded);
  });
  await page.reload({ waitUntil: 'domcontentloaded' });

  const notice = page.locator('[data-scope-restore-error="true"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('no longer have access');
  const changeScope = notice.getByRole('button', { name: 'Change scope' });
  await expect(changeScope).toBeVisible();
  expect(await storedScope(page)).toBeNull();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('Not selected');
  await expect(filterBar(page)).not.toContainText('All companies I can access');
  await expect(finance(page)).toHaveCount(0);
  expect(allQueries).toEqual([]);
  await noRawErrors(page);

  await page.unroute('**/odata/v4/companies/myCompanies()');
  await changeScope.click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: /\bS001\b/ }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  expect(await storedScope(page)).toEqual({
    companies: 'S001', from: '', to: '', currency: 'company',
  });
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(moneyCard(page, 'Invoiced').locator('b')).toHaveText(/\d/);
});

test('scope survives Back and Forward navigation and is restored on reload from session storage', async ({ page }) => {
  await openOverview(page);
  await applyScope(page, { companies: ['S001'], from: '2026-01-01', to: '2026-03-31' });
  const saved = await storedScope(page);
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Compare companies' }).click();
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Business overview', exact: true, level: 1 })).toBeVisible();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Compare companies', exact: true, level: 1 })).toBeVisible();
  await expect(filterBar(page).locator('.filter-segment-value').first()).toContainText('S001');
  await expect(filterBar(page)).toContainText('1 Jan 2026 to 31 Mar 2026');
  expect(await storedScope(page)).toEqual(saved);
});
