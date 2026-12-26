import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const measures = [
  { measure: 'invoiced', sheet: 'invoiced', title: 'Invoiced', status: 'Synthetic only · not reconciled to SAP', definition: 'PO-based invoiced plus non-PO invoiced.', tooltip: 'Net of credits and reversals.', live_version: 12, live_since: '2026-12-10T10:00:00Z', loaded_at: '2026-12-10T09:00:00Z' },
  { measure: null, sheet: 'people', title: 'People', status: 'Not published', definition: 'No supported measure is published.', tooltip: null, live_version: null, live_since: null, loaded_at: null },
];
const examples = [{ id: 'synthetic-invoiced', measure: 'invoiced', title: 'Invoice credits', intro: 'A small worked example.', company: 'X901',
  lines: [{ document: '7001', date: '2026-01-02', what: 'Invoice', origin: 'PO', amount: '100.125', currency: 'BHD' }, { document: '7002', date: '2026-01-04', what: 'Credit', origin: 'PO', amount: '-20.125', currency: 'BHD' }],
  results: [{ label: 'PO invoices', basis: 'DOCUMENT', origin: 'PO', currency: 'BHD', total: '80.000' }, { label: 'PO invoices', basis: 'LOCAL', origin: 'PO', currency: 'JPY', total: '800' }],
  note: 'Figures are invented and checked against a synthetic parity example.' }];
const policy = { eur_view_on: true, in_force: 'Amounts are shown in the document currency and in the company local currency, side by side. They are never added across currencies.', planned: 'Group EUR is built on the reports that have an EUR view.' };

async function mockInformation(page, overrides = {}) {
  const requests = [];
  for (const [name, value] of Object.entries({ measures: { value: measures }, examples: { value: examples }, currencyPolicy: policy, ...overrides })) {
    await page.route(`**/odata/v4/information/${name}()`, async (route) => {
      requests.push(route.request().url());
      if (typeof value === 'function') return value(route);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
    });
  }
  return requests;
}

async function openInformation(page, requests) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  if (requests) {
    // The Home screen shares information/measures() through data-origin before Information opens;
    // clear those earlier requests so the assertions count only what the Information page calls.
    await expect.poll(() => requests.length).toBeGreaterThan(0);
    requests.length = 0;
  }
  await page.getByRole('button', { name: 'Information and definitions' }).click();
  return page.getByRole('region', { name: 'Information reference' });
}

async function violations(page, region) {
  await page.addScriptTag({ content: axe.source });
  return region.evaluate(async (node) => (await globalThis.axe.run(node)).violations.map((item) => `${item.id}: ${item.description}`));
}

test('Information is global, uses only the three service responses, and preserves exact supplied values', async ({ page }) => {
  const requests = await mockInformation(page);
  const panel = await openInformation(page, requests);
  await expect(page.getByRole('heading', { level: 1, name: 'Information' })).toHaveCount(1);
  await expect(panel.getByText('This page is global. Dashboard company and date selections do not apply.')).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Measure definitions' })).toBeVisible();
  await expect(panel.getByText('Synthetic only · not reconciled to SAP')).toBeVisible();
  await expect(panel.getByText('PO-based invoiced plus non-PO invoiced.')).toBeVisible();
  await expect(panel.locator('.information-measure').first().getByText('Live version').locator('..')).toContainText('12');
  const first = panel.locator('.information-measure').first();
  await expect(first.getByText('Live since').locator('..')).toContainText('10 Dec 2026, 10:00');
  await expect(first.getByText('Data loaded at').locator('..')).toContainText('10 Dec 2026, 09:00');
  const people = panel.locator('.information-measure').filter({ hasText: 'people' });
  await expect(people.getByText('Not available')).toHaveCount(3);
  await expect(panel.getByText('null', { exact: true })).toHaveCount(0);
  const search = panel.getByLabel('Search measures');
  await search.fill('people');
  await expect(panel.locator('.information-measure')).toHaveCount(1);
  await expect(panel.getByText('PO-based invoiced plus non-PO invoiced.')).toHaveCount(0);
  await panel.getByRole('navigation', { name: 'Measure index' }).getByRole('button', { name: 'People' }).click();
  await expect(panel.locator('#information-measure-people h3')).toBeFocused();
  await search.fill('');
  await expect(panel.locator('.information-measure')).toHaveCount(2);
  await panel.locator('.information-example summary').click();
  await expect(panel.getByText('Invented company X901 · synthetic example')).toBeVisible();
  await expect(panel.getByRole('cell', { name: /Input amount: BHD \(20\.125\).*exact source -20\.125/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /Exact result: BHD 80\.000;.*exact source 80\.000/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: /Exact result: JPY 800;.*exact source 800/ })).toBeVisible();
  await expect(panel.getByText('EUR view: On')).toBeVisible();
  await expect(panel.getByText('Amounts are shown in the document currency and in the company local currency, side by side. They are never added across currencies.')).toBeVisible();
  await expect(panel.getByText('Group EUR is built on the reports that have an EUR view.')).toBeVisible();
  await expect(page.locator('.scope-form, .scope-prompt, .scope-summary')).toHaveCount(0);
  await expect.poll(() => requests.length).toBe(3);
  expect(requests.map((url) => new URL(url).pathname).sort()).toEqual([
    '/odata/v4/information/currencyPolicy()', '/odata/v4/information/examples()', '/odata/v4/information/measures()',
  ]);
  expect(requests.every((url) => !new URL(url).search)).toBe(true);

  await page.keyboard.press('Control+k');
  let dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Choose report scope/ })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Information/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Reports' }).click();
  // Wait for the navigation itself to settle: the hashchange handler closes
  // the palette, so reopening it before the Reports library renders races
  // that pending handler and the dialog is torn down mid-fill/click.
  await expect(page.getByRole('region', { name: 'Reports library' })).toBeVisible();
  await expect(page.locator('.report-cards').getByRole('button', { name: 'Information', exact: true })).toHaveCount(0);
  await page.keyboard.press('Control+k');
  // The palette mounts on Ctrl+K and can re-render before it settles; wait for
  // the dialog and its search input to be visible and unique, then re-resolve
  // the input locator before filling so the fill cannot race a detached node.
  dialog = page.getByRole('dialog', { name: 'Search pages and actions' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Search pages and actions')).toHaveCount(1);
  await expect(dialog.getByLabel('Search pages and actions')).toBeVisible();
  await dialog.getByLabel('Search pages and actions').fill('information');
  await expect(dialog.getByRole('button', { name: /Information/ })).toHaveCount(1);
  await dialog.getByRole('button', { name: /Information/ }).click();
  await expect(page.getByRole('region', { name: 'Information reference' })).toBeVisible();
});

test('loading, empty and endpoint error states stay clear without invented publication data', async ({ page }) => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const requests = await mockInformation(page, {
    measures: async (route) => { await held; await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) }); },
    examples: { value: [] },
    currencyPolicy: async (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service unavailable' } }) }),
  });
  const panel = await openInformation(page, requests);
  await expect(panel.locator('.report-state-panel[data-state="loading"]').first()).toBeVisible();
  release();
  await expect(panel.getByText(/No measure definitions were returned/)).toBeVisible();
  await expect(panel.getByText(/No worked examples were returned/)).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText('Synthetic service unavailable');
  await expect(panel.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(requests).toHaveLength(3);
});

test('reference remains keyboard usable and contained at mobile widths in both themes', async ({ page }) => {
  await mockInformation(page);
  const panel = await openInformation(page);
  const summary = panel.locator('.information-example summary');
  await summary.focus();
  await expect(summary).toBeFocused();
  await page.keyboard.press('Enter');
  const inputTable = panel.getByRole('region', { name: 'Invoice credits input lines' });
  await expect(inputTable).toBeVisible();
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(panel).toBeVisible();
      await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true);
      await inputTable.focus();
      await page.keyboard.press('ArrowRight');
      expect(await inputTable.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      expect(await violations(page, panel), `${theme} at ${width}px`).toEqual([]);
      await page.screenshot({ path: `test-results/information-${theme}-${width}.png`, fullPage: true });
    }
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to light theme' }).click();
  }
});
