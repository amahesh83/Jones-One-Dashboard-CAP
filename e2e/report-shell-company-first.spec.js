// Shared report shell Company First acceptance: keyboard tab roving, server
// sort aria-sort, loaded-row search wording, row detail drawer focus return,
// loading skeleton reservation, honest unpublished state, responsive 320/1440
// with no page overflow and a single h1. Synthetic e2e server only; no SAP.
import { expect, test } from '@playwright/test';

async function openInvoicedAll(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.locator('.scope-summary').click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  return page.getByRole('region', { name: 'Invoiced', exact: true });
}

async function pageOverflow(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    return Math.max(
      doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      doc.body.scrollWidth - doc.body.clientWidth,
    );
  });
}

test('report shell tabs rove with arrow/Home/End keys and headers sort on the server from the keyboard', async ({ page }) => {
  const panel = await openInvoicedAll(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const tablist = panel.getByRole('tablist', { name: 'Report views' });
  const overview = tablist.getByRole('tab', { name: 'Overview', exact: true });
  const rowsTab = tablist.getByRole('tab', { name: 'Rows', exact: true });
  const exportsTab = tablist.getByRole('tab', { name: 'Exports', exact: true });
  await expect(overview).toHaveAttribute('aria-selected', 'true');
  await expect(overview).toHaveAttribute('tabindex', '0');
  await expect(rowsTab).toHaveAttribute('tabindex', '-1');
  await overview.focus();
  await page.keyboard.press('ArrowRight');
  await expect(rowsTab).toBeFocused();
  await expect(rowsTab).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('tabpanel')).toHaveCount(1);
  await page.keyboard.press('End');
  await expect(exportsTab).toBeFocused();
  await expect(exportsTab).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(panel.getByRole('tabpanel')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(rowsTab).toBeFocused();
  await expect(rowsTab).toHaveAttribute('aria-selected', 'true');
  await expect(rowsTab).toHaveAttribute('aria-controls', /-panel-rows$/);

  const rows = panel.getByRole('region', { name: 'Rows' });
  const posted = rows.getByRole('columnheader', { name: 'Posted' });
  await expect(posted).toHaveAttribute('aria-sort', 'descending');
  const postedButton = rows.getByRole('button', { name: 'Posted', exact: true });
  await postedButton.focus();
  const ascending = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/invoiced/Lines?')) return false;
    return (new URL(response.url()).searchParams.get('$orderby') ?? '').startsWith('posting_date,');
  });
  await page.keyboard.press('Enter');
  await ascending;
  await expect(posted).toHaveAttribute('aria-sort', 'ascending');
  await expect(rows.getByText(/Sorted by Posted, ascending/)).toBeVisible();
  await expect(rows.getByText(/Searches only the rows loaded on this page/).first()).toBeVisible();
  await exportsTab.focus();
  await page.keyboard.press('Home');
  await expect(tablist.getByRole('tab', { name: 'Overview', exact: true })).toBeFocused();
  await expect(overview).toHaveAttribute('aria-selected', 'true');
});

test('pointer row click focuses that row invoker; the drawer traps focus and Escape returns to it', async ({ page }) => {
  const panel = await openInvoicedAll(page);
  await panel.getByRole('tab', { name: 'Rows', exact: true }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  const firstRow = rows.locator('tbody tr').first();
  const drill = firstRow.locator('.report-rows-drill');
  await expect(drill).toBeVisible();
  // Click a plain data cell, not the drill button: the row handler focuses the
  // row's drill invoker before opening so Escape can restore it.
  await firstRow.locator('td').nth(2).click();
  const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Tab');
  await expect.poll(() => dialog.evaluate((element) => element.contains(globalThis.document.activeElement))).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect.poll(() => dialog.evaluate((element) => element.contains(globalThis.document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(drill).toBeFocused();
});

test('loading rows reserve table height with a skeleton and no zero placeholders', async ({ page }) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/invoiced\/Lines\?/, async (route) => {
    await gate;
    await route.continue();
  });
  try {
    const panel = await openInvoicedAll(page);
    await panel.getByRole('tab', { name: 'Rows', exact: true }).click();
    const rows = panel.getByRole('region', { name: 'Rows' });
    await expect(rows.getByText('Loading rows…')).toBeVisible();
    const skeleton = rows.locator('.report-rows-loading-skeleton');
    await expect(skeleton).toBeVisible();
    const box = await skeleton.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(100);
    await expect(rows.locator('tbody td')).toHaveCount(0);
    await expect(rows.getByText('EUR 0.00')).toHaveCount(0);
  } finally {
    release();
  }
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(panel.getByRole('region', { name: 'Rows' }).getByRole('button', { name: /View details for document/ }).first()).toBeVisible();
});

test('unpublished report state is honest, shows no values and offers no export', async ({ page }) => {
  const unpublished = { error: { code: 'SourceNotPublished', message: 'No active publication for this selection.' } };
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({ status: 424, json: unpublished }));
  await page.route(/\/odata\/v4\/invoiced\/supplierSpend\(/, (route) => route.fulfill({ json: { version: 1, not_published: [], groups: [] } }));
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.locator('.scope-summary').click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Invoiced', exact: true });
  await expect(panel.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.').first()).toBeVisible();
  await expect(panel.getByText(/EUR 0\.00|BHD 0\.00/)).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports', exact: true }).click();
  await expect(panel.getByRole('button', { name: /^Export (CSV|Excel)$/ })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Rows' })).toHaveCount(0);
});

test('report shell fits 320 and 1440 without page overflow, duplicate ids or a second h1', async ({ page }) => {
  const panel = await openInvoicedAll(page);
  for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => pageOverflow(page), { message: `page overflow at ${width}px`, timeout: 15_000 })
      .toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(panel.getByRole('tablist', { name: 'Report views' })).toBeVisible();
    const duplicateIds = await panel.evaluate((element) => {
      const ids = [...element.querySelectorAll('[id]')].map((node) => node.id);
      return ids.filter((id, index) => ids.indexOf(id) !== index);
    });
    expect(duplicateIds, `duplicate ids at ${width}px`).toEqual([]);
  }
  await page.setViewportSize({ width: 320, height: 844 });
  await panel.getByRole('tab', { name: 'Rows', exact: true }).click();
  const rows = panel.getByRole('region', { name: 'Rows' });
  const drill = rows.getByRole('button', { name: /View details for document/ }).first();
  await expect(drill).toBeVisible();
  await drill.click();
  const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box.width).toBeLessThanOrEqual(320);
  expect(box.x).toBeGreaterThanOrEqual(-1);
  await expect.poll(() => pageOverflow(page), { message: 'page overflow with drawer at 320px' }).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(drill).toBeFocused();
});
