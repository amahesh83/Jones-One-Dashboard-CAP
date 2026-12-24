// The shared Rows table with a page's own request (`source`): pages by marker, answers of its own, and a second
// pinned column. No page uses it yet, so the real component is bundled with esbuild into a clean same-origin page,
// with a stand-in request that records what it was asked.
/* global window */
import { expect, test } from '@playwright/test';
import { build, stop } from 'esbuild';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
let bundlePromise;

const harnessBundle = () => (bundlePromise ??= build({
  stdin: {
    contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { ReportRows } from './app/dashboard/report-rows.jsx';

      const wide = ['supplier', 'group', 'ordered', 'received', 'invoiced', 'completed', 'final', 'expected'];
      const columns = [{ key: 'order', label: 'Order' }, { key: 'item', label: 'Item', pinned: true },
        ...wide.map((key) => ({ key, label: 'A long heading for ' + key }))];
      // 60 rows. A marker is the number of the next row.
      const load = async ({ marker, pageSize, sort, filters }) => {
        window.asked.push({ key: window.sourceKey, marker, pageSize, sort: sort.field + ' ' + sort.direction });
        if (window.answer === 'waiting') return { rows: [], notice: 'Transactions not available yet' };
        if (window.answer === 'changed') throw Object.assign(new Error('x'), { code: 'VersionChanged' });
        if (window.answer === 'denied') throw Object.assign(new Error('x'), { status: 403 });
        const from = Number(marker || 0);
        const rows = Array.from({ length: Math.min(pageSize, 60 - from) }, (_, i) => Object.fromEntries(
          columns.map((column) => [column.key, column.key + ' ' + (from + i + 1)])));
        return { rows, total: 60, nextMarker: from + rows.length < 60 ? String(from + rows.length) : '' };
      };
      const root = createRoot(document.getElementById('harness-root'));
      window.show = (key) => {
        window.sourceKey = key;
        root.render(<ReportRows columns={columns} paged rowKey={(row) => row.order}
          sortSpec={{ allowed: ['order'], defaultField: 'order' }} onRefresh={() => { window.refreshed = true; }}
          source={{ key, load, errorText: (error) => (error.status === 403 ? 'You do not have access.' : undefined) }} />);
      };
      window.asked = [];
      window.show('first');
    `,
    resolveDir: repoRoot,
    loader: 'jsx',
    sourcefile: 'report-rows-source-harness.jsx',
  },
  absWorkingDir: repoRoot,
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent',
}).then(async (result) => {
  // The esbuild service child must not outlive the worker (or Playwright's IPC wait hangs).
  await stop();
  return result.outputFiles[0].text;
}));

async function open(page) {
  const bundle = await harnessBundle();
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.document.body.innerHTML = '<div id="harness-root"></div>'; });
  await page.addScriptTag({ content: bundle });
  await expect(page.getByText('Showing 1–50 of 60 rows')).toBeVisible();
}

const asked = (page) => page.evaluate(() => window.asked.map((a) => a.marker));
const button = (page, name) => page.getByRole('button', { name });

test('pages by marker: forward with the answer\'s marker, back with the one already used, and from the start on any change', async ({ page }) => {
  await open(page);
  await page.getByLabel('Rows per page').selectOption('25');
  await expect(page.getByText('Showing 1–25 of 60 rows')).toBeVisible();
  await button(page, 'Next page').click();
  await expect(page.getByText('Showing 26–50 of 60 rows')).toBeVisible();
  await button(page, 'Next page').click();
  await expect(page.getByText('Showing 51–60 of 60 rows')).toBeVisible();
  await expect(button(page, 'Next page')).toBeDisabled();
  await button(page, 'Previous page').click();
  await expect(page.getByText('Showing 26–50 of 60 rows')).toBeVisible();
  await button(page, 'Previous page').click();
  await expect(page.getByText('Showing 1–25 of 60 rows')).toBeVisible();
  await expect(button(page, 'Previous page')).toBeDisabled();
  // The first request is the default page size; choosing 25 asks from the start again.
  expect(await asked(page)).toEqual(['', '', '25', '50', '25', '']);

  // A marker belongs to its sort and to everything behind the key: each change starts at the first page.
  for (const change of [
    () => button(page, /Order/).click(),
    () => page.evaluate(() => window.show('second')),
  ]) {
    await button(page, 'Next page').click();
    await expect(page.getByText('Showing 26–50 of 60 rows')).toBeVisible();
    await change();
    await expect(page.getByText('Showing 1–25 of 60 rows')).toBeVisible();
    expect((await asked(page)).at(-1)).toBe('');
  }
  expect(await page.evaluate(() => window.asked.at(-1))).toMatchObject({ key: 'second', sort: 'order desc' });
  // A marker is dropped with its criteria: coming back to them starts at the first page, not where it was left.
  await button(page, 'Next page').click();
  await expect(page.getByText('Showing 26–50 of 60 rows')).toBeVisible();
  await page.evaluate(() => window.show('third'));
  await expect(page.getByText('Showing 1–25 of 60 rows')).toBeVisible();
  await page.evaluate(() => window.show('second'));
  await expect.poll(() => page.evaluate(() => window.asked.at(-1).key)).toBe('second');
  await expect(page.getByText('Showing 1–25 of 60 rows')).toBeVisible();
  expect((await asked(page)).at(-1)).toBe('');
  // The table's own notes are about the OData services, which this request is not.
  await expect(page.locator('.report-rows-note')).toHaveCount(0);
});

test('an answer that is not rows is said in its own words, never as zero rows', async ({ page }) => {
  await open(page);
  const answer = async (value, key) => {
    await page.evaluate(([v, k]) => { window.answer = v; window.show(k); }, [value, key]);
  };
  await answer('waiting', 'waiting');
  await expect(page.getByText('Transactions not available yet')).toBeVisible();
  await expect(page.getByText(/0 rows|No rows/)).toHaveCount(0);
  await expect(button(page, 'Next page')).toHaveCount(0);

  await answer('denied', 'denied');
  await expect(page.getByRole('alert')).toContainText('You do not have access.');

  await answer('changed', 'changed');
  await expect(page.getByRole('alert')).toContainText('The data has changed');
  await button(page, 'Refresh').click();
  expect(await page.evaluate(() => window.refreshed)).toBe(true);
});

test('order and item stay in view while the table scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  const wrap = page.locator('.report-rows-table-wrap');
  await expect(wrap).toHaveClass(/report-rows-scroll-x/);
  const order = page.locator('tbody tr').first().locator('td').nth(0);
  const item = page.locator('tbody tr').first().locator('td').nth(1);
  const places = async () => [(await order.boundingBox()).x, (await item.boundingBox()).x];
  const before = await places();
  await wrap.evaluate((node) => { node.scrollLeft = node.scrollWidth; });
  await expect.poll(() => wrap.evaluate((node) => node.scrollLeft)).toBeGreaterThan(200);
  const after = await places();
  expect(Math.abs(after[0] - before[0])).toBeLessThan(2);
  expect(Math.abs(after[1] - before[1])).toBeLessThan(2);
  // Beside the first column, not on top of it.
  expect(after[1]).toBeGreaterThanOrEqual(after[0] + (await order.boundingBox()).width - 1);
});
