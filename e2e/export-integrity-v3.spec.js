// Export/download integrity on the real synthetic server: the browser saves genuine CSV/XLSX
// files, the Downloads dialog is session-only and stores no file bytes/business values, and
// reports with exports are separated from on-screen-only reports without duplicates.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { crc32, inflateRawSync } from 'node:zlib';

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

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const shortcut = (section, title) =>
  section.getByRole('button', { name: new RegExp(`^${escape(title)}\\b`) });

test('downloads are real files, history is session-only and stores no business values', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true })).toBeVisible();
  const chooseScope = page.getByRole('button', { name: 'Choose scope' });
  await expect(chooseScope).toBeVisible();
  await chooseScope.click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.getByLabel('All companies I can access').check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(scopeDialog).toHaveCount(0);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();

  const storageBefore = await page.evaluate(() => ({
    local: { ...globalThis.localStorage }, session: { ...globalThis.sessionStorage },
  }));

  await page.getByRole('button', { name: 'Export CSV' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export Invoiced' });
  await expect(exportDialog).toBeVisible();
  const csvEvent = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download CSV' }).click();
  const csvDownload = await csvEvent;
  expect(csvDownload.suggestedFilename()).toBe('jod_invoiced_v1.csv');
  await expect(exportDialog).toHaveCount(0);
  const csvBytes = await readFile(await csvDownload.path());
  expect([...csvBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const csv = csvBytes.toString('utf8');
  expect(csv).toContain('# data_version,1\r\n');
  expect(csv).toContain('# companies,S001 S002\r\n');
  expect(csv).toContain('# company_names,withheld\r\n');
  expect(csv).toContain('# row_count,5\r\n');
  expect(csv).toContain('# status,unaudited management information\r\n');
  expect(csv).toContain('company_code,posting_date,document_key,line_key');
  expect(csv).not.toContain('Synthetic Company');
  expect(csv).not.toContain('S003,');
  expect(csv.split('\r\n').filter((line) => /^(S001|S002),/.test(line))).toHaveLength(5);

  await page.getByRole('button', { name: 'Export Excel' }).click();
  await expect(exportDialog).toBeVisible();
  const xlsxEvent = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Download Excel' }).click();
  const xlsxDownload = await xlsxEvent;
  expect(xlsxDownload.suggestedFilename()).toBe('jod_invoiced_v1.xlsx');
  await expect(exportDialog).toHaveCount(0);
  const xlsxBytes = await readFile(await xlsxDownload.path());
  expect(xlsxBytes.readUInt32LE(0)).toBe(0x04034b50);
  const xlsx = unzip(xlsxBytes);
  expect(xlsx.get('xl/workbook.xml')).toContain('name="Rows"');
  expect(xlsx.get('xl/workbook.xml')).toContain('name="About this export"');
  expect(xlsx.get('xl/worksheets/sheet1.xml')).toContain('<c><v>100.125</v></c>');
  expect(xlsx.get('xl/worksheets/sheet1.xml')).not.toContain('<f>');

  const downloadsButton = page.getByRole('button', { name: 'Downloads', exact: true });
  await downloadsButton.click();
  const dialog = page.getByRole('dialog', { name: 'Downloads' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Session-only history. File contents are never stored here');
  const history = dialog.locator('.downloads-list');
  await expect(history).toContainText('jod_invoiced_v1.csv');
  await expect(history).toContainText('jod_invoiced_v1.xlsx');
  await expect(history).toContainText('Requested');
  const historyText = await history.innerText();
  for (const secret of ['S001', 'S002', 'Synthetic Company', '100.125', 'MM-2026-5100000001']) {
    expect(historyText, `download history must not show ${secret}`).not.toContain(secret);
  }

  const sections = dialog.locator('.download-shortcuts');
  await expect(sections).toHaveCount(2);
  const withExports = sections.nth(0);
  const onScreenOnly = sections.nth(1);
  for (const title of ['Invoiced', 'Paid', 'Received', 'Down Payment Chains', 'PO counts', 'Down Payment Chain List', 'Allocation']) {
    await expect(shortcut(withExports, title), `${title}: reports with exports`).toBeVisible();
  }
  for (const title of ['People', 'Payables Ageing', 'Spend by supplier class', 'Invoiced by company']) {
    await expect(shortcut(onScreenOnly, title), `${title}: on-screen only`).toBeVisible();
  }
  const titlesOf = async (section) => (await section.locator('button').allInnerTexts())
    .map((text) => text.split('\n')[0].trim());
  const withExportTitles = await titlesOf(withExports);
  const onScreenTitles = await titlesOf(onScreenOnly);
  expect(withExportTitles.filter((title) => onScreenTitles.includes(title))).toEqual([]);
  expect(withExportTitles.length + onScreenTitles.length).toBe(18);

  // Requesting downloads writes nothing to browser storage; only the session list changes.
  const storageAfter = await page.evaluate(() => ({
    local: { ...globalThis.localStorage }, session: { ...globalThis.sessionStorage },
  }));
  expect(storageAfter).toEqual(storageBefore);
  const stored = JSON.stringify(storageAfter);
  expect(stored).not.toContain('jod_invoiced_v1');
  expect(stored).not.toContain('100.125');
  expect(stored).not.toContain('Synthetic Company');

  // Reloading clears the session history (it is never persisted).
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Downloads', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
  const afterReload = page.getByRole('dialog', { name: 'Downloads' });
  await expect(afterReload).toBeVisible();
  await expect(afterReload.getByRole('status')).toContainText('No downloads requested in this session.');
  await expect(afterReload.locator('.downloads-list')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify({ ...globalThis.localStorage, ...globalThis.sessionStorage })))
    .not.toContain('jod_invoiced_v1');
});
