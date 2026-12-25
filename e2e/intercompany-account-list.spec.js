// The account list on Admin Settings. The settings come from the server; the list and the upload are stood in for, so
// that no spec changes what another reads. Every account is made up.
import { Buffer } from 'node:buffer';
import { expect, test } from '@playwright/test';

const HELD = [{ chart: 'ZZZZ', account: '0000000001', nature: 'LOAN', direction: 'PAYABLE', state: 'PROPOSED',
  changed_by: 'made-up-admin', changed_at: '2026-01-05T10:00:00Z' }];
const FILE = 'chart,account,nature,direction,state\nZZZZ,1,OTHER,,CONFIRMED\nZZZZ,2,CLEARING,,CONFIRMED\n';

async function open(page, answer) {
  const sent = [];
  let rows = HELD;
  // The approuter hands out the request token; the test server has none in front of it.
  await page.route(/\/odata\/v4\/intercompany-accounts\/$/, (route) => route.fulfill({ headers: { 'x-csrf-token': 'MADE-UP' }, json: {} }));
  await page.route(/\/odata\/v4\/intercompany-accounts\/list\(\)$/, (route) => route.fulfill({ json: { value: rows } }));
  await page.route(/\/odata\/v4\/intercompany-accounts\/upload$/, (route) => {
    sent.push(route.request().postDataJSON());
    if (answer.status !== 200) return route.fulfill(answer);
    rows = [...HELD, { ...HELD[0], account: '0000000002', nature: 'CLEARING', direction: '', state: 'CONFIRMED' }];
    return route.fulfill(answer);
  });
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({ json: { roles: ['DASH_Admin'] } }));
  await page.goto('/#/admin/admin-settings');
  const panel = page.getByRole('region', { name: 'Intercompany account list' });
  await expect(panel).toContainText('1 account: 0 confirmed, 1 proposed.');
  return { panel, sent };
}

const choose = (panel) => panel.locator('input[type=file]').setInputFiles({
  name: 'accounts.csv', mimeType: 'text/csv', buffer: Buffer.from(FILE),
});

test('a file replaces the list only after it is confirmed', async ({ page }) => {
  const { panel, sent } = await open(page, { status: 200, json: { added: 1, changed: 1, removed: 0, version: 'x' } });
  await choose(panel);
  await panel.getByRole('button', { name: 'Replace the list' }).click();
  expect(sent).toHaveLength(0);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await choose(panel);
  await panel.getByRole('button', { name: 'Replace the list' }).click();
  await panel.getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(panel.getByRole('status')).toContainText('1 added, 1 changed, 0 removed');
  await expect(panel).toContainText('2 accounts');
  expect(sent).toEqual([{ csv: FILE }]);
  await panel.getByText('Show the list').click();
  await expect(panel.getByRole('region', { name: 'Accounts' })).toContainText('Clearing');
});

test('a refused file names the line and changes nothing, and a phone does not scroll sideways', async ({ page }) => {
  const { panel } = await open(page, { status: 400, json: { error: { code: 'AccountListRefused', message: 'Line 2: the chart of accounts is not right' } } });
  await choose(panel);
  await panel.getByRole('button', { name: 'Replace the list' }).click();
  await panel.getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Line 2: the chart of accounts is not right. Nothing was changed.');
  await expect(panel).toContainText('1 account: 0 confirmed, 1 proposed.');
  await panel.getByText('Show the list').click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
