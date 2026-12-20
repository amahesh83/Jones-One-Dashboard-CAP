import { expect } from '@playwright/test';

// Root text tokens from app/dashboard/styles.css. Waiting for these and for
// every CSS transition to finish keeps axe audits out of the mid-transition
// blend where colors are temporarily between themes (issue #346).
export const THEME_ROOT_COLORS = {
  light: 'rgb(20, 35, 64)',
  dark: 'rgb(240, 245, 255)',
};

export async function waitForThemeSettled(page, theme, { timeout = 10000 } = {}) {
  const expectedRootColor = THEME_ROOT_COLORS[theme];
  if (!expectedRootColor) throw new Error(`Unknown theme: ${theme}`);
  await expect.poll(async () => page.evaluate(async ({ expectedTheme, expectedColor }) => {
    const root = globalThis.document.documentElement;
    const applied = root.dataset.theme ?? 'light';
    if (applied !== expectedTheme) return `theme:${applied}`;
    // Advance past the paint that creates the CSS transitions, so a check
    // cannot pass before the transitions have started.
    await new Promise((resolve) => {
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve));
    });
    const normalized = (value) => value.replace(/\s+/g, ' ').trim();
    const rootColor = normalized(globalThis.getComputedStyle(root).color);
    if (rootColor !== expectedColor) return `root-color:${rootColor}`;
    const transitions = globalThis.document.getAnimations({ subtree: true }).filter((animation) =>
      animation.constructor?.name === 'CSSTransition' || 'transitionProperty' in animation);
    const running = transitions.filter((animation) =>
      animation.playState === 'running' || animation.playState === 'pending');
    if (running.length) return `transitions:${running.length}`;
    const activeTab = globalThis.document.querySelector('.report-frame .tab.active');
    if (activeTab) {
      const tabColor = normalized(globalThis.getComputedStyle(activeTab).color);
      if (tabColor !== expectedColor) return `tab-color:${tabColor}`;
    }
    return 'ready';
  }, { expectedTheme: theme, expectedColor: expectedRootColor }), {
    timeout,
    message: `${theme} theme should be fully settled before auditing`,
  }).toBe('ready');
}

export async function switchTheme(page, theme) {
  const current = await page.evaluate(() => globalThis.document.documentElement.dataset.theme ?? 'light');
  if (current !== theme) {
    const label = theme === 'dark' ? 'Switch to dark theme' : 'Switch to light theme';
    await page.getByRole('button', { name: label }).click();
  }
  await waitForThemeSettled(page, theme);
}
