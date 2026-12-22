import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// Synthetic fixtures only, mirroring the neighbours' route mocks: the shell
// picker and the Company codes section read the same myCompanies() shape
// ({ value: [{ code, name }] }, name null when the role may not see names),
// and myAccess() returns { roles: [...] } with full DASH_* names.
//
// Since UI-5 merged, the shell owns the one myAccess() call (its admin gate,
// made at startup after myCompanies()); the Settings Access section renders
// that shared result and must not fetch again. mockAccess therefore counts
// requests across startup plus the Access visit, and failFirst now fails the
// shell gate's call — the first request — which is where the request-count
// and retry assertions below anchor.

const COMPANY_FIXTURE = [
  { code: 'S001', name: 'Synthetic One' },
  { code: 'S002', name: null },
];

async function mockCompanies(page, companies = COMPANY_FIXTURE) {
  const requests = [];
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)$/, async (route) => {
    requests.push(route.request().url());
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ value: companies }),
    });
  });
  return requests;
}

// failFirstStatus is the status of the first (shell-gate) response when
// failFirst is set; status, when given, fails every response with it.
async function mockAccess(page, { roles = ['DASH_Viewer', 'DASH_Analyst'], failFirst = false, failFirstStatus = 500, status = null } = {}) {
  const requests = [];
  let attempts = 0;
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)$/, async (route) => {
    requests.push(route.request().url());
    attempts += 1;
    const failStatus = status ?? (failFirst && attempts === 1 ? failFirstStatus : null);
    if (failStatus !== null) {
      await route.fulfill({
        status: failStatus, contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Synthetic access refused' } }),
      });
      return;
    }
    await route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
    });
  });
  return requests;
}

async function openSettings(page, section) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/settings/${section}`);
  await expect(page).toHaveURL(new RegExp(`#/settings/${section}$`));
  const panel = page.getByRole('region', { name: 'Settings' });
  await expect(panel.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  return panel;
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('Access shows the returned DASH roles read-only with the signed-in and server-scope notes', async ({ page }) => {
  const requests = await mockAccess(page);
  await mockCompanies(page);
  const panel = await openSettings(page, 'access');

  await expect(panel.getByRole('link', { name: 'Access' })).toHaveAttribute('aria-current', 'page');
  await expect(panel.getByRole('link', { name: 'Access' })).toHaveAttribute('href', '#/settings/access');
  await expect(panel.getByRole('heading', { name: 'Access', exact: true })).toBeVisible();
  await expect(panel.getByText('Signed in — roles from your access.')).toBeVisible();
  await expect(panel.getByText(/Scope is enforced on cards, rows and exports on the server/)).toBeVisible();

  const roles = panel.getByRole('list', { name: 'Your dashboard roles' });
  await expect(roles.getByRole('listitem')).toHaveCount(2);
  await expect(roles.getByText('DASH_Viewer', { exact: true })).toBeVisible();
  await expect(roles.getByText('DASH_Analyst', { exact: true })).toBeVisible();

  // Read-only: the Access card has no editor controls of its own.
  const card = panel.getByRole('region', { name: 'Access' });
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(card.getByRole('combobox')).toHaveCount(0);
  await expect(card.getByRole('checkbox')).toHaveCount(0);

  // Exactly one myAccess() request in total: the shell gate's at startup.
  // Visiting Access above added none — the section renders the shared result.
  expect(requests).toHaveLength(1);
  expect(new URL(requests[0]).pathname).toBe('/odata/v4/companies/myAccess()');
  expect(new URL(requests[0]).search).toBe('');
});

// The first myAccess() is now the shell gate's, so the failure that produces
// the Access alert + Retry is a non-403 one (500): a 403 settles denied with
// no error (see the next test). Retry goes back through the shell fetch.
test('Access failure is an honest error with a retry that refetches', async ({ page }) => {
  const requests = await mockAccess(page, { failFirst: true, failFirstStatus: 500 });
  await mockCompanies(page);
  const panel = await openSettings(page, 'access');

  const alert = panel.getByRole('alert');
  await expect(alert).toContainText('Your access could not be loaded');
  // A 500 is classified by the shared request guard as a service error with
  // generic sanitized wording; it never echoes the mocked response body.
  await expect(alert).toContainText('The service is temporarily unavailable. Try again.');
  await expect(alert).not.toContainText('Synthetic access refused');
  await expect(panel.getByRole('list', { name: 'Your dashboard roles' })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Your dashboard roles' })).toBeVisible();
  await expect(panel.getByText('DASH_Viewer', { exact: true })).toBeVisible();
  await expect(panel.getByText('Signed in — roles from your access.')).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  // Two requests in total: the failed gate call, then the successful retry.
  expect(requests).toHaveLength(2);
});

// A 403 from the gate settles denied (UI-5 semantics): no roles, no error
// state to retry from, and no second request — just the honest no-roles
// text. This replaces the old failFirst-403 retry expectation, which assumed
// the first myAccess() was the Access section's own call.
test('Access 403 settles denied with honest no-roles text, no alert and no retry loop', async ({ page }) => {
  const requests = await mockAccess(page, { status: 403 });
  await mockCompanies(page);
  const panel = await openSettings(page, 'access');

  await expect(panel.getByText('No dashboard roles were returned for your sign-in.')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Your dashboard roles' })).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
  await expect(panel.getByText('Signed in — roles from your access.')).toHaveCount(0);
  expect(requests).toHaveLength(1);
});

test('Company codes list code and name as returned, and a row opens scope without applying it', async ({ page }) => {
  await mockAccess(page);
  await mockCompanies(page);
  const panel = await openSettings(page, 'companies');

  await expect(panel.getByRole('link', { name: 'Company codes' })).toHaveAttribute('aria-current', 'page');
  await expect(panel.getByRole('heading', { name: 'Company codes', exact: true })).toBeVisible();
  await expect(panel.getByText(/opens the scope controls; it does not apply a scope by itself/)).toBeVisible();

  const first = panel.getByRole('button', { name: 'S001 · Synthetic One Open scope, use in report scope', exact: true });
  await expect(first).toBeVisible();
  await expect(first).toContainText('S001');
  await expect(first).toContainText('Synthetic One');

  // Name absent (null from the service): code only, never the word null.
  const second = panel.getByRole('button', { name: 'S002 Open scope, use in report scope', exact: true });
  await expect(second).toBeVisible();
  await expect(second).toContainText('S002');
  await expect(second).not.toContainText('null');

  // The top-bar scope popover starts closed (UI-4), so proving the heading
  // is absent first shows the row click below is what opens it.
  await expect(page.getByRole('heading', { name: 'Choose your scope' })).toHaveCount(0);
  await first.click();

  await expect(page.getByRole('heading', { name: 'Choose your scope' })).toBeVisible();
  // Settings owns the only page-wide h1 while the shell scope panel is open.
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  // Opening is not applying: nothing is chosen and Show stays disabled.
  await expect(page.getByRole('checkbox', { name: /^S001(?:\s|$)/ })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^S002(?:\s|$)/ })).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Show' })).toBeDisabled();
});

test('Notifications is a single Coming later card with no controls', async ({ page }) => {
  await mockAccess(page);
  await mockCompanies(page);
  const panel = await openSettings(page, 'notifications');

  await expect(panel.getByRole('link', { name: 'Notifications' })).toHaveAttribute('aria-current', 'page');
  await expect(panel.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();

  const card = panel.getByRole('region', { name: 'Notifications' });
  await expect(card.getByText('Coming later', { exact: true })).toBeVisible();
  await expect(card.getByText(/no notification controls to change/)).toBeVisible();
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(card.getByRole('combobox')).toHaveCount(0);
  await expect(card.getByRole('checkbox')).toHaveCount(0);
  await expect(card.getByRole('switch')).toHaveCount(0);
});

test('settings sections pass axe at a narrow width in both themes', async ({ page }) => {
  await mockAccess(page);
  await mockCompanies(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await openSettings(page, 'appearance');
  await page.addScriptTag({ content: axe.source });

  const sections = [
    ['Appearance', 'Appearance'],
    ['Access', 'Access'],
    ['Company codes', 'Company codes'],
    ['Notifications', 'Notifications'],
  ];
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    for (const [linkName, headingName] of sections) {
      await panel.getByRole('link', { name: linkName }).click();
      await expect(panel.getByRole('heading', { name: headingName, exact: true })).toBeVisible();
      await expect(panel.getByRole('link', { name: linkName })).toHaveAttribute('aria-current', 'page');
      expect(await violations(panel)).toEqual([]);
    }
  }
});
