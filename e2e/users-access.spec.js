import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const initialUsers = [
  { user_id: 'lee@example.test', role: 'viewer', enabled: true },
  { user_id: 'pat@example.test', role: 'analyst', enabled: false },
];
const choices = [
  { code: 'S001', name: 'PRIVATE-COMPANY-NAME-ONE' },
  { code: 'S002', name: 'PRIVATE-COMPANY-NAME-TWO' },
];

async function installMocks(page, {
  users = initialUsers,
  grants = [{ user_id: 'lee@example.test', company_code: 'S001' }, { user_id: 'lee@example.test', company_code: 'S777' }],
  companyChoices = choices,
  shellChoices = companyChoices,
  failUserReads = [],
  failActions = {},
  missingToken = false,
  onUsers,
  onCompanies,
} = {}) {
  const db = { users: users.map((row) => ({ ...row })), grants: grants.map((row) => ({ ...row })) };
  const calls = { userReads: 0, companyReads: 0, choicesReads: 0, token: [], actions: [] };
  const manageable = new Set(companyChoices.map((row) => row.code));
  await page.route(/\/odata\/v4\/access-admin\/Users(?:\?|$)/, async (route) => {
    calls.userReads += 1;
    if (failUserReads.includes(calls.userReads)) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic user list unavailable' } }) });
      return;
    }
    if (onUsers) await onUsers(route, db.users, calls.userReads);
    else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: db.users }) });
  });
  await page.route(/\/odata\/v4\/access-admin\/Companies(?:\?|$)/, async (route) => {
    calls.companyReads += 1;
    const visible = db.grants.filter((row) => manageable.has(row.company_code));
    if (onCompanies) await onCompanies(route, visible, calls.companyReads);
    else await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible }) });
  });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    calls.choicesReads += 1;
    const result = calls.choicesReads === 1 ? shellChoices : companyChoices;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: result }) });
  });
  await page.route(/\/odata\/v4\/access-admin\/$/, async (route) => {
    calls.token.push({ method: route.request().method(), token: route.request().headers()['x-csrf-token'] });
    await route.fulfill({ status: 200, headers: missingToken ? {} : { 'x-csrf-token': 'SYNTHETIC-ACCESS-TOKEN' }, body: '{}' });
  });
  await page.route(/\/odata\/v4\/access-admin\/(setUser|setCompanies)$/, async (route) => {
    const action = route.request().url().split('/').pop();
    const body = route.request().postDataJSON();
    calls.actions.push({ action, body, token: route.request().headers()['x-csrf-token'] });
    if (failActions[action] && (!failActions[action].user_id || failActions[action].user_id === body.user_id)) {
      await route.fulfill({ status: failActions[action].status, contentType: 'application/json', body: JSON.stringify({ error: { message: failActions[action].message } }) });
      return;
    }
    if (action === 'setUser') {
      const existing = db.users.find((row) => row.user_id.toLowerCase() === body.user_id.toLowerCase());
      if (existing) Object.assign(existing, body);
      else db.users.push({ user_id: body.user_id, role: body.role, enabled: body.enabled ?? true });
    } else {
      db.grants = db.grants.filter((row) => row.user_id !== body.user_id || !manageable.has(row.company_code));
      body.companies.forEach((company_code) => db.grants.push({ user_id: body.user_id, company_code }));
    }
    await route.fulfill({ status: 204, body: '' });
  });
  return { db, calls };
}

async function mockMyAccess(page, roles = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin']) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

// Admin hub routes are global: no company scope is chosen (or needed) to open
// them, so entry is the Admin nav item, then the hub section.
async function openUsers(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /People & access/ }).click();
  const panel = page.getByRole('region', { name: 'Users & Access admin page' });
  await expect(panel).toBeVisible();
  return panel;
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('lists/searches users and separately saves role, companies, and existing sign-in access', async ({ page }) => {
  const { db, calls } = await installMocks(page);
  const panel = await openUsers(page);
  await expect(page.getByRole('heading', { name: 'Users & Access', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const pat = panel.getByRole('article', { name: 'Access settings for pat@example.test' });
  await expect(lee).toBeVisible();
  await expect(pat).toBeVisible();
  await expect(lee.locator('.users-access-grants').getByText('S001', { exact: true })).toBeVisible();
  await expect(pat.getByText('No company grants are visible to this admin.')).toBeVisible();
  await expect(panel.getByText('PRIVATE-COMPANY-NAME-ONE')).toHaveCount(0);

  const leeSummary = lee.getByRole('region', { name: 'Effective access summary for lee@example.test' });
  const patSummary = pat.getByRole('region', { name: 'Effective access summary for pat@example.test' });
  await expect(leeSummary).toContainText('viewer role · sign-in enabled · 1 visible company grant');
  await expect(patSummary).toContainText('analyst role · sign-in disabled · no dashboard access until enabled · 0 visible company grants');
  const summaryBox = await leeSummary.boundingBox();
  const grantListBox = await lee.locator('.users-access-companies').boundingBox();
  expect(summaryBox.y).toBeLessThan(grantListBox.y);

  const search = panel.getByRole('searchbox', { name: 'Search loaded users by sign-in ID' });
  await search.fill('missing@example.test');
  await expect(panel.getByText('No loaded user IDs match “missing@example.test”.')).toBeVisible();
  await search.fill('');

  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('analyst');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await expect(lee.getByText('Role and sign-in status for lee@example.test succeeded; the access directory was refreshed.')).toBeVisible();
  await expect(lee.getByRole('combobox', { name: 'Role for lee@example.test' })).toHaveValue('analyst');
  await expect(lee.getByRole('region', { name: 'Effective access summary for lee@example.test' })).toContainText('analyst role · sign-in enabled · 1 visible company grant');

  await lee.getByRole('checkbox', { name: 'Grant S001 to lee@example.test', exact: true }).uncheck();
  await lee.getByRole('checkbox', { name: 'Grant S002 to lee@example.test', exact: true }).check();
  await lee.getByRole('button', { name: 'Save company access — lee@example.test', exact: true }).click();
  await expect(lee.getByText('Company access for lee@example.test succeeded; the access directory was refreshed.')).toBeVisible();
  await expect(lee.locator('.users-access-grants').getByText('S002', { exact: true })).toBeVisible();
  expect(db.grants).toContainEqual({ user_id: 'lee@example.test', company_code: 'S777' });

  const add = panel.getByRole('form', { name: 'Add existing sign-in access' });
  await add.getByRole('textbox', { name: 'Existing sign-in ID' }).fill('new@example.test');
  await expect(add.getByRole('combobox', { name: 'Initial dashboard role' })).toHaveValue('viewer');
  await expect(add.getByRole('checkbox', { name: 'Enable this sign-in' })).toBeChecked();
  await add.getByRole('button', { name: 'Add existing sign-in', exact: true }).click();
  await expect(panel.getByRole('article', { name: 'Access settings for new@example.test' })).toBeVisible();
  // The directory refresh after the add is async, and its token fetch is
  // logged by the route handler: poll until all three actions' token
  // fetches have settled into the log before asserting on it.
  await expect.poll(() => calls.token.length).toBeGreaterThanOrEqual(3);
  expect(calls.token.every(({ method, token }) => method === 'GET' && token === 'Fetch')).toBe(true);
  expect(calls.actions).toEqual([
    { action: 'setUser', body: { user_id: 'lee@example.test', role: 'analyst' }, token: 'SYNTHETIC-ACCESS-TOKEN' },
    { action: 'setCompanies', body: { user_id: 'lee@example.test', companies: ['S002'] }, token: 'SYNTHETIC-ACCESS-TOKEN' },
    { action: 'setUser', body: { user_id: 'new@example.test', role: 'viewer', enabled: true }, token: 'SYNTHETIC-ACCESS-TOKEN' },
  ]);
  expect(calls.userReads).toBeGreaterThanOrEqual(4);
  expect(calls.companyReads).toBeGreaterThanOrEqual(4);
});

test('company replacement waits for every bounded grant page and user search pages remain explicit', async ({ page }) => {
  const companyNext = '/odata/v4/access-admin/Companies?$orderby=user_id%2Ccompany_code&$skiptoken=companies-next&$top=200';
  const userNext = '/odata/v4/access-admin/Users?$orderby=user_id&$skiptoken=users-next&$top=200';
  const requests = [];
  await page.route(/\/odata\/v4\/access-admin\/Users(?:\?|$)/, async (route) => {
    requests.push(route.request().url());
    const next = new URL(route.request().url()).searchParams.has('$skiptoken');
    const body = next ? { value: [{ user_id: 'next@example.test', role: 'viewer', enabled: true }] }
      : { value: [{ user_id: 'lee@example.test', role: 'viewer', enabled: true }], '@odata.nextLink': userNext };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route(/\/odata\/v4\/access-admin\/Companies(?:\?|$)/, async (route) => {
    requests.push(route.request().url());
    const next = new URL(route.request().url()).searchParams.has('$skiptoken');
    const body = next ? { value: [{ user_id: 'lee@example.test', company_code: 'S002' }] }
      : { value: [{ user_id: 'lee@example.test', company_code: 'S001' }], '@odata.nextLink': companyNext };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: choices }) });
  });
  const panel = await openUsers(page);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  await expect(lee.getByRole('button', { name: 'Save company access — lee@example.test' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Load next user page' })).toBeVisible();
  await panel.getByRole('button', { name: 'Load next company-grants page' }).click();
  await expect(lee.locator('.users-access-grants').getByText('S002', { exact: true })).toBeVisible();
  await expect(lee.getByRole('button', { name: 'Save company access — lee@example.test' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Load next user page' }).click();
  await expect(panel.getByRole('article', { name: 'Access settings for next@example.test' })).toBeVisible();
  expect(requests.every((url) => new URL(url).searchParams.get('$top') === '200')).toBe(true);
  expect(requests.filter((url) => url.includes('/Users')).length).toBe(2);
  expect(requests.filter((url) => url.includes('/Companies')).length).toBe(2);
  expect(requests.filter((url) => url.includes('/Users') && !new URL(url).searchParams.has('$skiptoken'))
    .every((url) => new URL(url).searchParams.get('$orderby') === 'user_id')).toBe(true);
  expect(requests.filter((url) => url.includes('/Companies') && !new URL(url).searchParams.has('$skiptoken'))
    .every((url) => new URL(url).searchParams.get('$orderby') === 'user_id,company_code')).toBe(true);
});

test('an exactly full page without nextLink stays incomplete until bounded skip loads the remaining grants', async ({ page }) => {
  const codes = Array.from({ length: 201 }, (_, index) => `C${String(index).padStart(3, '0')}`);
  const grants = codes.map((company_code) => ({ user_id: 'lee@example.test', company_code }));
  const requests = [];
  const { calls } = await installMocks(page, {
    users: [{ user_id: 'lee@example.test', role: 'viewer', enabled: true }],
    grants,
    companyChoices: codes.map((code) => ({ code })),
    shellChoices: choices,
    onCompanies: async (route, visible) => {
      const url = new URL(route.request().url());
      requests.push(url);
      const skip = Number(url.searchParams.get('$skip') || 0);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible.slice(skip, skip + 200) }) });
    },
  });
  const panel = await openUsers(page);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const save = lee.getByRole('button', { name: 'Save company access — lee@example.test' });
  await expect(panel.getByRole('button', { name: 'Load next company-grants page' })).toBeVisible();
  await expect(save).toBeDisabled();
  expect(requests[0].searchParams.get('$top')).toBe('200');
  expect(requests[0].searchParams.get('$orderby')).toBe('user_id,company_code');
  await panel.getByRole('button', { name: 'Load next company-grants page' }).click();
  await expect(lee.getByRole('checkbox', { name: 'Grant C200 to lee@example.test', exact: true })).toBeChecked();
  await lee.getByRole('checkbox', { name: 'Grant C000 to lee@example.test', exact: true }).uncheck();
  await expect(save).toBeEnabled();
  expect(requests).toHaveLength(2);
  expect(requests[1].searchParams.get('$skip')).toBe('200');
  expect(calls.companyReads).toBe(2);
});

test('an exactly full user page keeps adding disabled until a bounded skip checks for existing IDs', async ({ page }) => {
  const rows = Array.from({ length: 200 }, (_, index) => ({
    user_id: `user${String(index).padStart(3, '0')}@example.test`, role: 'viewer', enabled: true,
  }));
  rows.push({ user_id: 'zz-last@example.test', role: 'viewer', enabled: true });
  const requests = [];
  await installMocks(page, {
    users: rows, grants: [], companyChoices: [], shellChoices: choices,
    onUsers: async (route, allUsers) => {
      const url = new URL(route.request().url());
      requests.push(url);
      const skip = Number(url.searchParams.get('$skip') || 0);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: allUsers.slice(skip, skip + 200) }) });
    },
  });
  const panel = await openUsers(page);
  const add = panel.getByRole('form', { name: 'Add existing sign-in access' });
  const userId = add.getByRole('textbox', { name: 'Existing sign-in ID' });
  const submit = add.getByRole('button', { name: 'Add existing sign-in' });
  await expect(userId).toBeDisabled();
  await expect(submit).toBeDisabled();
  await panel.getByRole('button', { name: 'Load next user page' }).click();
  const last = panel.getByRole('article', { name: 'Access settings for zz-last@example.test' });
  await expect(last).toBeVisible();
  await userId.fill('zz-last@example.test');
  await expect(add.getByText('This ID already has an access entry. Use its user card to make changes.')).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(requests).toHaveLength(2);
  expect(requests[0].searchParams.get('$orderby')).toBe('user_id');
  expect(requests[0].searchParams.get('$top')).toBe('200');
  expect(requests[1].searchParams.get('$skip')).toBe('200');
});

test('failed refresh keeps drafts, retry updates returned rows, and action refusal stays on its user', async ({ page }) => {
  const { calls } = await installMocks(page, { failUserReads: [2], failActions: { setUser: { user_id: 'pat@example.test', status: 400, message: 'The role change was refused by the service.' } } });
  const panel = await openUsers(page);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const pat = panel.getByRole('article', { name: 'Access settings for pat@example.test' });
  await pat.getByRole('combobox', { name: 'Role for pat@example.test' }).selectOption('technical');
  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('analyst');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('Showing the last successfully loaded data');
  await expect(lee.getByRole('status').last()).toContainText('succeeded, but the directory could not be refreshed');
  await expect(panel.locator('.users-access-card')).toHaveCount(2);
  await expect(pat.getByRole('combobox', { name: 'Role for pat@example.test' })).toHaveValue('technical');

  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(lee.getByRole('combobox', { name: 'Role for lee@example.test' })).toHaveValue('analyst');
  await expect(pat.getByRole('combobox', { name: 'Role for pat@example.test' })).toHaveValue('technical');
  await pat.getByRole('button', { name: 'Save role and sign-in status — pat@example.test', exact: true }).click();
  await expect(pat.getByRole('alert')).toContainText('Could not save role and sign-in status for pat@example.test: The role change was refused by the service.');
  await expect(pat.getByRole('combobox', { name: 'Role for pat@example.test' })).toHaveValue('technical');
  expect(calls.actions.map((call) => call.body)).toEqual([
    { user_id: 'lee@example.test', role: 'analyst' },
    { user_id: 'pat@example.test', role: 'technical' },
  ]);
});

test('missing CSRF token sends no access action and a delayed grants refresh stays keyed by user', async ({ page }) => {
  const noToken = await installMocks(page, { missingToken: true });
  const tokenPanel = await openUsers(page);
  const lee = tokenPanel.getByRole('article', { name: 'Access settings for lee@example.test' });
  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('analyst');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await expect(lee.getByRole('alert')).toContainText('No setting change was sent');
  expect(noToken.calls.actions).toHaveLength(0);

  let releaseCompanyRead;
  let markCompanyReadStarted;
  const companyReadStarted = new Promise((resolve) => { markCompanyReadStarted = resolve; });
  const companyReadWaiting = new Promise((resolve) => { releaseCompanyRead = resolve; });
  await page.close();
  const secondPage = await page.context().newPage();
  const { calls } = await installMocks(secondPage, {
    onCompanies: async (route, visible, count) => {
      if (count === 2) { markCompanyReadStarted(); await companyReadWaiting; }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible }) });
    },
  });
  const panel = await openUsers(secondPage);
  const leeCard = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const patCard = panel.getByRole('article', { name: 'Access settings for pat@example.test' });
  await patCard.getByRole('checkbox', { name: 'Grant S002 to pat@example.test', exact: true }).check();
  await leeCard.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('analyst');
  await leeCard.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await companyReadStarted;
  await expect(patCard.getByRole('checkbox', { name: 'Grant S002 to pat@example.test', exact: true })).toBeDisabled();
  await expect(patCard.getByRole('button', { name: 'Save company access — pat@example.test', exact: true })).toBeDisabled();
  releaseCompanyRead();
  await expect(patCard.getByRole('checkbox', { name: 'Grant S002 to pat@example.test', exact: true })).toBeChecked();
  await expect(patCard.getByRole('checkbox', { name: 'Grant S001 to pat@example.test', exact: true })).not.toBeChecked();
  await patCard.getByRole('button', { name: 'Save company access — pat@example.test', exact: true }).click();
  await expect(patCard.getByText('Company access for pat@example.test succeeded; the access directory was refreshed.')).toBeVisible();
  expect(calls.actions.at(-1)).toEqual({ action: 'setCompanies', body: { user_id: 'pat@example.test', companies: ['S002'] }, token: 'SYNTHETIC-ACCESS-TOKEN' });
});

test('empty directory, no visible grants, no company choices and 401/403 errors are honest', async ({ page }) => {
  await installMocks(page, { users: [], grants: [], companyChoices: [], shellChoices: choices });
  const panel = await openUsers(page);
  await expect(panel.getByText('No dashboard access entries were returned.')).toBeVisible();
  await expect(panel.locator('.users-access-card')).toHaveCount(0);

  const emptyContext = await page.context().newPage();
  await installMocks(emptyContext, { users: [{ user_id: 'none@example.test', role: 'viewer', enabled: true }], grants: [], companyChoices: [], shellChoices: choices });
  const emptyPanel = await openUsers(emptyContext);
  const none = emptyPanel.getByRole('article', { name: 'Access settings for none@example.test' });
  await expect(none.getByText('No company grants are visible to this admin.')).toBeVisible();
  await expect(none.getByText('No company codes are available from your own company access.')).toBeVisible();
  await expect(none.getByRole('button', { name: 'Save company access — none@example.test' })).toBeDisabled();
  await emptyContext.close();

  for (const status of [401, 403]) {
    const errorPage = await page.context().newPage();
    await errorPage.route(/\/odata\/v4\/access-admin\/Users(?:\?|$)/, async (route) => {
      await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service refusal' } }) });
    });
    await errorPage.route(/\/odata\/v4\/access-admin\/Companies(?:\?|$)/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
    });
    await errorPage.route(/\/odata\/v4\/companies\/myCompanies\(\)/, async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: choices }) });
    });
    const errorPanel = await openUsers(errorPage);
    await expect(errorPanel.getByRole('alert')).toContainText(status === 401 ? 'sign-in may have expired' : 'service declined access');
    await expect(errorPanel.locator('.users-access-card')).toHaveCount(0);
    await errorPage.close();
  }
});

test('adding access stays disabled after the first directory read fails and returns after a complete retry', async ({ page }) => {
  const { calls } = await installMocks(page, { failUserReads: [1] });
  const panel = await openUsers(page);
  const add = panel.getByRole('form', { name: 'Add existing sign-in access' });
  const userId = add.getByRole('textbox', { name: 'Existing sign-in ID' });
  const submit = add.getByRole('button', { name: 'Add existing sign-in' });
  await expect(panel.getByRole('alert')).toContainText('Synthetic user list unavailable');
  await expect(userId).toBeDisabled();
  await expect(submit).toBeDisabled();
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('article', { name: 'Access settings for lee@example.test' })).toBeVisible();
  await userId.fill('new@example.test');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(add.getByRole('status')).toContainText('Dashboard access for new@example.test succeeded');
  expect(calls.actions.at(-1).body).toEqual({ user_id: 'new@example.test', role: 'viewer', enabled: true });
});

test('company replacement stays disabled while another action refreshes the visible grant directory', async ({ page }) => {
  let releaseRefresh;
  let refreshStarted;
  const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
  const started = new Promise((resolve) => { refreshStarted = resolve; });
  const { calls } = await installMocks(page, {
    grants: [{ user_id: 'pat@example.test', company_code: 'S001' }],
    onCompanies: async (route, visible, readNumber) => {
      if (readNumber === 2) {
        refreshStarted();
        await refreshGate;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [
          { user_id: 'pat@example.test', company_code: 'S001' },
          { user_id: 'pat@example.test', company_code: 'S002' },
        ] }) });
      } else {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible }) });
      }
    },
  });
  const panel = await openUsers(page);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const pat = panel.getByRole('article', { name: 'Access settings for pat@example.test' });
  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('technical');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await started;
  const patCompanySave = pat.getByRole('button', { name: 'Save company access — pat@example.test', exact: true });
  await expect(pat.getByRole('checkbox', { name: 'Grant S001 to pat@example.test', exact: true })).toBeDisabled();
  await expect(patCompanySave).toBeDisabled();
  expect(calls.actions.map((call) => call.action)).toEqual(['setUser']);
  releaseRefresh();
  await expect(pat.getByRole('checkbox', { name: 'Grant S002 to pat@example.test', exact: true })).toBeChecked();
  await expect(pat.getByRole('checkbox', { name: 'Grant S001 to pat@example.test', exact: true })).toBeChecked();
  await expect(patCompanySave).toBeDisabled();
  await pat.getByRole('checkbox', { name: 'Grant S001 to pat@example.test', exact: true }).uncheck();
  await expect(patCompanySave).toBeEnabled();
  await patCompanySave.click();
  await expect(pat.getByRole('status').last()).toContainText('Company access for pat@example.test succeeded; the access directory was refreshed');
  expect(calls.actions.map((call) => call.action)).toEqual(['setUser', 'setCompanies']);
  expect(calls.actions[1].body.user_id).toBe('pat@example.test');
  expect(calls.actions[1].body.companies).toEqual(['S002']);
});

test('superseded save feedback does not claim refreshed data when the newer refresh fails', async ({ page }) => {
  let releaseFirstRead;
  let markFirstReadStarted;
  const firstReadGate = new Promise((resolve) => { releaseFirstRead = resolve; });
  const firstReadStarted = new Promise((resolve) => { markFirstReadStarted = resolve; });
  const { calls } = await installMocks(page, {
    failUserReads: [3],
    onCompanies: async (route, visible, readNumber) => {
      if (readNumber === 2) {
        markFirstReadStarted();
        await firstReadGate;
        try { await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible }) }); }
        catch (error) { if (!route.request().failure()) throw error; }
      } else {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: visible }) });
      }
    },
  });
  const panel = await openUsers(page);
  const lee = panel.getByRole('article', { name: 'Access settings for lee@example.test' });
  const pat = panel.getByRole('article', { name: 'Access settings for pat@example.test' });
  await lee.getByRole('combobox', { name: 'Role for lee@example.test' }).selectOption('technical');
  await lee.getByRole('button', { name: 'Save role and sign-in status — lee@example.test', exact: true }).click();
  await firstReadStarted;
  await pat.getByRole('combobox', { name: 'Role for pat@example.test' }).selectOption('technical');
  await pat.getByRole('button', { name: 'Save role and sign-in status — pat@example.test', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('Refresh failed. Showing the last successfully loaded data.');
  await expect(lee.getByRole('status').last()).toContainText('this refresh was superseded by a newer directory request');
  await expect(lee.getByRole('status').last()).not.toContainText('the access directory was refreshed');
  await expect(pat.getByRole('status').last()).toContainText('succeeded, but the directory could not be refreshed');
  expect(calls.actions.map((call) => call.body)).toEqual([
    { user_id: 'lee@example.test', role: 'technical' },
    { user_id: 'pat@example.test', role: 'technical' },
  ]);
  releaseFirstRead();
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(lee.getByRole('combobox', { name: 'Role for lee@example.test' })).toHaveValue('technical');
  await expect(pat.getByRole('combobox', { name: 'Role for pat@example.test' })).toHaveValue('technical');
  await expect(pat.getByRole('status').last()).toContainText('The directory was refreshed; current values are shown.');
});

test('keyboard, responsive layout, and light/dark contrast remain usable', async ({ page }) => {
  await installMocks(page);
  const panel = await openUsers(page);
  await page.addScriptTag({ content: axe.source });
  const search = panel.getByRole('searchbox', { name: 'Search loaded users by sign-in ID' });
  const role = panel.getByRole('combobox', { name: 'Role for lee@example.test' });
  await search.focus();
  await expect(search).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(role).toBeFocused();
  await expect(panel.getByRole('button', { name: 'Save role and sign-in status — lee@example.test' })).toBeVisible();

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await panel.evaluate((element) => element.ownerDocument.documentElement.scrollWidth <= element.ownerDocument.documentElement.clientWidth)).toBe(true);
      expect(await violations(panel)).toEqual([]);
      await page.screenshot({ path: `test-results/users-access-${theme}-${width}.png`, fullPage: true });
    }
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
});

test('a super admin shows all companies, an ordinary admin only their grants, and no identity provider is named', async ({ page }) => {
  await installMocks(page, {
    users: [
      { user_id: 'root@example.test', role: 'admin', enabled: true, all_companies: true },
      { user_id: 'sam@example.test', role: 'admin', enabled: true, all_companies: false },
    ],
    grants: [],
  });
  const panel = await openUsers(page);
  const superCard = panel.getByRole('article', { name: 'Access settings for root@example.test' });
  await expect(superCard.getByRole('region', { name: 'Effective access summary for root@example.test' }))
    .toContainText('admin role · sign-in enabled · All companies (admin)');
  await expect(superCard.getByText('All companies (admin)', { exact: true })).toBeVisible();
  await expect(superCard.getByText(/no visible company access|No company grants are visible/)).toHaveCount(0);
  const plainCard = panel.getByRole('article', { name: 'Access settings for sam@example.test' });
  await expect(plainCard.getByText('No company grants are visible to this admin.')).toBeVisible();
  await expect(plainCard.getByText(/All companies/)).toHaveCount(0);
  await expect(panel.getByText(/Entra/)).toHaveCount(0);
  await expect(panel.getByText(/managed by the sign-in service/)).toBeVisible();
});
