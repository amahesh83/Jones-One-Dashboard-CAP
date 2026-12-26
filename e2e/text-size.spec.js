// AUD-61: no text on a screen is smaller than 12 px, and the larger text does not push a page sideways.
import { test, expect } from '@playwright/test';
import { AREAS } from '../app/dashboard/areas.js';
import { entries } from '../app/dashboard/registry.js';

const ROUTES = [
  '#/', '#/compare', '#/needs', '#/favourites', '#/reports',
  ...AREAS.map((area) => `#/area/${area.id}`),
  ...entries.map((entry) => entry.path),
  ...entries.filter((entry) => entry.kind === 'report').map((entry) => `${entry.path}/rows`),
];

// Every element that shows words of its own, with a computed size under 12 px.
const tooSmall = () => {
  const found = [];
  for (const element of globalThis.document.body.querySelectorAll('*')) {
    const words = [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!words || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const box = element.getBoundingClientRect();
    // Text kept for screen readers only is clipped to a point.
    if (box.width <= 1 || box.height <= 1) continue;
    const size = Number.parseFloat(globalThis.getComputedStyle(element).fontSize);
    if (size < 11.99) found.push(`${size}px <${element.tagName.toLowerCase()} class="${element.getAttribute('class') ?? ''}"> ${element.textContent.trim().slice(0, 30)}`);
  }
  return found;
};

for (const width of [1440, 768, 390]) {
  test(`no text is smaller than 12 px at ${width} px wide`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    // Each screen is read only once its own reads have ended and stayed ended.
    let open = 0;
    let last = Date.now();
    page.on('request', () => { open += 1; last = Date.now(); });
    for (const event of ['requestfinished', 'requestfailed']) page.on(event, () => { open -= 1; last = Date.now(); });
    const settled = () => expect.poll(() => open === 0 && Date.now() - last > 500, { timeout: 30_000 }).toBe(true);
    await page.goto('/');
    await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
    await page.getByRole('radio', { name: 'All companies' }).check();
    await page.getByRole('button', { name: 'Apply filters' }).click();
    const found = [];
    const sideways = [];
    for (const route of ROUTES) {
      await page.evaluate((hash) => { globalThis.location.hash = hash; }, route);
      last = Date.now();
      await settled();
      for (const line of await page.evaluate(tooSmall)) found.push(`${route} ${line}`);
      const over = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth);
      if (over > 1) sideways.push(`${route} ${over}px`);
    }
    expect(found).toEqual([]);
    expect(sideways).toEqual([]);
  });
}
