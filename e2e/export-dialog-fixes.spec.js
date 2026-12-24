// Focused regression coverage for the shared scoped Export dialog on Invoiced:
// it states scope, coverage, dates, version, basis, ISO currencies, filters,
// exclusions, row count/limit, downloads genuine CSV/XLSX through the real
// authorised API, populates session Downloads history, returns focus on Escape
// and shows 409/422/403 errors honestly without a file. Cancellation aborts an
// in-flight request. Uses only the synthetic e2e server; no SAP data.
import { readFile } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';
import { expect, test } from '@playwright/test';

function unzip(bytes) {
  const files = new Map();
  let at = 0;
  while (bytes.readUInt32LE(at) === 0x04034b50) {
    const crc = bytes.readUInt32LE(at + 14);
    const compressed = bytes.readUInt32LE(at + 18);
    const size = bytes.readUInt32LE(at + 22);
    const nameLen = bytes.readUInt16LE(at + 26);
    const extraLen = bytes.readUInt16LE(at + 28);
    const name = bytes.toString('utf8', at + 30, at + 30 + nameLen);
    const start = at + 30 + nameLen + extraLen;
    const raw = inflateRawSync(bytes.subarray(start, start + compressed));
    expect(raw.length, `${name} size`).toBe(size);
    expect(crc32(raw) >>> 0, `${name} CRC`).toBe(crc);
    files.set(name, raw.toString('utf8'));
    at = start + compressed;
  }
  return files;
}

async function openInvoicedWithAllCompanies(page, { openExportsTab = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Choose scope' }).click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  if (openExportsTab) {
    await page.getByRole('tab', { name: 'Exports' }).click();
    await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  }
}

test('Invoiced Exports opens a scoped accessible dialog; Escape closes it, locks scroll and returns focus', async ({ page }) => {
  await openInvoicedWithAllCompanies(page);
  const exportCsv = page.getByRole('button', { name: 'Export CSV' });
  await expect(exportCsv).toHaveAttribute('aria-haspopup', 'dialog');
  await exportCsv.click();
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(dialog).toBeVisible();

  const text = await dialog.innerText();
  expect(text).toMatch(/Report\s*Invoiced/i);
  expect(text).toMatch(/View \/ dataset\s*Invoiced rows/i);
  expect(text).toMatch(/Selected companies\s*All companies I can access/i);
  expect(text).toMatch(/Coverage and gaps/i);
  expect(text).toMatch(/Effective dates/i);
  expect(text).toMatch(/Data version \d+ \(v\d+\)/i);
  expect(text).toMatch(/Currency basis/i);
  expect(text).toMatch(/Currencies \(ISO 4217\)/i);
  expect(text).toMatch(/Applied filters/i);
  expect(text).toMatch(/Exclusions/i);
  expect(text).toMatch(/Row count\s*\d+ invoice lines|Row count\s*Unknown until/i);
  expect(text).toMatch(/Row limit/i);
  expect(text).toMatch(/500,000 rows maximum/i);
  expect(text).toMatch(/All matching rows in the full company scope/i);
  expect(text).toMatch(/never truncates silently/i);
  expect(text).toMatch(/includes both Document and Local currency columns/i);
  expect(text).toMatch(/Rows slice filters, sorting and on-screen search do not narrow the export/i);
  expect(text).toMatch(/Company names are withheld/i);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'CSV' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Excel' })).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Download Excel' })).toHaveCount(0);

  // Background scroll lock and focus inside the native modal.
  expect(await page.evaluate(() => globalThis.document.documentElement.classList.contains('modal-open'))).toBe(true);
  expect(await dialog.evaluate((node) => node.contains(globalThis.document.activeElement) || node === globalThis.document.activeElement)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.document.documentElement.classList.contains('modal-open'))).toBe(false);
  await expect(exportCsv).toBeFocused();

  // Cancel also closes and returns focus without making a request.
  let requested = false;
  page.on('request', (request) => { if (request.url().includes('/invoiced/exportLines(')) requested = true; });
  await exportCsv.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(exportCsv).toBeFocused();
  expect(requested).toBe(false);
});

test('Active Rows slice filters say on-screen only and the clicked Export Excel preselects Excel', async ({ page }) => {
  await openInvoicedWithAllCompanies(page, { openExportsTab: false });
  const bar = page.locator('.company-bar-row').first();
  await expect(bar).toBeVisible();
  const label = await bar.getAttribute('aria-label');
  const code = /^([A-Z0-9]+)/.exec(label ?? '')?.[1];
  expect(code).toBeTruthy();
  await bar.click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.report-frame-slice-chip').filter({ hasText: `Company: ${code}` })).toBeVisible();

  await page.getByRole('tab', { name: 'Exports' }).click();
  const exportExcel = page.getByRole('button', { name: 'Export Excel' });
  await exportExcel.click();
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(dialog).toBeVisible();
  const text = await dialog.innerText();
  expect(text).toMatch(new RegExp(`Company code: ${code} \\(on-screen only; not applied to export\\)`));
  expect(text).toMatch(/Basis: (Document|Local) \(on-screen only; not applied to export\)/i);
  expect(text).toMatch(/Currency: [A-Z]{3} \(on-screen only; not applied to export\)/i);
  expect(text).toMatch(/Origin: [^;(]+\(on-screen only; not applied to export\)/i);
  expect(text).toMatch(/Row count\s*Unknown until/i);

  // The clicked tab button carries its format into the dialog.
  await expect(dialog.getByRole('radio', { name: 'Excel' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'CSV' })).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Download Excel' })).toBeVisible();
  expect(text).toMatch(/File format\s*Excel workbook \(\.xlsx\)/i);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(exportExcel).toBeFocused();

  // Switching the format control updates the truthful download label.
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'CSV' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeVisible();
  await dialog.getByRole('radio', { name: 'Excel' }).check();
  await expect(dialog.getByRole('button', { name: 'Download Excel' })).toBeVisible();
  await dialog.getByRole('radio', { name: 'CSV' }).check();
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Invoiced dialog downloads genuine version-pinned CSV/XLSX and records session Downloads history only', async ({ page }) => {
  const exportUrls = [];
  page.on('request', (request) => {
    if (request.url().includes('/invoiced/exportLines(')) exportUrls.push(decodeURIComponent(request.url()));
  });
  await openInvoicedWithAllCompanies(page);
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  const storageBefore = await page.evaluate(() => JSON.stringify({
    local: { ...globalThis.localStorage }, session: { ...globalThis.sessionStorage },
  }));

  // CSV through the real authorised export endpoint.
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'CSV' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeVisible();
  const versionMatch = /Data version (\d+)/i.exec(await dialog.innerText());
  expect(versionMatch).not.toBeNull();
  const shownVersion = versionMatch[1];
  const csvEvent = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  const csvDownload = await csvEvent;
  expect(csvDownload.suggestedFilename()).toBe(`jod_invoiced_v${shownVersion}.csv`);
  const csv = await readFile(await csvDownload.path(), 'utf8');
  expect(csv).toContain('# view,Invoiced rows');
  expect(csv).toContain(`# data_version,${shownVersion}`);
  expect(csv).toContain('# row_count,5');
  expect(csv).toContain('S001');
  expect(csv).toContain('S002');
  expect(csv).not.toContain('S003,');
  expect(exportUrls.at(-1)).toContain(`expected_version=${shownVersion}`);
  expect(exportUrls.at(-1)).toContain("format='csv'");
  await expect(dialog).toHaveCount(0);

  // XLSX is a genuine zipped workbook for the same scope/version.
  await page.getByRole('button', { name: 'Export Excel' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Excel' })).toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Download Excel' })).toBeVisible();
  const xlsxEvent = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download Excel' }).click();
  const xlsxDownload = await xlsxEvent;
  expect(xlsxDownload.suggestedFilename()).toBe(`jod_invoiced_v${shownVersion}.xlsx`);
  const xlsxBytes = await readFile(await xlsxDownload.path());
  expect(xlsxBytes.readUInt32LE(0)).toBe(0x04034b50);
  const workbook = unzip(xlsxBytes);
  expect(workbook.get('xl/workbook.xml')).toContain('name="Rows"');
  expect(workbook.get('xl/workbook.xml')).toContain('name="About this export"');
  expect(exportUrls.at(-1)).toContain(`expected_version=${shownVersion}`);
  expect(exportUrls.at(-1)).toContain("format='xlsx'");
  await expect(dialog).toHaveCount(0);

  // The header Downloads control surfaces the session-only request history.
  const downloadsButton = page.getByRole('button', { name: 'Downloads', exact: true });
  await downloadsButton.click();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/downloads');
  await expect(page.getByRole('heading', { name: 'Downloads', exact: true, level: 1 })).toBeVisible();
  const downloadsDialog = page.getByRole('dialog', { name: 'Downloads' });
  await expect(downloadsDialog).toBeVisible();
  const history = downloadsDialog.locator('.downloads-list');
  await expect(history).toContainText(`jod_invoiced_v${shownVersion}.csv`);
  await expect(history).toContainText(`jod_invoiced_v${shownVersion}.xlsx`);
  const historyText = await history.innerText();
  expect(historyText).not.toContain('S001');
  expect(historyText).not.toContain('100.125');
  await page.keyboard.press('Escape');
  await expect(downloadsDialog).toHaveCount(0);
  await expect(downloadsButton).toBeFocused();

  // No financial rows, filenames or blob URLs are persisted in browser storage.
  const storageAfter = await page.evaluate(() => JSON.stringify({
    local: { ...globalThis.localStorage }, session: { ...globalThis.sessionStorage },
  }));
  expect(storageAfter).not.toContain('jod_invoiced');
  expect(storageAfter).not.toContain('100.125');
  expect(storageAfter).not.toContain('blob:');
  expect(JSON.parse(storageAfter).session).toEqual(JSON.parse(storageBefore).session);

  // Reload clears the session list.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Downloads', exact: true, level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
  const afterReload = page.getByRole('dialog', { name: 'Downloads' });
  await expect(afterReload).toBeVisible();
  await expect(afterReload.getByRole('status')).toContainText('No downloads requested in this session.');
  await expect(afterReload.locator('.downloads-list')).toHaveCount(0);
});

test('a 403 export refusal shows a clear permission message and is not retried automatically', async ({ page }) => {
  const requests = [];
  let downloads = 0;
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    requests.push(decodeURIComponent(route.request().url()));
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'Forbidden', message: 'You are not permitted to export this scope' } }),
    });
  });
  page.on('download', () => { downloads += 1; });
  await openInvoicedWithAllCompanies(page);
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect(dialog).toHaveCount(0);
  const denied = page.locator('.report-state-panel[data-state="denied"]').first();
  await expect(denied).toBeVisible();
  await expect(denied).toContainText('Access denied');
  await expect(denied).toContainText(/do not have permission|do not have access/i);
  await page.waitForTimeout(400);
  expect(requests, 'a 403 export is not retried automatically').toHaveLength(1);
  expect(requests[0]).toContain("format='csv'");
  expect(downloads, 'a refused export produces no file').toBe(0);
  await expect(page.locator('.report-state-panel[data-state="stale"]')).toHaveCount(0);
});

test('Invoiced export dialog shows 409/422/403 errors honestly, pins expected_version and cancels in-flight requests', async ({ page }) => {
  let mode = '';
  let releaseHang = null;
  const requests = [];
  await page.route(/\/odata\/v4\/invoiced\/exportLines\(/, async (route) => {
    requests.push(decodeURIComponent(route.request().url()));
    if (mode === '409') {
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published version changed' } }) });
      return;
    }
    if (mode === '422') {
      await route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'TooManyRows', message: 'Too many rows to export; narrow the company or date scope' } }) });
      return;
    }
    if (mode === '403') {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'Forbidden', message: 'You are not permitted to export this scope' } }) });
      return;
    }
    if (mode === 'hang') {
      await new Promise((resolve) => { releaseHang = resolve; });
      await route.fulfill({ status: 200, contentType: 'text/csv', body: 'late,row' }).catch(() => {});
      return;
    }
    await route.continue();
  });

  await openInvoicedWithAllCompanies(page);
  const dialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  const tabExportCsv = page.getByRole('button', { name: 'Export CSV' });
  let downloaded = false;
  page.on('download', () => { downloaded = true; });

  for (const [nextMode, alertPattern] of [
    ['409', /data has changed|version changed|refresh/i],
    ['422', /too many rows|narrow/i],
    ['403', /access denied|not permitted|forbidden/i],
  ]) {
    mode = nextMode;
    downloaded = false;
    await tabExportCsv.click();
    await expect(dialog).toBeVisible();
    const version = /Data version (\d+)/i.exec(await dialog.innerText())?.[1];
    expect(version).toBeTruthy();
    await dialog.getByRole('button', { name: 'Download CSV' }).click();
    const statePanel = page.locator('.report-state-panel').first();
    await expect(statePanel).toBeVisible();
    await expect(statePanel).toContainText(alertPattern);
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(150);
    expect(downloaded, `${nextMode} must not produce a file`).toBe(false);
    expect(requests.at(-1)).toContain(`expected_version=${version}`);
    expect(requests.at(-1)).toContain("format='csv'");
  }

  // Closing the dialog mid-request cancels it with no error alert or file.
  mode = 'hang';
  downloaded = false;
  await tabExportCsv.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Download CSV' }).click();
  await expect.poll(() => Boolean(releaseHang)).toBe(true);
  await expect(dialog.getByRole('status')).toContainText('Preparing CSV export');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  releaseHang?.();
  await page.waitForTimeout(200);
  expect(downloaded).toBe(false);
  await expect(page.locator('.report-state-panel[data-state="error"], .report-state-panel[data-state="denied"], .report-state-panel[data-state="stale"]')).toHaveCount(0);
  await expect(tabExportCsv).toBeFocused();
});
