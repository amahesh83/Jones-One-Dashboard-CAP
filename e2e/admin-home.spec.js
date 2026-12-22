// Admin home landing (#/admin): six cards, real destinations, authorized search
// with keyboard support, role filtering and responsive layout. Synthetic mocks
// only; no live service or SAP data.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];
const TECHNICAL_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'];
const CARD_TITLES = [
  'Report rules',
  'Data & coverage',
  'People & access',
  'Changes to review',
  'History & recovery',
  'Display & defaults',
];

const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function mockAdminRoutes(page, { roles = ADMIN_ROLES } = {}) {
  const requests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/')) requests.push(new URL(request.url()).pathname);
  });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill(json({ roles })));
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill(json({
    value: [{ code: 'S001', name: 'Synthetic Company One' }],
  })));
  await page.route(/\/odata\/v4\/settings\/list\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/run\/runs\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/diagnostics\/diagnosticsSummary\(\)/, (route) => route.fulfill(json({ run_id: null, measures: [] })));
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/access-admin\/Users(?:\?|$)/, (route) => route.fulfill(json({ value: [] })));
  await page.route(/\/odata\/v4\/access-admin\/Companies(?:\?|$)/, (route) => route.fulfill(json({ value: [] })));
  return requests;
}

async function openAdminHome(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Administration/ }).click();
  await expect(page).toHaveURL(/#\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
}

const card = (page, id) => page.locator(`[data-admin-card="${id}"]`);
const searchInput = (page) => page.getByLabel('What would you like to change?');
const resultCount = (page) => page.locator('.admin-home-search-count');

test('Admin role sees the Admin home landing: breadcrumb, heading, six cards in order and honest unavailable state', async ({ page }) => {
  const requests = await mockAdminRoutes(page);
  await openAdminHome(page);

  // Breadcrumb Administration > Admin home, one h1, no scope controls.
  await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
  await expect(page.locator('.crumb b')).toHaveText('Admin home');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.locator('.scope-summary, .scope-prompt, .scope-form')).toHaveCount(0);

  // Six cards in the approved order, each with a heading and one task.
  await expect(page.getByRole('heading', { name: 'Manage your workspace', exact: true })).toBeVisible();
  // Search is one visible question: no redundant Quick find heading or helper.
  await expect(searchInput(page)).toBeVisible();
  await expect(searchInput(page)).toHaveAttribute('placeholder', 'Try access, ageing or a rule name');
  await expect(page.getByRole('heading', { name: 'Quick find', exact: true })).toHaveCount(0);
  await expect(page.getByText('Search authorized administration cards, sections and common words.')).toHaveCount(0);
  await expect(page.locator('#admin-home-search-help')).toHaveCount(0);
  const order = await page.locator('[data-admin-card]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-admin-card')));
  expect(order).toEqual(['report-rules', 'data-coverage', 'people-access', 'changes-review', 'history-recovery', 'display-defaults']);
  for (const title of CARD_TITLES) {
    await expect(page.getByRole('heading', { name: title, exact: true, level: 3 })).toBeVisible();
  }
  for (const [id, href] of [
    ['report-rules', '#/admin/admin-rules'],
    ['data-coverage', '#/admin/data-feeds'],
    ['people-access', '#/admin/users-access'],
    ['history-recovery', '#/admin/snapshots'],
    ['display-defaults', '#/settings/appearance'],
  ]) {
    const link = id === 'report-rules' ? card(page, id).locator('a.admin-home-card-action') : card(page, id);
    await expect(link).toHaveRole('link');
    await expect(link).toHaveAttribute('href', href);
  }
  // Report rules now opens the rules catalogue, with a separate Admin Settings shortcut.
  const reportRules = card(page, 'report-rules');
  await expect(reportRules).toContainText('Report rules');
  await expect(reportRules.locator('a.admin-home-card-action')).toContainText('Find a rule');
  await expect(reportRules.locator('a.admin-home-card-action')).toHaveAttribute('href', '#/admin/admin-rules');
  await expect(reportRules.locator('a.admin-home-card-secondary')).toContainText('Admin Settings');
  await expect(reportRules.locator('a.admin-home-card-secondary')).toHaveAttribute('href', '#/admin/admin-settings');
  await expect(reportRules).not.toContainText('View Admin Settings');
  await expect(reportRules).not.toContainText('catalogue');
  const reportOrder = await reportRules.evaluate((element) => {
    const action = element.querySelector('.admin-home-card-action');
    const included = element.querySelector('.admin-home-card-included');
    return {
      actionBeforeIncluded: Boolean(action && included && (action.compareDocumentPosition(included) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING)),
      includedTitle: included?.querySelector('.admin-home-card-included-title')?.textContent ?? '',
    };
  });
  expect(reportOrder.actionBeforeIncluded).toBe(true);
  expect(reportOrder.includedTitle).toBe('What’s included');
  // Unavailable card has an explanation and no dead link or button.
  const unavailable = card(page, 'changes-review');
  await expect(unavailable).toContainText('Not available yet');
  await expect(unavailable).toContainText('No review or approval workflow exists yet');
  await expect(unavailable.getByRole('link')).toHaveCount(0);
  await expect(unavailable.getByRole('button')).toHaveCount(0);
  await expect(unavailable.locator('.admin-home-card-included-title')).toHaveText('What’s included');
  await expect(unavailable.locator('.admin-home-card-included')).toContainText('My drafts');

  // Existing "Coming later" list is preserved for admins.
  await expect(page.getByRole('heading', { name: 'Coming later', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alerts and runbook', exact: true })).toBeVisible();

  // Landing is static: no optional admin service reads were attempted.
  expect(requests.filter((path) => !path.startsWith('/odata/v4/companies/'))).toEqual([]);
});

test('card actions reach the existing admin and settings destinations', async ({ page }) => {
  await mockAdminRoutes(page);
  await openAdminHome(page);

  const journeys = [
    ['Report rules', /#\/admin\/admin-rules$/, 'Report rules', '#/admin/admin-rules'],
    ['Data & coverage', /#\/admin\/data-feeds$/, 'Data Feeds', '#/admin/data-feeds'],
    ['People & access', /#\/admin\/users-access$/, 'Users & Access', '#/admin/users-access'],
    ['History & recovery', /#\/admin\/snapshots$/, 'Snapshots', '#/admin/snapshots'],
  ];
  for (const [title, url, heading, hash] of journeys) {
    if (title === 'Report rules') await card(page, 'report-rules').locator('a.admin-home-card-action').click();
    else await page.getByRole('link', { name: new RegExp(title) }).click();
    await expect(page).toHaveURL(url);
    await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Admin sections' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#\/admin$/);
    await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
    expect(hash).toContain('#/admin/');
  }

  await page.getByRole('link', { name: /Display & defaults/ }).click();
  await expect(page).toHaveURL(/#\/settings\/appearance$/);
  await expect(page.getByRole('heading', { name: 'Settings', exact: true, level: 1 })).toBeVisible();
});

test('search updates live, uses approved synonyms and clears with keyboard or button', async ({ page }) => {
  await mockAdminRoutes(page);
  await openAdminHome(page);
  const input = searchInput(page);

  await input.fill('payable');
  await expect(resultCount(page)).toHaveText('1 result');
  await expect(page.locator('.admin-home-cards')).toHaveCount(0);
  await expect(page.locator('#admin-home-search-results a[data-admin-result]')).toHaveCount(1);
  const reportResult = page.locator('#admin-home-search-results a[data-admin-result="report-rules"]');
  await expect(reportResult).toBeVisible();
  await expect(reportResult).toContainText('Report rules');
  await expect(reportResult).toContainText('Find a rule');
  await expect(reportResult).toHaveAttribute('href', '#/admin/admin-rules');
  const reportSecondary = page.locator('#admin-home-search-results a[data-admin-result-secondary="report-rules"]');
  await expect(reportSecondary).toContainText('Admin Settings');
  await expect(reportSecondary).toHaveAttribute('href', '#/admin/admin-settings');

  for (const [query, title] of [
    ['vendor', 'Report rules'],
    ['ap', 'Report rules'],
    ['aging', 'Report rules'],
    ['undo', 'History & recovery'],
    ['recovery', 'History & recovery'],
    ['decimals', 'Display & defaults'],
    ['display', 'Display & defaults'],
    ['currency', 'Report rules'],
  ]) {
    await input.fill(query);
    if (title === 'Report rules') {
      await expect(page.locator('#admin-home-search-results a[data-admin-result="report-rules"]'), `${query} -> ${title}`).toBeVisible();
    } else {
      await expect(page.getByRole('link', { name: new RegExp(title) }).first(), `${query} -> ${title}`).toBeVisible();
    }
  }

  // Live count matches the number of result rows.
  await input.fill('company');
  const rows = await page.locator('#admin-home-search-results li').count();
  expect(rows).toBeGreaterThan(0);
  await expect(resultCount(page)).toHaveText(`${rows} ${rows === 1 ? 'result' : 'results'}`);

  // Clear button resets the search, restores cards and returns focus.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(page.locator('[data-admin-card]')).toHaveCount(6);

  // Escape clears from the input.
  await input.fill('payable');
  await expect(resultCount(page)).toHaveText('1 result');
  await input.press('Escape');
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
  await expect(page.locator('[data-admin-card]')).toHaveCount(6);

  // Empty state is meaningful and keeps the user on the landing.
  await input.fill('zzzz-no-such-task');
  await expect(resultCount(page)).toHaveText('0 results');
  await expect(page.locator('.admin-home-empty')).toContainText('No matching administration tasks');
  await expect(page).toHaveURL(/#\/admin$/);
});

test('keyboard arrows and Enter open a result, Escape clears, and unavailable results are not links', async ({ page }) => {
  await mockAdminRoutes(page);
  await openAdminHome(page);
  const input = searchInput(page);

  await input.fill('undo');
  const history = page.getByRole('link', { name: /History & recovery/ });
  await expect(history).toBeVisible();
  await input.press('ArrowDown');
  await expect(history).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/admin\/snapshots$/);
  await expect(page.getByRole('heading', { name: 'Snapshots', exact: true, level: 1 })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  const input2 = searchInput(page);
  await input2.fill('report');
  await input2.press('ArrowDown');
  const report = page.locator('#admin-home-search-results a[data-admin-result="report-rules"]');
  await expect(report).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input2).toHaveValue('');
  await expect(input2).toBeFocused();

  // Enter from the input opens the first available result directly.
  await input2.fill('payable');
  await input2.press('Enter');
  await expect(page).toHaveURL(/#\/admin\/admin-rules$/);
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();

  // The Report rules search result follows the same label and destination as its card.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  const reportSearch = searchInput(page);
  await reportSearch.fill('rules');
  const reportLink = page.locator('#admin-home-search-results a[data-admin-result="report-rules"]');
  await expect(reportLink).toContainText('Find a rule');
  await expect(reportLink).toHaveAttribute('href', '#/admin/admin-rules');
  await reportLink.click();
  await expect(page).toHaveURL(/#\/admin\/admin-rules$/);
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();

  // Unavailable section appears as honest information with no dead control.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  const input3 = searchInput(page);
  await input3.fill('drafts');
  await expect(resultCount(page)).toHaveText('1 result');
  const unavailable = page.locator('[data-admin-result-unavailable="changes-review"]');
  await expect(unavailable).toContainText('Changes to review');
  await expect(unavailable).toContainText('Not available yet');
  await expect(page.locator('#admin-home-search-results a[data-admin-result]')).toHaveCount(0);
  await input3.press('ArrowDown');
  await input3.press('Enter');
  await expect(page).toHaveURL(/#\/admin$/);
  await input3.press('Escape');
  await expect(input3).toHaveValue('');
});

test('Technical role sees only Data & coverage and never Admin-only card names or results', async ({ page }) => {
  await mockAdminRoutes(page, { roles: TECHNICAL_ROLES });
  await openAdminHome(page);

  // The visible label stays the same; the placeholder is role-appropriate.
  const input = searchInput(page);
  await expect(input).toHaveAttribute('placeholder', 'Try feeds or run history');
  await expect(page.getByRole('heading', { name: 'Quick find', exact: true })).toHaveCount(0);
  await expect(page.locator('#admin-home-search-help')).toHaveCount(0);
  await expect(card(page, 'data-coverage')).toBeVisible();
  await expect(page.locator('[data-admin-card]')).toHaveCount(1);
  for (const title of ['Report rules', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults']) {
    await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: new RegExp(title) })).toHaveCount(0);
  }
  await expect(page.getByText('Coming later')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Alerts and runbook', exact: true })).toHaveCount(0);

  for (const query of ['snapshots', 'drafts', 'preferences', 'users', 'report rules']) {
    await input.fill(query);
    await expect(resultCount(page)).toHaveText('0 results');
    const main = await page.locator('#main-content').innerText();
    for (const restricted of ['Report rules', 'People & access', 'Changes to review', 'History & recovery', 'Display & defaults']) {
      expect(main, `${query} must not reveal ${restricted}`).not.toContain(restricted);
    }
  }
  await input.fill('data feeds');
  await expect(resultCount(page)).toHaveText('1 result');
  const result = page.getByRole('link', { name: /Data & coverage/ });
  await expect(result).toHaveAttribute('href', '#/admin/data-feeds');
  await result.click();
  await expect(page).toHaveURL(/#\/admin\/data-feeds$/);
  await expect(page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 })).toBeVisible();
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(sections.getByRole('button', { name: 'Data Feeds', exact: true })).toBeVisible();
  for (const title of ['Snapshots', 'Admin Settings', 'Users & Access']) {
    await expect(sections.getByRole('button', { name: title, exact: true })).toHaveCount(0);
  }

  await page.evaluate(() => { globalThis.location.hash = '#/admin/snapshots'; });
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
});

test('direct admin routes and the legacy settings-admin alias still render the existing pages', async ({ page }) => {
  await mockAdminRoutes(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();

  for (const [hash, heading] of [
    ['#/admin/data-feeds', 'Data Feeds'],
    ['#/admin/snapshots', 'Snapshots'],
    ['#/admin/admin-settings', 'Admin Settings'],
    ['#/admin/users-access', 'Users & Access'],
  ]) {
    await page.evaluate((next) => { globalThis.location.hash = next; }, hash);
    await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Admin sections' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
  }

  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/admin/admin-settings');
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();

  // Unknown and wrong-kind admin routes stay honest not-found.
  for (const hash of ['#/admin/unknown-page', '#/admin/invoiced']) {
    await page.evaluate((next) => { globalThis.location.hash = next; }, hash);
    await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
  }
});

test('Viewer-only role does not gain Admin entry, landing or admin content', async ({ page }) => {
  await mockAdminRoutes(page, { roles: ['DASH_Viewer'] });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Administration/ })).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/admin'; });
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toHaveCount(0);
  await expect(page.locator('[data-admin-card]')).toHaveCount(0);
});

test('landing grid is 3 columns on desktop, 2 on tablet and 1 at 320px, with 44px targets and no overflow', async ({ page }) => {
  await mockAdminRoutes(page);
  for (const [width, height, columns] of [[1440, 900, 3], [768, 1024, 2], [320, 844, 1]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/#/admin');
    await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
    const actual = await page.locator('.admin-home-cards').evaluate((element) => (
      globalThis.getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length
    ));
    expect(actual, `${width}px columns`).toBe(columns);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth), `${width}px horizontal overflow`).toBe(true);
    const heights = await page.locator('.admin-home-card').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
    expect(heights.every((value) => value >= 44), `${width}px card targets`).toBe(true);
  }

  // Search controls and result links also meet the 44px target at 320px, and
  // the first card's primary action is reachable without scrolling past the fold.
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  const firstActionBox = await card(page, 'report-rules').locator('.admin-home-card-action').boundingBox();
  expect(firstActionBox.y).toBeGreaterThanOrEqual(0);
  expect(firstActionBox.y + firstActionBox.height).toBeLessThanOrEqual(844);
  const inputBox = await searchInput(page).boundingBox();
  expect(inputBox.height).toBeGreaterThanOrEqual(44);
  await searchInput(page).fill('payable');
  const clearBox = await page.getByRole('button', { name: 'Clear', exact: true }).boundingBox();
  expect(clearBox.height).toBeGreaterThanOrEqual(44);
  const resultBox = await page.locator('#admin-home-search-results a[data-admin-result]').first().boundingBox();
  expect(resultBox.height).toBeGreaterThanOrEqual(44);
});

test('landing passes axe and stays inside the viewport in light and dark themes', async ({ page }) => {
  await mockAdminRoutes(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  await page.addScriptTag({ content: axe.source });

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    const violations = await page.locator('.admin-home').evaluate(async (element) => {
      const result = await element.ownerDocument.defaultView.axe.run(element);
      return result.violations.map(({ id, help, nodes }) => ({ id, help, targets: nodes.map((node) => node.target) }));
    });
    expect(violations, `${theme} theme axe`).toEqual([]);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth), `${theme} overflow`).toBe(true);
  }
});
