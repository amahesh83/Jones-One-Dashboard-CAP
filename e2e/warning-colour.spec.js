// AUD-84: the warning colour was defined nowhere, so the dark theme showed the light theme's amber on a dark panel.
import { test, expect } from '@playwright/test';

async function chooseAll(page) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
}

// The contrast of an element's text with the first solid background behind it (WCAG 2 relative luminance).
const contrast = (locator) => locator.evaluate((element) => {
  const view = element.ownerDocument.defaultView;
  const channels = (color) => (color.startsWith('color(srgb')
    ? color.match(/[\d.]+/g).slice(0, 3).map(Number)
    : color.match(/[\d.]+/g).slice(0, 3).map((value) => Number(value) / 255));
  const luminance = (color) => {
    const [r, g, b] = channels(color).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let behind = element;
  while (behind && view.getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)') behind = behind.parentElement;
  const pair = [luminance(view.getComputedStyle(element).color), luminance(view.getComputedStyle(behind).backgroundColor)];
  return (Math.max(...pair) + 0.05) / (Math.min(...pair) + 0.05);
});

for (const theme of ['light', 'dark']) {
  test(`the Allocation note can be read in the ${theme} theme`, async ({ page }) => {
    await chooseAll(page);
    await page.goto('/#/report/allocation');
    const note = page.locator('.allocation-synthetic');
    await expect(note).toBeVisible();
    // Colours are read once they have changed, not part of the way through a fade.
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
    await page.evaluate((value) => globalThis.document.documentElement.setAttribute('data-theme', value), theme);
    expect(await contrast(note)).toBeGreaterThanOrEqual(4.5);
  });
}
