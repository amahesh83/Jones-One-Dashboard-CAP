// Component-level coverage for the owned library / Action centre / preferences slice.
// The real shell does not pass roles/actionData or route My favourites yet (integration
// workstream), so this spec bundles the real components with esbuild and mounts them in a
// clean same-origin page. That exercises the exposed prop contracts directly while the
// needs.spec.js / business-areas.spec.js / settings.spec.js specs exercise the wired shell.
/* global window, localStorage, getComputedStyle */
import { expect, test } from '@playwright/test';
import { build, stop } from 'esbuild';
import axe from 'axe-core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const toModulePath = (relative) => path.resolve(repoRoot, relative).replace(/\\/g, '/');

let bundlePromise;

function harnessBundle() {
  bundlePromise ??= build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { NeedsYouPage } from ${JSON.stringify(toModulePath('app/dashboard/needs.jsx'))};
        import { FavouritesPage, ReportsLibrary } from ${JSON.stringify(toModulePath('app/dashboard/library.jsx'))};
        import { entries } from ${JSON.stringify(toModulePath('app/dashboard/registry.js'))};
        import { AREAS } from ${JSON.stringify(toModulePath('app/dashboard/areas.js'))};
        import { upcoming } from ${JSON.stringify(toModulePath('app/dashboard/upcoming.jsx'))};

        const basePages = entries.map((entry, index) => ({
          id: entry.id,
          title: entry.label,
          kind: entry.kind,
          area: entry.area,
          order: index + 1,
        }));
        const pagesFor = (extra) => [...basePages, ...(Array.isArray(extra) ? extra : [])];
        const ensureContainer = (id) => {
          let node = document.getElementById(id);
          if (!node) {
            node = document.createElement('div');
            node.id = id;
            document.body.appendChild(node);
          }
          return node;
        };
        const instances = {};
        const requests = {};
        const h = {
          instances,
          requests,
          pages: basePages,
          createNeeds(id, options = {}) {
            const root = createRoot(ensureContainer(id));
            const calls = [];
            requests[id] = calls;
            let props = {
              view: options.view ?? null,
              roles: options.roles,
              actionData: options.actionData,
              density: options.density,
              onNavigate: options.withNavigate === false ? undefined : (...args) => calls.push(args),
            };
            const render = () => root.render(React.createElement(NeedsYouPage, props));
            render();
            instances[id] = {
              calls,
              rerender(next = {}) {
                props = { ...props, ...next };
                render();
              },
            };
          },
          createFavourites(id, options = {}) {
            const root = createRoot(ensureContainer(id));
            const calls = [];
            requests[id] = calls;
            const props = {
              pages: pagesFor(options.extraPages),
              density: options.density,
              pinnedIds: options.pinnedIds,
              onTogglePin: options.onTogglePin ? (pageId) => calls.push(['toggle', pageId]) : undefined,
              onNavigate: (...args) => calls.push(['navigate', ...args]),
              onFindReports: options.findCallback === false ? undefined : () => calls.push(['find']),
            };
            root.render(React.createElement(FavouritesPage, props));
            instances[id] = { calls };
          },
          createLibrary(id, options = {}) {
            const root = createRoot(ensureContainer(id));
            const calls = [];
            requests[id] = calls;
            const props = {
              pages: pagesFor(options.extraPages),
              areas: AREAS,
              upcoming,
              density: options.density,
              onNavigate: (...args) => calls.push(['navigate', ...args]),
            };
            root.render(React.createElement(ReportsLibrary, props));
            instances[id] = { calls };
          },
        };
        window.__h = h;
      `,
      resolveDir: repoRoot,
      loader: 'jsx',
      sourcefile: 'library-needs-harness.jsx',
    },
    absWorkingDir: repoRoot,
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  }).then(async (result) => {
    // The esbuild service child must not outlive the worker (or Playwright's IPC wait hangs).
    await stop();
    return result.outputFiles[0].text;
  });
  return bundlePromise;
}

async function openHarness(page) {
  const bundle = await harnessBundle();
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => {
    globalThis.document.body.innerHTML = '<div id="harness-root"></div>';
    localStorage.clear();
  });
  await page.addScriptTag({ content: bundle });
  await expect.poll(() => page.evaluate(() => typeof window.__h?.createNeeds)).toBe('function');
}

const allCategoriesPublished = {
  categories: {
    'projects-margin': { state: 'published', count: 2 },
    'unresolved-origin': { state: 'published', count: 1 },
    'overdue-orders': { state: 'published', count: 3 },
    'commitments-over-90': { state: 'published', count: 4 },
    'publication-gaps': { state: 'published', count: 5 },
  },
  overdueByCompany: [{ company_code: 'S001', name: 'Synthetic One', late: 3, rate: '12%' }],
};

const taskLabel = (panel, label) => panel.locator('.needs-task-copy strong')
  .filter({ hasText: new RegExp(`^${label}$`) });

test('Action centre roles fail safe to viewer-only and follow the approved hierarchy', async ({ page }) => {
  await openHarness(page);
  const cases = [
    ['missing', {}],
    ['null', { roles: null }],
    ['empty', { roles: [] }],
    ['viewer', { roles: ['DASH_Viewer'] }],
  ];
  for (const [id, extra] of cases) {
    await page.evaluate(({ id, extra, actionData }) => {
      window.__h.createNeeds(id, { ...extra, actionData });
    }, { id, extra, actionData: allCategoriesPublished });
    const panel = page.locator(`#${id} [aria-label="Action centre"]`);
    await expect(taskLabel(panel, 'Unresolved invoice origins')).toBeVisible();
    await expect(taskLabel(panel, 'Overdue orders')).toBeVisible();
    await expect(taskLabel(panel, 'Projects losing margin')).toHaveCount(0);
  }

  for (const [id, roles] of [['analyst', ['DASH_Analyst']], ['admin', ['DASH_Admin']], ['technical', ['DASH_Technical']]]) {
    await page.evaluate(({ id, roles, actionData }) => {
      window.__h.createNeeds(id, { roles, actionData });
    }, { id, roles, actionData: allCategoriesPublished });
    const panel = page.locator(`#${id} [aria-label="Action centre"]`);
    await expect(taskLabel(panel, 'Projects losing margin')).toBeVisible();
    await expect(taskLabel(panel, 'Unresolved invoice origins')).toBeVisible();
  }

  // Loading -> authorised -> revoked within one mounted component.
  await page.evaluate((actionData) => { window.__h.createNeeds('revoked', { actionData }); }, allCategoriesPublished);
  const revoked = page.locator('#revoked [aria-label="Action centre"]');
  await expect(taskLabel(revoked, 'Projects losing margin')).toHaveCount(0);
  await page.evaluate(() => { window.__h.instances.revoked.rerender({ roles: ['DASH_Analyst'] }); });
  await expect(taskLabel(revoked, 'Projects losing margin')).toBeVisible();
  await page.evaluate(() => { window.__h.instances.revoked.rerender({ roles: ['DASH_Viewer'] }); });
  await expect(taskLabel(revoked, 'Projects losing margin')).toHaveCount(0);
  await page.evaluate(() => { window.__h.instances.revoked.rerender({ roles: null }); });
  await expect(taskLabel(revoked, 'Projects losing margin')).toHaveCount(0);
  await expect(taskLabel(revoked, 'Unresolved invoice origins')).toBeVisible();
  await page.evaluate(() => { window.__h.instances.revoked.rerender({ roles: ['DASH_Admin'] }); });
  await expect(taskLabel(revoked, 'Projects losing margin')).toBeVisible();

  // External category data cannot widen roles or replace the explicit destination.
  await page.evaluate(() => {
    window.__h.createNeeds('tamper', {
      roles: ['DASH_Viewer'],
      actionData: {
        categories: {
          'projects-margin': { state: 'published', count: 9, roles: ['DASH_Viewer'] },
          'publication-gaps': { state: 'published', count: 1, reportId: 'invoiced' },
        },
      },
    });
  });
  const tampered = page.locator('#tamper [aria-label="Action centre"]');
  await expect(taskLabel(tampered, 'Projects losing margin')).toHaveCount(0);
  await tampered.getByRole('button', { name: /Publication gaps/ }).click();
  expect(await page.evaluate(() => window.__h.requests.tamper)).toEqual([['information', { focusReportHeading: true }]]);
});

test('Action centre task destinations are explicit and unavailable destinations offer an explanation only', async ({ page }) => {
  await openHarness(page);
  await page.evaluate((actionData) => {
    window.__h.createNeeds('destinations', { roles: ['DASH_Admin'], actionData });
  }, allCategoriesPublished);
  const panel = page.locator('#destinations [aria-label="Action centre"]');
  for (const name of [
    /Unresolved invoice origins/,
    /Overdue orders/,
    /Commitments over 90 days/,
    /Publication gaps/,
  ]) {
    await panel.getByRole('button', { name }).click();
  }
  await panel.getByRole('button', { name: /Synthetic One \(S001\)/ }).click();

  expect(await page.evaluate(() => window.__h.requests.destinations)).toEqual([
    ['invoiced', { focusReportHeading: true }],
    ['po-overview', { focusReportHeading: true }],
    ['commitment-ageing', { focusReportHeading: true }],
    ['information', { focusReportHeading: true }],
    ['po-overview', { focusReportHeading: true }],
  ]);

  // Project margin has a draft report, but the forecast measure for this category is not published:
  // no button and no fallback to Invoiced.
  await expect(panel.getByRole('button', { name: /Projects losing margin/ })).toHaveCount(0);
  await expect(panel.locator('.needs-task[data-destination=""]')).toContainText('Projects losing margin');
  await expect(panel.locator('.needs-task[data-destination=""] .needs-task-destination'))
    .toContainText('Project forecast margin is not published yet; the draft Project margin report exists');
  await expect(panel.getByText(/no report action is offered/i)).toBeVisible();
  expect(await page.evaluate(() => window.__h.requests.destinations.length)).toBe(5);
});

test('My favourites clean storage, suppress unavailable reports and support star/unstar and keyboard', async ({ page }) => {
  await openHarness(page);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('jod-favourites', JSON.stringify(['paid']));
    localStorage.setItem('jod-favourite-reports', JSON.stringify(['paid']));
    localStorage.setItem('jod-pinned-reports', JSON.stringify([
      'invoiced', 'invoiced', 'ghost-report', 'data-feeds', 'synthetic-upcoming', 'po-overview',
    ]));
    localStorage.setItem('jod-recent-reports', JSON.stringify(['paid', 'invoiced', 42, 'ghost-report', 'paid']));
  });
  await page.evaluate(() => {
    window.__h.createFavourites('fav', {
      extraPages: [
        { id: 'synthetic-upcoming', title: 'Synthetic upcoming', kind: 'report', area: 'payables', order: 99 },
      ],
    });
  });
  const fav = page.locator('#fav');
  const pinnedPanel = fav.getByRole('region', { name: 'Pinned reports' });
  const recentPanel = fav.getByRole('region', { name: 'Recently viewed' });

  await expect(pinnedPanel.getByText('Invoiced', { exact: true })).toBeVisible();
  await expect(pinnedPanel.getByText('PO Overview', { exact: true })).toBeVisible();
  await expect(pinnedPanel.getByText('Paid', { exact: true })).toHaveCount(0);
  await expect(pinnedPanel.getByText('Synthetic upcoming')).toHaveCount(0);
  await expect(fav.getByText('ghost-report')).toHaveCount(0);
  await expect(fav.getByText('Data Feeds')).toHaveCount(0);
  await expect(recentPanel.getByText('Paid', { exact: true })).toBeVisible();
  await expect(recentPanel.getByText('Invoiced', { exact: true })).toBeVisible();

  // Stale/unavailable ids are removed; legacy jod-favourites/jod-favourite-reports are not read.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports'))))
    .toEqual(['invoiced', 'po-overview']);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-recent-reports'))))
    .toEqual(['paid', 'invoiced']);

  // Unpin removes immediately and persists ids only.
  await pinnedPanel.locator('.library-quick-row').filter({ hasText: 'Invoiced' })
    .getByRole('button', { name: 'Unpin report' }).click();
  await expect(pinnedPanel.getByText('Invoiced', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports')))).toEqual(['po-overview']);

  // Pin from recently viewed updates both lists immediately.
  const paidRecent = recentPanel.locator('.library-quick-row').filter({ hasText: 'Paid' });
  await paidRecent.getByRole('button', { name: 'Pin report' }).click();
  await expect(pinnedPanel.getByText('Paid', { exact: true })).toBeVisible();
  await expect(paidRecent.getByRole('button', { name: 'Unpin report' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports'))))
    .toEqual(['po-overview', 'paid']);

  // Keyboard: Enter on the report row opens the report with focus-heading option.
  const paidQuick = paidRecent.getByRole('button', { name: /Paid/ }).first();
  await paidQuick.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__h.requests.fav)).toContainEqual(
    ['navigate', 'paid', { focusReportHeading: true }],
  );

  // Find reports callback and empty state after unpinning everything.
  await fav.getByRole('button', { name: 'Find reports' }).click();
  expect(await page.evaluate(() => window.__h.requests.fav)).toContainEqual(['find']);
  for (const title of ['PO Overview', 'Paid']) {
    await pinnedPanel.locator('.library-quick-row').filter({ hasText: title })
      .getByRole('button', { name: 'Unpin report' }).click();
  }
  const emptyBrowse = pinnedPanel.getByRole('button', { name: /Browse all reports/ });
  await expect(emptyBrowse).toBeVisible();
  await emptyBrowse.focus();
  await expect(emptyBrowse).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__h.requests.fav.filter((call) => call[0] === 'find').length)).toBeGreaterThan(1);

  // Only report id strings are stored anywhere in local storage.
  const stored = await page.evaluate(() => Object.fromEntries(
    Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]),
  ));
  for (const key of ['jod-pinned-reports', 'jod-recent-reports']) {
    const parsed = JSON.parse(stored[key] ?? '[]');
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed.every((value) => typeof value === 'string')).toBe(true);
  }
});

test('legacy jod-favourites keys are not read; verified preview pins migrate once', async ({ page }) => {
  await openHarness(page);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('jod-favourites', JSON.stringify(['paid']));
    localStorage.setItem('jod-favourite-reports', JSON.stringify(['po-overview']));
    window.__h.createFavourites('legacy');
  });
  const legacy = page.locator('#legacy');
  await expect(legacy.getByRole('button', { name: /Browse all reports/ })).toBeVisible();
  await expect(legacy.getByText('Paid', { exact: true })).toHaveCount(0);
  await expect(legacy.getByText('PO Overview', { exact: true })).toHaveCount(0);

  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('jo.business.v3', JSON.stringify({ pins: [0, 9], recent: [1] }));
    window.__h.createFavourites('preview');
  });
  const preview = page.locator('#preview');
  await expect(preview.getByRole('region', { name: 'Pinned reports' }).getByText('Invoiced', { exact: true })).toBeVisible();
  await expect(preview.getByRole('region', { name: 'Pinned reports' }).getByText('PO Overview', { exact: true })).toBeVisible();
  await expect(preview.getByRole('region', { name: 'Recently viewed' }).getByText('Paid', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports'))))
    .toEqual(['invoiced', 'po-overview']);
});

test('library stars and My favourites stay in sync across components; unavailable reports have no star', async ({ page }) => {
  await openHarness(page);
  await page.evaluate(() => {
    localStorage.clear();
    window.__h.createLibrary('lib', {
      extraPages: [
        { id: 'synthetic-upcoming', title: 'Synthetic upcoming', kind: 'report', area: 'payables', order: 99 },
      ],
    });
    window.__h.createFavourites('fav');
  });
  const lib = page.locator('#lib');
  const fav = page.locator('#fav');
  const pinnedPanel = fav.getByRole('region', { name: 'Pinned reports' });

  // Upcoming and admin entries never get a star or favourite surface.
  const upcomingRow = lib.locator('.library-status-row').filter({ hasText: 'Synthetic upcoming' });
  await expect(upcomingRow).toBeVisible();
  await expect(upcomingRow.getByRole('button', { name: /Pin report/ })).toHaveCount(0);
  await expect(lib.getByText('Data Feeds')).toHaveCount(0);

  const invoicedRow = lib.locator('.library-report-row')
    .filter({ hasText: 'Which invoices came through without a PO?' });
  const star = invoicedRow.getByRole('button', { name: 'Pin report' });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await expect(pinnedPanel.getByText('Invoiced', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports')))).toEqual(['invoiced']);

  // Unstar from My favourites updates the library star immediately.
  await pinnedPanel.locator('.library-quick-row').filter({ hasText: 'Invoiced' })
    .getByRole('button', { name: 'Unpin report' }).click();
  await expect(pinnedPanel.getByText('Invoiced', { exact: true })).toHaveCount(0);
  await expect(star).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jod-pinned-reports')))).toEqual([]);
});

test('Preferences spacing visibly applies, persists, themes reload and service requests do not repeat', async ({ page }) => {
  const odataRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/')) odataRequests.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => {
    localStorage.clear();
    globalThis.location.hash = '#/settings/appearance';
  });
  const accessResponse = page.waitForResponse(
    (response) => response.url().includes('/odata/v4/companies/myAccess()'),
    { timeout: 30000 },
  ).catch(() => null);
  await page.reload();
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await accessResponse;
  const panel = page.getByRole('region', { name: 'Settings' });
  await expect(panel.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const requestsBefore = odataRequests.length;

  const densityGroup = panel.getByRole('group', { name: 'Spacing' });
  await expect(densityGroup.getByRole('button', { name: 'Relaxed' })).toHaveAttribute('aria-pressed', 'true');
  await densityGroup.getByRole('button', { name: 'Compact' }).click();
  await expect(panel).toHaveAttribute('data-density', 'compact');
  await expect(panel).toHaveClass(/settings-dense/);
  await expect(page.locator('html')).toHaveAttribute('data-dense', '');
  expect(await page.evaluate(() => localStorage.getItem('jod-density'))).toBe('compact');
  expect(await panel.locator('.settings-options label').first()
    .evaluate((el) => getComputedStyle(el).minHeight)).toBe('52px');
  expect(odataRequests.length).toBe(requestsBefore);

  // The same saved preference applies in All reports and survives reload there.
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const library = page.getByRole('region', { name: 'Reports library' });
  await expect(library).toBeVisible();
  await expect(library).toHaveAttribute('data-density', 'compact');
  await expect(library).toHaveClass(/library-dense/);
  expect(await library.locator('.library-area-card').first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { top: style.paddingTop, left: style.paddingLeft };
  })).toEqual({ top: '14px', left: '15px' });
  expect(odataRequests.length).toBe(requestsBefore);
  await page.reload();
  const reloadedLibrary = page.getByRole('region', { name: 'Reports library' });
  await expect(reloadedLibrary).toHaveAttribute('data-density', 'compact');
  await expect(reloadedLibrary).toHaveClass(/library-dense/);

  // Amounts/Charts save their keys and name only the screens that apply them (AUD-41).
  await page.evaluate(() => { globalThis.location.hash = '#/settings/appearance'; });
  const appearance = page.getByRole('region', { name: 'Settings' });
  await expect(appearance.getByRole('heading', { name: 'Appearance', exact: true })).toBeVisible();
  await appearance.getByRole('group', { name: 'Amounts' }).getByRole('button', { name: 'Exact' }).click();
  await appearance.getByRole('group', { name: 'Charts' }).getByRole('button', { name: 'Bars' }).click();
  expect(await page.evaluate(() => localStorage.getItem('jod-amount-mode'))).toBe('exact');
  expect(await page.evaluate(() => localStorage.getItem('jod-chart-mode'))).toBe('bars');
  await expect(page.locator('html')).toHaveAttribute('data-amount-mode', 'exact');
  await expect(page.locator('html')).toHaveAttribute('data-chart-mode', 'bars');
  await expect(appearance.getByText(/Home and Compare companies apply this choice/)).toBeVisible();
  await expect(appearance.getByText(/Home applies this choice/)).toBeVisible();

  // Theme applies immediately, persists across reload and passes accessibility basics.
  const themeSelect = appearance.getByLabel('Theme');
  await expect(themeSelect).toBeVisible();
  await themeSelect.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('jod-theme'))).toBe('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('region', { name: 'Settings' }).getByLabel('Theme')).toHaveValue('dark');

  // Restore display defaults resets all appearance controls and keys.
  const restoredPanel = page.getByRole('region', { name: 'Settings' });
  await restoredPanel.getByRole('button', { name: 'Restore display defaults' }).click();
  await expect(restoredPanel.getByText('Display preferences restored to defaults.')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).not.toHaveAttribute('data-dense', '');
  await expect(restoredPanel.getByLabel('Theme')).toHaveValue('light');
  await expect(restoredPanel.getByRole('group', { name: 'Spacing' }).getByRole('button', { name: 'Relaxed' }))
    .toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('jod-density'))).toBe('relaxed');
  expect(await page.evaluate(() => localStorage.getItem('jod-amount-mode'))).toBe('compact');
  expect(await page.evaluate(() => localStorage.getItem('jod-chart-mode'))).toBe('line');

  // Changing preferences did not call a financial service again (the reload above is not counted).
  // Compare before the theme reload: capture is impossible across reload, so assert here that
  // restore/theme clicks after the reload made no new odata calls.
  const afterReload = odataRequests.length;
  await restoredPanel.getByRole('group', { name: 'Spacing' }).getByRole('button', { name: 'Compact' }).click();
  await restoredPanel.getByRole('group', { name: 'Amounts' }).getByRole('button', { name: 'Exact' }).click();
  expect(odataRequests.length).toBe(afterReload);
  expect(requestsBefore).toBeGreaterThan(0);
});

test('Reports library settled dark theme has no contrast violations in owned styles', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/reports'; });
  const library = page.getByRole('region', { name: 'Reports library' });
  await expect(library).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Issue #346: wait for the shared theme transition to settle before auditing, instead of
  // sampling intermediate blended colours. No axe rule is disabled or weakened.
  await page.waitForFunction(() => {
    const style = globalThis.getComputedStyle;
    const heading = globalThis.document.querySelector('.library-head h1');
    const card = globalThis.document.querySelector('.library-area-card');
    if (!heading || !card || globalThis.document.documentElement.dataset.theme !== 'dark') return false;
    const running = typeof globalThis.document.getAnimations === 'function'
      ? globalThis.document.getAnimations().some((animation) => animation.playState === 'running')
      : false;
    return !running
      && style(heading).color === 'rgb(240, 245, 255)'
      && style(card).backgroundColor === 'rgb(18, 31, 53)';
  });
  const violations = await library.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map((node) => node.target) }));
  });
  expect(violations).toEqual([]);
});
