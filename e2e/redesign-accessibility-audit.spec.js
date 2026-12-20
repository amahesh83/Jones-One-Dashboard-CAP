// Shared accessibility audit for the Jones One redesign shell and its main
// routes (user brief sections 9/13.5, issue #346): light and dark themes,
// settled theme transitions, full axe runs with no disabled rules, keyboard
// focus and dialog focus return, landmarks/headings/accessible names, nav
// state and reduced-motion support. Synthetic e2e server only.
import { expect as baseExpect, test } from '@playwright/test';
import axe from 'axe-core';

const expect = baseExpect.configure({ timeout: 15_000 });
const VIEWPORT = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'];

test.describe('Redesign shared accessibility audit', () => {
  test.describe.configure({ timeout: 120_000 });

  // Wait for finite CSS transitions/animations to finish. Infinite ambient
  // animations are ignored so this cannot hang on decorative motion. Polling
  // on an interval avoids depending on requestAnimationFrame, which is
  // throttled or paused in headless and background windows.
  async function waitAnimations(page) {
    await page.waitForFunction(() => {
      const running = globalThis.document.getAnimations().filter((animation) => {
        if (animation.playState !== 'running') return false;
        const timing = animation.effect?.getComputedTiming?.();
        const iterations = timing?.iterations ?? 1;
        return Number.isFinite(iterations) && Number.isFinite(timing?.endTime ?? NaN);
      });
      return running.length === 0;
    }, null, { timeout: 10_000, polling: 100 });
  }

  async function settleTransitions(page) {
    await page.waitForTimeout(60);
    await waitAnimations(page);
    // Bounded settle after transitionend for any staggered 160-240ms token
    // changes (issue #346: axe must not sample mid-transition colors).
    await page.waitForTimeout(300);
    await waitAnimations(page);
  }

  function sampleStyles(page) {
    return page.evaluate(() => {
      const selectors = [
        '.topbar', '.search-button', '.theme-button', '.rail-nav .nav-label',
        '.content', '.status-banner', '.filter-bar', '.page-footer',
      ];
      return selectors.map((selector) => {
        const element = globalThis.document.querySelector(selector);
        if (!element) return `${selector}:missing`;
        const style = globalThis.getComputedStyle(element);
        return `${selector}:${style.color}/${style.backgroundColor}/${style.borderColor}`;
      }).join('|');
    });
  }

  async function setTheme(page, theme) {
    const current = await page.evaluate(() => globalThis.document.documentElement.dataset.theme || 'light');
    if (current !== theme) {
      await page.getByRole('button', { name: `Switch to ${theme} theme` }).click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await settleTransitions(page);
    // Confirm computed theme styles have actually settled, not just the
    // data-theme attribute: the sampled surfaces must stay unchanged across a
    // quiet window before axe runs.
    const before = await sampleStyles(page);
    await page.waitForTimeout(320);
    await waitAnimations(page);
    expect(await sampleStyles(page), `computed theme styles settle for ${theme}`).toBe(before);
  }

  async function audit(page, label) {
    if (!(await page.evaluate(() => Boolean(globalThis.axe)))) {
      await page.addScriptTag({ content: axe.source });
    }
    await waitAnimations(page);
    const found = await page.evaluate(async () => {
      const result = await globalThis.axe.run(globalThis.document);
      return result.violations.map(({ id, impact, help, helpUrl, nodes }) => ({
        id,
        impact,
        help,
        helpUrl,
        nodes: nodes.map(({ target, html, failureSummary }) => ({ target, html, failureSummary })),
      }));
    });
    expect(found, `axe violations at ${label}`).toEqual([]);
  }

  async function waitShell(page) {
    await expect(page.locator('.app-shell')).toBeVisible();
    await expect(page.getByText('Unaudited management information')).toBeVisible();
    await settleTransitions(page);
  }

  async function gotoRoute(page, hash) {
    await page.setViewportSize(VIEWPORT);
    await page.goto(`/${hash}`, { timeout: 60_000, waitUntil: 'domcontentloaded' });
    await waitShell(page);
  }

  async function reloadRoute(page) {
    await page.reload({ timeout: 60_000, waitUntil: 'domcontentloaded' });
    await waitShell(page);
  }

  async function focusInside(page, container) {
    return container.evaluate((node) => node.contains(globalThis.document.activeElement));
  }

  async function focusState(page, dialog) {
    return dialog.evaluate((node) => {
      const active = globalThis.document.activeElement;
      return {
        inDialog: Boolean(active && node.contains(active)),
        isDocumentRoot: active === globalThis.document.body || active === globalThis.document.documentElement,
        activeTag: active?.tagName ?? '',
        activeName: active?.getAttribute?.('aria-label') || active?.textContent?.trim().slice(0, 40) || '',
      };
    });
  }

  // Keyboard focus must never land on a control outside the open modal.
  // Native modal <dialog> elements make the page inert; in Chromium a Tab
  // past the last control can momentarily leave activeElement on the
  // document root, which is not a background control and returns to the
  // dialog on the next Tab.
  async function assertFocusNeverOnBackground(page, dialog, label, presses) {
    let insideCount = 0;
    for (let index = 0; index < presses; index += 1) {
      await page.keyboard.press('Tab');
      const state = await focusState(page, dialog);
      expect(
        state.inDialog || state.isDocumentRoot,
        `${label} tab ${index}: background control focused (${state.activeTag} ${state.activeName})`,
      ).toBe(true);
      if (state.inDialog) insideCount += 1;
    }
    expect(insideCount, `${label} returns focus inside the dialog`).toBeGreaterThan(0);
  }

  async function assertNativeModalBackgroundInert(page, dialog, label) {
    const outcome = await dialog.evaluate((node) => {
      const open = node.closest('dialog[open]') ?? node;
      const candidates = [...globalThis.document.querySelectorAll(
        '.sidebar button, .sidebar a, .topbar button, .topbar a, main button, main a, main input, main select',
      )].filter((element) => !open.contains(element) && !element.disabled && element.getClientRects().length > 0);
      const candidate = candidates[0];
      if (!candidate) return 'no-candidate';
      candidate.focus();
      return open.contains(globalThis.document.activeElement)
        || globalThis.document.activeElement === globalThis.document.body
        ? 'blocked'
        : `focused:${candidate.tagName}:${candidate.getAttribute('aria-label') || candidate.textContent.trim().slice(0, 40)}`;
    });
    expect(outcome, `${label}: background control stays inert`).toBe('blocked');
  }

  async function closeWithEscapeAndReturnFocus(page, dialog, opener, label) {
    const firstButton = dialog.getByRole('button').first();
    await firstButton.focus();
    await expect(firstButton, `${label}: focus inside before Escape`).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog, `${label}: Escape closes dialog`).toHaveCount(0);
    await expect(opener, `${label}: Escape returns focus to opener`).toBeFocused();
  }

  async function expectVisibleFocusRing(page, element, label) {
    await expect(element, `${label} focused`).toBeFocused();
    const ring = await element.evaluate((node) => {
      const style = globalThis.getComputedStyle(node);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineColor: style.outlineColor,
      };
    });
    expect(ring.outlineStyle, `${label} outline style`).not.toBe('none');
    expect(parseFloat(ring.outlineWidth), `${label} outline width`).toBeGreaterThanOrEqual(2);
    expect(ring.outlineColor, `${label} outline color`).not.toBe('rgba(0, 0, 0, 0)');
  }

  async function assertLandmarks(page, { heading, h1 }) {
    await expect(page.locator('.skip-link')).toHaveText('Skip to content');
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Registered reports' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Main navigation' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toHaveCount(1);
    await expect(main).toBeVisible();
    const h1s = page.getByRole('heading', { level: 1 });
    await expect(h1s, `single h1 on ${heading}`).toHaveCount(1);
    await expect(h1s).toHaveAccessibleName(heading);
    await expect(page.getByRole('heading', { name: h1 ?? heading, level: 1 })).toBeVisible();
  }

  async function waitNoLoading(page) {
    const timeout = { timeout: 60_000 };
    await expect(page.locator('.area-spinner')).toHaveCount(0, timeout);
    await expect(page.getByText('Loading totals')).toHaveCount(0, timeout);
    await expect(page.getByText('Checking the published incomplete-origin groups')).toHaveCount(0, timeout);
    await expect(page.getByText('Loading company codes')).toHaveCount(0, timeout);
  }

  async function chooseScope(page, codes = ['S001']) {
    await page.locator('.scope-summary').click();
    const popover = page.getByRole('dialog', { name: 'Report scope' });
    await expect(popover).toBeVisible();
    await expect(popover.locator('.scope-form')).toHaveCount(1);
    for (const code of codes) {
      await popover.getByRole('checkbox', { name: new RegExp(`^${code}\\b`) }).check();
    }
    await popover.getByRole('button', { name: 'Show' }).click();
    await expect(popover).toHaveCount(0);
    await expect(page.locator('.scope-summary')).toContainText(codes[0]);
  }

  test('Overview shell passes axe, headings, landmarks, skip link and tab order in both themes', async ({ page }) => {
    await gotoRoute(page, '#/home');
    const primary = page.getByRole('navigation', { name: 'Primary' });

    // Skip link is first in tab order, has a visible focus ring, becomes
    // visible on focus and moves focus to main content.
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expectVisibleFocusRing(page, skip, 'Skip to content');
    await expect(skip).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    // Fresh document starts with focus on the body: tab order is skip link,
    // then the rail controls in document order.
    await reloadRoute(page);
    await page.keyboard.press('Tab');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Tab');
    await expectVisibleFocusRing(page, primary.getByRole('button', { name: 'Overview', exact: true }), 'Overview nav');
    await page.keyboard.press('Tab');
    await expectVisibleFocusRing(page, primary.getByRole('button', { name: /^Action centre/ }), 'Action centre nav');
    await page.keyboard.press('Tab');
    await expectVisibleFocusRing(page, primary.getByRole('button', { name: 'Procurement', exact: true }), 'Procurement nav');

    await expect(primary.getByRole('button', { name: 'Overview', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(primary.getByRole('link', { name: 'All reports' })).toHaveAttribute('href', '#/reports');

    // Toggle semantics: collapsed area toggle omits aria-controls, expands
    // to an existing controlled region and flips its accessible name.
    const procurementToggle = primary.getByRole('button', { name: 'Expand Procurement reports' });
    await expect(procurementToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(procurementToggle).not.toHaveAttribute('aria-controls', /.+/);
    await procurementToggle.click();
    const expandedToggle = primary.getByRole('button', { name: 'Collapse Procurement reports' });
    await expect(expandedToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(expandedToggle).toHaveAttribute('aria-controls', 'area-reports-procurement');
    await expect(page.locator('#area-reports-procurement')).toBeVisible();
    await expandedToggle.click();
    await expect(primary.getByRole('button', { name: 'Expand Procurement reports' }))
      .toHaveAttribute('aria-expanded', 'false');

    for (const theme of THEMES) {
      await setTheme(page, theme);
      await assertLandmarks(page, { heading: 'Business overview' });
      await audit(page, `Overview shell (${theme})`);
    }
  });

  test('All reports, Action centre and Preferences pass axe and expose one h1 and current-section state in both themes', async ({ page }) => {
    const routes = [
      {
        hash: '#/reports',
        heading: 'Reports',
        assertActive: async () => {
          const allReports = page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'All reports' });
          await expect(allReports).toHaveAttribute('aria-current', 'page');
          await expect(allReports).toHaveAttribute('href', '#/reports');
        },
      },
      {
        hash: '#/needs',
        heading: 'Needs you',
        assertActive: async () => {
          const action = page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /^Action centre\b/ });
          await expect(action).toHaveAttribute('aria-current', 'page');
        },
      },
      {
        hash: '#/settings',
        heading: 'Settings',
        assertActive: async () => {
          const settingsNav = page.getByRole('navigation', { name: 'Settings sections' });
          const appearance = settingsNav.getByRole('link', { name: 'Appearance' });
          await expect(appearance).toHaveAttribute('aria-current', 'page');
          await expect(appearance).toHaveAttribute('href', '#/settings/appearance');
        },
      },
    ];

    for (const route of routes) {
      for (const theme of THEMES) {
        await gotoRoute(page, route.hash);
        await setTheme(page, theme);
        await assertLandmarks(page, { heading: route.heading });
        await route.assertActive();
        await audit(page, `${route.heading} route (${theme})`);
      }
    }
  });

  test('Area route keeps active nav/toggle semantics and passes axe in both themes', async ({ page }) => {
    await gotoRoute(page, '#/area/procurement');
    await chooseScope(page, ['S001']);
    await expect(page.getByRole('heading', { level: 1, name: 'Procurement', exact: true })).toBeVisible();
    // Let any panel reads started by the applied scope settle before theming.
    await waitNoLoading(page);
    await settleTransitions(page);
    await waitAnimations(page);

    const primary = page.getByRole('navigation', { name: 'Primary' });
    const areaLabel = primary.getByRole('button', { name: 'Procurement', exact: true });
    const areaToggle = primary.getByRole('button', { name: 'Collapse Procurement reports' });
    await expect(areaLabel).toHaveAttribute('aria-current', 'page');
    await expect(areaToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(areaToggle).toHaveAttribute('aria-controls', 'area-reports-procurement');
    await expect(page.locator('#area-reports-procurement')).toBeVisible();

    for (const theme of THEMES) {
      await setTheme(page, theme);
      await assertLandmarks(page, { heading: 'Procurement' });
      await audit(page, `Procurement area route (${theme})`);
    }
  });

  test('Report route keeps active tree semantics and passes axe in both themes', async ({ page }) => {
    await gotoRoute(page, '#/report/invoiced');
    await chooseScope(page, ['S001']);
    await expect(page.getByRole('heading', { level: 1, name: 'Invoiced', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Invoiced', exact: true })).toBeVisible();
    await waitNoLoading(page);
    await expect(page.getByRole('region', { name: 'Invoiced', exact: true })
      .getByRole('cell', { name: 'BHD' }).first()).toBeVisible({ timeout: 60_000 });
    await settleTransitions(page);

    const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });
    const payablesToggle = reportsNav.getByRole('button', { name: 'Collapse Finance & Payables reports' });
    await expect(payablesToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(payablesToggle).toHaveAttribute('aria-controls', 'area-reports-payables');
    await expect(page.locator('#area-reports-payables')).toBeVisible();
    await expect(page.locator('#area-reports-payables').getByRole('button', { name: 'Invoiced', exact: true }))
      .toHaveAttribute('aria-current', 'page');

    for (const theme of THEMES) {
      await setTheme(page, theme);
      await assertLandmarks(page, { heading: 'Invoiced' });
      await audit(page, `Invoiced report route (${theme})`);
    }
  });

  test('Home filter dialog and command palette pass axe, trap focus and return focus on Escape in both themes', async ({ page }) => {
    for (const theme of THEMES) {
      await gotoRoute(page, '#/home');
      await setTheme(page, theme);

      // Filter dialog: all three segment triggers report the open state and
      // point at the native dialog; initial focus is the company search.
      const filterBar = page.getByRole('region', { name: 'Report filters' });
      const editFilters = filterBar.getByRole('button', { name: 'Edit filters' });
      await editFilters.click();
      const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
      await expect(filterDialog).toBeVisible();
      await expect(filterBar.getByRole('button', { name: /Company/ })).toHaveAttribute('aria-expanded', 'true');
      await expect(filterBar.getByRole('button', { name: /Period/ })).toHaveAttribute('aria-expanded', 'true');
      await expect(filterBar.getByRole('button', { name: /Currency/ })).toHaveAttribute('aria-expanded', 'true');
      await expect(filterDialog.getByLabel('Search companies')).toBeFocused();
      await audit(page, `Dashboard filters dialog (${theme})`);
      await assertNativeModalBackgroundInert(page, filterDialog, `filter dialog (${theme})`);
      await assertFocusNeverOnBackground(page, filterDialog, `filter dialog (${theme})`, 12);
      await closeWithEscapeAndReturnFocus(page, filterDialog, editFilters, `filter dialog (${theme})`);
      await expect(editFilters).toHaveAttribute('aria-expanded', 'false');

      // Command palette: custom aria-modal dialog with its own focus trap and
      // Escape returning focus to the Search opener.
      const searchButton = page.getByRole('button', { name: /Search/ });
      await searchButton.click();
      const palette = page.getByRole('dialog', { name: 'Search pages and actions' });
      await expect(palette).toBeVisible();
      await expect(palette.getByLabel('Search pages and actions')).toBeFocused();
      await audit(page, `Command palette (${theme})`);
      await palette.getByLabel('Search pages and actions').press('Shift+Tab');
      const lastResult = palette.getByRole('button', { name: /Choose report scope/ });
      await expect(lastResult).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(palette.getByLabel('Search pages and actions')).toBeFocused();
      for (let index = 0; index < 12; index += 1) {
        await page.keyboard.press('Tab');
        expect(await focusInside(page, palette), `palette keeps focus (${theme}) tab ${index}`).toBe(true);
      }
      await page.keyboard.press('Escape');
      await expect(palette).toHaveCount(0);
      await expect(searchButton).toBeFocused();
    }
  });

  test('Profile and Downloads modals pass axe, keep focus inside and return focus on Escape in both themes', async ({ page }) => {
    for (const theme of THEMES) {
      await gotoRoute(page, '#/home');
      await setTheme(page, theme);

      const profileButton = page.getByRole('button', { name: /Profile and preferences/ });
      await expect(profileButton).toHaveAccessibleName(/Profile and preferences/);
      await profileButton.click();
      const profileDialog = page.getByRole('dialog', { name: 'My workspace' });
      await expect(profileDialog).toBeVisible();
      await audit(page, `My workspace profile dialog (${theme})`);
      await assertNativeModalBackgroundInert(page, profileDialog, `profile dialog (${theme})`);
      await assertFocusNeverOnBackground(page, profileDialog, `profile dialog (${theme})`, 10);
      await closeWithEscapeAndReturnFocus(page, profileDialog, profileButton, `profile dialog (${theme})`);

      const downloadsButton = page.getByRole('button', { name: 'Downloads', exact: true });
      await downloadsButton.click();
      const downloadsDialog = page.getByRole('dialog', { name: 'Downloads' });
      await expect(downloadsDialog).toBeVisible();
      await audit(page, `Downloads dialog (${theme})`);
      await assertNativeModalBackgroundInert(page, downloadsDialog, `downloads dialog (${theme})`);
      await assertFocusNeverOnBackground(page, downloadsDialog, `downloads dialog (${theme})`, 14);
      await closeWithEscapeAndReturnFocus(page, downloadsDialog, downloadsButton, `downloads dialog (${theme})`);
    }
  });

  test('Scope popover and mobile navigation drawer pass axe and return focus on Escape in both themes', async ({ page }) => {
    for (const theme of THEMES) {
      await gotoRoute(page, '#/report/invoiced');
      await setTheme(page, theme);

      const scopeButton = page.locator('.scope-summary');
      await scopeButton.click();
      const popover = page.getByRole('dialog', { name: 'Report scope' });
      await expect(popover).toBeVisible();
      await expect(popover.locator('.scope-form')).toBeVisible();
      await expect(scopeButton).toHaveAttribute('aria-expanded', 'true');
      await expect(scopeButton).toHaveAttribute('aria-controls', 'scope-popover');
      await expect(popover.getByRole('checkbox', { name: 'All companies I can access' })).toBeFocused();
      await audit(page, `Report scope popover (${theme})`);
      await page.keyboard.press('Escape');
      await expect(popover).toHaveCount(0);
      await expect(scopeButton).toBeFocused();
      await expect(scopeButton).toHaveAttribute('aria-expanded', 'false');

      // Mobile drawer at the phone width: expanded state/controls, first
      // rail control focused, Escape returns focus to the menu button.
      await page.setViewportSize({ width: 390, height: 844 });
      await settleTransitions(page);
      const menuButton = page.getByRole('button', { name: 'Open navigation' });
      await expect(menuButton).toBeVisible();
      await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
      await expect(menuButton).toHaveAttribute('aria-controls', 'primary-nav');
      await menuButton.click();
      await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
      const primary = page.getByRole('navigation', { name: 'Primary' });
      await expect(primary.getByRole('button', { name: 'Overview', exact: true })).toBeFocused();
      await expect(page.locator('.sidebar')).toHaveClass(/menu-open/);
      await settleTransitions(page);
      await audit(page, `Mobile navigation drawer (${theme})`);
      for (let index = 0; index < 8; index += 1) {
        await page.keyboard.press('Tab');
        const active = await page.evaluate(() => ({
          inSidebar: Boolean(globalThis.document.querySelector('.sidebar')?.contains(globalThis.document.activeElement)),
          isMenuButton: globalThis.document.activeElement?.getAttribute('aria-label') === 'Open navigation',
        }));
        expect(active.inSidebar || active.isMenuButton, `mobile drawer focus stays in drawer (${theme}) tab ${index}`).toBe(true);
        if (active.isMenuButton && await menuButton.getAttribute('aria-expanded') === 'false') break;
      }
      if (await menuButton.getAttribute('aria-expanded') === 'true') {
        await page.keyboard.press('Escape');
      }
      await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
      await expect(menuButton).toBeFocused();
      await page.setViewportSize(VIEWPORT);
    }
  });

  test('reduced motion preference disables transitions and theme motion stays axe-clean', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoRoute(page, '#/home');
    const motion = await page.evaluate(() => {
      const selectors = ['button', '.navitem', '.search-button', '.theme-button', '.card', '.filter-bar'];
      return selectors.map((selector) => {
        const element = globalThis.document.querySelector(selector);
        if (!element) return { selector, missing: true };
        const style = globalThis.getComputedStyle(element);
        return {
          selector,
          transitionDuration: style.transitionDuration,
          transitionProperty: style.transitionProperty,
          animationDuration: style.animationDuration,
          animationName: style.animationName,
        };
      });
    });
    for (const entry of motion) {
      expect(entry.missing, `reduced motion element ${entry.selector}`).toBeFalsy();
      const durations = entry.transitionDuration.split(',').map((value) => parseFloat(value));
      expect(durations.every((value) => value === 0), `transition duration off for ${entry.selector}`).toBe(true);
      const animationDurations = entry.animationDuration.split(',').map((value) => parseFloat(value));
      expect(animationDurations.every((value) => value === 0), `animation duration off for ${entry.selector}`).toBe(true);
    }

    // Switching theme with reduced motion must not start any finite animation
    // and the settled page stays clean in both themes.
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const running = await page.evaluate(() => globalThis.document.getAnimations()
      .filter((animation) => animation.playState === 'running')
      .map((animation) => animation.effect?.target?.className ?? ''));
    expect(running, 'reduced motion starts no animations on theme switch').toEqual([]);
    await page.waitForTimeout(100);
    await audit(page, 'Reduced motion dark Overview');
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.waitForTimeout(100);
    await audit(page, 'Reduced motion light Overview');
  });

  test('focus order on report route reaches tab bar and tabs switch panels with arrow keys', async ({ page }) => {
    await gotoRoute(page, '#/report/invoiced');
    await chooseScope(page, ['S001']);
    await expect(page.getByRole('region', { name: 'Invoiced', exact: true })).toBeVisible();
    await waitNoLoading(page);
    await expect(page.getByRole('region', { name: 'Invoiced', exact: true })
      .getByRole('cell', { name: 'BHD' }).first()).toBeVisible({ timeout: 60_000 });

    const overviewTab = page.getByRole('tab', { name: 'Overview' });
    const rowsTab = page.getByRole('tab', { name: 'Rows' });
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true');
    await expect(overviewTab).toHaveAttribute('tabindex', '0');
    await expect(rowsTab).toHaveAttribute('aria-selected', 'false');
    await expect(rowsTab).toHaveAttribute('tabindex', '-1');
    await overviewTab.focus();
    // Move focus with the keyboard so :focus-visible applies, then return.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expectVisibleFocusRing(page, overviewTab, 'Overview tab');
    await page.keyboard.press('ArrowRight');
    await expect(rowsTab).toBeFocused();
    await expect(rowsTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel', { name: 'Rows' })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(overviewTab).toBeFocused();
    await expect(overviewTab).toHaveAttribute('aria-selected', 'true');
  });
});
