// The group partner list on Admin Settings. The settings come from the server; the list and the upload are stood in for,
// so that no spec changes what another reads. Every number is made up.
import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';

const HELD = [{ side: 'SUPPLIER', number: '0000700001', company: '', state: 'PROPOSED', evidence: 'made-up reason',
  changed_by: 'made-up-admin', changed_at: '2026-01-05T10:00:00Z' }];
const FILE = 'side,number,company,state\nSUPPLIER,700001,ZZ01,CONFIRMED\nCUSTOMER,700002,,OUTSIDE\n';

async function open(page, answer) {
  const sent = [];
  let rows = HELD;
  // The approuter hands out the request token; the test server has none in front of it.
  await page.route(/\/odata\/v4\/intercompany-partner-list\/$/, (route) => route.fulfill({ headers: { 'x-csrf-token': 'MADE-UP' }, json: {} }));
  await page.route(/\/odata\/v4\/intercompany-partner-list\/list\(\)$/, (route) => route.fulfill({ json: { value: rows } }));
  await page.route(/\/odata\/v4\/intercompany-partner-list\/upload$/, (route) => {
    sent.push(route.request().postDataJSON());
    if (answer.status !== 200) return route.fulfill(answer);
    rows = [{ ...HELD[0], company: 'ZZ01', state: 'CONFIRMED' },
      { ...HELD[0], side: 'CUSTOMER', number: '0000700002', state: 'OUTSIDE', evidence: '' }];
    return route.fulfill(answer);
  });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Admin'] } }));
  await page.goto('/#/admin/admin-settings');
  const panel = page.getByRole('region', { name: 'Group partner list' });
  await expect(panel).toContainText('1 number: 0 confirmed, 1 proposed, 0 outside the group.');
  return { panel, sent };
}

const choose = (panel) => panel.locator('input[type=file]').setInputFiles({
  name: 'partners.csv', mimeType: 'text/csv', buffer: Buffer.from(FILE),
});

test('a file replaces the partner list after it is confirmed, and the list shows each state', async ({ page }) => {
  const { panel, sent } = await open(page, { status: 200, json: { added: 1, changed: 1, removed: 0, version: 'x' } });
  await choose(panel);
  await expect(panel).toContainText('partners.csv: 2 numbers.');
  await panel.getByRole('button', { name: 'Replace the list' }).click();
  expect(sent).toHaveLength(0);
  await panel.getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(panel.getByRole('status')).toContainText('1 added, 1 changed, 0 removed');
  expect(sent).toEqual([{ csv: FILE }]);
  await panel.getByText('Show the list').click();
  const table = panel.getByRole('region', { name: 'Numbers' });
  await expect(table).toContainText('Outside the group');
  await expect(table).toContainText('made-up reason');
});

test('a refused partner file names the line, and a phone does not scroll sideways', async ({ page }) => {
  const { panel } = await open(page, { status: 400, json: { error: { code: 'PartnerListRefused', message: 'Line 3: the number is not right' } } });
  await choose(panel);
  await panel.getByRole('button', { name: 'Replace the list' }).click();
  await panel.getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Line 3: the number is not right. Nothing was changed.');
  await panel.getByText('Show the list').click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
