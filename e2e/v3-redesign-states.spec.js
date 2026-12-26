// V3 redesign acceptance: availability states, scope race safety, exports and
// the session Downloads history.
// Acceptance.csv ids proven here: Availability, Race, Exports, Downloads.
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  ACCEPTANCE_COMPANIES, installAcceptanceRoutes, chooseScope, openScopePicker, readXlsxWorkbook,
} from './v3-fixtures.js';

async function mainText(page) {
  return (await page.locator('#main-content').innerText()).replace(/\u00a0/g, ' ');
}

async function newMockedPage(page, options = {}) {
  const tab = await page.context().newPage();
  await installAcceptanceRoutes(tab, options);
  await tab.goto('/#/home-classic');
  await expect(tab.locator('#main-content')).toBeVisible();
  return tab;
}

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

test('Availability: unpublished 424, version conflict 409, failed 503 retry and true zero versus empty stay distinct', async ({ page }) => {
  // 424 SourceNotPublished: unavailable, never a fake zero.
  let tab = await newMockedPage(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/invoiced/summary(') || path.includes('/invoiced/supplierSpend(')) {
        await json(route, { error: { code: 'SourceNotPublished', message: 'Invoiced has not been published for this selection' } }, 424);
        return true;
      }
      return false;
    },
  });
  await chooseScope(tab, { companies: ['IE01'] });
  let text = await mainText(tab);
  expect(text).toMatch(/not published|unavailable/i);
  expect(text).not.toMatch(/Invoiced[^\n]{0,30}\b0\.00\b/);
  await tab.close();

  // 503 transient failure keeps successful panels usable and offers retry.
  let attempts = 0;
  tab = await newMockedPage(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/invoiced/summary(')) {
        attempts += 1;
        if (attempts === 1) {
          await json(route, { error: { message: 'Synthetic temporary outage' } }, 503);
          return true;
        }
      }
      return false;
    },
  });
  await chooseScope(tab, { companies: ['IE01'] });
  text = await mainText(tab);
  expect(text).toMatch(/temporary outage|could not|error|unavailable/i);
  const retry = tab.getByRole('button', { name: /retry|refresh/i }).first();
  await expect(retry).toBeVisible();
  // Another panel (Committed) stays usable while Invoiced failed.
  expect(text).toMatch(/Committed/);
  await retry.click();
  await expect.poll(() => attempts).toBeGreaterThan(1);
  await expect.poll(async () => /100(?:\.00)?/.test(await mainText(tab))).toBe(true);
  await tab.close();

  // 409 VersionChanged withholds stale values and offers refresh that loads the new version.
  let conflict = false;
  tab = await newMockedPage(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (conflict && path.includes('/invoiced/summary(')) {
        await json(route, { error: { code: 'VersionChanged', message: 'The published version changed' } }, 409);
        return true;
      }
      return false;
    },
  });
  await chooseScope(tab, { companies: ['IE01'] });
  await expect.poll(async () => /100(?:\.00)?/.test(await mainText(tab))).toBe(true);
  conflict = true;
  await chooseScope(tab, { companies: ['AE01'] });
  text = await mainText(tab);
  expect(text).toMatch(/version changed|refresh/i);
  expect(text).not.toMatch(/200(?:\.00)?/);
  conflict = false;
  const refresh = tab.getByRole('button', { name: /refresh/i }).first();
  await expect(refresh).toBeVisible();
  await refresh.click();
  await expect.poll(async () => /200(?:\.00)?/.test(await mainText(tab))).toBe(true);
  await tab.close();

  // True zero is shown as zero; an empty/no-activity result is not zero.
  const zeroLine = {
    version: 5, company_code: 'IE01', posting_date: '2026-01-15', document_key: 'DD-ZERO-0001', line_key: '001',
    origin: 'PO', event_kind: 'INVOICE', net_document: '0.000000', currency_document: 'EUR',
    net_local: '0.000000', currency_local: 'EUR', reversal_document: '', reversal_line: '',
  };
  tab = await newMockedPage(page, { lines: [zeroLine], unpublished: [] });
  const zeroLoaded = tab.waitForResponse((response) => decodeURIComponent(response.url()).includes('/invoiced/summary(')
    && decodeURIComponent(response.url()).includes('IE01'));
  await chooseScope(tab, { companies: ['IE01'] });
  await zeroLoaded;
  await expect.poll(async () => /\b0\.00\b|\b0\.000000\b/.test(await mainText(tab))).toBe(true);
  text = await mainText(tab);
  expect(text).toMatch(/\b0\.00\b|\b0\.000000\b/);
  const emptyLoaded = tab.waitForResponse((response) => decodeURIComponent(response.url()).includes('/invoiced/summary(')
    && decodeURIComponent(response.url()).includes('AE01'));
  await chooseScope(tab, { companies: ['AE01'] });
  await emptyLoaded;
  await expect.poll(async () => {
    const current = await mainText(tab);
    return /no data|no invoices|empty|no activity/i.test(current) && !/\b0\.00\b|\b0\.000000\b/.test(current);
  }).toBe(true);
  text = await mainText(tab);
  expect(text).toMatch(/no data|no invoices|empty|no activity/i);
  expect(text).not.toMatch(/AED\s*0\.00\b/);
  await tab.close();
});

test('Race: a slow old-company response cannot overwrite the new scope, and revoked access exposes no cached data', async ({ page }) => {
  let releaseOld;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  let held = false;
  let revoked = false;
  const state = await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const decoded = decodeURIComponent(route.request().url());
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (revoked && path.includes('/invoiced/')) {
        await json(route, { error: { code: 'Forbidden', message: 'Access to this company was removed' } }, 403);
        return true;
      }
      if (!held && decoded.includes("companies='IE01'") && path.includes('/invoiced/summary(')) {
        held = true;
        await oldGate;
        await json(route, {
          readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-02-28', not_published: [],
          totals: [{ company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100.00', lines: 1 }],
        });
        return true;
      }
      return false;
    },
  });
  await page.goto('/#/home-classic');
  await chooseScope(page, { companies: ['IE01'] });
  // Switch to AE01 while the IE01 response is still in flight.
  await chooseScope(page, { companies: ['AE01'] });
  await expect.poll(async () => /200(?:\.00)?/.test(await mainText(page))).toBe(true);
  releaseOld();
  await page.waitForTimeout(250);
  let text = await mainText(page);
  expect(text).toContain('AED');
  expect(text).toMatch(/200(?:\.00)?/);
  expect(text).not.toMatch(/100(?:\.00)?\s*EUR/);
  expect(text).not.toMatch(/Synthetic Euro Company One/);

  // Revoke access in the fixture: the next read is refused and old values are no longer shown.
  revoked = true;
  await chooseScope(page, { companies: ['AE01'] });
  await expect.poll(async () => /denied|not permitted|no access|forbidden|403/i.test(await mainText(page))).toBe(true);
  text = await mainText(page);
  expect(text).not.toMatch(/\b200(?:\.00)?\s*AED\b/);
  expect(state.conversionRequests).toEqual([]);
});

test('Exports: export dialog states scope/version/limit, downloads genuine CSV/XLSX, enforces 409/422/403 and never silently truncates', async ({ page }) => {
  let failMode = '';
  const exportRequests = [];
  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const decoded = decodeURIComponent(route.request().url());
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/invoiced/exportLines(')) {
        exportRequests.push(decoded);
        if (failMode === '409') {
          await json(route, { error: { code: 'VersionChanged', message: 'The published version changed' } }, 409);
          return true;
        }
        if (failMode === '422') {
          await json(route, { error: { code: 'TooManyRows', message: 'Too many rows to export; narrow the company or date scope' } }, 422);
          return true;
        }
        if (failMode === '403') {
          await json(route, { error: { code: 'Forbidden', message: 'You are not permitted to export this scope' } }, 403);
          return true;
        }
        // Error modes are simulated above; successful requests fall through to
        // installAcceptanceRoutes, which returns the genuine fixture-built
        // CSV/XLSX (12 columns, currency-scale amounts, provenance notes).
        return false;
      }
      return false;
    },
  });
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  let dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /IE01/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await page.getByRole('tab', { name: 'Exports' }).click();

  // Open the export dialog: it states report, view, companies, dates, version, basis, ISO, filters and limit.
  await page.getByRole('button', { name: /Export CSV/i }).click();
  dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const scopeText = await dialog.innerText();
  expect(scopeText).toMatch(/Invoiced/i);
  expect(scopeText).toMatch(/IE01/);
  expect(scopeText).toMatch(/Document|Company/i);
  expect(scopeText).toMatch(/EUR/);
  expect(scopeText).toMatch(/version\s*\d+|v\d+/i);
  expect(scopeText).toMatch(/5,?000|row limit|maximum/i);
  expect(scopeText).toMatch(/All matching rows|Full company scope|rows? excluded/i);
  expect(scopeText).toMatch(/filter|exclusion|coverage|date/i);
  // Confirm the download (button name may be Export CSV/Download).
  const downloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
  const download = await downloadPromise;
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('IE01,2026-01-15,DD-IE01-2026-0001,001,PO,INVOICE,100.00,EUR,100.00,EUR,,');
  expect(csv).toContain('IE01,2026-02-10,DD-IE01-2026-0002,001,NON_PO,INVOICE,60.00,EUR,60.00,EUR,,');
  expect(csv).not.toMatch(/AE01,|EU02,|EU03,/);
  expect(csv).toContain('# view,Invoiced rows');
  expect(csv).toContain('# companies,IE01');
  expect(csv).toContain('# data_version,5');
  expect(csv).toContain('# row_count,2');
  expect(exportRequests.at(-1)).toContain('expected_version=5');
  expect(download.suggestedFilename()).toMatch(/invoiced.*v5.*\.csv/i);

  // 409 keeps no stale download and asks for a refresh before retrying.
  failMode = '409';
  await page.getByRole('button', { name: /Export CSV/i }).click();
  dialog = page.getByRole('dialog').last();
  await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
  await expect(page.getByText(/version changed|refresh/i).first()).toBeVisible();
  // 422 TooManyRows explains narrowing, not silent truncation.
  failMode = '422';
  const retry = page.getByRole('button', { name: /Export CSV/i }).first();
  if (await retry.isVisible().catch(() => false)) await retry.click();
  dialog = page.getByRole('dialog').last();
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
  }
  await expect(page.getByText(/Too many rows|narrow/i).first()).toBeVisible();

  // XLSX is a genuine workbook: open it as OOXML and verify sheets, headers, values, row count, currency codes and scope.
  failMode = '';
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: /Export Excel/i }).click();
  dialog = page.getByRole('dialog').last();
  const xlsxPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Export Excel|Download Excel|Download/i }).last().click();
  const xlsx = await xlsxPromise;
  const bytes = await readFile(await xlsx.path());
  expect(xlsx.suggestedFilename()).toMatch(/invoiced.*v5.*\.xlsx/i);
  const workbook = readXlsxWorkbook(bytes);
  expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(['Rows', 'About this export']);
  const [rowsSheet, aboutSheet] = workbook.sheets;
  expect(rowsSheet.rows[0], 'workbook header row').toEqual([
    'company_code', 'posting_date', 'document_key', 'line_key', 'origin', 'event_kind', 'net_document',
    'currency_document', 'net_local', 'currency_local', 'reversal_document', 'reversal_line',
  ]);
  expect(rowsSheet.rows.length, 'worksheet rows: header plus the selected company scope').toBe(3);
  expect(rowsSheet.rows.slice(1), 'worksheet values and exact currency-scale amounts').toEqual([
    ['IE01', '2026-01-15', 'DD-IE01-2026-0001', '001', 'PO', 'INVOICE', '100.00', 'EUR', '100.00', 'EUR', '', ''],
    ['IE01', '2026-02-10', 'DD-IE01-2026-0002', '001', 'NON_PO', 'INVOICE', '60.00', 'EUR', '60.00', 'EUR', '', ''],
  ]);
  expect(rowsSheet.rows.slice(1).every((row) => row[7] === 'EUR' && row[9] === 'EUR'), 'currency codes stay attached').toBe(true);
  expect(rowsSheet.rows.flat().some((cell) => /AE01|EU02|EU03|EU04|DD-AE01|DD-EU02/.test(cell)), 'workbook holds only selected company rows').toBe(false);
  const notes = Object.fromEntries(aboutSheet.rows.map(([name, value]) => [name, value]));
  expect(notes).toMatchObject({
    view: 'Invoiced rows', data_version: '5', companies: 'IE01', row_count: '2',
    posting_dates: 'all', company_names: 'withheld',
  });
  // Typed numeric amount cells and text identifiers prove it is a real workbook, not a placeholder.
  const sheetXml = workbook.files['xl/worksheets/sheet1.xml'];
  expect(sheetXml).toContain('<c><v>100.00</v></c>');
  expect(sheetXml).toContain('<t xml:space="preserve">DD-IE01-2026-0001</t>');

  // Denial is explicit and produces no file.
  failMode = '403';
  await page.getByRole('button', { name: /Export CSV/i }).click();
  dialog = page.getByRole('dialog').last();
  let downloaded = false;
  page.once('download', () => { downloaded = true; });
  await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
  await expect(page.getByText(/not permitted|denied|forbidden/i).first()).toBeVisible();
  await page.waitForTimeout(200);
  expect(downloaded).toBe(false);
});

test('Downloads: session history lists requests, clears on reload, re-authorises retries and stores no financial rows locally', async ({ page }) => {
  let allowExport = true;
  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/invoiced/exportLines(')) {
        if (!allowExport) {
          await json(route, { error: { code: 'Forbidden', message: 'Export permission was removed; you are not permitted to export this scope' } }, 403);
          return true;
        }
        return false;
      }
      return false;
    },
  });
  await page.goto('/#/report/invoiced');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  let dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /IE01/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await page.getByRole('button', { name: /Export CSV/i }).click();
  dialog = page.getByRole('dialog').last();
  await expect(dialog).toBeVisible();
  const file = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
  await file;

  // Header Downloads shows the current-session request.
  const downloadsControl = page.getByRole('link', { name: /Downloads/i }).or(page.getByRole('button', { name: /Downloads/i })).first();
  await downloadsControl.click();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/downloads');
  await expect(page.getByRole('heading', { name: 'Downloads', exact: true, level: 1 })).toBeVisible();
  let text = await mainText(page);
  expect(text).toMatch(/Invoiced/i);
  expect(text).toMatch(/jod_invoiced_v5\.csv|Invoiced.*v5|100|2 rows|rows/i);

  // Reload clears the session list; the validated scope and route survive, and
  // no financial rows or object URLs are persisted in browser storage.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Downloads', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.location.hash)).toBe('#/downloads');
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.locator('[data-scope-restore-error="true"]')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const raw = globalThis.sessionStorage.getItem('jod-scope-v1');
    return raw ? JSON.parse(raw) : null;
  })).toEqual({ companies: 'IE01', from: '', to: '', currency: 'company' });
  text = await mainText(page);
  expect(text).not.toContain('DD-IE01-2026-0001');
  const storage = await page.evaluate(() => ({
    local: Object.entries(globalThis.localStorage),
    session: Object.entries(globalThis.sessionStorage),
  }));
  const serialized = JSON.stringify(storage);
  expect(serialized).not.toMatch(/DD-IE01-2026|100\.000000|jod_invoiced|blob:/i);

  // The session history cleared with the reload, while the validated scope
  // stays available for the next report.
  await page.getByRole('button', { name: 'Downloads', exact: true }).click();
  const clearedDownloads = page.getByRole('dialog', { name: 'Downloads' });
  await expect(clearedDownloads).toBeVisible();
  await expect(clearedDownloads.getByRole('status')).toContainText(/No downloads requested in this session/i);
  await expect(clearedDownloads.locator('.downloads-list')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(clearedDownloads).toHaveCount(0);

  // Returning to Invoiced uses the restored IE01 scope without choosing it again.
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-value').first())
    .toContainText('IE01');
  await expect(page.getByText('Choose a scope to continue')).toHaveCount(0);
  await expect.poll(async () => /100(?:\.00)?/.test(await mainText(page))).toBe(true);
  await page.getByRole('tab', { name: 'Exports' }).click();
  allowExport = false;
  const retry = page.getByRole('button', { name: /Download again|Retry/i }).first();
  if (await retry.count()) {
    await retry.click();
    await expect(page.getByText(/not permitted|denied|forbidden/i).first()).toBeVisible();
  } else {
    await page.getByRole('button', { name: /Export CSV/i }).click();
    dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: /Export CSV|Download CSV|Download/i }).last().click();
    await expect(page.getByText(/not permitted|denied|forbidden/i).first()).toBeVisible();
  }
});

test('Scope restore: validated scope survives reload with route/tab/slice; revoked or invalid saved scope is cleared and never becomes All', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await page.goto('/#/report/invoiced/rows?slice=month%3D2026-01');
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  let dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /IE01/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect.poll(() => page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1')))
    .toContain('"companies":"IE01"');
  await expect.poll(async () => /100(?:\.00)?/.test(await mainText(page))).toBe(true);
  const expectedHash = await page.evaluate(() => globalThis.location.hash);
  expect(expectedHash).toBe('#/report/invoiced/rows?slice=month%3D2026-01');

  // Reload validates and restores the saved scope, route hash, tab and slice.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-value').first())
    .toContainText('IE01');
  await expect(page.getByText('Choose a scope to continue')).toHaveCount(0);
  await expect(page.locator('[data-session-expired="true"]')).toHaveCount(0);
  await expect(page.locator('[data-scope-restore-error="true"]')).toHaveCount(0);
  await expect.poll(async () => /100(?:\.00)?/.test(await mainText(page))).toBe(true);
  expect(await page.evaluate(() => {
    const raw = globalThis.sessionStorage.getItem('jod-scope-v1');
    return raw ? JSON.parse(raw) : null;
  })).toEqual({ companies: 'IE01', from: '', to: '', currency: 'company' });

  // Revoked company: restore withholds the scope, clears storage, never asks for All and offers recovery.
  state.companies = state.companies.filter((company) => company.code !== 'IE01');
  const requestsBeforeRevokeReload = state.requests.length;
  await page.reload();
  const notice = page.locator('[data-scope-restore-error="true"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('no longer have access');
  expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1'))).toBeNull();
  await expect(page.getByText('Choose a scope to continue', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-value').first())
    .toContainText('Not selected');
  await expect(page.locator('#main-content')).not.toContainText('All companies I can access');
  const afterRevoked = state.requests.slice(requestsBeforeRevokeReload).map((entry) => decodeURIComponent(entry.url ?? entry));
  expect(afterRevoked.filter((url) => /companies=all\b/.test(url))).toEqual([]);
  expect(afterRevoked.filter((url) => /companies='IE01'|[?&]companies=IE01\b/.test(url))).toEqual([]);
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);

  // Corrupt or incomplete saved scope is also cleared and withheld with a recovery notice.
  state.companies = ACCEPTANCE_COMPANIES;
  for (const raw of [
    '{broken',
    JSON.stringify({ companies: 'AE01', from: '2026-03-01', to: '', currency: 'company' }),
  ]) {
    await page.evaluate((value) => globalThis.sessionStorage.setItem('jod-scope-v1', value), raw);
    const before = state.requests.length;
    await page.reload();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('no longer valid');
    await expect(notice.getByRole('button', { name: 'Change scope' })).toBeVisible();
    expect(await page.evaluate(() => globalThis.sessionStorage.getItem('jod-scope-v1'))).toBeNull();
    await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-value').first())
      .toContainText('Not selected');
    const requests = state.requests.slice(before).map((entry) => decodeURIComponent(entry.url ?? entry));
    expect(requests.filter((url) => /companies=all\b/.test(url))).toEqual([]);
  }

  // Change scope recovery applies a fresh authorised selection on the same route.
  await notice.getByRole('button', { name: 'Change scope' }).click();
  dialog = await openScopePicker(page);
  await dialog.getByRole('checkbox', { name: /AE01/ }).first().check();
  await dialog.getByRole('button', { name: /^(Apply|Show)/i }).last().click();
  await expect(notice).toHaveCount(0);
  expect(await page.evaluate(() => {
    const raw = globalThis.sessionStorage.getItem('jod-scope-v1');
    return raw ? JSON.parse(raw) : null;
  })).toEqual({ companies: 'AE01', from: '', to: '', currency: 'company' });
  await expect(page.getByRole('region', { name: 'Report filters' }).locator('.filter-segment-value').first())
    .toContainText('AE01');
  await expect.poll(async () => /200(?:\.00)?/.test(await mainText(page))).toBe(true);
  expect(await page.evaluate(() => globalThis.location.hash)).toBe(expectedHash);
});
