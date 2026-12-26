import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 11;
const coverageRow = (company_code, more = {}) => ({ version: VERSION, company_code, loaded_at: '2026-12-12T15:45:00.000Z', source_invoice_count: 8, pair_rows: 5, ambiguous_invoices: 3, company_name: 'Synthetic name must stay hidden', ...more });
const groupRow = (company_code, more = {}) => ({ version: VERSION, company_code, metric_revision: 'invoice-timing-v1', definition: 'Invoice posting date minus unambiguous receipt posting date in whole calendar days.', status: 'available', measured: 3, unknown: 2, ambiguous_invoices: 3, median_days: '0.0', exception_count: 2, earliest_exception_days: -5, latest_exception_days: -1, company_name: 'Synthetic name must stay hidden', ...more });
const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockTiming(page, options = {}) {
  const coverage = options.coverage ?? [coverageRow('S001'), coverageRow('S002', { source_invoice_count: 4, pair_rows: 3, ambiguous_invoices: 1 })];
  const groups = options.groups ?? [groupRow('S001'), groupRow('S002', { status: 'no_data', measured: 0, unknown: 3, ambiguous_invoices: 1, median_days: null, exception_count: 0, earliest_exception_days: null, latest_exception_days: null })];
  const requests = []; const pending = gate(); const pendingPage = gate(); const initialCoverage = gate();
  let currentVersion = VERSION; let failedEntity = false; let failedPage = false; let held = false; let exportFailed = false;
  await page.route(/\/odata\/v4\/invoice-timing\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    requests.push({ path, query });
    const entity = path.endsWith('/Coverage') ? 'Coverage' : path.endsWith('/Groups') ? 'Groups' : null;
    if (entity) {
      const skip = Number(query.get('$skip') ?? 0); const source = entity === 'Coverage' ? coverage : groups;
      if (options.holdCoverage && entity === 'Coverage' && skip === 0 && requests.filter((item) => item.path.endsWith('/Coverage')).length === 1) {
        initialCoverage.start(); await initialCoverage.wait;
      }
      const holdPage = options.holdGroups && entity === 'Groups' && skip > 0;
      if (holdPage) { pendingPage.start(); await pendingPage.wait; }
      if (!failedEntity && options.failEntity === entity && entity === 'Groups' && query.get('expected_version')) {
        failedEntity = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version conflict' } } });
      }
      if (!failedPage && options.failPage === entity && skip > 0) {
        failedPage = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version conflict' } } });
      }
      if (query.get('expected_version') && query.get('expected_version') !== String(currentVersion)) {
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version conflict' } } });
      }
      const selected = query.get('companies');
      const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
      const companyFilter = /company_code eq '([^']*)'/.exec(query.get('$filter') ?? '');
      const sliced = companyFilter ? scoped.filter((row) => row.company_code === companyFilter[1].replaceAll("''", "'")) : scoped;
      let ordered = sliced;
      if (options.applyOrder) {
        const clauses = (query.get('$orderby') ?? '').split(',').filter(Boolean).map((token) => {
          const [field, ...rest] = token.trim().split(/\s+/);
          return { field, direction: rest.includes('desc') ? 'desc' : 'asc' };
        });
        const numeric = (value) => typeof value === 'number' || /^-?\d+(?:\.\d+)?$/.test(String(value ?? ''));
        const compareValue = (a, b, clause) => {
          const aMissing = a === null || a === undefined || a === '';
          const bMissing = b === null || b === undefined || b === '';
          if (aMissing || bMissing) return aMissing && bMissing ? 0 : (aMissing ? 1 : -1);
          const compared = numeric(a) && numeric(b)
            ? (Number(a) === Number(b) ? 0 : (Number(a) < Number(b) ? -1 : 1))
            : String(a).localeCompare(String(b), 'en', { numeric: true });
          return clause.direction === 'desc' ? -compared : compared;
        };
        ordered = [...sliced].sort((left, right) => {
          for (const clause of clauses) {
            const compared = compareValue(left?.[clause.field], right?.[clause.field], clause);
            if (compared !== 0) return compared;
          }
          return 0;
        });
      }
      const result = { json: { value: ordered.map((row) => ({ ...row, version: currentVersion })).slice(skip, skip + Number(query.get('$top') ?? 200)) } };
      if (holdPage) { try { return await route.fulfill(result); } catch { return; } }
      return route.fulfill(result);
    }
    if (path.includes('/exportCoverage(') || path.includes('/exportGroups(')) {
      if (options.holdFirstExport && !held) { held = true; pending.start(); await pending.wait; return route.fulfill({ status: 503, json: { error: { message: 'Synthetic late failure' } } }); }
      if (options.failExport && !exportFailed) {
        exportFailed = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic version conflict' } } });
      }
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic invoice timing export' });
    }
    return route.continue();
  });
  return { requests, pending, pendingPage, initialCoverage };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openTiming(page, { companies = ['S001', 'S002'], dates = true } = {}) {
  await page.goto('/#/report/invoice-timing');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Invoice Timing' })).toBeVisible();
  await openScope(page);
  if (!companies.length) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) { await page.getByLabel('Posted from').fill('2026-01-01'); await page.getByLabel('Posted to').fill('2026-01-31'); }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Invoice Timing report' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('Coverage and results use one scoped version and export without dashboard dates', async ({ page }) => {
  const mock = await mockTiming(page, { holdCoverage: true }); await openTiming(page);
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await mock.initialCoverage.started;
  await expect(panel.locator('.report-state-panel[data-state="loading"]')).toBeVisible();
  await expect(panel.getByRole('status')).toContainText('Loading');
  mock.initialCoverage.release();
  await expect(panel.getByText('Synthetic publication · not reconciled or certified to SAP')).toBeVisible();
  await expect(panel.getByText(/dashboard date range \(1 Jan 2026 to 31 Jan 2026\) is not applied/)).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible(); await expect(panel.getByText('Data version 11', { exact: true })).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/lag in days between an unambiguous goods receipt/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText('Date rule', { exact: true })).toBeVisible();
  await expect(panel.getByText('As of', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Data version 11; coverage: S001 loaded at 12 Dec 2026, 15:45; S002 loaded at 12 Dec 2026, 15:45\./)).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'Data loaded at' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 12 Dec 2026, 15:45 Source invoices: 8; .* status Published; exact source 8 Date-pair rows: 5; .* status Published; exact source 5 Ambiguous multi-receipt invoices: 3; .* status Published; exact source 3/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 invoice-timing-v1 .* available Measured: 3; .* exact source 3 Unknown: 2; .* exact source 2 Ambiguous multi-receipt invoices: 3; .* exact source 3 Median days: 0\.0; .* status Published zero; exact source 0\.0 Negative exceptions: 2; .* exact source 2 Earliest exception \(days\): -5; .* exact source -5 Latest exception \(days\): -1; .* exact source -1/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 invoice-timing-v1 .* no_data Measured: 0; .* status Published zero; exact source 0 Unknown: 3; .* exact source 3 Ambiguous multi-receipt invoices: 1; .* exact source 1 Median days: No activity is recorded in this selection\. This is not zero\. Negative exceptions: 0; .* status Published zero; exact source 0 Earliest exception \(days\): No activity is recorded in this selection\. This is not zero\. Latest exception \(days\): No activity is recorded in this selection\. This is not zero\./ })).toBeVisible();
  await expect(panel.getByText('null', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('Synthetic name must stay hidden')).toHaveCount(0);
  const lists = mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(lists).toHaveLength(2); expect(lists[0].path.endsWith('/Coverage')).toBe(true);
  expect(lists[0].query.get('companies')).toBe('S001,S002'); expect(lists[0].query.get('expected_version')).toBeNull();
  expect(lists[1].path.endsWith('/Groups')).toBe(true); expect(lists[1].query.get('expected_version')).toBe('11');
  for (const { query } of lists) { expect(query.get('$top')).toBe('200'); expect(query.get('$skip')).toBe('0'); expect(query.has('$filter')).toBe(false); expect(query.get('$select')).not.toContain('company_name'); }

  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 }); expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const label of ['Invoice Timing coverage table', 'Invoice Timing results table']) {
        const table = panel.getByRole('region', { name: label });
        expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
        await table.evaluate((el) => { el.scrollLeft = 0; }); await table.focus(); await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0); await table.evaluate((el) => { el.scrollLeft = 0; });
      }
      await page.evaluate(() => globalThis.scrollTo(0, 0)); await page.screenshot({ path: `test-results/invoice-timing-${width}-${theme}.png` });
    }
    expect(await violations(panel)).toEqual([]);
  }
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Exports' }).click();
  for (const [entity, label, format] of [['Coverage', 'coverage', 'csv'], ['Coverage', 'coverage', 'xlsx'], ['Groups', 'groups', 'csv'], ['Groups', 'groups', 'xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('group', { name: `Export Invoice Timing ${label}` }).getByRole('button', { name: format === 'csv' ? 'CSV' : 'Excel' }).click();
    expect((await download).suggestedFilename()).toBe(`jod_invoice-timing-${entity.toLowerCase()}_v11.${format}`);
  }
  const exports = mock.requests.filter(({ path }) => path.includes('/export'));
  expect(exports).toHaveLength(4);
  for (const { path } of exports) { expect(path).toContain("companies='S001,S002'"); expect(path).toContain('expected_version=11'); expect(path).toMatch(/format='(?:csv|xlsx)'/); expect(path).not.toMatch(/date_from|date_to/); }
});

test('Coverage and results pages are explicit and pinned to one snapshot version', async ({ page }) => {
  const coverage = Array.from({ length: 201 }, (_, i) => coverageRow(`A${String(i).padStart(3, '0')}`));
  const groups = Array.from({ length: 201 }, (_, i) => groupRow(`A${String(i).padStart(3, '0')}`));
  const mock = await mockTiming(page, { coverage, groups }); await openTiming(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More coverage' }).click(); await expect(panel.getByRole('row', { name: /A200/ })).toBeVisible();
  await panel.getByRole('button', { name: 'More results' }).click(); await expect(panel.getByRole('row', { name: /A200 invoice-timing-v1/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && Number(query.get('$skip')) > 0);
  expect(pages).toHaveLength(2);
  for (const { query } of pages) { expect(query.get('companies')).toBe('all'); expect(query.get('$skip')).toBe('200'); expect(query.get('expected_version')).toBe('11'); }
  await expect(panel.getByText(/dashboard date range \(no dashboard dates selected\) is not applied/)).toBeVisible();
});

test('empty unversioned results remain unknown while no_data and zero remain distinct', async ({ page }) => {
  await mockTiming(page, { coverage: [], groups: [] }); await openTiming(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(panel.getByText(/No row version was returned.*status and versioned exports are unknown/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Coverage' }).getByText(/coverage is unknown, not zero/)).toBeVisible();
  await expect(panel.getByText(/empty results do not establish a zero lag or count/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /no_data/ })).toHaveCount(0);
});

test('409 while loading pinned results or exporting withholds the prior snapshot and refreshes', async ({ page }) => {
  const mock = await mockTiming(page, { failEntity: 'Groups', failExport: true, bumpVersion: true });
  await openTiming(page); const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  const stale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await stale.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Invoice Timing groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.locator('.report-state-panel[data-state="stale"]')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Invoice Timing/ })).toHaveCount(0);
  const pinned = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(pinned[0].query.get('expected_version')).toBe('11');
  expect(mock.requests.find(({ path }) => path.includes('/exportGroups(')).path).toContain('expected_version=12');
});

test('409 on an explicit later page withholds both datasets and asks for refresh', async ({ page }) => {
  const groups = Array.from({ length: 201 }, (_, i) => groupRow(`S${String(i).padStart(3, '0')}`));
  await mockTiming(page, { groups, failPage: 'Groups', bumpVersion: true }); await openTiming(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More results' }).click();
  const stale = panel.locator('.report-state-panel[data-state="stale"]');
  await expect(stale).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Invoice Timing/ })).toHaveCount(0);
  await stale.getByRole('button', { name: 'Refresh report' }).click(); await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
});

test('a late export failure cannot replace a version-conflict refresh state', async ({ page }) => {
  const mock = await mockTiming(page, { holdFirstExport: true, failExport: true });
  await openTiming(page); const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Invoice Timing coverage' }).getByRole('button', { name: 'CSV' }).click(); await mock.pending.started;
  await panel.getByRole('group', { name: 'Export Invoice Timing groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible(); const late = page.waitForResponse((response) => response.url().includes('/exportCoverage('));
  mock.pending.release(); expect((await late).status()).toBe(503);
  await expect(panel.locator('.report-state-panel[data-state="stale"]')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('button', { name: 'Refresh report' })).toBeVisible(); await expect(panel.getByRole('table')).toHaveCount(0);
});

test('scope changes cancel a pending version-pinned results page', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.abortedTiming = []; const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/invoice-timing/Groups?')) {
        const skip = new URL(input, globalThis.location.href).searchParams.get('$skip');
        if (skip !== '0') options?.signal?.addEventListener('abort', () => globalThis.abortedTiming.push(skip), { once: true });
      }
      return originalFetch(input, options);
    };
  });
  const coverage = Array.from({ length: 201 }, (_, i) => coverageRow(`A${String(i).padStart(3, '0')}`));
  const groups = Array.from({ length: 201 }, (_, i) => groupRow(`A${String(i).padStart(3, '0')}`));
  const mock = await mockTiming(page, { coverage: [...coverage, coverageRow('S002')], groups: [...groups, groupRow('S002')], holdGroups: true });
  await openTiming(page, { companies: [], dates: false }); const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More results' }).click(); await mock.pendingPage.started;
  await page.getByRole('button', { name: 'All accessible companies' }).click();
  await page.getByRole('checkbox', { name: /All companies I can access/ }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.abortedTiming)).toEqual(['200']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002/ })).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /A000/ })).toHaveCount(0); mock.pendingPage.release();
});

test('Invoice Timing tabs, company slice on the server and row drawer', async ({ page }) => {
  await mockTiming(page); await openTiming(page);
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(page.getByRole('heading', { name: 'Invoice Timing', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);

  // A company slice button re-queries Coverage and results on the server with $filter.
  const sliceButton = panel.getByRole('button', { name: /^S001 8 source invoices — Filter rows: company S001, source invoices 8, date-pair rows 5, ambiguous multi-receipt invoices 3\. Source invoices: 8; company S001; status Published; exact source 8\./ });
  await expect(sliceButton).toBeVisible();
  await sliceButton.focus();
  await expect(sliceButton).toBeFocused();
  const slicedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Coverage?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'"));
  const slicedGroupsResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Groups?')
    && new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'"));
  await sliceButton.click();
  expect(new URL((await slicedResponse).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  expect(new URL((await slicedGroupsResponse).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 12 Dec 2026, 15:45 Source invoices: 8; .* exact source 8 Date-pair rows: 5; .* exact source 5 Ambiguous multi-receipt invoices: 3; .* exact source 3/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002/ })).toHaveCount(0);

  // Keyboard: a row button opens the drawer; Esc closes it and returns focus.
  // Each open drawer passes axe in both themes, with its facts heading at h3.
  const dialog = page.getByRole('dialog', { name: 'Invoice Timing company details' });
  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const [label, heading] of [
      ['Invoice Timing results table', 'Result facts'],
      ['Invoice Timing coverage table', 'Coverage facts'],
    ]) {
      const rowButton = panel.getByRole('region', { name: label }).getByRole('button', { name: 'S001', exact: true });
      await rowButton.click();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('heading', { name: heading, level: 3 })).toBeVisible();
      expect(await violations(dialog)).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(rowButton).toBeFocused();
    }
  }

  // Clearing the slice restores the unfiltered Coverage and Groups queries.
  const clearedResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Coverage?')
    && !new URL(response.url()).searchParams.get('$filter'));
  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  await clearedResponse;
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Invoice Timing coverage table' }).getByRole('row', { name: /^S002 12 Dec 2026, 15:45 Source invoices: 4; .* exact source 4 Date-pair rows: 3; .* exact source 3 Ambiguous multi-receipt invoices: 1; .* exact source 1/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Invoice Timing results table' }).getByRole('row', { name: /S002 invoice-timing-v1 .* no_data Measured: 0; .* status Published zero; exact source 0 Unknown: 3; .* exact source 3 Ambiguous multi-receipt invoices: 1; .* exact source 1 Median days: No activity is recorded in this selection\. This is not zero\. Negative exceptions: 0; .* status Published zero; exact source 0 Earliest exception \(days\): No activity is recorded in this selection\. This is not zero\. Latest exception \(days\): No activity is recorded in this selection\. This is not zero\./ })).toBeVisible();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('group', { name: 'Export Invoice Timing coverage' }).getByRole('button', { name: 'CSV' })).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Export Invoice Timing groups' }).getByRole('button', { name: 'CSV' })).toBeVisible();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByRole('button', { name: 'CSV' })).toHaveCount(0);
});

test('Invoice Timing load-more under a company slice keeps $filter and pinning for coverage and results', async ({ page }) => {
  const coverage = Array.from({ length: 201 }, (_, i) => coverageRow('S001', { source_invoice_count: i }));
  const groups = Array.from({ length: 201 }, (_, i) => groupRow('S001', { measured: i }));
  const mock = await mockTiming(page, { coverage, groups }); await openTiming(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  const sliceButton = panel.getByRole('button', { name: /^S001 0 source invoices — Filter rows: company S001, source invoices 0, date-pair rows 5, ambiguous multi-receipt invoices 3\. Source invoices: 0; company S001; status Published zero; exact source 0\./ });
  await expect(sliceButton).toBeVisible();
  const sliced = (entity) => page.waitForResponse((response) => response.url().includes(`/odata/v4/invoice-timing/${entity}?`)
    && new URL(response.url()).searchParams.get('$filter')?.includes("company_code eq 'S001'")
    && new URL(response.url()).searchParams.get('$skip') === '0');
  const slicedCoverage = sliced('Coverage'); const slicedGroups = sliced('Groups');
  await sliceButton.click();
  expect(new URL((await slicedCoverage).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  expect(new URL((await slicedGroups).url()).searchParams.get('$filter')).toContain("company_code eq 'S001'");
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const initialSliced = mock.requests.filter(({ query }) => query.get('$filter')?.includes("company_code eq 'S001'") && query.get('$skip') === '0');
  expect(initialSliced).toHaveLength(2);
  expect(initialSliced.map(({ path }) => path.endsWith('/Coverage'))).toEqual([true, false]);
  expect(initialSliced[0].query.get('expected_version')).toBeNull();
  expect(initialSliced[1].query.get('expected_version')).toBe('11');

  const moreCoverage = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Coverage?')
    && new URL(response.url()).searchParams.get('$skip') === '200');
  const moreGroups = page.waitForResponse((response) => response.url().includes('/odata/v4/invoice-timing/Groups?')
    && new URL(response.url()).searchParams.get('$skip') === '200');
  await panel.getByRole('button', { name: 'More coverage' }).click();
  await panel.getByRole('button', { name: 'More results' }).click();
  await moreCoverage; await moreGroups;
  await expect(panel.getByRole('button', { name: 'More coverage' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'More results' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Invoice Timing coverage table' }).getByRole('row', { name: /^S001 12 Dec 2026, 15:45 Source invoices: 200; .* exact source 200 Date-pair rows: 5; .* exact source 5 Ambiguous multi-receipt invoices: 3; .* exact source 3/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Invoice Timing results table' }).getByRole('row', { name: /S001 invoice-timing-v1 .* available Measured: 200; .* exact source 200 Unknown: 2; .* exact source 2 Ambiguous multi-receipt invoices: 3; .* exact source 3 Median days: 0\.0; .* status Published zero; exact source 0\.0 Negative exceptions: 2; .* exact source 2 Earliest exception \(days\): -5; .* exact source -5 Latest exception \(days\): -1; .* exact source -1/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && query.get('$skip') === '200');
  expect(pages).toHaveLength(2);
  expect(pages.map(({ path }) => path.endsWith('/Coverage'))).toEqual([true, false]);
  for (const { query } of pages) {
    expect(query.get('companies')).toBe('all');
    expect(query.get('$filter')).toContain("company_code eq 'S001'");
    expect(query.get('expected_version')).toBe('11');
  }
});

test('visible sort controls default to highest counts and use allow-listed $orderby with nulls last on client re-sort', async ({ page }) => {
  const coverage = [
    coverageRow('S001', { source_invoice_count: 5, pair_rows: 100, ambiguous_invoices: 5 }),
    coverageRow('S002', { source_invoice_count: 9, pair_rows: 2, ambiguous_invoices: 50 }),
  ];
  const groups = [
    groupRow('S001', { measured: 3, median_days: '10.0', exception_count: 2 }),
    groupRow('S002', { measured: 9, median_days: null, exception_count: 7 }),
  ];
  const mock = await mockTiming(page, { coverage, groups, applyOrder: true });
  await openTiming(page);
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  const coverageSelect = panel.getByLabel('Sort coverage rows by');
  const groupsSelect = panel.getByLabel('Sort results rows by');
  await expect(coverageSelect).toHaveValue('source_invoice_count:desc');
  await expect(groupsSelect).toHaveValue('measured:desc');
  const coverageTable = panel.getByRole('region', { name: 'Invoice Timing coverage table' });
  const resultsTable = panel.getByRole('region', { name: 'Invoice Timing results table' });
  const companyOrder = (table) => table.locator('tbody tr th').allTextContents();
  await expect.poll(() => companyOrder(coverageTable)).toEqual(['S002', 'S001']);
  await expect.poll(() => companyOrder(resultsTable)).toEqual(['S002', 'S001']);
  const initial = mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(initial[0].query.get('$orderby')).toBe('source_invoice_count desc,company_code');
  expect(initial[1].query.get('$orderby')).toBe('measured desc,company_code');

  const sortRequest = (entity, orderby) => page.waitForResponse((response) => response.url().includes(`/odata/v4/invoice-timing/${entity}?`)
    && new URL(response.url()).searchParams.get('$orderby') === orderby);
  const pairSort = sortRequest('Coverage', 'pair_rows desc,company_code');
  await coverageSelect.selectOption('pair_rows:desc');
  await pairSort;
  await expect.poll(() => companyOrder(coverageTable)).toEqual(['S001', 'S002']);
  const pairRead = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  expect(pairRead.query.get('$skip')).toBe('0');
  expect(pairRead.query.get('expected_version')).toBeNull();

  const medianSort = sortRequest('Groups', 'median_days,company_code');
  await groupsSelect.selectOption('median_days:asc');
  await medianSort;
  await expect.poll(() => companyOrder(resultsTable)).toEqual(['S001', 'S002']);
  await expect(resultsTable.getByRole('row', { name: /S002 .*Median days: No value was returned for this figure\. This is not zero\./ })).toBeVisible();
  const medianRead = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(medianRead.query.get('$skip')).toBe('0');
  expect(medianRead.query.get('expected_version')).toBe('11');

  const companySort = sortRequest('Groups', 'company_code');
  await groupsSelect.selectOption('company_code:asc');
  await companySort;
  await expect.poll(() => companyOrder(resultsTable)).toEqual(['S001', 'S002']);
});

test('Invoice Timing target report shell: back link, question, snapshot coverage, chart, loaded search and Continue exploring', async ({ page }) => {
  await mockTiming(page);
  await openTiming(page);
  const panel = page.getByRole('region', { name: 'Invoice Timing report' });
  await expect(panel.getByRole('link', { name: /Finance & Payables/ })).toHaveAttribute('href', '#/area/payables');
  await expect(panel.getByRole('heading', { name: 'Where are invoices taking longer to process?' })).toBeVisible();
  await expect(panel.getByText('Data loaded · 12 Dec 2026, 15:45')).toBeVisible();
  await expect(panel.getByRole('button', { name: '2 / 2 reporting' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Source invoices by company' })).toBeVisible();
  await expect(panel.locator('.invoice-timing-figure')).toContainText('2 coverage rows loaded');
  await expect(panel.getByText('Loaded: 2 coverage rows · 2 result rows')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Payables Ageing' })).toHaveAttribute('href', '#/report/payables-ageing');
  await expect(panel.getByRole('link', { name: 'Invoiced' })).toHaveAttribute('href', '#/report/invoiced');

  const search = panel.getByLabel('Search loaded rows');
  await search.fill('S002');
  await expect(panel.getByRole('region', { name: 'Invoice Timing coverage table' }).getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('region', { name: 'Invoice Timing results table' }).getByRole('row')).toHaveCount(2);
  await search.fill('no-such-company');
  await expect(panel.getByText('No loaded coverage rows match this loaded-row search.')).toBeVisible();
  await expect(panel.getByText('No loaded result rows match this loaded-row search.')).toBeVisible();
  await search.fill('');
  await expect(panel.getByRole('region', { name: 'Invoice Timing coverage table' }).getByRole('row')).toHaveCount(3);
});

// AUD-52: a load time is read in the reader's own time; a plain date is the same day everywhere. The stored moment is
// late on a summer evening, so it is the next day in Ireland.
for (const [timezoneId, loaded] of [['Europe/Dublin', '13 Jul 2026, 00:30'], ['America/New_York', '12 Jul 2026, 19:30']]) {
  test.describe(`reader in ${timezoneId}`, () => {
    test.use({ timezoneId });

    test('sees the load time in local time and the dates as they were chosen', async ({ page }) => {
      const loaded_at = '2026-07-12T23:30:00.000Z';
      await mockTiming(page, { coverage: [coverageRow('S001', { loaded_at }), coverageRow('S002', { loaded_at })] });
      await openTiming(page);
      const panel = page.getByRole('region', { name: 'Invoice Timing report' });
      await expect(page.locator('.report-title-line')).toContainText(`Data loaded ${loaded}`);
      await expect(panel.getByText(`S001 loaded at ${loaded}`).first()).toBeVisible();
      await expect(panel.getByText(/dashboard date range \(1 Jan 2026 to 31 Jan 2026\) is not applied/)).toBeVisible();
    });
  });
}
