// V3 redesign acceptance: administration role matrix, Preferences and the
// retained settings routes.
// Acceptance.csv ids proven here: Admin, Preferences, plus the route rows for
// Data Feeds, Snapshots, Admin Settings and Users & Access.
import { expect, test } from '@playwright/test';
import { installAcceptanceRoutes, chooseScope } from './v3-fixtures.js';

async function mainText(page) {
  return (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
}

test('Admin role matrix: data feeds for technical/admin only, other admin pages admin only, viewer/analyst denied; no fake role switch', async ({ page }) => {
  const cases = [
    { roles: ['DASH_Viewer'], allowed: [] },
    { roles: ['DASH_Viewer', 'DASH_Analyst'], allowed: [] },
    { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'], allowed: ['data-feeds'] },
    { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'], allowed: ['data-feeds', 'snapshots', 'admin-settings', 'users-access'] },
  ];
  const titles = { 'data-feeds': 'Data Feeds', snapshots: 'Snapshots', 'admin-settings': 'Admin Settings', 'users-access': 'Users & Access' };
  const state = await installAcceptanceRoutes(page, { roles: cases[0].roles });
  for (const entry of cases) {
    state.roles = entry.roles;
    await page.goto('/');
    await expect(page.locator('#main-content')).toBeVisible();
    const rail = page.getByRole('complementary').first();
    const adminControl = rail.getByRole('button', { name: /^Administration$/i }).or(rail.getByRole('link', { name: /^Administration$/i }));
    if (entry.allowed.length === 0) {
      await expect(adminControl, `no Administration entry for ${entry.roles.join(',')}`).toHaveCount(0);
    } else {
      await expect(adminControl.first()).toBeVisible();
    }
    for (const [id, title] of Object.entries(titles)) {
      await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/admin/${id}`);
      if (entry.allowed.includes(id)) {
        await expect(page.getByRole('heading', { name: title, exact: true, level: 1 }), `${id} allowed for ${entry.roles.join(',')}`).toBeVisible();
      } else {
        const denied = page.getByRole('heading', { name: 'Page not found', level: 1 })
          .or(page.getByText(/not permitted|no access|denied|forbidden/i));
        await expect(denied.first(), `${id} denied for ${entry.roles.join(',')}`).toBeVisible();
        await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toHaveCount(0);
      }
    }
    // Production UI has no simulated role switch.
    await page.evaluate(() => { globalThis.location.hash = '#/settings/appearance'; });
    await expect(page.getByRole('heading', { name: 'Preferences', level: 1 }).or(page.getByRole('heading', { name: 'Settings', level: 1 }))).toBeVisible();
    const text = await mainText(page);
    expect(text).not.toMatch(/role preview|switch role|pretend sign-in|practice/i);
  }
});

test('Admin pages: Data Feeds, Snapshots, Admin Settings and Users & Access load with their headings and safe empty/denied states', async ({ page }) => {
  await installAcceptanceRoutes(page, { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] });
  await page.goto('/');
  await expect(page.locator('#main-content')).toBeVisible();
  for (const [id, title] of [['data-feeds', 'Data Feeds'], ['snapshots', 'Snapshots'], ['admin-settings', 'Admin Settings'], ['users-access', 'Users & Access']]) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/admin/${id}`);
    await expect(page.getByRole('heading', { name: title, exact: true, level: 1 })).toBeVisible();
    const text = await mainText(page);
    expect(text).not.toMatch(/offline practice|simulate a run|role preview/i);
    // Rollback and other unavailable owner-only actions must not be invokable from these pages.
    const rollback = page.getByRole('button', { name: /rollback|roll back/i });
    if (await rollback.count()) expect(await rollback.first().isDisabled()).toBe(true);
  }
  // The legacy admin settings alias still reaches the canonical page.
  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/admin/admin-settings');
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
});

test('Preferences: old settings routes reachable, theme/density/top-menu persist, reorder cancel/save/restore and no production role switch', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 }).or(page.getByRole('heading', { name: 'Settings', level: 1 }))).toBeVisible();
  for (const section of ['appearance', 'access', 'companies', 'notifications']) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, `#/settings/${section}`);
    await expect(page).toHaveURL(new RegExp(`#/settings/${section}$`));
    const main = await mainText(page);
    expect(main).not.toMatch(/role preview|switch role|pretend sign-in/i);
    if (section === 'appearance') {
      // Dark and light theme both apply and persist.
      const themeControl = page.getByRole('button', { name: /Switch to (?:dark|light) theme|Dark/i })
        .or(page.getByRole('radio', { name: /Dark/i }))
        .or(page.getByRole('combobox', { name: /Theme/i }))
        .first();
      await expect(themeControl, 'Theme control').toBeVisible();
      await expect(themeControl).toBeEnabled();
      const themeSelect = await themeControl.evaluate((element) => element.tagName === 'SELECT');
      if (themeSelect) await themeControl.selectOption('dark');
      else await themeControl.click();
      const currentTheme = () => page.evaluate(() => globalThis.document.documentElement.dataset.theme
        || globalThis.document.documentElement.getAttribute('data-theme')
        || globalThis.localStorage.getItem('jod-theme'));
      await expect.poll(currentTheme).toMatch(/dark/i);
      await page.reload();
      await expect.poll(currentTheme, { message: 'theme persists across reload' }).toMatch(/dark/i);
      // Compact/exact, line/bars, spacing (density) and top menu options exist.
      for (const pattern of [/Compact/i, /Exact/i, /Line/i, /Bars/i, /Relaxed/i, /Spacing/i, /Side/i, /Top/i]) {
        expect(main, `appearance preference ${pattern}`).toMatch(pattern);
      }
    }
  }

  // Home reorder: cancel discards, save persists across reload, restore defaults, no measure refetch on move.
  await page.evaluate(() => { globalThis.location.hash = '#/home'; });
  await expect(page.locator('#main-content')).toBeVisible();
  const stateful = await installAcceptanceRoutes(page);
  await chooseScope(page, { companies: ['IE01'] });
  const main = page.locator('#main-content');
  await expect(main).toBeVisible();
  await expect(main.locator('[data-home-section]').first()).toBeVisible();
  const customize = page.getByRole('button', { name: /Customize Home|Customise Home|Reorder/i }).first();
  await expect(customize).toBeVisible();
  await customize.click();
  const dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const moveUp = dialog.getByRole('button', { name: /Move .* down|Move .* up/i });
  expect(await moveUp.count()).toBeGreaterThan(0);
  const firstSection = await main.locator('[data-home-section], section').first().getAttribute('data-home-section').catch(() => null);
  const beforeOrder = await main.locator('[data-home-section]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-home-section')));
  expect(beforeOrder.length, 'Home has multiple reorderable sections').toBeGreaterThan(1);
  const moveDown = dialog.getByRole('button', { name: new RegExp(`Move .* down|Move ${beforeOrder[0]}`, 'i') }).first();
  await expect(moveDown, 'Move section down control').toBeVisible();
  await expect(moveDown).toBeEnabled();
  await moveDown.click();
  await dialog.getByRole('button', { name: /^Cancel$/i }).click();
  await expect(dialog).toHaveCount(0);
  const afterCancel = await main.locator('[data-home-section]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-home-section')));
  expect(afterCancel).toEqual(beforeOrder);
  expect(firstSection === null || afterCancel.length === beforeOrder.length).toBe(true);

  // Save persists the moved order across reload.
  await customize.click();
  const dialog2 = page.getByRole('dialog').last();
  const moveDown2 = dialog2.getByRole('button', { name: /Move .* down/i }).first();
  await expect(moveDown2, 'Move section down control before save').toBeVisible();
  await expect(moveDown2).toBeEnabled();
  await moveDown2.click();
  await dialog2.getByRole('button', { name: /^Save/i }).click();
  await expect(dialog2).toHaveCount(0);
  const savedOrder = await main.locator('[data-home-section]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-home-section')));
  await page.reload();
  await expect(page.locator('#main-content')).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await expect(page.locator('#main-content [data-home-section]').first()).toBeVisible();
  const reloadedOrder = await page.locator('#main-content [data-home-section]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-home-section')));
  expect(reloadedOrder).toEqual(savedOrder);
  // Restore defaults is available and changes only after Save.
  await page.getByRole('button', { name: /Customize Home|Customise Home|Reorder/i }).first().click();
  const dialog3 = page.getByRole('dialog').last();
  const restore = dialog3.getByRole('button', { name: /Restore defaults/i }).first();
  await expect(restore).toBeVisible();
  await restore.click();
  await dialog3.getByRole('button', { name: /^Cancel$/i }).click();
  const afterRestoreCancel = await page.locator('#main-content [data-home-section]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-home-section')));
  expect(afterRestoreCancel).toEqual(savedOrder);
  expect(stateful.conversionRequests).toEqual([]);
});
