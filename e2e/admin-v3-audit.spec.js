import { expect, test } from '@playwright/test';

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];
const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const FEEDS = [
  { table: 'EKKO', sap_name: 'EKKO', status: 'loaded', loads: 3, last_load_id: 'load-100', last_source: 'sap',
    last_loaded_at: '2026-12-10T11:15:00Z', rows_in_last_load: 1250, last_good_at: '2026-12-09T09:30:00Z' },
  { table: 'MSEG', sap_name: 'MSEG', status: 'not loaded', loads: 0, last_load_id: null, last_source: null,
    last_loaded_at: null, rows_in_last_load: null, last_good_at: null },
];

function olderRun(index) {
  const day = String(14 - index).padStart(2, '0');
  return {
    run_id: `run-${8 - index}`, started_at: `2026-12-${day}T09:00:00Z`, finished_at: `2026-12-${day}T09:20:00Z`,
    requested_by: 'admin', year: '2025', status: index === 0 ? 'published' : 'partial', load_id: `load-${8 - index}`,
    problem: index === 0 ? '' : index === 7 ? 'oldest run note' : `note ${index}`, measures: [],
  };
}

async function mockAdminShell(page, { roles = ADMIN_ROLES, feeds = [], diagnostics = { run_id: null, measures: [] }, runs = 200 } = {}) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill(json({ roles })));
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, (route) => route.fulfill(json({ value: feeds })));
  await page.route(/\/odata\/v4\/run\/runs\(\)/, (route) => (runs === 403
    ? route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Run status is for admins' } }) })
    : route.fulfill(json({ value: runs === 200 ? [] : runs }))));
  await page.route(/\/odata\/v4\/diagnostics\/diagnosticsSummary\(\)/, (route) => route.fulfill(json(diagnostics)));
}

async function openAdmin(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  // Bare #/admin is the Admin home landing; open Data Feeds from its card.
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await expect(page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 })).toBeVisible();
}

test('admin hub horizontal navigation aligns with the page content', async ({ page }) => {
  await mockAdminShell(page);
  await openAdmin(page);
  const nav = page.getByRole('navigation', { name: 'Admin sections' });
  const heading = page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 });
  await expect(heading).toBeVisible();
  const padding = await nav.evaluate((element) => {
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft];
  });
  expect(padding).toEqual(['0px', '0px', '0px', '0px']);
  const tabBox = await nav.locator('.admin-hub-tabs').boundingBox();
  const headingBox = await heading.boundingBox();
  expect(Math.abs(tabBox.x - headingBox.x)).toBeLessThanOrEqual(1);
});

test('run confirmation takes focus, Escape returns it, and every returned earlier run is listed', async ({ page }) => {
  const runs = Array.from({ length: 8 }, (_, index) => olderRun(index));
  await mockAdminShell(page, { runs });
  await openAdmin(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeEnabled();

  await panel.getByRole('button', { name: 'Start run now' }).click();
  const confirm = panel.getByRole('group', { name: 'Confirm starting a run' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Yes, start the run' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeFocused();

  const earlier = panel.locator('details');
  await expect(earlier.locator('summary')).toHaveText('Earlier runs (7)');
  await earlier.locator('summary').click();
  await expect(earlier.getByRole('row', { name: /oldest run note/ })).toBeVisible();
});

test('a technical user gets an honest run-unavailable note instead of a blank Data Feeds panel', async ({ page }) => {
  await mockAdminShell(page, { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'], feeds: FEEDS, runs: 403 });
  await openAdmin(page);
  const note = page.getByRole('region', { name: 'Run and publish unavailable' });
  await expect(note).toBeVisible();
  await expect(note).toContainText('available to dashboard admins only');
  await expect(page.getByRole('region', { name: 'Run now and progress' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start run now' })).toHaveCount(0);
  await expect(page.getByText(/Run status could not be read/)).toHaveCount(0);

  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  const catalogue = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(catalogue).toBeVisible();
  await expect(catalogue.getByRole('row', { name: /EKKO/ })).toBeVisible();
});

test('feed details return focus on Close and Escape, and Review exceptions focuses its tab', async ({ page }) => {
  await mockAdminShell(page, { feeds: FEEDS, runs: [] });
  await openAdmin(page);
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  const ekkoButton = panel.getByRole('button', { name: 'View details for EKKO' });
  await ekkoButton.click();
  const ekkoDetail = panel.getByRole('region', { name: 'Feed details for EKKO' });
  await expect(ekkoDetail).toBeVisible();
  await panel.getByRole('button', { name: 'Close details' }).click();
  await expect(ekkoDetail).toHaveCount(0);
  await expect(ekkoButton).toBeFocused();

  await ekkoButton.click();
  await expect(ekkoDetail).toBeVisible();
  await panel.getByRole('button', { name: 'Close details' }).focus();
  await page.keyboard.press('Escape');
  await expect(ekkoDetail).toHaveCount(0);
  await expect(ekkoButton).toBeFocused();

  await panel.getByRole('button', { name: 'View details for MSEG' }).click();
  const msegDetail = panel.getByRole('region', { name: 'Feed details for MSEG' });
  await msegDetail.getByRole('button', { name: 'Review exceptions' }).click();
  const exceptionsTab = page.getByRole('tab', { name: 'Exceptions' });
  await expect(exceptionsTab).toHaveAttribute('aria-selected', 'true');
  await expect(exceptionsTab).toBeFocused();
  await expect(msegDetail).toHaveCount(0);
});

test('users access keeps the server refusal reason for named-admin and own-grant 403 actions', async ({ page }) => {
  const users = [{ user_id: 'lee@example.test', role: 'viewer', enabled: true }];
  const grants = [{ user_id: 'lee@example.test', company_code: 'S001' }, { user_id: 'lee@example.test', company_code: 'S002' }];
  const choices = [{ code: 'S001' }, { code: 'S002' }];
  const actions = [];
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill(json({ roles: ADMIN_ROLES })));
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill(json({ value: choices })));
  await page.route(/\/odata\/v4\/access-admin\/Users(?:\?|$)/, (route) => route.fulfill(json({ value: users })));
  await page.route(/\/odata\/v4\/access-admin\/Companies(?:\?|$)/, (route) => route.fulfill(json({ value: grants })));
  await page.route(/\/odata\/v4\/access-admin\/$/, (route) => route.fulfill({
    status: 200, headers: { 'x-csrf-token': 'SYNTHETIC-AUDIT-TOKEN' }, contentType: 'application/json', body: '{}',
  }));
  await page.route(/\/odata\/v4\/access-admin\/setUser$/, (route) => {
    actions.push(route.request().postDataJSON());
    return route.fulfill({
      status: 403, contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'Only a named admin can be given the admin role: the owner sets that list' } }),
    });
  });
  await page.route(/\/odata\/v4\/access-admin\/setCompanies$/, (route) => {
    actions.push(route.request().postDataJSON());
    return route.fulfill({
      status: 403, contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'An admin can grant only companies they have themselves' } }),
    });
  });

  await openAdmin(page);
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Users & Access', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Users & Access admin page' });
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  await expect(lee).toBeVisible();

  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('admin');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  const alert = lee.getByRole('alert');
  await expect(alert).toContainText('Only a named admin can be given the admin role: the owner sets that list');
  await expect(alert).not.toContainText('declined access to this admin page');
  await expect(lee.getByRole('combobox', { name: 'Role for lee@example.test' })).toHaveValue('admin');
  await expect(lee.getByRole('region', { name: 'Effective access summary for lee@example.test' })).toContainText('viewer role');

  await lee.getByRole('checkbox', { name: 'Grant S002 to lee@example.test', exact: true }).uncheck();
  await lee.getByRole('button', { name: 'Save company access — lee@example.test', exact: true }).click();
  await expect(alert).toContainText('An admin can grant only companies they have themselves');
  await expect(alert).not.toContainText('declined access to this admin page');
  await expect(lee.getByRole('checkbox', { name: 'Grant S002 to lee@example.test', exact: true })).not.toBeChecked();
  expect(actions).toEqual([
    { user_id: 'lee@example.test', role: 'admin' },
    { user_id: 'lee@example.test', companies: ['S001'] },
  ]);
});
