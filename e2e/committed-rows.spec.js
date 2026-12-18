import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 7;
const amount = '-12345678901234567890.123456';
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
  const { lines = rows(3), failNextPage = false, failExportOnce = false, holdNextPage = false } = options;
  const requests = []; const nextPage = gate(); const pendingExport = gate();
  let pageFailed = false; let exportFailed = false; let heldExport = false; let currentVersion = VERSION;
  await page.route(/\/odata\/v4\/committed\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    requests.push({ path, query });
    if (path.endsWith('/Lines')) {
      const skip = Number(query.get('$skip') ?? 0);
      if (holdNextPage && skip && query.get('companies') === 'S001') {
        nextPage.start(); await nextPage.wait;
        try { return await route.fulfill({ json: { value: lines.slice(skip, skip + Number(query.get('$top') ?? 200)) } }); }
        catch { return; }
      }
      if (failNextPage && !pageFailed && skip && query.get('expected_version') === String(VERSION)) {
        pageFailed = true;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published version changed' } } });
      }
      const selected = query.get('companies');
      let scoped = selected === 'all' ? lines : lines.filter((row) => selected.split(',').includes(row.company_code));
      const filter = query.get('$filter')?.match(/document_date ge (\d{4}-\d{2}-\d{2}) and document_date le (\d{4}-\d{2}-\d{2})/);
      if (filter) scoped = scoped.filter((row) => row.document_date >= filter[1] && row.document_date <= filter[2]);
      const companySlice = query.get('$filter')?.match(/company_code eq '([^']+)'/);
      if (companySlice) scoped = scoped.filter((row) => row.company_code === companySlice[1]);
      const versioned = scoped.map((row) => ({ ...row, version: currentVersion }));
      return route.fulfill({ json: { value: versioned.slice(skip, skip + Number(query.get('$top') ?? 200)) } });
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
  await openScope(page);
  if (!companies.length) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) { await page.getByLabel('Posted from').fill('2026-01-01'); await page.getByLabel('Posted to').fill('2026-01-31'); }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.evaluate(() => { globalThis.location.hash = '#/report/committed'; });
  await expect(page.getByRole('region', { name: 'Committed report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('Committed shows exact signed rows by inclusive PO document date and version-pinned CSV/XLSX exports', async ({ page }) => {
  const mock = await mockCommitted(page); await openCommitted(page);
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Synthetic calculation · Finance approval pending · not reconciled to SAP')).toBeVisible();
  await expect(panel.getByText(/selected purchase order dates, with returns reducing the total and currencies kept separate/)).toBeVisible();
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText(/^PO document date, including both boundary dates; the range does not filter posting date/)).toBeVisible();
  await expect(panel.getByText(/not converted or totalled across currencies/)).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('Applied document-date scope: 2026-01-01 to 2026-01-31 inclusive')).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByRole('row', { name: `S001 2026-01-01 4500000010 00010 PO ${amount} BHD -410.000000 JOD` })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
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
      await page.getByRole('button', { name: 'Switch to dark theme' }).click();
      await page.waitForFunction(() => {
        const tab = globalThis.document.querySelector('.report-frame .tab.active');
        return tab && globalThis.getComputedStyle(tab).color === 'rgb(232, 240, 251)';
      });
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
  await expect(panel.getByRole('button', { name: 'More rows' })).toBeVisible();
  await panel.getByRole('button', { name: 'More rows' }).click();
  await expect(panel.getByRole('row', { name: /5000000200/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => path.endsWith('/Lines') && Number(query.get('$skip')) > 0);
  expect(pages).toHaveLength(1); expect(pages[0].query.get('$skip')).toBe('200');
  expect(pages[0].query.get('expected_version')).toBe('7');
  await expect(panel.getByText('Applied document-date scope: All available PO document dates (no dashboard date range selected)')).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
});

test('empty Committed rows stay unknown while an observed zero row remains visible', async ({ page }) => {
  const mock = await mockCommitted(page, { lines: [committedRow(1, { company_code: 'S002' })] });
  await openCommitted(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('No Committed row version was returned for this empty scope.')).toBeVisible();
  await expect(panel.getByText(/does not establish a zero committed amount/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await page.getByRole('button', { name: /S001/ }).first().click(); await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
  await expect(panel.getByText('Data version 7')).toBeVisible(); expect(mock.requests.filter(({ path }) => path.endsWith('/Lines')).at(-1).query.get('companies')).toBe('S002');
});

test('409 on later page or export withholds stale Committed rows and actions', async ({ page }) => {
  await mockCommitted(page, { lines: rows(201, (i) => committedRow(i, { document_key: String(5100000000 + i), document_date: '2026-01-15' })), failNextPage: true });
  await openCommitted(page, { companies: [] }); const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Data version 7')).toBeVisible(); await page.getByRole('tab', { name: 'Rows' }).click(); await panel.getByRole('button', { name: 'More rows' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous rows and actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('button', { name: /Export/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 7')).toBeVisible();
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
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
  const lateResponse = page.waitForResponse((response) => response.url().includes('/exportLines('));
  mock.pendingExport.release(); expect((await lateResponse).status()).toBe(409);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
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
  const panel = page.getByRole('region', { name: 'Committed report' }); await page.getByRole('tab', { name: 'Rows' }).click(); await panel.getByRole('button', { name: 'More rows' }).click(); await mock.nextPage.started;
  await page.getByRole('button', { name: /S001/ }).first().click(); await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.abortedCommittedPages)).toEqual(['200']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Lines')).at(-1).query.get('companies')).toBe('S002'); mock.nextPage.release();
});

test('a company chip slice re-queries Lines on the server and clearing it restores the snapshot rows', async ({ page }) => {
  const mock = await mockCommitted(page); await openCommitted(page);
  const panel = page.getByRole('region', { name: 'Committed report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/committed/Lines?') && response.url().includes('company_code'));
  await panel.getByRole('button', { name: 'Filter rows by company S002' }).click();
  const sliceUrl = new URL((await sliceResponse).url());
  expect(sliceUrl.searchParams.get('$filter')).toBe("document_date ge 2026-01-01 and document_date le 2026-01-31 and company_code eq 'S002'");
  expect(sliceUrl.searchParams.get('expected_version')).toBe('7');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S002 2026-01-31 4500000011 00020 PO 0.000000 BHD 0.000000 JOD' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /4500000010/ })).toHaveCount(0);
  const linesBeforeClear = mock.requests.filter(({ path }) => path.endsWith('/Lines')).length;
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: `S001 2026-01-01 4500000010 00010 PO ${amount} BHD -410.000000 JOD` })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Lines'))).toHaveLength(linesBeforeClear);
});
