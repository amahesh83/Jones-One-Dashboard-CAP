import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const feeds = [
  {
    table: 'EKKO', sap_name: 'EKKO', status: 'loaded', loads: 3, last_load_id: 'load-100',
    last_source: 'sap', last_loaded_at: '2026-12-10T11:15:00Z', rows_in_last_load: 1250,
    last_good_at: '2026-12-09T09:30:00Z', raw_row_contents: 'RAW-CONTENT-SHOULD-NEVER-RENDER',
  },
  {
    table: 'SAPPCE_TDPC01', sap_name: '/SAPPCE/TDPC01', status: 'synthetic only', loads: 2,
    last_load_id: 'load-101', last_source: 'synthetic', last_loaded_at: '2026-12-11T08:00:00Z',
    rows_in_last_load: 17, last_good_at: null,
  },
  {
    table: 'MSEG', sap_name: 'MSEG', status: 'not loaded', loads: 0, last_load_id: null,
    last_source: null, last_loaded_at: null, rows_in_last_load: null, last_good_at: null,
  },
];

async function mockFeeds(page, { response = { value: feeds }, failOnce = false } = {}) {
  const requests = [];
  let failed = false;
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, async (route) => {
    requests.push(route.request().url());
    if (failOnce && !failed) {
      failed = true;
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service unavailable' } }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
  });
  return requests;
}

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

async function mockMyAccess(page, roles = ADMIN_ROLES) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

async function openFeeds(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  await expect(page.getByRole('tab', { name: 'Data catalogue' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toBeVisible();
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('catalogue shows metadata only, truthful statuses, searchable fields, and keyboard access', async ({ page }) => {
  const requests = await mockFeeds(page);
  await openFeeds(page);
  await expect(page.getByRole('heading', { name: 'Data Feeds', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const adminSections = page.getByRole('navigation', { name: 'Admin sections' });
  await expect(adminSections.getByRole('button', { name: 'Data Feeds', exact: true })).toHaveAttribute('aria-current', 'page');
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('columnheader', { name: 'Stored table' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /SAPPCE_TDPC01 \/SAPPCE\/TDPC01 Synthetic only/ })).toBeVisible();
  const tablePanel = panel.getByRole('region', { name: 'Data feed catalogue table' });
  await expect(tablePanel.getByText('Loaded from a real load')).toBeVisible();
  await expect(tablePanel.getByRole('row', { name: /EKKO EKKO Loaded from a real load 3 load-100 sap 10 Dec 2026, 11:15 UTC 1250 9 Dec 2026, 09:30 UTC/ })).toBeVisible();
  await expect(tablePanel.getByText('Synthetic only')).toBeVisible();
  await expect(tablePanel.getByText('Not loaded')).toBeVisible();
  await expect(panel.getByRole('row', { name: /MSEG MSEG Not loaded 0 Not available/ })).toBeVisible();
  await expect(panel.getByText('1250')).toBeVisible();
  await expect(panel.getByText('9 Dec 2026, 09:30 UTC')).toBeVisible();
  await expect(panel.getByText(/checked version means its control totals matched/)).toBeVisible();
  await expect(panel.getByText(/Status reflects the newest load containing rows/)).toBeVisible();
  await expect(panel.getByText(/dashboard company and date selections do not filter/)).toBeVisible();
  await expect(panel.getByText(/approved, planned or prohibited/)).toBeVisible();
  await expect(panel.getByText('RAW-CONTENT-SHOULD-NEVER-RENDER')).toHaveCount(0);
  await expect(panel.getByText(/company scope|posting date/i)).toHaveCount(0);
  expect(requests).toHaveLength(1);
  const requestUrl = new URL(requests[0]);
  expect(requestUrl.pathname).toMatch(/\/odata\/v4\/feeds\/feeds\(\)$/);
  expect(requestUrl.search).toBe('');

  const search = panel.getByRole('searchbox', { name: /Search stored name/ });
  for (const phrase of ['Loaded from a real load', 'real load']) {
    await search.fill(phrase);
    await expect(panel.getByRole('row')).toHaveCount(2);
    await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  }
  await search.fill('TDPC01');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /SAPPCE_TDPC01/ })).toBeVisible();
  await search.fill('load-100');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  await search.fill('1250');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  await search.fill('');
  const status = panel.getByLabel('Load status');
  await status.selectOption('not loaded');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /MSEG/ })).toBeVisible();
  await status.selectOption('all');
  await status.focus();
  await page.keyboard.press('Shift+Tab');
  expect(await search.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);
  await page.keyboard.press('Tab');
  expect(await status.evaluate((element) => element === element.ownerDocument.activeElement)).toBe(true);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  const table = tablePanel;
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await table.evaluate((element) => { element.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    await expect(panel.getByRole('columnheader', { name: 'Last load in a checked version' })).toBeAttached();
    await page.screenshot({ path: `test-results/data-feeds-${width}-light.png` });
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/data-feeds-320-dark.png' });
});

test('loading and empty catalogue states do not fabricate table availability or zero counts', async ({ page }) => {
  let release;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const waiting = new Promise((resolve) => { release = resolve; });
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, async (route) => {
    markStarted();
    await waiting;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) });
  });
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('status')).toHaveText('Loading feed catalogue…');
  await started;
  release();
  await expect(panel.getByRole('status')).toContainText('No feed catalogue entries were returned');
  await expect(panel.getByRole('status')).toContainText('unknown');
  await expect(panel.getByText('$0')).toHaveCount(0);
});

const DIAG_PLAIN = 'A purchase order has no currency, so it cannot be valued in any currency.';
const DIAG_FIX = 'In SAP (ME23N), set the PO currency, or confirm the PO is a test document and leave it listed.';
const diagSummary = {
  run_id: 'run-1', load_id: 'load-1', status: 'partial',
  started_at: '2026-12-14T09:00:00Z', finished_at: '2026-12-14T09:41:00Z',
  measures: [
    {
      measure: 'received', status: 'build-failed', problem: 'blank_po_currency: 3 row(s) in companies S001', total: 3,
      groups: [{
        code: 'blank_po_currency', plain: DIAG_PLAIN, fix: DIAG_FIX, owner: 'SAP data',
        outcome: 'LIST', count: 3, records: [],
      }],
    },
    { measure: 'invoiced', status: 'published', problem: '', total: 0, groups: [] },
  ],
};
const diagRecords = [
  { run_id: 'run-1', seq: 1, measure: 'received', code: 'blank_po_currency', outcome: 'LIST', company_code: 'S001', table_name: 'EKKO', document: '4500000001', item: '10', field: 'WAERS', value: '', amount_document: null, currency_document: null, count: 1 },
  { run_id: 'run-1', seq: 2, measure: 'received', code: 'blank_po_currency', outcome: 'LIST', company_code: 'S001', table_name: 'EKKO', document: '4500000002', item: '10', field: 'WAERS', value: '', amount_document: null, currency_document: null, count: 1 },
];
const diagReport = {
  load_id: 'load-1', measure: 'received', run_ids: ['run-1'], total_rows: 2, total_items: 2,
  rows: [
    { run_id: 'run-1', seq: 1, measure: 'received', code: 'blank_po_currency', reason: DIAG_PLAIN, outcome: 'LIST', company_code: 'S001', table_name: 'EKKO', document: '4500000001', item: '10', field: 'WAERS', value: '', count: 1, amount_document: '12.500000', currency_document: 'EUR' },
    { run_id: 'run-1', seq: 2, measure: 'received', code: 'blank_po_currency', reason: DIAG_PLAIN, outcome: 'LIST', company_code: 'S002', table_name: 'EKKO', document: '4500000003', item: '10', field: 'WAERS', value: '', count: 1, amount_document: null, currency_document: null },
  ],
  notes: [
    { measure: 'received', company_code: 'S001', table_name: 'EKKO', field_name: 'WAERS', reason: 'blank_po_currency', plain: DIAG_PLAIN, outcome: 'LIST', currency_document: '', items: 2, amount_document: null },
  ],
};

async function mockDiagnostics(page, { status = 200 } = {}) {
  const reply = (body) => ({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? body : { error: { message: 'Record-level diagnostics are not available for your role' } }) });
  await page.route(/\/odata\/v4\/run\/runs\(\)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) }));
  await page.route(/\/odata\/v4\/diagnostics\/diagnosticsSummary\(\)/, (route) => route.fulfill(reply(diagSummary)));
  await page.route(/\/odata\/v4\/diagnostics\/measureProblems\(/, (route) => route.fulfill(reply({
    run_id: 'run-1', measure: 'received', total: 3, groups: diagSummary.measures[0].groups, records: diagRecords,
  })));
  await page.route(/\/odata\/v4\/diagnostics\/exceptionReport\(/, (route) => route.fulfill(reply(diagReport)));
  await page.route(/\/odata\/v4\/diagnostics\/exceptionReportCsv\(/, async (route) => {
    if (status !== 200) return route.fulfill(reply({}));
    return route.fulfill({
      status: 200, contentType: 'text/csv; charset=utf-8',
      headers: { 'content-disposition': 'attachment; filename="jod_exception-report-load-1-received.csv"' },
      body: 'measure,document\r\nreceived,4500000001\r\n',
    });
  });
  await page.route(/\/odata\/v4\/diagnostics\/runLogCsv\(/, async (route) => {
    if (status !== 200) return route.fulfill(reply({}));
    return route.fulfill({
      status: 200, contentType: 'text/csv; charset=utf-8',
      headers: { 'content-disposition': 'attachment; filename="jod_run-log-run-1.csv"' },
      body: '# Section: Runs\r\nrun_id\r\nrun-1\r\n',
    });
  });
}

async function openExceptions(page) {
  await mockMyAccess(page);
  await mockFeeds(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Exceptions' }).click();
  await expect(page.getByRole('tab', { name: 'Exceptions' })).toHaveAttribute('aria-selected', 'true');
  return page.getByRole('region', { name: 'Run diagnostics and exceptions' });
}

test('diagnostics panel shows the plain sentence, fix, count and first records, lists exceptions and downloads the report', async ({ page }) => {
  await mockDiagnostics(page);
  const panel = await openExceptions(page);
  await expect(panel.getByRole('heading', { name: 'Run problems and exceptions' })).toBeVisible();
  await expect(panel.getByText(DIAG_PLAIN)).toBeVisible();
  await expect(panel.getByText('To fix:')).toBeVisible();
  await expect(panel.getByText(/ME23N/)).toBeVisible();
  await expect(panel.getByText(/Count: 3 row\(s\)/)).toBeVisible();
  await expect(panel.getByText(/Owner: SAP data/)).toBeVisible();
  await expect(panel.getByText('invoiced')).toHaveCount(0);

  const recordsButton = panel.getByRole('button', { name: 'Show first 20 records for received' });
  await recordsButton.focus();
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('button', { name: 'Hide first 20 records for received' })).toHaveAttribute('aria-expanded', 'true');
  await expect(panel.getByRole('row', { name: /S001 4500000001 10 WAERS/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S001 4500000002 10 WAERS/ })).toBeVisible();

  await panel.getByRole('button', { name: 'View exceptions for received' }).click();
  await expect(panel.getByRole('heading', { name: 'Exception report for received' })).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 EKKO 4500000003 10 WAERS/ })).toBeVisible();
  await expect(panel.getByRole('cell', { name: DIAG_PLAIN }).first()).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Counts for this load (DataNotes)' })).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download exception report for received' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('jod_exception-report-load-1-received.csv');

  const runLogPromise = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download run log' }).click();
  expect((await runLogPromise).suggestedFilename()).toBe('jod_run-log-run-1.csv');

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
});

test('a role the D5 setting does not allow sees no diagnostics panel, no Exceptions tab and no error', async ({ page }) => {
  await mockDiagnostics(page, { status: 403 });
  // The shell roles only let the mocked user reach Admin; the diagnostics service itself answers 403.
  await mockMyAccess(page);
  await mockFeeds(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await expect(page.getByRole('tab', { name: 'Exceptions' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Run diagnostics and exceptions' })).toHaveCount(0);
  await expect(page.getByText(/Diagnostics could not be read/)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toBeVisible();
});

test('load errors have a retry action and recover cleanly', async ({ page }) => {
  const requests = await mockFeeds(page, { failOnce: true });
  await openFeeds(page);
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByRole('alert')).toContainText('could not be loaded');
  await panel.getByRole('button', { name: 'Retry' }).click();
  await expect(panel.getByRole('row', { name: /EKKO/ })).toBeVisible();
  expect(requests).toHaveLength(2);
});

const runningRun = () => ({
  run_id: 'run-live', started_at: new Date().toISOString(), finished_at: null, requested_by: 'admin', year: '2025',
  status: 'running', load_id: null, problem: '', measures: [], progress: { phase: 'building', percent: null, eta_seconds: null, basis: null, rows_loaded: 0, tables_done: 20, tables_total: 20, last_table: null, last_slice: null, last_at: new Date().toISOString() },
});

async function mockRunPanel(page, { rows = [] } = {}) {
  const state = { rows, posts: [], csrf: 0, conflict: false };
  await page.route(/\/odata\/v4\/run\/runs\(\)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: state.rows }) }));
  await page.route(/\/odata\/v4\/run\/runNow/, async (route) => {
    state.posts.push(route.request().postDataJSON());
    if (state.conflict) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'RunInProgress', message: 'A run is already in progress' } }) });
    state.rows = [runningRun(), ...state.rows];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: 'run-live' }) });
  });
  await page.route(/\/odata\/v4\/run\/$/, (route) => {
    state.csrf += 1;
    return route.fulfill({ status: 200, headers: { 'x-csrf-token': 'tok' }, contentType: 'application/json', body: '{}' });
  });
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) }));
  return state;
}

async function openRunPanel(page) {
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Run & publish' }).click();
  return page.getByRole('region', { name: 'Run now and progress' });
}

test('Rebuild & republish asks first, Cancel posts nothing, and confirming posts only the rebuild flag', async ({ page }) => {
  const state = await mockRunPanel(page, { rows: [] });
  const panel = await openRunPanel(page);
  const rebuildButton = panel.getByRole('button', { name: 'Rebuild & republish' });
  await expect(rebuildButton).toBeEnabled();
  await rebuildButton.click();
  const confirm = panel.getByRole('group', { name: 'Confirm rebuilding and republishing' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('without reading SAP again');
  await expect(confirm).toContainText('keep their last good version');
  await expect(confirm).toContainText('only one run can go at a time');
  await expect(confirm.getByRole('button', { name: 'Yes, rebuild and republish' })).toBeFocused();
  expect(state.posts).toHaveLength(0);
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);

  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(rebuildButton).toBeFocused();
  expect(state.posts).toHaveLength(0);

  await rebuildButton.click();
  await panel.getByRole('button', { name: 'Yes, rebuild and republish' }).click();
  await expect.poll(() => state.posts.length).toBe(1);
  expect(state.posts[0]).toEqual({ rebuild: true });
  expect(state.csrf).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Rebuild & republish' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeDisabled();
});

test('Rebuild & republish is disabled while a run is going and reports a refused start in plain words', async ({ page }) => {
  const state = await mockRunPanel(page, { rows: [runningRun()] });
  const panel = await openRunPanel(page);
  await expect(panel.getByRole('button', { name: 'Rebuild & republish' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeDisabled();

  state.rows = [];
  state.conflict = true;
  await panel.getByRole('button', { name: 'Refresh' }).click();
  await expect(panel.getByRole('button', { name: 'Rebuild & republish' })).toBeEnabled();
  await panel.getByRole('button', { name: 'Rebuild & republish' }).click();
  await panel.getByRole('button', { name: 'Yes, rebuild and republish' }).click();
  await expect(panel.getByRole('alert')).toContainText('Could not start the rebuild: A run is already going. Wait for it to finish.');
  expect(state.posts).toEqual([{ rebuild: true }]);
});

test('source health counts real catalogue states, links to the filtered catalogue and feed details separate latest attempt from last good', async ({ page }) => {
  await mockDiagnostics(page);
  await mockFeeds(page);
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();

  const health = page.getByRole('region', { name: 'Source health' });
  await expect(health.getByRole('button', { name: /^Ready: 1 feed\. Loaded from a real load\./ })).toBeVisible();
  await expect(health.getByRole('button', { name: /^Partial: 1 feed\. Synthetic only\./ })).toBeVisible();
  await expect(health.getByRole('button', { name: /^Held: 1 feed\. Not loaded\./ })).toBeVisible();
  await expect(health.getByRole('button', { name: /^Ready: 1 feed\./ })).toContainText('EKKO');
  await expect(health.getByRole('button', { name: /^Held: 1 feed\./ })).toContainText('MSEG');

  await health.getByRole('button', { name: /^Partial: 1 feed\./ }).click();
  await expect(page.getByRole('tab', { name: 'Data catalogue' })).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('region', { name: 'Data Feeds catalogue' });
  await expect(panel.getByLabel('Load status')).toHaveValue('synthetic only');
  await expect(panel.getByRole('row')).toHaveCount(2);
  await expect(panel.getByRole('row', { name: /SAPPCE_TDPC01/ })).toBeVisible();

  const detailsButton = panel.getByRole('button', { name: 'View details for SAPPCE_TDPC01' });
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
  await detailsButton.click();
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
  const detailId = await detailsButton.getAttribute('aria-controls');
  expect(detailId).toBeTruthy();
  const detail = panel.getByRole('region', { name: 'Feed details for SAPPCE_TDPC01' });
  await expect(detail).toHaveAttribute('id', detailId);
  await expect(detail.getByText('Load count')).toBeVisible();
  await expect(detail.getByText('load-101')).toBeVisible();
  await expect(detail.getByText('11 Dec 2026, 08:00 UTC')).toBeVisible();
  await expect(detail.getByText('Last successful (checked version)')).toBeVisible();
  await expect(detail.getByText('Not available')).toBeVisible();
  await detail.getByRole('button', { name: 'Review exceptions' }).click();
  await expect(page.getByRole('tab', { name: 'Exceptions' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('region', { name: 'Run diagnostics and exceptions' })).toBeVisible();
});

test('run outcome, affected measures and current run identity sit above the buttons, distinct from the last good run', async ({ page }) => {
  const good = {
    run_id: 'run-good-1', started_at: '2026-12-14T09:00:00Z', finished_at: '2026-12-14T09:40:00Z',
    requested_by: 'admin', year: '2025', status: 'published', load_id: 'load-1', problem: '',
    measures: [{ measure: 'invoiced', status: 'published', version: 4, problem: '' }],
  };
  const latest = {
    run_id: 'run-current-2', started_at: '2026-12-15T09:00:00Z', finished_at: '2026-12-15T09:20:00Z',
    requested_by: 'admin', year: '2025', status: 'partial', load_id: 'load-2',
    problem: 'One measure was refused by the publish step',
    measures: [
      { measure: 'invoiced', status: 'published', version: 5, problem: '' },
      { measure: 'paid', status: 'publish-refused', version: 3, problem: 'Publish step refused it' },
      { measure: 'committed', status: 'running', version: null, problem: '' },
    ],
  };
  await page.route(/\/odata\/v4\/run\/runs\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [latest, good] }),
  }));
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }),
  }));
  await mockMyAccess(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Run & publish' }).click();

  const panel = page.getByRole('region', { name: 'Run now and progress' });
  const summary = panel.getByRole('region', { name: 'Latest run outcome' });
  await expect(summary.getByText('Partly published')).toBeVisible();
  await expect(summary.getByText('run-current-2')).toBeVisible();
  await expect(summary.getByText('Finished', { exact: true })).toBeVisible();
  await expect(summary.getByText('Failure reported — see the run details below.')).toBeVisible();
  await expect(summary.getByRole('listitem').filter({ hasText: 'paid' })).toContainText('Publish refused');
  await expect(summary.getByRole('listitem')).toHaveCount(1);
  await expect(summary.getByText('committed')).toHaveCount(0);
  await expect(summary.getByText(/Run run-good-1/)).toBeVisible();
  await expect(summary.getByText('Published run', { exact: true })).toBeVisible();
  await expect(summary.getByText('invoiced')).toHaveCount(0);

  const summaryBox = await summary.boundingBox();
  const actionsBox = await panel.getByRole('button', { name: 'Start run now' }).boundingBox();
  expect(summaryBox.y + summaryBox.height).toBeLessThanOrEqual(actionsBox.y + 1);
  await expect(panel.getByRole('alert')).toContainText('One measure was refused by the publish step');
});
