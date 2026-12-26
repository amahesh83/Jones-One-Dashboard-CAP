// AUD-49: the report currency buttons, search boxes and cards are styled.
// AUD-50: the message on the blue Orders placed card can be read.
import { expect, test } from '@playwright/test';

async function open(page, hash) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
}

const style = (locator, property) => locator.evaluate((el, name) => globalThis.getComputedStyle(el)[name], property);

// The contrast of an element's text against what it sits on: its own background,
// or else every colour of the blue card's gradient, taking the worst.
const contrast = (locator) => locator.evaluate((el) => {
  const parts = (text) => (text.match(/rgba?\([^)]+\)/g) ?? []).map((value) => value.match(/[\d.]+/g).map(Number))
    .filter((value) => value.length < 4 || value[3] === 1);
  const light = ([r, g, b]) => [r, g, b]
    .map((part) => part / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  const own = parts(globalThis.getComputedStyle(el).backgroundColor);
  const behind = own.length ? own : parts(globalThis.getComputedStyle(el.closest('.area-card-primary')).backgroundImage);
  const text = light(parts(globalThis.getComputedStyle(el).color)[0]);
  return Math.min(...behind.map((colour) => {
    const back = light(colour);
    return (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
  }));
});

async function readable(locator) {
  await expect(locator).toBeVisible();
  expect(await contrast(locator)).toBeGreaterThanOrEqual(4.5);
}

test('the chosen currency button stands out and the search box is styled', async ({ page }) => {
  await open(page, '#/report/invoiced');
  const group = page.getByRole('group', { name: 'Currency basis' });
  const chosen = group.locator('button[aria-pressed="true"]');
  const other = group.locator('button[aria-pressed="false"]').first();
  expect(await style(chosen, 'backgroundColor')).not.toBe(await style(other, 'backgroundColor'));
  // Colour alone is too weak a mark: the chosen button also has a border and bolder text.
  expect(await style(chosen, 'borderTopColor')).not.toBe(await style(other, 'borderTopColor'));
  expect(Number(await style(chosen, 'fontWeight'))).toBeGreaterThan(Number(await style(other, 'fontWeight')));
  const search = page.getByRole('searchbox', { name: 'Search loaded rows' });
  expect(await style(search, 'borderTopLeftRadius')).toBe('8px');
});

test('a chart card keeps its contents off its edge', async ({ page }) => {
  await open(page, '#/report/invoiced-by-company');
  const card = page.locator('.invoiced-by-company-chart');
  expect(await style(card, 'paddingLeft')).toBe('20px');
});

const COUNTS = /\/odata\/v4\/po-counts\//;
const refuse = (status, code) => (route) => route.fulfill({ status, json: { error: { code, message: 'Synthetic' } } });

for (const theme of ['light', 'dark']) {
  const start = (page) => page.addInitScript((value) => globalThis.localStorage.setItem('jod-theme', value), theme);
  const card = (page) => page.locator('.area-card-primary');

  test(`the blue card’s figures can be read, ${theme}`, async ({ page }) => {
    await start(page);
    await page.route(COUNTS, (route) => route.fulfill({ json: { version: 1, rows: [{ company_code: 'S001', po_headers: 3, po_lines: 5, date_from: '2026-01-01', date_to: '2026-01-05' }] } }));
    await open(page, '#/area/procurement');
    await readable(card(page).locator('.area-card-head > span').last());
    await readable(card(page).locator('.area-card-big'));
    for (const small of await card(page).locator('.area-card-small').all()) await readable(small);
    await readable(card(page).locator('.area-card-link'));
  });

  test(`the blue card can be read when orders are not published, ${theme}`, async ({ page }) => {
    await start(page);
    await page.route(COUNTS, refuse(424, 'SourceNotPublished'));
    await open(page, '#/area/procurement');
    const message = card(page).locator('.area-state');
    await expect(message).toContainText('Not published yet.');
    await readable(message);
    await readable(message.locator('strong'));
  });

  test(`the blue card’s error and Retry button can be read, ${theme}`, async ({ page }) => {
    await start(page);
    await page.route(COUNTS, refuse(500, 'Synthetic'));
    await open(page, '#/area/procurement');
    const retry = card(page).getByRole('button', { name: 'Retry' });
    await readable(card(page).locator('.area-state'));
    await readable(retry);
    await retry.hover();
    await readable(retry);
  });

  test(`the blue card can be read while loading, ${theme}`, async ({ page }) => {
    await start(page);
    await page.route(COUNTS, () => {});
    await open(page, '#/area/procurement');
    const message = card(page).locator('.area-state');
    await expect(message).toContainText('Loading');
    await readable(message);
  });
}
