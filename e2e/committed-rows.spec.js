import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { switchTheme } from './theme-readiness.js';

const VERSION = 7;
const amount = '-12345678901234567890.123456';
// Shared exact renderer exposes the formatted figure plus the exact source in
// each cell's accessible name; rows are matched on the underlying tokens.
const rowPattern = (...parts) => {
  const escape = (part) => String(part).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${parts.map(escape).join('.*')}$`);
};
const signedBhdRow = rowPattern('S001', '1 Jan 2026', '4500000010', '00010', 'PO', amount, 'BHD', '-410.000000', 'JOD');
const committedRow = (index = 0, more = {}) => {
  const samples = [
    ['2026-01-01', '4500000010', '00010', 'PO', amount, 'BHD', '-410.000000', 'JOD'],
    ['2026-01-31', '4500000011', '00020', 'PO', '0.000000', 'BHD', '0.000000', 'JOD'],
    ['2026-02-01', '4500000012', '00030', 'SA', '25.125000', 'EUR', '30.000000', 'USD'],
  ];
  const [document_date, document_key, line_key, category, amount_document, currency_document, amount_local, currency_local] = samples[index] ?? [
    '2026-01-15', String(4600000000 + index), String(index + 1).padStart(5, '0'), 'PO', `${index}.000000`, 'BHD', `${index}.000000`, 'JOD',
  ];
  return { version: VERSION, company_code: index % 2 ? 'S002' : 'S001', document_key, line_key, category, document_date, amount_document, currency_document, amount_local, currency_local, company_name: 'Synthetic company name must stay hidden', ...more };
};
const rows = (count, make = committedRow) => Array.from({ length: count }, (_, index) => make(index));
const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockCommitted(page, options = {}) {
  const { lines = rows(3), failNextPage = false, failExportOnce = false, holdNextPage = false, noCount = false } = options;
  const requests = []; const nextPage = gate(); const pendingExport = gate();
  let pageFailed = false; let exportFailed = false; let heldExport = false; let currentVersion = VERSION;
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    requests.push({ path, query });
    if (path.endsWith('/Lines')) {
      const skip = Number(query.get('$skip') ?? 0);
      const top = Number(query.get('$top') ?? 50);
      if (holdNextPage && skip && query.get('companies') === 'S001') {
        nextPage.start(); await nextPage.wait;
        try {
          const held = lines.slice(skip, skip + top);
          return await route.fulfill({ json: noCount ? { value: held } : { '@odata.count': lines.length, value: held } });
        } catch { return; }
      }
      if (failNextPage && !pageFailed && skip && query.get('expected_version') === String(VERSION)) {
        pageFailed = true;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } });
      }
      const selected = query.get('companies');
      let scoped = selected === 'all' ? lines : lines.filter((row) => selected.split(',').includes(row.company_code));
      const filter = query.get('$filter') ?? '';
      const dateRange = filter.match(/document_date ge (\d{4}-\d{2}-\d{2}) and document_date le (\d{4}-\d{2}-\d{2})/);
      if (dateRange) scoped = scoped.filter((row) => row.document_date >= dateRange[1] && row.document_date <= dateRange[2]);
      const companyEq = /company_code eq '([^']+)'/.exec(filter);
      if (companyEq) scoped = scoped.filter((row) => row.company_code === companyEq[1]);
      const documentCurrencyEq = /currency_document eq '([^']+)'/.exec(filter);
      if (documentCurrencyEq) scoped = scoped.filter((row) => row.currency_document === documentCurrencyEq[1]);
      const localCurrencyEq = /currency_local eq '([^']+)'/.exec(filter);
      if (localCurrencyEq) scoped = scoped.filter((row) => row.currency_local === localCurrencyEq[1]);
      const versioned = scoped.map((row) => ({ ...row, version: currentVersion }));
      const body = { value: versioned.slice(skip, skip + top) };
      if (!noCount) body['@odata.count'] = versioned.length;
      return route.fulfill({ json: body });
    }
    if (path.includes('/exportLines(')) {
      if (options.holdFirstExport && !heldExport) {
        heldExport = true; pendingExport.start(); await pendingExport.wait;
        return route.fulfill({ status: options.heldExportStatus ?? 409, json: { error: { code: options.heldExportStatus === 503 ? 'Unavailable' : 'VersionChanged', message: 'The older snapshot changed' } } });
      }
      if (failExportOnce && !exportFailed) {
        exportFailed = true;
        if (options.bumpVersionOnExportConflict) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } });
      }
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic Committed export' });
    }
    return route.continue();
  });
  return { requests, nextPage, pendingExport };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openCommitted(page, { companies = ['S001', 'S002'], dates = true } = {}) {
  await page.goto('/'); await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/committed'; });
  await openScope(page);
  if (!companies.length) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) { await page.getByLabel('Posted from').fill('2026-01-01'); await page.getByLabel('Posted to').fill('2026-01-31'); }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Committed report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('Committed shows exact signed rows by inclusive PO document date and version-pinned CSV/XLSX exports', async ({ page }) => {
  const mock = await mockCommitted(page); await openCommitted(page);
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Synthetic calculation · Finance approval pending · not reconciled to SAP')).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/selected purchase order dates, with returns reducing the total and currencies kept separate/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText(/^PO document date, including both boundary dates; the range does not filter posting date/)).toBeVisible();
  await expect(panel.getByText(/not converted or totalled across currencies/)).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('Applied document-date scope: 1 Jan 2026 to 31 Jan 2026 inclusive')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: signedBhdRow })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /4500000012/ })).toHaveCount(0);
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/No combined total is shown here/i)).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'View full rows table' })).toBeVisible();
  const read = mock.requests.find(({ path }) => path.endsWith('/Lines'));
  expect(read.query.get('companies')).toBe('S001,S002');
  expect(read.query.get('$filter')).toBe('document_date ge 2026-01-01 and document_date le 2026-01-31');
  expect(read.query.get('$top')).toBe('200'); expect(read.query.get('$skip')).toBe('0');
  expect(read.query.get('expected_version')).toBeNull(); expect(read.query.get('$select')).not.toContain('company_name');

  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await switchTheme(page, 'dark');
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 }); expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const table = panel.getByRole('region', { name: 'Committed rows table' });
      expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
      await table.focus(); await table.press('ArrowRight'); expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
      await table.evaluate((el) => { el.scrollLeft = 0; }); await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({ path: `test-results/committed-${width}-${theme}.png` });
    }
    expect(await violations(panel)).toEqual([]);
  }
  await page.getByRole('tab', { name: 'Exports' }).click();
  for (const [label, format] of [['Export CSV', 'csv'], ['Export Excel', 'xlsx']]) {
    const download = page.waitForEvent('download'); await panel.getByRole('button', { name: label }).click();
    expect((await download).suggestedFilename()).toBe(`jod_committed_v7.${format}`);
  }
  const exports = mock.requests.filter(({ path }) => path.includes('/exportLines(')); expect(exports).toHaveLength(2);
  for (const { path } of exports) {
    expect(path).toContain("companies='S001,S002'"); expect(path).toContain("date_from='2026-01-01'");
    expect(path).toContain("date_to='2026-01-31'"); expect(path).toContain('expected_version=7');
    expect(path).toMatch(/format='(?:csv|xlsx)'/);
  }
});

test('later Committed pages are explicit and pinned to the displayed version', async ({ page }) => {
  const mock = await mockCommitted(page, { lines: rows(201, (i) => committedRow(i, { document_key: String(5000000000 + i), document_date: '2026-01-15' })) });
  await openCommitted(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' });
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  expect(mock.requests.filter(({ path, query }) => path.endsWith('/Lines') && Number(query.get('$skip')) > 0)).toHaveLength(0);
  const sizeResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$top') === '100');
  await panel.getByLabel('Rows per page').selectOption('100');
  await sizeResponse;
  await expect(panel.getByText('Showing 1–100 of 201 rows')).toBeVisible();
  const pageTwo = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '100');
  await panel.getByRole('button', { name: 'Next page' }).click();
  await pageTwo;
  await expect(panel.getByText('Showing 101–200 of 201 rows')).toBeVisible();
  const pageThree = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '200');
  await panel.getByRole('button', { name: 'Next page' }).click();
  await pageThree;
  await expect(panel.getByText('Showing 201–201 of 201 rows')).toBeVisible();
  await expect(panel.getByRole('row', { name: /5000000200/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => path.endsWith('/Lines') && Number(query.get('$skip')) > 0);
  expect(pages.map(({ query }) => query.get('$skip'))).toEqual(['100', '200']);
  for (const { query } of pages) expect(query.get('expected_version')).toBe('7');
  await expect(panel.getByText('Applied document-date scope: All available PO document dates (no dashboard date range selected)')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('empty Committed rows stay unknown while an observed zero row remains visible', async ({ page }) => {
  const mock = await mockCommitted(page, { lines: [committedRow(1, { company_code: 'S002' })] });
  await openCommitted(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('No Committed row version was returned for this empty scope.')).toBeVisible();
  await expect(panel.getByText(/does not establish a zero committed amount/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Committed rows table' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText(/does not establish a zero committed amount/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Committed rows table' })).toHaveCount(0);
  expect(mock.requests.filter(({ path, query }) => path.endsWith('/Lines') && query.get('$count') === 'true')).toHaveLength(0);
  await page.getByRole('button', { name: /S001/ }).first().click(); await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible(); expect(mock.requests.filter(({ path }) => path.endsWith('/Lines')).at(-1).query.get('companies')).toBe('S002');
});

test('409 on later page or export withholds stale Committed rows and actions', async ({ page }) => {
  await mockCommitted(page, { lines: rows(201, (i) => committedRow(i, { document_key: String(5100000000 + i), document_date: '2026-01-15' })), failNextPage: true });
  await openCommitted(page, { companies: [] }); const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Data version 7')).toBeVisible(); await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText('Showing 1–50 of 201 rows')).toBeVisible();
  await panel.getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('alert')).toContainText('The data version changed while this report was loading, paging, or exporting. Previous rows and actions are withheld.');
  await expect(panel.locator('tbody tr')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: /5100000000/ })).toBeVisible();
  await page.unroute(/\/odata\/v4\/committed\//); await mockCommitted(page, { failExportOnce: true });
  await page.getByRole('tab', { name: 'Exports' }).click(); await panel.getByRole('button', { name: 'Export CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows and actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('a delayed old export conflict cannot clear a refreshed Committed view', async ({ page }) => {
  const mock = await mockCommitted(page, { holdFirstExport: true, failExportOnce: true, bumpVersionOnExportConflict: true });
  await openCommitted(page, { companies: ['S001'] }); const panel = page.getByRole('region', { name: 'Committed report' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click(); await mock.pendingExport.started;
  await panel.getByRole('button', { name: 'Export Excel' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows and actions are withheld');
  await panel.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 8')).toBeVisible();
  const lateResponse = page.waitForResponse((response) => response.url().includes('/exportLines('));
  mock.pendingExport.release(); expect((await lateResponse).status()).toBe(409);
  await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
  await expect(panel.getByRole('alert')).toHaveCount(0); await expect(panel.getByText('Data version 8')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('table')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  expect(mock.requests.find(({ path }) => path.includes('/exportLines(')).path).toContain('expected_version=7');
});

test('a delayed export conflict from an old company scope cannot clear the new scope', async ({ page }) => {
  const mock = await mockCommitted(page, { holdFirstExport: true, failExportOnce: true });
  await openCommitted(page, { companies: ['S001'] }); const panel = page.getByRole('region', { name: 'Committed report' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click(); await mock.pendingExport.started;
  await page.getByRole('button', { name: /S001/ }).first().click(); await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  const lateResponse = page.waitForResponse((response) => response.url().includes('/exportLines('));
  mock.pendingExport.release(); expect((await lateResponse).status()).toBe(409);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('button', { name: 'Export CSV' })).toBeVisible();
});

test('a late export 503 cannot overwrite a version conflict or remove refresh', async ({ page }) => {
  const mock = await mockCommitted(page, { holdFirstExport: true, heldExportStatus: 503, failExportOnce: true });
  await openCommitted(page, { companies: ['S001'] }); const panel = page.getByRole('region', { name: 'Committed report' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('button', { name: 'Export CSV' }).click(); await mock.pendingExport.started;
  await panel.getByRole('button', { name: 'Export Excel' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows and actions are withheld');
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  const lateResponse = page.waitForResponse((response) => response.url().includes('/exportLines('));
  mock.pendingExport.release(); expect((await lateResponse).status()).toBe(503);
  await expect(panel.getByRole('alert')).toContainText('Previous rows and actions are withheld');
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
});

test('changing company scope aborts a pending Committed page request', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.abortedCommittedPages = []; const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/committed/Lines?')) {
        const skip = new URL(input, globalThis.location.href).searchParams.get('$skip');
        if (skip !== '0') options?.signal?.addEventListener('abort', () => globalThis.abortedCommittedPages.push(skip), { once: true });
      }
      return originalFetch(input, options);
    };
  });
  const lines = [...rows(201, (i) => committedRow(i, { company_code: 'S001', document_key: String(5200000000 + i), document_date: '2026-01-15' })), committedRow(1, { company_code: 'S002' })];
  const mock = await mockCommitted(page, { lines, holdNextPage: true }); await openCommitted(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' }); await page.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'Next page' }).click(); await mock.nextPage.started;
  await page.getByRole('button', { name: /S001/ }).first().click(); await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.abortedCommittedPages)).toEqual(['50']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Lines')).at(-1).query.get('companies')).toBe('S002'); mock.nextPage.release();
});

test('a company chip slice re-queries Lines on the server and clearing it restores the snapshot rows', async ({ page }) => {
  const mock = await mockCommitted(page); await openCommitted(page);
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && (new URL(response.url()).searchParams.get('$filter') ?? '').includes("company_code eq 'S002'"));
  await panel.getByRole('button', { name: 'Filter rows by company S002' }).click();
  const sliceUrl = new URL((await sliceResponse).url());
  expect(sliceUrl.searchParams.get('$filter')).toBe("document_date ge 2026-01-01 and document_date le 2026-01-31 and company_code eq 'S002'");
  expect(sliceUrl.searchParams.get('expected_version')).toBe('7');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002.*31 Jan 2026.*4500000011.*00020.*PO.*0\.000000.*BHD.*0\.000000.*JOD$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /4500000010/ })).toHaveCount(0);
  const linesBeforeClear = mock.requests.filter(({ path }) => path.endsWith('/Lines')).length;
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: signedBhdRow })).toBeVisible();
  const linesAfterClear = mock.requests.filter(({ path }) => path.endsWith('/Lines'));
  expect(linesAfterClear).toHaveLength(linesBeforeClear + 1);
  expect(linesAfterClear.at(-1).query.get('$filter')).toBe('document_date ge 2026-01-01 and document_date le 2026-01-31');
  expect(linesAfterClear.at(-1).query.get('expected_version')).toBe('7');
});

test('Rows sorts on the server with aria-sort, pages with a truthful total, and offers no free-text search', async ({ page }) => {
  const mock = await mockCommitted(page, { lines: rows(120, (i) => committedRow(i, { document_key: String(5300000000 + i), document_date: '2026-01-15' })) });
  await openCommitted(page, { companies: ['S001', 'S002'], dates: false });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = page.getByRole('region', { name: 'Committed rows', exact: true });
  await expect(rowsRegion.getByText('Showing 1–50 of 120 rows')).toBeVisible();
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 1 of 3');
  await expect(rowsRegion.getByRole('searchbox')).toHaveCount(0);
  await expect(rowsRegion.getByRole('textbox')).toHaveCount(0);
  const firstRequest = mock.requests.find(({ path, query }) => path.endsWith('/Lines') && query.get('$count') === 'true' && query.get('$top') === '50');
  expect(firstRequest.query.get('$orderby')).toBe('document_date desc,company_code,document_key,line_key');
  expect(firstRequest.query.get('$skip')).toBe('0');
  expect(firstRequest.query.get('expected_version')).toBe('7');
  await expect(rowsRegion.getByRole('columnheader', { name: 'PO document date' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rowsRegion.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(rowsRegion.getByText(/Sorted by PO document date, descending/)).toBeVisible();

  const ascRequest = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'document_date,company_code,document_key,line_key');
  await rowsRegion.getByRole('button', { name: 'PO document date' }).click();
  await ascRequest;
  await expect(rowsRegion.getByRole('columnheader', { name: 'PO document date' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(rowsRegion.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');

  const descRequest = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$orderby') === 'document_date desc,company_code,document_key,line_key');
  await rowsRegion.getByRole('button', { name: 'PO document date' }).click();
  await descRequest;
  await expect(rowsRegion.getByRole('columnheader', { name: 'PO document date' })).toHaveAttribute('aria-sort', 'descending');
  await expect(rowsRegion.getByText(/Sorted by PO document date, descending/)).toBeVisible();

  const pageTwo = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$skip') === '50');
  await rowsRegion.getByRole('button', { name: 'Next page' }).click();
  await pageTwo;
  await expect(rowsRegion.getByText('Showing 51–100 of 120 rows')).toBeVisible();
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 2 of 3');

  const resize = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$top') === '25');
  await rowsRegion.getByLabel('Rows per page').selectOption('25');
  await resize;
  await expect(rowsRegion.getByText('Showing 1–25 of 120 rows')).toBeVisible();
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 1 of 5');
});

test('Rows quick chips and currency filters apply on the server with explicit Apply and Clear', async ({ page }) => {
  const mock = await mockCommitted(page, { lines: [
    committedRow(0, { company_code: 'S001', document_date: '2026-01-15', currency_document: 'BHD', currency_local: 'JOD', document_key: 'FILTER-A' }),
    committedRow(1, { company_code: 'S002', document_date: '2026-01-15', currency_document: 'EUR', currency_local: 'USD', document_key: 'FILTER-B' }),
    committedRow(2, { company_code: 'S001', document_date: '2026-01-15', currency_document: 'EUR', currency_local: 'JOD', document_key: 'FILTER-C' }),
  ] });
  await openCommitted(page, { companies: ['S001', 'S002'], dates: false });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = page.getByRole('region', { name: 'Committed rows', exact: true });
  await expect(rowsRegion.getByText(/No free-text search: the service has no text-search contract for these rows/)).toBeVisible();
  await expect(rowsRegion.getByRole('textbox')).toHaveCount(0);
  const linesBefore = mock.requests.filter(({ path }) => path.endsWith('/Lines')).length;
  await rowsRegion.getByRole('group', { name: 'Company filter' }).getByRole('button', { name: 'S001', exact: true }).click();
  await rowsRegion.getByRole('group', { name: 'Document currency filter' }).getByRole('button', { name: 'BHD', exact: true }).click();
  await rowsRegion.getByRole('group', { name: 'Local currency filter' }).getByRole('button', { name: 'JOD', exact: true }).click();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Lines'))).toHaveLength(linesBefore);

  const applied = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === "company_code eq 'S001' and currency_document eq 'BHD' and currency_local eq 'JOD'");
  await rowsRegion.getByRole('button', { name: 'Apply filters' }).click();
  await applied;
  await expect(rowsRegion.getByText(/Applied filters: Company: S001 · Document currency: BHD · Local currency: JOD\./)).toBeVisible();
  await expect(rowsRegion.getByRole('cell', { name: 'FILTER-A' })).toBeVisible();
  await expect(rowsRegion.getByRole('cell', { name: 'FILTER-B' })).toHaveCount(0);

  const cleared = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === null);
  await rowsRegion.getByRole('button', { name: 'Clear filters' }).click();
  await cleared;
  await expect(rowsRegion.getByText(/Applied filters: none\./)).toBeVisible();
  await expect(rowsRegion.getByRole('cell', { name: 'FILTER-B' })).toBeVisible();
});

test('Rows never invents a total when the service returns no count', async ({ page }) => {
  await mockCommitted(page, { lines: rows(50, (i) => committedRow(i, { company_code: 'S001', document_date: '2026-01-15' })), noCount: true });
  await openCommitted(page, { companies: ['S001'], dates: false });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = page.getByRole('region', { name: 'Committed rows', exact: true });
  await expect(rowsRegion.getByText('Showing 50 rows on page 1 · more rows may be available')).toBeVisible();
  await expect(rowsRegion.getByText(/of 50 rows/)).toHaveCount(0);
  await expect(rowsRegion.locator('.report-rows-page-number')).toHaveText('Page 1');
});

test('Rows request errors stay in the rows table and Retry recovers', async ({ page }) => {
  let failNext = false;
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    if (path.endsWith('/Lines')) {
      if (failNext && query.get('$count') === 'true' && query.get('$top') === '50') {
        failNext = false;
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Service temporarily unavailable', code: 'Unavailable' } }) });
      }
      const row = { ...committedRow(0, { company_code: 'S001', document_date: '2026-01-15', document_key: 'RETRY-ROW' }), version: VERSION };
      return route.fulfill({ json: { '@odata.count': 1, value: [row] } });
    }
    return route.continue();
  });
  await openCommitted(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByRole('row', { name: /RETRY-ROW/ })).toBeVisible();
  failNext = true;
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = page.getByRole('region', { name: 'Committed rows', exact: true });
  const alert = rowsRegion.getByRole('alert');
  await expect(alert).toContainText('Committed rows could not be loaded: Service temporarily unavailable.');
  await expect(rowsRegion.getByRole('cell', { name: 'RETRY-ROW' })).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry rows' }).click();
  await expect(rowsRegion.getByRole('cell', { name: 'RETRY-ROW' })).toBeVisible();
  await expect(rowsRegion.getByRole('alert')).toHaveCount(0);
  await expect(rowsRegion.getByText('Showing 1–1 of 1 rows')).toBeVisible();
});

test('a late old sort response cannot overwrite the new sort', async ({ page }) => {
  let releaseOld; let startOld; let oldFinished;
  const oldGate = new Promise((resolve) => { releaseOld = resolve; });
  const oldStarted = new Promise((resolve) => { startOld = resolve; });
  const oldHandlerFinished = new Promise((resolve) => { oldFinished = resolve; });
  const row = (document_key) => ({ ...committedRow(0, { company_code: 'S001', document_date: '2026-01-15', document_key }), version: VERSION });
  let sawAscending = false;
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    if (path.endsWith('/Lines')) {
      const orderby = query.get('$orderby') ?? '';
      if (query.get('$count') === 'true' && orderby === 'document_date,company_code,document_key,line_key') {
        sawAscending = true;
        startOld(); await oldGate;
        try { await route.fulfill({ json: { '@odata.count': 1, value: [row('OLD-LATE-ROW')] } }); } catch { /* the obsolete request is expected to be aborted */ }
        oldFinished(); return;
      }
      const value = sawAscending ? [row('NEW-ROW')] : [row('BASE-ROW')];
      return route.fulfill({ json: { '@odata.count': value.length, value } });
    }
    return route.continue();
  });
  await openCommitted(page, { companies: ['S001'], dates: false });
  await page.getByRole('tab', { name: 'Rows' }).click();
  const rowsRegion = page.getByRole('region', { name: 'Committed rows', exact: true });
  await expect(rowsRegion.getByRole('cell', { name: 'BASE-ROW' })).toBeVisible();
  // Default is document date descending; the first click starts the older ascending response.
  await rowsRegion.getByRole('button', { name: 'PO document date' }).click();
  await oldStarted;
  await rowsRegion.getByRole('button', { name: 'PO document date' }).click();
  await expect(rowsRegion.getByRole('cell', { name: 'NEW-ROW' })).toBeVisible();
  releaseOld(); await oldHandlerFinished;
  await expect(rowsRegion.getByText('OLD-LATE-ROW')).toHaveCount(0);
  await expect(rowsRegion.getByRole('cell', { name: 'NEW-ROW' })).toBeVisible();
});
test('an out-of-scope route company slice is ignored and Committed requests stay inside the applied scope', async ({ page }) => {
  const mock = await mockCommitted(page);
  await openCommitted(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('row', { name: /4500000010/ })).toBeVisible();

  await page.evaluate(() => { globalThis.location.hash = '#/report/committed/rows?slice=company%3DS002'; });
  await expect.poll(() => page.evaluate(() => decodeURIComponent(globalThis.location.hash))).not.toContain('S002');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(page.locator('.report-frame-slice-chip')).toHaveCount(0);
  await expect.poll(() => mock.requests.filter(({ path, query }) => path.endsWith('/Lines')
    && (query.get('$filter') ?? '').includes("company_code eq 'S002'")).length).toBe(0);
  for (const { query } of mock.requests.filter(({ path }) => path.endsWith('/Lines'))) {
    expect(query.get('companies')).toBe('S001');
  }

  const inScope = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?')
    && new URL(response.url()).searchParams.get('$filter') === "company_code eq 'S001'");
  await page.evaluate(() => { globalThis.location.hash = '#/report/committed/rows?slice=company%3DS001'; });
  const inScopeUrl = new URL((await inScope).url());
  expect(inScopeUrl.searchParams.get('companies')).toBe('S001');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('Company S001');
});
