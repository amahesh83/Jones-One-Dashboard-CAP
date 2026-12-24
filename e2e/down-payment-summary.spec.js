import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 11;
const coverageRow = (company_code, more = {}) => ({ version: VERSION, company_code, period_from: '2026-01-01', period_through: '2026-03-31', running_from: '2026-01-01', running_through: '2026-03-31', chain_rows: 4, document_rows: 7, segment_rows: 13, company_name: 'Restricted synthetic name', ...more });
const groupRow = (company_code, currency, more = {}) => ({ version: VERSION, company_code, currency,
  certified_period: '100.000000', certified_running_total: '165.000000', awaiting_release: '15.250000', released: '90.000000',
  payable: '80.000000', retention_held: '10.000000', paid: '40.000000', still_to_pay: '40.000000', reconciliation_verdict: 'mismatch',
  awaiting_ledger: '15.250000', awaiting_control: null, awaiting_difference: null, awaiting_verdict: 'not_available',
  retention_ledger: '-10.000000', retention_control: '-9.000000', retention_difference: '-1.000000', retention_verdict: 'mismatch',
  contributing_row_keys: '["D1/1","D1/2"]', company_name: 'Restricted synthetic name', ...more });
const gate = () => {
  let release, started;
  return { wait: new Promise((resolve) => { release = resolve; }), started: new Promise((resolve) => { started = resolve; }), release: () => release(), start: () => started() };
};

async function mockDpc(page, options = {}) {
  const coverage = options.coverage ?? [coverageRow('S001'), coverageRow('S002', { period_from: '2026-04-01', period_through: '2026-06-30', running_from: '2026-01-01', running_through: '2026-06-30' })];
  const groups = options.groups ?? [groupRow('S001', 'EUR'), groupRow('S001', 'USD', { certified_period: '0.000000', certified_running_total: '125.000000', reconciliation_verdict: 'available', awaiting_control: '15.250000', awaiting_difference: '0.000000', awaiting_verdict: 'matched', retention_control: '-9.000000', retention_difference: '-1.000000', retention_verdict: 'mismatch' }),
    groupRow('S002', 'JPY', { certified_period: '-2.000000', certified_running_total: '5.000000', reconciliation_verdict: 'not_available', awaiting_control: null, awaiting_difference: null, awaiting_verdict: 'not_available', retention_control: null, retention_difference: null, retention_verdict: 'not_available' })];
  const requests = []; const pendingExport = gate(); const pendingPage = gate(); const loadingCoverage = gate();
  let currentVersion = VERSION; let entityFailed = false; let pageFailed = false; let exportFailed = false; let heldExport = false;
  await page.route(/\/odata\/v4\/down-payment-chains\//, async (route) => {
    const url = new URL(route.request().url()); const path = decodeURIComponent(url.pathname); const query = url.searchParams;
    requests.push({ path, query });
    const entity = path.endsWith('/Coverage') ? 'Coverage' : path.endsWith('/Groups') ? 'Groups' : null;
    if (entity) {
      const skip = Number(query.get('$skip') ?? 0); const source = entity === 'Coverage' ? coverage : groups;
      if (options.holdCoverage && entity === 'Coverage' && skip === 0 && requests.filter((r) => r.path.endsWith('/Coverage')).length === 1) {
        loadingCoverage.start(); await loadingCoverage.wait;
      }
      const holdPage = options.holdPage && entity === 'Groups' && skip > 0;
      if (holdPage) { pendingPage.start(); await pendingPage.wait; }
      if (!entityFailed && options.failEntity === entity && entity === 'Groups' && query.get('expected_version')) {
        entityFailed = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic snapshot changed' } } });
      }
      if (!pageFailed && options.failPage === entity && skip > 0) {
        pageFailed = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic snapshot changed' } } });
      }
      if (query.get('expected_version') && query.get('expected_version') !== String(currentVersion)) {
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic snapshot changed' } } });
      }
      const selected = query.get('companies'); const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
      // A Rows slice is a server $filter on company_code and currency (Groups only).
      const filter = query.get('$filter');
      const filtered = !filter ? scoped : scoped.filter((row) => {
        const company = /company_code eq '((?:[^']|'')*)'/.exec(filter)?.[1]?.replaceAll("''", "'");
        const currency = /currency eq '((?:[^']|'')*)'/.exec(filter)?.[1]?.replaceAll("''", "'");
        return (!company || row.company_code === company) && (!currency || row.currency === currency);
      });
      let ordered = filtered;
      if (options.applyOrder) {
        const clauses = (query.get('$orderby') ?? '').split(',').filter(Boolean).map((token) => {
          const [field, ...rest] = token.trim().split(/\s+/);
          return { field, direction: rest.includes('desc') ? 'desc' : 'asc' };
        });
        const numeric = (value) => typeof value === 'number' || /^-?\d+(?:\.\d+)?$/.test(String(value ?? ''));
        const compare = (leftRow, rightRow, clause) => {
          const a = leftRow?.[clause.field]; const b = rightRow?.[clause.field];
          const aMissing = a === null || a === undefined || a === '';
          const bMissing = b === null || b === undefined || b === '';
          if (aMissing || bMissing) return aMissing && bMissing ? 0 : (aMissing ? 1 : -1);
          const compared = numeric(a) && numeric(b)
            ? (Number(a) === Number(b) ? 0 : (Number(a) < Number(b) ? -1 : 1))
            : String(a).localeCompare(String(b), 'en', { numeric: true });
          return clause.direction === 'desc' ? -compared : compared;
        };
        ordered = [...filtered].sort((left, right) => {
          for (const clause of clauses) {
            const compared = compare(left, right, clause);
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
      if (options.holdFirstExport && !heldExport) { heldExport = true; pendingExport.start(); await pendingExport.wait; return route.fulfill({ status: 503, json: { error: { message: 'Synthetic delayed export failure' } } }); }
      if (options.failExport && !exportFailed) {
        exportFailed = true; if (options.bumpVersion) currentVersion += 1;
        return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Synthetic snapshot changed' } } });
      }
      const xlsx = path.includes("format='xlsx'");
      return route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic DPC export' });
    }
    return route.continue();
  });
  return { requests, pendingExport, pendingPage, loadingCoverage };
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openDpc(page, { companies = ['S001', 'S002'], dates = true } = {}) {
  await page.goto('/'); await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/down-payment-summary'; });
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await openScope(page);
  if (!companies.length) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) { await page.getByLabel('Posted from').fill('2026-01-01'); await page.getByLabel('Posted to').fill('2026-03-31'); }
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByRole('region', { name: 'Down Payment Chains summary' })).toBeVisible();
}

const violations = (panel) => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el)).violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));

test('Coverage and Groups preserve exact windows, measures, diagnostics and version-pinned exports', async ({ page }) => {
  const mock = await mockDpc(page, { holdCoverage: true }); await openDpc(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await mock.loadingCoverage.started;
  await expect(panel.locator('.report-state-panel[data-state="loading"]')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  mock.loadingCoverage.release();
  await expect(panel.getByText('Synthetic summary · source mapping unverified · not reconciled or certified to SAP')).toBeVisible();
  await expect(panel.getByText(/Dashboard dates \(1 Jan 2026 to 31 Mar 2026\) are not applied/)).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible(); await expect(panel.getByText('Data version 11', { exact: true })).toBeVisible();
  // ReportFrame tabs: Overview is active first, and exports live only on the Exports tab.
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'false');
  await expect(panel.getByRole('group', { name: /Export Down Payment Chains/ })).toHaveCount(0);
  await expect(panel.getByText(/focus each table and use the arrow keys to reach every column/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 1 Jan 2026 31 Mar 2026 1 Jan 2026 31 Mar 2026 Chains: 4;.*Documents: 7;.*Segments: 13;/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S002 1 Apr 2026 30 Jun 2026 1 Jan 2026 30 Jun 2026 Chains: 4;.*Documents: 7;.*Segments: 13;/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 EUR .*Certified this period: EUR 100\.00;.*exact source 100\.000000.*Certified running total: EUR 165\.00;.*exact source 165\.000000.*Awaiting release: EUR 15\.25;.*exact source 15\.250000.*Released: EUR 90\.00;.*exact source 90\.000000.*Payable: EUR 80\.00;.*exact source 80\.000000.*Retention held: EUR 10\.00;.*exact source 10\.000000.*Paid: EUR 40\.00;.*exact source 40\.000000.*Still to pay: EUR 40\.00;.*exact source 40\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 USD .*Certified this period: USD 0\.00;.*status Published zero;.*exact source 0\.000000.*Certified running total: USD 125\.00;.*exact source 125\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S002 JPY .*Certified this period: JPY \(2\.00\);.*exact source -2\.000000.*Certified running total: JPY 5\.00;.*exact source 5\.000000/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /^S001 EUR mismatch .*Awaiting ledger: EUR 15\.25;.*exact source 15\.250000.*Awaiting control: No value was returned for this figure\. This is not zero\..*Retention ledger: EUR \(10\.00\);.*exact source -10\.000000.*Retention control: EUR \(9\.00\);.*exact source -9\.000000.*Retention difference: EUR \(1\.00\);.*exact source -1\.000000.*mismatch$/ })).toBeVisible();
  await expect(panel.getByText('Restricted synthetic name')).toHaveCount(0);
  await panel.getByRole('region', { name: 'Down Payment Chains reconciliation diagnostics table' }).locator('details summary').first().click();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains reconciliation diagnostics table' }).getByRole('row', { name: /S001 EUR/ }).getByRole('code')).toHaveText('["D1/1","D1/2"]');
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(reads).toHaveLength(2); expect(reads[0].path.endsWith('/Coverage')).toBe(true); expect(reads[0].query.get('companies')).toBe('S001,S002');
  expect(reads[0].query.get('expected_version')).toBeNull(); expect(reads[1].path.endsWith('/Groups')).toBe(true); expect(reads[1].query.get('expected_version')).toBe('11');
  for (const { query } of reads) { expect(query.get('$top')).toBe('200'); expect(query.get('$skip')).toBe('0'); expect(query.has('$filter')).toBe(false); expect(query.get('$select')).not.toContain('company_name'); }

  await page.addScriptTag({ content: axe.source });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 }); expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const name of ['Down Payment Chains coverage table', 'Down Payment Chains amounts table', 'Down Payment Chains reconciliation diagnostics table']) {
        const table = panel.getByRole('region', { name }); expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
        await table.evaluate((el) => { el.scrollLeft = 0; }); await table.focus(); await table.press('ArrowRight');
        expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0); await table.evaluate((el) => { el.scrollLeft = 0; });
      }
      await page.evaluate(() => globalThis.scrollTo(0, 0)); await page.screenshot({ path: `test-results/down-payment-${width}-${theme}.png` });
    }
    expect(await violations(panel)).toEqual([]);
  }
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  for (const [entity, label, format] of [['Coverage', 'coverage', 'csv'], ['Coverage', 'coverage', 'xlsx'], ['Groups', 'groups', 'csv'], ['Groups', 'groups', 'xlsx']]) {
    const download = page.waitForEvent('download');
    await panel.getByRole('group', { name: `Export Down Payment Chains ${label}` }).getByRole('button', { name: format === 'csv' ? 'CSV' : 'Excel' }).click();
    expect((await download).suggestedFilename()).toBe(`jod_down-payment-chains-${entity.toLowerCase()}_v11.${format}`);
  }
  const exports = mock.requests.filter(({ path }) => path.includes('/export'));
  expect(exports).toHaveLength(4);
  for (const { path } of exports) { expect(path).toContain("companies='S001,S002'"); expect(path).toContain('expected_version=11'); expect(path).toMatch(/format='(?:csv|xlsx)'/); expect(path).not.toMatch(/date_from|date_to/); }

  // A chart bar sets a slice and re-queries Groups on the server with $filter;
  // clearing the slice restores the unfiltered read.
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await panel.getByRole('button', { name: /S001 · EUR 100\.00, Certified this period\..*Filter rows by this company and currency/ }).click();
  await expect(panel.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toContainText('S001 · EUR');
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' }).getByRole('row', { name: /S001 EUR/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' }).getByRole('row', { name: /S001 USD/ })).toHaveCount(0);
  await expect.poll(() => mock.requests.filter(({ query }) => query.get('$filter')).length).toBeGreaterThan(0);
  const sliced = mock.requests.filter(({ query }) => query.get('$filter')).at(-1);
  expect(sliced.path.endsWith('/Groups')).toBe(true);
  expect(sliced.query.get('$filter')).toContain("company_code eq 'S001'");
  expect(sliced.query.get('$filter')).toContain("currency eq 'EUR'");
  await panel.getByRole('button', { name: 'Clear slice filter' }).click();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' }).getByRole('row', { name: /S001 USD/ })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Clear slice filter' })).toHaveCount(0);
});

test('Coverage and Groups use explicit bounded pages pinned to the same version', async ({ page }) => {
  const companies = Array.from({ length: 201 }, (_, i) => `C${String(i).padStart(3, '0')}`);
  const coverage = companies.map((company) => coverageRow(company)); const groups = companies.map((company) => groupRow(company, 'EUR'));
  const mock = await mockDpc(page, { coverage, groups }); await openDpc(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More coverage' }).click(); await expect(panel.getByRole('row', { name: /C200/ })).toBeVisible();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' }).getByRole('row', { name: /C200 EUR/ })).toBeVisible();
  await expect(panel.getByRole('region', { name: 'Down Payment Chains reconciliation diagnostics table' }).getByRole('row', { name: /C200 EUR/ })).toBeVisible();
  const pages = mock.requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && Number(query.get('$skip')) > 0);
  expect(pages).toHaveLength(2);
  for (const { query } of pages) { expect(query.get('companies')).toBe('all'); expect(query.get('$skip')).toBe('200'); expect(query.get('$top')).toBe('200'); expect(query.get('expected_version')).toBe('11'); }
  await expect(panel.getByText(/Dashboard dates \(none selected\) are not applied/)).toBeVisible();
});

test('empty publication and absent groups stay unknown rather than becoming zero', async ({ page }) => {
  const mock = await mockDpc(page, { coverage: [coverageRow('S001')], groups: [] }); await openDpc(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await expect(panel.getByText('Data version 11', { exact: true })).toBeVisible();
  await expect(panel.getByText(/No group rows were returned.*does not establish a zero amount/)).toBeVisible();
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('group', { name: 'Export Down Payment Chains groups' })).toBeVisible();
  await page.getByRole('button', { name: 'S001', exact: false }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await panel.getByRole('tab', { name: 'Overview' }).click();
  await expect(panel.getByText(/No row version was returned.*publication status and versioned exports are unknown/)).toBeVisible();
  await expect(panel.getByText(/No coverage rows were returned/)).toBeVisible();
  await expect(panel.getByText(/No group rows were returned/)).toBeVisible();
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('group', { name: /Export Down Payment Chains/ })).toHaveCount(0);
  await expect(panel.getByText(/Exports are available when a row version was returned/)).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups')).at(-1).query.get('companies')).toBe('S002');
});

test('409 on the pinned Groups read or export withholds stale values and refreshes', async ({ page }) => {
  const mock = await mockDpc(page, { failEntity: 'Groups', failExport: true, bumpVersion: true });
  await openDpc(page); const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await panel.getByRole('button', { name: 'Refresh summary' }).click();
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Down Payment Chains groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Down Payment Chains/ })).toHaveCount(0);
  expect(mock.requests.find(({ path }) => path.endsWith('/Groups')).query.get('expected_version')).toBe('11');
  expect(mock.requests.find(({ path }) => path.includes('/exportGroups(')).path).toContain('expected_version=12');
});

test('409 on a later Groups page withholds both summary tables', async ({ page }) => {
  const groups = Array.from({ length: 201 }, (_, i) => groupRow(`C${String(i).padStart(3, '0')}`, 'EUR'));
  await mockDpc(page, { groups, failPage: 'Groups', bumpVersion: true }); await openDpc(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0); await expect(panel.getByRole('group', { name: /Export Down Payment Chains/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh summary' }).click();
  // Wait by selector first. When a text check misses, Playwright also reads the whole page for its failure
  // message; with 200 rows that read takes seconds and uses up the assertion's own time (AUD-25).
  await page.locator('.dpc-version', { hasText: 'Data version 12' }).waitFor({ timeout: 5000 });
  await expect(panel.getByText('Data version 12', { exact: true })).toBeVisible();
});

test('a late export failure cannot replace a DPC version-conflict refresh state', async ({ page }) => {
  const mock = await mockDpc(page, { holdFirstExport: true, failExport: true }); await openDpc(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await panel.getByRole('tab', { name: 'Exports' }).click();
  await panel.getByRole('group', { name: 'Export Down Payment Chains coverage' }).getByRole('button', { name: 'CSV' }).click(); await mock.pendingExport.started;
  await panel.getByRole('group', { name: 'Export Down Payment Chains groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('button', { name: 'Refresh summary' })).toBeVisible(); const late = page.waitForResponse((response) => response.url().includes('/exportCoverage('));
  mock.pendingExport.release(); expect((await late).status()).toBe(503);
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('button', { name: 'Refresh summary' })).toBeVisible(); await expect(panel.getByRole('table')).toHaveCount(0);
});

test('changing company scope cancels a pending version-pinned Groups page', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.abortedDpc = []; const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/down-payment-chains/Groups?')) {
        const skip = new URL(input, globalThis.location.href).searchParams.get('$skip');
        if (skip !== '0') options?.signal?.addEventListener('abort', () => globalThis.abortedDpc.push(skip), { once: true });
      }
      return originalFetch(input, options);
    };
  });
  const coverage = [coverageRow('S002'), ...Array.from({ length: 200 }, (_, i) => coverageRow(`C${String(i).padStart(3, '0')}`))];
  const groups = [groupRow('S002', 'EUR'), ...Array.from({ length: 200 }, (_, i) => groupRow(`C${String(i).padStart(3, '0')}`, 'EUR'))];
  const mock = await mockDpc(page, { coverage, groups, holdPage: true }); await openDpc(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await panel.getByRole('button', { name: 'More groups' }).click(); await mock.pendingPage.started;
  await page.getByRole('button', { name: 'All accessible companies' }).click(); await page.getByRole('checkbox', { name: /All companies I can access/ }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check(); await page.getByRole('button', { name: 'Show' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.abortedDpc)).toEqual(['200']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 EUR/ })).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /C000/ })).toHaveCount(0); mock.pendingPage.release();
});

test('a group with blank or whitespace-only company or currency does not slice rows', async ({ page }) => {
  // companies=all so the mock returns the blank-identity groups (the company
  // scope filter in the mock would otherwise drop a whitespace company).
  const mock = await mockDpc(page, { groups: [
    groupRow('S001', 'EUR'),
    groupRow('   ', 'EUR', { certified_period: '7.000000', certified_running_total: '7.000000' }),
    groupRow('S001', ' ', { certified_period: '9.000000', certified_running_total: '9.000000' }),
    groupRow('S001', '', { certified_period: '11.000000', certified_running_total: '11.000000' }),
  ] });
  await openDpc(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  const blankBars = panel.getByRole('button', { name: /does not filter rows/ });
  await expect(blankBars).toHaveCount(3);
  await expect(panel.getByRole('button', { name: /Filter rows by this company and currency/ })).toHaveCount(1);
  for (let index = 0; index < 3; index += 1) await blankBars.nth(index).click();
  await expect(panel.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.report-frame-slice-chip')).toHaveCount(0);
  await expect(blankBars.first()).toHaveAttribute('aria-pressed', 'false');
  expect(mock.requests.filter(({ query }) => query.get('$filter'))).toHaveLength(0);
  await expect(panel.getByRole('region', { name: 'Down Payment Chains amounts table' }).getByRole('row', { name: /S001 EUR/ })).toBeVisible();
});

test('visible sort controls default to company A–Z coverage and highest still_to_pay groups with allow-listed $orderby', async ({ page }) => {
  const coverage = [
    coverageRow('S002', { chain_rows: 9 }),
    coverageRow('S001', { chain_rows: 2 }),
  ];
  const groups = [
    groupRow('S002', 'JPY', { still_to_pay: '5.000000', certified_period: '300.000000' }),
    groupRow('S001', 'EUR', { still_to_pay: '50.000000', certified_period: '10.000000' }),
    groupRow('S001', 'USD', { still_to_pay: '-1.000000', certified_period: '20.000000' }),
  ];
  const mock = await mockDpc(page, { coverage, groups, applyOrder: true });
  await openDpc(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });
  const coverageSelect = panel.getByLabel('Sort coverage rows by');
  const groupsSelect = panel.getByLabel('Sort group rows by');
  await expect(coverageSelect).toHaveValue('company_code:asc');
  await expect(groupsSelect).toHaveValue('still_to_pay:desc');
  const coverageTable = panel.getByRole('region', { name: 'Down Payment Chains coverage table' });
  const coverageOrder = () => coverageTable.locator('tbody tr th').allTextContents();
  await expect.poll(coverageOrder).toEqual(['S001', 'S002']);
  const amounts = panel.getByRole('region', { name: 'Down Payment Chains amounts table' });
  const diagnostics = panel.getByRole('region', { name: 'Down Payment Chains reconciliation diagnostics table' });
  const groupOrder = (table) => table.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[1].textContent}`));
  await expect.poll(() => groupOrder(amounts)).toEqual(['S001|EUR', 'S002|JPY', 'S001|USD']);
  await expect.poll(() => groupOrder(diagnostics)).toEqual(['S001|EUR', 'S002|JPY', 'S001|USD']);
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(reads[0].query.get('$orderby')).toBe('company_code');
  expect(reads[1].query.get('$orderby')).toBe('still_to_pay desc,company_code,currency');

  const sortRequest = (entity, orderby) => page.waitForResponse((response) => response.url().includes(`/odata/v4/down-payment-chains/${entity}?`)
    && new URL(response.url()).searchParams.get('$orderby') === orderby);
  const groupAsc = sortRequest('Groups', 'certified_period,company_code,currency');
  await groupsSelect.selectOption('certified_period:asc');
  await groupAsc;
  await expect.poll(() => groupOrder(amounts)).toEqual(['S001|EUR', 'S001|USD', 'S002|JPY']);
  const groupAscRead = mock.requests.filter(({ path }) => path.endsWith('/Groups')).at(-1);
  expect(groupAscRead.query.get('$skip')).toBe('0');
  expect(groupAscRead.query.get('expected_version')).toBe('11');

  const coverageSort = sortRequest('Coverage', 'chain_rows desc,company_code');
  await coverageSelect.selectOption('chain_rows:desc');
  await coverageSort;
  await expect.poll(coverageOrder).toEqual(['S002', 'S001']);
  const coverageRead = mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1);
  expect(coverageRead.query.get('$skip')).toBe('0');
  expect(coverageRead.query.get('expected_version')).toBeNull();

  const currencySort = sortRequest('Groups', 'currency,company_code');
  await groupsSelect.selectOption('currency:asc');
  await currencySort;
  await expect.poll(() => groupOrder(amounts)).toEqual(['S001|EUR', 'S002|JPY', 'S001|USD']);
});

test('Down Payment Chains target report shell: back link, question, document currency, coverage, loaded search, figure and Continue exploring', async ({ page }) => {
  await mockDpc(page);
  await openDpc(page);
  const panel = page.getByRole('region', { name: 'Down Payment Chains summary' });

  await expect(panel.getByRole('link', { name: /Projects & Margins/ })).toHaveAttribute('href', '#/area/projects');
  const pin = panel.getByRole('button', { name: 'Pin Down Payment Chains' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Down Payment Chains' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Down Payment Chains' }).click();
  await panel.getByRole('button', { name: /Definition/ }).click();
  const definition = page.getByRole('dialog');
  await expect(definition.getByText(/source mapping unverified/)).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'How much certified work is still unpaid?' })).toBeVisible();
  await expect(panel.getByText(/No dashboard date filter · Published data · version 11\./)).toBeVisible();
  await expect(panel.getByText('Document currency', { exact: true })).toBeVisible();
  await expect(panel.getByText('Dates not applied')).toBeVisible();
  await expect(panel.locator('.dpc-figure')).toContainText('3');
  await expect(panel.getByRole('button', { name: 'Export', exact: true })).toBeVisible();

  await panel.getByRole('button', { name: '2 / 2 reporting' }).click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText(/Period 1 Jan 2026 to 31 Mar 2026/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  const search = panel.getByLabel('Search loaded rows');
  // AUD-52: a date is found as the screen writes it and as it is stored.
  for (const date of ['31 Mar 2026', '2026-03-31']) {
    await search.fill(date);
    await expect(panel.getByRole('region', { name: 'Down Payment Chains coverage table' })).toBeVisible();
  }
  await search.fill('USD');
  const amounts = panel.getByRole('region', { name: 'Down Payment Chains amounts table' });
  await expect(amounts.getByRole('row', { name: /S001 USD/ })).toBeVisible();
  await expect(amounts.getByRole('row', { name: /S001 EUR/ })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Down Payment Chains coverage table' })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(amounts.getByRole('row', { name: /S001 EUR/ })).toBeVisible();

  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Down Payment Chain List' })).toHaveAttribute('href', '#/report/dpc-chain-list');
});
