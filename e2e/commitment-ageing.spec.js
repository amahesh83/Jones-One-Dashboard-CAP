import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { switchTheme } from './theme-readiness.js';

const VERSION = 12;
const LONG_AMOUNT = '12345678901234567890.123456';
const coverageRow = (company_code, more = {}) => ({ version: VERSION, company_code, business_date: '2026-12-10', time_zone: 'Europe/London', metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'NB, ZB', included_states: 'OPEN', included_lines: 124, lines_outside_window: 5, lines_truncated: true, company_name: 'Synthetic company name must stay hidden', ...more });
const groupRow = (i = 0, more = {}) => {
  const samples = [
    ['S001', 'DOCUMENT', 'EUR', 'PO', '0-30', LONG_AMOUNT, 2],
    ['S001', 'DOCUMENT', 'EUR', 'PO', '31-60', '-12.340000', 1],
    ['S001', 'LOCAL', 'GBP', 'NB', '61-90', '0.000000', 1],
    ['S002', 'DOCUMENT', 'JPY', 'NB', '91+', '7.125000', 3],
    ['S001', 'DOCUMENT', 'EUR', 'NB', '0-30', '5.000000', 1],
    ['S001', 'DOCUMENT', 'GBP', 'PO', '0-30', '6.000000', 1],
    ['S002', 'DOCUMENT', 'EUR', 'PO', '0-30', '7.000000', 1],
  ];
  const [company_code, basis, currency, category, bucket, open_commitment, lines] = samples[i] ?? [i % 2 ? 'S002' : 'S001', i % 3 ? 'DOCUMENT' : 'LOCAL', i % 2 ? 'EUR' : 'GBP', `SYNTHETIC_${i}`, `${i % 4}`, `${i}.000000`, 1];
  return { version: VERSION, company_code, basis, currency, category, bucket, open_commitment, lines, ...more };
};
const rows = (count, make) => Array.from({ length: count }, (_, i) => make(i));
const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockAgeing(page, options = {}) {
  const coverage = options.coverage ?? [coverageRow('S001'), coverageRow('S002')];
  const groups = options.groups ?? [groupRow(0), groupRow(1), groupRow(2), groupRow(3)];
  const requests = [];
  const initial = gate(); const later = gate(); const pendingExport = gate(); const sliceGate = gate();
  const withCount = Boolean(options.withCount);
  let currentVersion = VERSION; let heldExport = false; let heldSlice = false;
  let failedPage = false; let failedExport = false;
  await page.route(/\/odata\/v4\/commitment-ageing\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    const coverageRead = path.endsWith('/Coverage'); const groupsRead = path.endsWith('/Groups');
    const list = coverageRead || groupsRead; const skip = Number(query.get('$skip') ?? 0);
    requests.push({ path, query });
    if (list) {
      const entity = coverageRead ? 'Coverage' : 'Groups';
      if (options.holdInitial && coverageRead && skip === 0 && requests.filter((r) => r.path.endsWith('/Coverage')).length === 1) { initial.start(); await initial.wait; }
      if (options.failInitial === entity && !skip) return route.fulfill({ status: 500, json: { error: { message: 'Synthetic service failure' } } });
      if (options.holdNextPage && groupsRead && skip && query.get('companies') === 'S001') {
        later.start(); await later.wait;
        try { return await route.fulfill({ json: { value: groups.slice(skip, skip + Number(query.get('$top') ?? 200)) } }); }
        catch { return; }
      }
      if (!failedPage && options.failPage === entity && skip && query.get('expected_version') === String(VERSION)) {
        failedPage = true;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published snapshot changed' } } });
      }
      if (!heldSlice && options.holdSliceContaining && groupsRead && (query.get('$filter') ?? '').includes(options.holdSliceContaining)) {
        heldSlice = true; sliceGate.start(); await sliceGate.wait;
      }
      const selected = query.get('companies'); const source = coverageRead ? coverage : groups;
      let scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
      if (groupsRead) {
        for (const match of (query.get('$filter') ?? '').matchAll(/(company_code|basis|currency|category|bucket) eq '((?:[^']|'')*)'/g)) {
          const value = match[2].replaceAll("''", "'");
          scoped = scoped.filter((row) => String(row[match[1]]) === value);
        }
      }
      const versioned = scoped.map((row) => ({ ...row, version: currentVersion }));
      const payload = { value: versioned.slice(skip, skip + Number(query.get('$top') ?? 200)) };
      if (withCount && query.get('$count') === 'true') payload['@odata.count'] = versioned.length;
      return route.fulfill({ json: payload });
    }
    if (path.includes('/export')) {
      if (!heldExport && options.holdExport && path.includes(`/export${options.holdExport}(`)) {
        heldExport = true; pendingExport.start(); await pendingExport.wait;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The old snapshot changed' } } });
      }
      if (!failedExport && options.failExport && path.includes(`/export${options.failExport}(`)) {
        failedExport = true;
        if (options.bumpVersionOnExportConflict) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'The published snapshot changed' } } });
      }
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic Commitment Ageing export' });
    }
    return route.continue();
  });
  return { requests, initial, later, pendingExport, sliceGate };
}

async function openFilterDialog(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  return filterDialog;
}

async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  return openFilterDialog(page);
}

async function openAgeing(page, companies = ['S001', 'S002'], dates = true) {
  await page.goto('/'); await expect(page.getByText('Unaudited management information')).toBeVisible();
  const dialog = await openScope(page);
  if (!companies.length) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    for (const company of companies) await dialog.getByRole('checkbox', { name: company }).check();
  }
  if (dates) {
    await dialog.getByLabel('Period').selectOption('Custom');
    await dialog.getByLabel('Posted from').fill('2026-01-01');
    await dialog.getByLabel('Posted to').fill('2026-03-31');
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => { globalThis.location.hash = '#/report/commitment-ageing'; });
  await expect(page.getByRole('region', { name: 'Commitment Ageing report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('exact coverage and signed groups, scope, accessibility, responsive tables and version-pinned exports', async ({ page }) => {
  const chartGroups = [groupRow(4), groupRow(0), groupRow(1), groupRow(5), groupRow(2), groupRow(6), groupRow(3)];
  const mock = await mockAgeing(page, { holdInitial: true, groups: chartGroups });
  await openAgeing(page); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await mock.initial.started; await expect(panel.locator('.report-state-panel[data-state="loading"]')).toBeVisible(); mock.initial.release();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('The global dashboard date range (1 Jan 2026 to 31 Mar 2026) does not filter this age snapshot.')).toBeVisible();
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/Open commitment aged by whole days since the purchase order document date/);
  for (const name of [
    /S001.*10 Dec 2026.*Europe\/London.*open-ageing-v1.*730.*NB, ZB.*OPEN.*124.*5.*Yes$/,
    /S001.*DOCUMENT.*EUR.*PO.*0-30.*12345678901234567890\.123456.*2$/,
    /S001.*DOCUMENT.*EUR.*PO.*31-60.*-12\.340000.*1$/,
    /S001.*DOCUMENT.*EUR.*NB.*0-30.*5\.000000.*1$/,
    /S001.*DOCUMENT.*GBP.*PO.*0-30.*6\.000000.*1$/,
    /S001.*LOCAL.*GBP.*NB.*61-90.*0\.000000.*1$/,
    /S002.*DOCUMENT.*EUR.*PO.*0-30.*7\.000000.*1$/,
    /S002.*DOCUMENT.*JPY.*NB.*91\+.*7\.125000.*3$/,
  ]) await expect(panel.getByRole('row', { name })).toBeVisible();
  const chart = panel.getByRole('region', { name: 'Age bucket chart preview' });
  await expect(chart.getByText(/Showing up to six complete company, basis, currency and category series from the currently loaded Groups rows/)).toBeVisible();
  await expect(chart.getByRole('figure')).toHaveCount(6);
  const documentSeries = chart.getByRole('figure', { name: 'S001 · DOCUMENT · EUR · PO' });
  await expect(documentSeries.getByText(/EUR 12,345,678,901,234,567,890\.12/)).toBeVisible();
  await expect(documentSeries.getByText(/EUR \(12\.34\)/)).toBeVisible();
  const positiveBar = documentSeries.locator('.commitment-ageing-chart-positive .commitment-ageing-chart-bar').first();
  const negativeBar = documentSeries.locator('.commitment-ageing-chart-negative .commitment-ageing-chart-bar').first();
  await expect(positiveBar).toHaveCSS('min-width', '1px');
  await expect(negativeBar).toHaveCSS('min-width', '1px');
  const zeroSeries = chart.getByRole('figure', { name: 'S001 · LOCAL · GBP · NB' });
  await expect(zeroSeries.getByText(/GBP 0\.00/)).toBeVisible();
  await expect(zeroSeries.locator('.commitment-ageing-chart-bar')).toHaveCount(0);
  await expect(chart.getByRole('figure', { name: 'S001 · DOCUMENT · EUR · NB' })).toBeVisible();
  await expect(chart.getByRole('figure', { name: 'S001 · DOCUMENT · GBP · PO' })).toBeVisible();
  await expect(chart.getByRole('figure', { name: 'S002 · DOCUMENT · EUR · PO' })).toBeVisible();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  const detail = panel.locator('.report-frame-calculation');
  await expect(detail.locator('summary')).toHaveText('How is this calculated?');
  await detail.locator('summary').click();
  await expect(detail.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(detail.getByText(/inclusive buckets 0-30, 31-60, 61-90 and 91\+/)).toBeVisible();
  await expect(detail.getByText(/older than 730 days or dated in the future are counted outside the look-back window/)).toBeVisible();
  await expect(detail.getByText(/Closed or deleted lines are zero/)).toBeVisible();
  await detail.locator('summary').click();
  await expect(panel.getByText(/5,000-row limit applies only to line detail/)).toHaveCount(0);
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(reads[0].query.get('companies')).toBe('S001,S002'); expect(reads[0].query.get('expected_version')).toBeNull();
  expect(reads[1].query.get('companies')).toBe('S001,S002'); expect(reads[1].query.get('expected_version')).toBe('12');
  expect(reads[1].query.get('$orderby')).toBe('basis desc,company_code,currency,category,bucket');
  for (const read of reads.slice(0, 2)) { expect(read.query.get('$select')).not.toContain('company_name'); expect(read.query.has('$filter')).toBe(false); }

  await page.addScriptTag({ content: axe.source }); expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/commitment-ageing-desktop.png' });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await switchTheme(page, 'dark');
    }
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 }); expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const name of ['Commitment Ageing coverage table', 'Commitment Ageing groups table']) {
        const table = panel.getByRole('region', { name });
        expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
        await table.evaluate((el) => { el.scrollLeft = 0; }); await table.focus(); await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
        await table.evaluate((el) => { el.scrollLeft = 0; });
      }
      await panel.getByRole('region', { name: 'Age bucket chart preview' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: 'test-results/commitment-ageing-chart-' + width + '-' + theme + '.png' });
      await page.evaluate(() => globalThis.scrollTo(0, 0));
      await page.screenshot({ path: `test-results/commitment-ageing-${width}-${theme}.png` });
    }
    expect(await violations(panel)).toEqual([]);
  }

  for (const width of [681, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await chart.scrollIntoViewIfNeeded();
    await expect(documentSeries.getByText(/EUR 12,345,678,901,234,567,890\.12/)).toBeVisible();
    const layout = await chart.evaluate((element) => {
      const cards = [...element.querySelectorAll('.commitment-ageing-chart-series')];
      const boxes = cards.map((card) => {
        const rect = card.getBoundingClientRect();
        const amount = card.querySelector('.commitment-ageing-chart-amount');
        return {
          left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
          amountOverflow: amount.scrollWidth > amount.clientWidth,
        };
      });
      const overlap = boxes.some((a, index) => boxes.slice(index + 1).some((b) => (
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
      )));
      return { overlap, amountOverflow: boxes.some((box) => box.amountOverflow) };
    });
    expect(layout.overlap, 'chart cards must not overlap').toBe(false);
    expect(layout.amountOverflow, 'exact amount labels must fit their own cards').toBe(false);
    const pageWidth = await page.evaluate(() => ({
      viewport: globalThis.innerWidth, document: globalThis.document.documentElement.scrollWidth,
    }));
    expect(pageWidth.document, 'page must not overflow horizontally').toBeLessThanOrEqual(pageWidth.viewport);
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: 'test-results/commitment-ageing-chart-' + width + '.png' });
  }
  await page.getByRole('tab', { name: 'Exports' }).click();
  const exports = [
    ['coverage', 'CSV', 'csv'], ['coverage', 'Excel', 'xlsx'], ['groups', 'CSV', 'csv'], ['groups', 'Excel', 'xlsx'],
  ];
  for (const [entity, label, format] of exports) {
    const dl = page.waitForEvent('download');
    await panel.getByRole('group', { name: `Export Commitment Ageing ${entity}` }).getByRole('button', { name: label }).click();
    expect((await dl).suggestedFilename()).toBe(`jod_commitment-ageing-${entity}_v12.${format}`);
  }
  const downloads = mock.requests.filter(({ path }) => path.includes('/export'));
  expect(downloads).toHaveLength(4);
  for (const { path } of downloads) { expect(path).toContain("companies='S001,S002'"); expect(path).toContain('expected_version=12'); expect(path).toMatch(/format='(?:csv|xlsx)'/); expect(path).not.toMatch(/date_from|date_to/); }
});

test('both collections page on demand using the same displayed version', async ({ page }) => {
  const mock = await mockAgeing(page, { coverage: rows(201, (i) => coverageRow(`A${String(i).padStart(3, '0')}`)), groups: rows(201, groupRow) });
  await openAgeing(page, [], false); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  const chart = panel.getByRole('region', { name: 'Age bucket chart preview' });
  await expect(chart.getByText(/final loaded series is omitted while more Groups may exist/)).toBeVisible();
  // Every company-currency series is drawn, even beyond six (AUD-76).
  await expect(chart.getByRole('figure')).toHaveCount(65);
  await expect(chart.getByRole('figure', { name: / · DOCUMENT · / })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(chart.getByRole('figure', { name: /SYNTHETIC_199/ })).toHaveCount(0);
  const coverageRows = panel.getByRole('region', { name: 'Commitment Ageing coverage rows', exact: true });
  const groupRows = panel.getByRole('region', { name: 'Commitment Ageing groups rows', exact: true });
  async function goToPage(region, targetPage) {
    const current = Number((await region.locator('.report-rows-page-number').textContent()).match(/\d+/)?.[0] ?? 1);
    for (let nextPage = current + 1; nextPage <= targetPage; nextPage += 1) {
      const pageResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/')
        && new URL(response.url()).searchParams.get('$skip') === String((nextPage - 1) * 50));
      await region.getByRole('button', { name: 'Next page' }).click();
      await pageResponse;
      await expect(region.locator('.report-rows-page-number')).toHaveText(`Page ${nextPage}`);
    }
  }
  await goToPage(groupRows, 4);
  await expect(panel.getByRole('row', { name: /S002.*DOCUMENT.*EUR.*SYNTHETIC_199.*3.*199\.000000.*1$/ })).toBeVisible();
  await expect(groupRows.getByRole('button', { name: 'Next page' })).toBeEnabled();
  await goToPage(coverageRows, 5);
  await expect(panel.getByRole('row', { name: /A200/ })).toBeVisible();
  await goToPage(groupRows, 5);
  await expect(panel.getByRole('row', { name: /S001.*SYNTHETIC_200/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && Number(query.get('$skip')) > 0);
  expect(pages).toHaveLength(8);
  for (const { query } of pages) {
    expect(query.get('expected_version')).toBe('12');
    expect(query.get('$top')).toBe('50');
    expect(['50', '100', '150', '200']).toContain(query.get('$skip'));
  }
  for (const entity of ['Coverage', 'Groups']) {
    expect(pages.some(({ path, query }) => path.endsWith(`/${entity}`) && query.get('$skip') === '200')).toBe(true);
  }
  await page.getByRole('tab', { name: 'Overview' }).click();
  // Table paging is server-sorted by open commitment, so the service-order chart
  // snapshot keeps its bounded 200-row first page and says more rows may exist.
  await expect(chart.getByText(/final loaded series is omitted/)).toBeVisible();
  await expect(chart.getByText(/Showing up to six complete/)).toBeVisible();
  await expect(panel.getByText(/global dashboard date range \(none selected\) does not filter/)).toBeVisible();
});

test('empty scope has unknown version; an observed zero is shown as a row', async ({ page }) => {
  const mock = await mockAgeing(page, { coverage: [coverageRow('S002')], groups: [groupRow(2, { company_code: 'S002' })] });
  await openAgeing(page, ['S001'], false); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByRole('region', { name: 'Age bucket chart preview' })).toHaveCount(0);
  await expect(panel.getByText(/No row version was returned for this empty scope/)).toBeVisible();
  await expect(panel.getByText(/No coverage rows were returned/)).toBeVisible(); await expect(panel.getByText(/No age-bucket groups were returned/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /CSV|Excel/ })).toHaveCount(0); await expect(panel.getByText('$0')).toHaveCount(0);
  const dialog = await openFilterDialog(page);
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: 'S001' }).uncheck();
  await dialog.getByRole('checkbox', { name: 'S002' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.getByText('Data version 12')).toBeVisible(); await expect(panel.getByRole('row', { name: /S002.*LOCAL.*GBP.*NB.*61-90.*0\.000000.*1$/ })).toBeVisible();
  await expect(panel.getByRole('figure', { name: 'S002 · LOCAL · GBP · NB' }).getByText(/GBP 0\.00/)).toBeVisible();
  expect(mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && query.get('$count') !== 'true')).toHaveLength(4);
});

test('409 on paging or export withholds the old snapshot and actions', async ({ page }) => {
  await mockAgeing(page, { coverage: rows(201, (i) => coverageRow(`A${String(i).padStart(3, '0')}`)), groups: rows(201, groupRow), failPage: 'Groups' });
  await openAgeing(page, [], false); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible(); await page.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('region', { name: 'Commitment Ageing groups rows', exact: true }).getByRole('button', { name: 'Next page' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Commitment Ageing/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 12')).toBeVisible();
  await page.unroute(/\/odata\/v4\/commitment-ageing\//); await mockAgeing(page, { failExport: 'Groups' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Commitment Ageing groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Commitment Ageing/ })).toHaveCount(0);
});

test('a delayed old export conflict cannot clear a refreshed snapshot', async ({ page }) => {
  const mock = await mockAgeing(page, { holdExport: 'Coverage', failExport: 'Groups', bumpVersionOnExportConflict: true });
  await openAgeing(page); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await page.getByRole('tab', { name: 'Exports' }).click();
  const coverageExport = panel.getByRole('group', { name: 'Export Commitment Ageing coverage' }).getByRole('button', { name: 'CSV' });
  await coverageExport.click(); await mock.pendingExport.started;
  await panel.getByRole('group', { name: 'Export Commitment Ageing groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await panel.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 13')).toBeVisible();
  const lateResponse = page.waitForResponse((response) => response.url().includes('/exportCoverage('));
  mock.pendingExport.release(); expect((await lateResponse).status()).toBe(409);
  await page.evaluate(() => new Promise((resolve) => globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve))));
  await expect(panel.getByRole('alert')).toHaveCount(0); await expect(panel.getByText('Data version 13')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByRole('table')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('group', { name: 'Export Commitment Ageing coverage' }).getByRole('button', { name: 'CSV' })).toBeVisible();
  expect(mock.requests.find(({ path }) => path.includes('/exportCoverage(')).path).toContain('expected_version=12');
});

test('changing company scope cancels a pending later page', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.abortedAgeingPages = []; const fetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/commitment-ageing/Groups?')) {
        const url = new URL(input, globalThis.location.href); const skip = url.searchParams.get('$skip');
        if (skip !== '0') options?.signal?.addEventListener('abort', () => globalThis.abortedAgeingPages.push(skip), { once: true });
      }
      return fetch(input, options);
    };
  });
  const groups = [...rows(201, (i) => groupRow(i, { company_code: 'S001' })), groupRow(3)];
  const mock = await mockAgeing(page, { groups, holdNextPage: true }); await openAgeing(page, ['S001'], false);
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' }); await page.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('region', { name: 'Commitment Ageing groups rows', exact: true }).getByRole('button', { name: 'Next page' }).click(); await mock.later.started;
  const dialog = await openFilterDialog(page);
  await dialog.getByRole('radio', { name: 'Selected companies' }).check();
  await dialog.getByRole('checkbox', { name: 'S001' }).uncheck();
  await dialog.getByRole('checkbox', { name: 'S002' }).check();
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => globalThis.abortedAgeingPages)).toEqual(['50']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible(); await expect(panel.getByRole('row', { name: /S002.*DOCUMENT.*JPY.*NB.*91\+/ })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1).query.get('companies')).toBe('S002'); mock.later.release();
});

test('initial service errors do not enable exports', async ({ page }) => {
  await mockAgeing(page, { failInitial: 'Coverage' }); await openAgeing(page, ['S001'], false);
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByRole('alert')).toContainText('Synthetic service failure'); await expect(panel.getByRole('button', { name: /CSV|Excel/ })).toHaveCount(0);
});

test('a chart bar slice re-queries Groups on the server, keeps coverage, and clearing it restores the snapshot groups', async ({ page }) => {
  const mock = await mockAgeing(page);
  await openAgeing(page); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('region', { name: 'Commitment Ageing coverage rows', exact: true }).getByText(/Showing 2 rows on page 1/)).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Age bucket chart preview' })).toBeVisible();

  const coverageBefore = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).length;
  const sliceResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?') && response.url().includes('$filter='));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, EUR, category PO, age bucket 31-60/ }).click();
  const sliceUrl = new URL((await sliceResponse).url());
  expect(sliceUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'DOCUMENT' and currency eq 'EUR' and category eq 'PO' and bucket eq '31-60'");
  expect(sliceUrl.searchParams.get('expected_version')).toBe('12');
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*31-60.*-12\.340000.*1$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /0-30/ })).toHaveCount(0);
  expect(mock.requests.filter(({ path }) => path.endsWith('/Coverage'))).toHaveLength(coverageBefore);
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Age bucket chart preview' }).getByRole('figure', { name: 'S001 · DOCUMENT · EUR · PO' })).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  const groupsBeforeClear = mock.requests.filter(({ path }) => path.endsWith('/Groups')).length;
  await page.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(page.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*0-30.*12345678901234567890\.123456.*2$/ })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Groups'))).toHaveLength(groupsBeforeClear);
  expect(mock.requests.filter(({ path }) => path.endsWith('/Coverage'))).toHaveLength(coverageBefore);
});

test('switching directly to a second ageing chart slice clears the first slice rows while loading', async ({ page }) => {
  const mock = await mockAgeing(page, { holdSliceContaining: "'GBP'" });
  await openAgeing(page); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible();
  const firstResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?') && response.url().includes('$filter=') && response.url().includes('EUR'));
  await panel.getByRole('button', { name: /Filter rows: S001, DOCUMENT basis, EUR, category PO, age bucket 31-60/ }).click();
  await firstResponse;
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*31-60.*-12\.340000.*1$/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('region', { name: 'Age bucket chart preview' }).getByRole('figure', { name: 'S001 · DOCUMENT · EUR · PO' })).toBeVisible();
  const secondResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?') && response.url().includes('$filter=') && response.url().includes('GBP'));
  await panel.getByRole('button', { name: /Filter rows: S001, LOCAL basis, GBP, category NB, age bucket 61-90/ }).click();
  await mock.sliceGate.started;
  const sliceRequests = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(sliceRequests.at(-1).query.get('$filter')).toContain("currency eq 'GBP'");
  await expect(page.locator('.report-frame-slice-chip')).toContainText('S001 · LOCAL · GBP · NB · 61-90');
  await expect(panel.getByText('Loading filtered groups…')).toBeVisible();
  await expect(panel.getByRole('row', { name: /31-60.*-12\.340000/ })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: new RegExp(LONG_AMOUNT.replaceAll('.', '\\.')) })).toHaveCount(0);
  mock.sliceGate.release();
  const secondUrl = new URL((await secondResponse).url());
  expect(secondUrl.searchParams.get('$filter')).toBe("company_code eq 'S001' and basis eq 'LOCAL' and currency eq 'GBP' and category eq 'NB' and bucket eq '61-90'");
  expect(secondUrl.searchParams.get('expected_version')).toBe('12');
  await expect(panel.getByRole('row', { name: /S001.*LOCAL.*GBP.*NB.*61-90.*0\.000000.*1$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /-12[.]340000/ })).toHaveCount(0);
});

test('Coverage and Groups sort on the server with allow-listed tie-breaks, aria-sort and a truthful count', async ({ page }) => {
  const mock = await mockAgeing(page, { withCount: true });
  await openAgeing(page); const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await page.getByRole('tab', { name: 'Rows' }).click();
  const coverage = panel.getByRole('region', { name: 'Commitment Ageing coverage rows', exact: true });
  const groups = panel.getByRole('region', { name: 'Commitment Ageing groups rows', exact: true });
  await expect(coverage.getByRole('columnheader', { name: 'Business date' })).toHaveAttribute('aria-sort', 'descending');
  await expect(coverage.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(groups.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'descending');
  await expect(groups.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(coverage.getByText(/Sorted by Business date, descending; ties by Company\./)).toBeVisible();
  await expect(groups.getByText(/Company currency first\. Sorted by Open commitment, descending; ties by Company, Currency, Category, Age bucket\./)).toBeVisible();
  await expect(coverage.getByText(/Showing 1.2 of 2 rows/)).toBeVisible();
  await expect(groups.getByText(/Showing 1.4 of 4 rows/)).toBeVisible();

  const coverageSort = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Coverage?')
    && new URL(response.url()).searchParams.get('$orderby') === 'business_date,company_code');
  await coverage.getByRole('button', { name: 'Business date' }).click();
  await coverageSort;
  await expect(coverage.getByRole('columnheader', { name: 'Business date' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(coverage.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(coverage.getByText('Showing 1–2 of 2 rows')).toBeVisible();

  const groupSort = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$orderby') === 'open_commitment,company_code,basis,currency,category,bucket');
  await groups.getByRole('button', { name: 'Open commitment' }).click();
  await groupSort;
  await expect(groups.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(groups.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');
  await expect(groups.getByText('Showing 1–4 of 4 rows')).toBeVisible();

  const sortedReads = mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && query.get('$count') === 'true');
  expect(sortedReads.some(({ path, query }) => path.endsWith('/Coverage') && query.get('$orderby') === 'business_date desc,company_code')).toBe(true);
  expect(sortedReads.some(({ path, query }) => path.endsWith('/Groups') && query.get('$orderby') === 'basis desc,open_commitment desc,company_code,currency,category,bucket')).toBe(true);
  expect(sortedReads.some(({ path, query }) => path.endsWith('/Coverage') && query.get('$orderby') === 'business_date,company_code')).toBe(true);
  expect(sortedReads.some(({ path, query }) => path.endsWith('/Groups') && query.get('$orderby') === 'open_commitment,company_code,basis,currency,category,bucket')).toBe(true);
  for (const { query } of sortedReads) {
    expect(query.get('expected_version')).toBe('12');
    expect(query.get('$skip')).toBe('0');
    expect(query.get('$select')).not.toContain('company_name');
    expect(query.has('$filter')).toBe(false);
  }

  // Flipping back to the default descending order is served from the cached read.
  await groups.getByRole('button', { name: 'Open commitment' }).click();
  await expect(groups.getByRole('columnheader', { name: 'Open commitment' })).toHaveAttribute('aria-sort', 'descending');
  await expect(groups.getByText(/Company currency first\. Sorted by Open commitment, descending; ties by Company, Currency, Category, Age bucket\./)).toBeVisible();
});

test('Commitment Ageing report shell: back link, star, definition, question, coverage, basis and filters, figure, export and Continue exploring', async ({ page }) => {
  const mock = await mockAgeing(page);
  await openAgeing(page);
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });

  await expect(panel.getByRole('link', { name: /Back to Procurement/ })).toHaveAttribute('href', '#/area/procurement');
  await expect(panel.getByRole('button', { name: 'Pin Commitment Ageing' })).toHaveAttribute('aria-pressed', 'false');
  await panel.getByRole('button', { name: 'Pin Commitment Ageing' }).click();
  await expect(panel.getByRole('button', { name: 'Unpin Commitment Ageing' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(globalThis.localStorage.getItem('jod-pinned-reports')))).toContain('commitment-ageing');
  await panel.getByRole('button', { name: 'Unpin Commitment Ageing' }).click();

  await expect(panel.getByText(/As-of snapshot · 10 Dec 2026/)).toBeVisible();
  await expect(panel.getByText(/Published data · version 12/)).toBeVisible();
  await expect(panel.getByRole('heading', { level: 2, name: 'Which commitments have been open the longest?' })).toBeVisible();
  await expect(panel.getByText(/a chart bar or filter re-queries Groups on the server/)).toBeVisible();
  await expect(panel.getByText('As-of snapshot · dashboard dates not applied')).toBeVisible();
  await expect(panel.getByText('Group EUR is converted by the server and has its own view', { exact: false })).toBeVisible();

  await panel.getByRole('button', { name: 'Definition' }).click();
  const definition = page.getByRole('dialog', { name: 'Commitment Ageing' });
  await expect(definition).toBeVisible();
  await expect(definition.getByText('company code, basis, currency, category, bucket')).toBeVisible();
  await expect(definition.getByText(/As-of snapshot · 10 Dec 2026/)).toBeVisible();
  await expect(definition.getByText(/Group EUR is converted by the server and has its own view/)).toBeVisible();
  await definition.getByRole('button', { name: 'Close definition' }).click();
  await expect(definition).toHaveCount(0);

  await panel.getByRole('button', { name: '2 / 2 reporting' }).click();
  const coverage = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverage).toBeVisible();
  for (const code of ['S001', 'S002']) {
    const item = coverage.getByRole('listitem').filter({ hasText: code });
    await expect(item).toContainText('Published snapshot');
    await expect(item).toContainText('As of 10 Dec 2026');
  }
  await expect(coverage.getByText(/never replaced by the host clock/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(coverage).toHaveCount(0);

  await panel.getByRole('button', { name: 'S001, S002', exact: true }).click();
  const scopeDialog = page.getByRole('dialog', { name: 'Report scope' });
  await expect(scopeDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(scopeDialog).toHaveCount(0);

  await expect(panel.getByRole('region', { name: 'Age bucket chart preview' })).toBeVisible();
  const figure = panel.getByRole('figure', { name: 'Commitment Ageing figure' });
  await expect(figure).toContainText('4 group rows loaded');
  await expect(figure).toContainText('Snapshot version');
  await expect(figure).toContainText('10 Dec 2026');
  expect(await panel.locator('.report-frame-chart-pair > *').count()).toBe(2);
  const resultCount = panel.locator('.report-frame-result-count');
  await expect(resultCount).toContainText('Snapshot loaded rows: 4 age-bucket groups · 2 coverage rows');

  const basis = panel.getByRole('group', { name: 'Currency basis' });
  await expect(basis.getByRole('button', { name: 'All bases' })).toHaveAttribute('aria-pressed', 'true');
  const documentFilter = page.waitForResponse((response) => response.url().includes('/odata/v4/commitment-ageing/Groups?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("basis eq 'DOCUMENT'"));
  await basis.getByRole('button', { name: 'Document' }).click();
  await documentFilter;
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('DOCUMENT');
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*0-30.*12345678901234567890\.123456.*2$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*LOCAL.*GBP.*NB.*61-90/ })).toHaveCount(0);

  const filters = panel.getByRole('group', { name: 'Commitment Ageing filters' });
  const combinedFilter = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/commitment-ageing/Groups?')) return false;
    const filter = new URL(response.url()).searchParams.get('$filter') ?? '';
    return filter.includes("basis eq 'DOCUMENT'") && filter.includes("currency eq 'EUR'");
  });
  await filters.getByLabel('Currency', { exact: true }).selectOption('EUR');
  await combinedFilter;
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('DOCUMENT · EUR');
  const filteredRead = mock.requests.filter(({ path, query }) => path.endsWith('/Groups') && query.get('$filter')?.includes("currency eq 'EUR'")).at(-1);
  expect(filteredRead.query.get('expected_version')).toBe('12');
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*0-30.*12345678901234567890\.123456.*2$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*PO.*31-60.*-12\.340000.*1$/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001.*DOCUMENT.*EUR.*NB.*0-30/ })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(panel.locator('.report-frame-slice-chip')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /S001.*LOCAL.*GBP.*NB.*61-90.*0\.000000.*1$/ })).toBeVisible();

  await page.getByRole('tab', { name: 'Overview' }).click();
  const exportMenu = panel.locator('details.commitment-ageing-export-menu');
  await expect(exportMenu.locator('summary')).toHaveText(/Export/);
  await exportMenu.locator('summary').click();
  const exportCoverage = panel.getByRole('group', { name: 'Export Commitment Ageing coverage' });
  await expect(exportCoverage.getByRole('button', { name: 'CSV' })).toBeVisible();
  await expect(exportCoverage.getByRole('button', { name: 'Excel' })).toBeVisible();
  await exportMenu.locator('summary').click();

  const explore = panel.getByRole('region', { name: 'Continue exploring' });
  const exploreLinks = explore.getByRole('link');
  await expect(exploreLinks).toHaveCount(2);
  await expect(exploreLinks.nth(0)).toHaveAttribute('href', '#/report/open-commitment');
  await expect(exploreLinks.nth(1)).toHaveAttribute('href', '#/report/po-overview');
});

// AUD-53: the server sends the included categories and states as a list written as text.
test('the category filter offers PO, not the list as the server writes it', async ({ page }) => {
  const stored = { categories: '["PO"]', included_states: '["ACTIVE"]' };
  await mockAgeing(page, { coverage: [coverageRow('S001', stored), coverageRow('S002', stored)] });
  await openAgeing(page);
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  const category = panel.getByRole('group', { name: 'Commitment Ageing filters' }).getByLabel('Category');
  await expect(category.locator('option')).toContainText(['All categories', 'PO']);
  await expect(category.locator('option').filter({ hasText: '[' })).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('["PO"]');
  await expect(page.locator('body')).not.toContainText('["ACTIVE"]');
});
