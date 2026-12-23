// AUD-49: the report currency buttons, search boxes and cards are styled.
// AUD-50: the message on the blue Orders placed card can be read.
import { expect, test } from '@playwright/test';

async function open(page, hash) {
  await page.goto('/');
  await page.getByRole('region', { name: 'Report filters' }).getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await dialog.getByRole('radio', { name: 'All companies' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await page.evaluate((value) => { globalThis.location.hash = value; }, hash);
}

const style = (locator, property) => locator.evaluate((el, name) => globalThis.getComputedStyle(el)[name], property);

test('the chosen currency button stands out and the search box is styled', async ({ page }) => {
  await open(page, '#/report/invoiced');
  const group = page.getByRole('group', { name: 'Currency basis' });
  const chosen = group.locator('button[aria-pressed="true"]');
  const other = group.locator('button[aria-pressed="false"]').first();
  expect(await style(chosen, 'backgroundColor')).not.toBe(await style(other, 'backgroundColor'));
  expect(await style(other, 'borderTopStyle')).toBe('none');
  const search = page.getByRole('searchbox', { name: 'Search loaded rows' });
  expect(await style(search, 'borderTopLeftRadius')).toBe('8px');
});

test('a chart card keeps its contents off its edge', async ({ page }) => {
  await open(page, '#/report/invoiced-by-company');
  const card = page.locator('.invoiced-by-company-chart');
  expect(await style(card, 'paddingLeft')).toBe('20px');
});

test('the message on the blue Orders placed card is white', async ({ page }) => {
  await page.route(/\/odata\/v4\/po-counts\//, (route) => route.fulfill({
    status: 424, json: { error: { code: 'SourceNotPublished', message: 'Synthetic' } },
  }));
  await open(page, '#/area/procurement');
  const message = page.locator('.area-card-primary .area-state');
  await expect(message).toContainText('Not published yet.');
  expect(await style(message, 'color')).toBe('rgb(255, 255, 255)');
  expect(await style(message.locator('strong'), 'color')).toBe('rgb(255, 255, 255)');
});
