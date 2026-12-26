import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { MEASURE_NOTES } from '../srv/measure-notes.ts';

const started = () => new Date(Date.now() - 12 * 60_000).toISOString();
const running = (progress) => ({
  run_id: 'run-2', started_at: started(), finished_at: null, requested_by: 'admin', year: '2025', status: 'running',
  load_id: null, problem: '', measures: [],
  progress: { phase: 'loading', percent: 25, eta_seconds: 2160, basis: 'previous-load', rows_loaded: 1500000, tables_done: 7, tables_total: 20,
    last_table: 'BSEG', last_slice: 'company C1 block 3', last_at: new Date().toISOString(), ...progress },
});
const finished = {
  run_id: 'run-1', started_at: '2026-12-14T09:00:00Z', finished_at: '2026-12-14T09:41:00Z', requested_by: 'admin', year: '2025', status: 'partial',
  load_id: 'load-1', problem: '', progress: null,
  measures: [
    { measure: 'invoiced', status: 'published', version: 3, problem: '' },
    { measure: 'paid', status: 'not-published', version: 2, problem: 'No totals to check against' },
  ],
};

async function mockRuns(page, { status = 200, rows = [finished] } = {}) {
  const state = { rows, polls: 0, started: 0, csrf: 0, bodies: [] };
  await page.route(/\/odata\/v4\/run\/runs\(\)/, async (route) => {
    state.polls += 1;
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { value: state.rows } : { error: { message: 'no' } }) });
  });
  await page.route(/\/odata\/v4\/run\/runNow/, async (route) => {
    state.started += 1;
    state.bodies.push(route.request().postDataJSON());
    if (state.conflict) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'RunInProgress', message: 'A run is already in progress' } }) });
    state.rows = [running({ percent: 0, eta_seconds: null, rows_loaded: 0, tables_done: 0, last_table: null, last_slice: null, last_at: null }), ...state.rows];
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: 'run-2' }) });
  });
  await page.route(/\/odata\/v4\/run\/$/, async (route) => {
    state.csrf += 1;
    await route.fulfill({ status: 200, headers: { 'x-csrf-token': 'tok' }, contentType: 'application/json', body: '{}' });
  });
  await page.route(/\/odata\/v4\/feeds\/feeds\(\)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) }));
  return state;
}

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

async function mockMyAccess(page, roles = ADMIN_ROLES) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ roles }),
  }));
}

async function open(page, roles = ADMIN_ROLES) {
  await mockMyAccess(page, roles);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Run & publish' }).click();
  await expect(page.getByRole('tab', { name: 'Run & publish' })).toHaveAttribute('aria-selected', 'true');
}

// Moves the page's fake clock in one-second steps, giving each answer time to arrive, so chained timers can run.
async function tick(page, seconds) {
  for (let i = 0; i < seconds; i++) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(8);
  }
}

const violations = (panel) => panel.evaluate(async (element) => (await element.ownerDocument.defaultView.axe.run(element)).violations.map(({ id, help }) => ({ id, help })));

test('a running run shows percent, time left, the last piece and says the percentage is an estimate', async ({ page }) => {
  await mockRuns(page, { rows: [running(), finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Load: about 25% done')).toBeVisible();
  await expect(panel.getByRole('progressbar', { name: 'Load progress, an estimate' })).toHaveAttribute('value', '25');
  await expect(panel.getByText('about 36 min')).toBeVisible();
  await expect(panel.getByText('7 of 20')).toBeVisible();
  await expect(panel.getByText('1,500,000')).toBeVisible();
  await expect(panel.getByText(/BSEG, company C1 block 3/)).toBeVisible();
  await expect(panel.getByText(/covers the load only, not the build that follows/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeDisabled();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
});

test('a run that has been silent for a long time shows progress unavailable, not a stale percentage', async ({ page }) => {
  await mockRuns(page, { rows: [running({ basis: 'tables', last_at: new Date(Date.now() - 25 * 60_000).toISOString() })] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Progress unavailable')).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText(/Nothing has finished for/);
  await expect(panel.getByRole('progressbar')).toHaveCount(0);
  await expect(panel.getByText('Time left', { exact: true })).toHaveCount(0);
});

test('the first load says its percentage is rough, covers the load only, and gives no time left until the server has one', async ({ page }) => {
  await mockRuns(page, { rows: [running({ basis: 'tables', eta_seconds: null })] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText(/first load, so it only counts finished tables/)).toBeVisible();
  await expect(panel.getByText('shown after the first few pieces are done')).toBeVisible();
});

test('while a run is going the panel refreshes itself, and a finished run shows each measure and why', async ({ page }) => {
  await page.clock.install();
  const state = await mockRuns(page, { rows: [running({ percent: 10 }), finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Load: about 10% done')).toBeVisible();
  state.rows = [{ ...finished, run_id: 'run-2', status: 'published', measures: [{ measure: 'invoiced', status: 'published', version: 4, problem: '' }] }, finished];
  await tick(page, 6);
  await expect(panel.getByText('Published', { exact: true }).first()).toBeVisible();
  await expect(panel.getByRole('row', { name: /invoiced – Published 4/ })).toBeVisible();
  expect(state.polls).toBeGreaterThan(1);
  const before = state.polls;
  await tick(page, 70);
  expect(state.polls).toBe(before); // no run going: no more polling
});

test('polling slows down while nothing changes', async ({ page }) => {
  await page.clock.install();
  const state = await mockRuns(page, { rows: [running({ percent: 10 }), finished] });
  await open(page);
  const base = state.polls;
  await tick(page, 5 + 10 + 20 + 40 + 60); // waits of 5, 10, 20, 40, 60 s
  const after = state.polls - base;
  expect(after).toBeLessThanOrEqual(6);
  expect(after).toBeGreaterThanOrEqual(4);
  const [row] = state.rows;
  state.rows = [{ ...row, progress: { ...row.progress, rows_loaded: row.progress.rows_loaded + 5, last_at: new Date().toISOString() } }, finished];
  await tick(page, 61); // the next look (at most a minute away) sees the change
  const changedAt = state.polls;
  await tick(page, 6); // after a change the next look comes after 5 s again
  expect(state.polls).toBeGreaterThan(changedAt);
});

test('a finished run lists its measures with the reason, and the refused ones are not hidden', async ({ page }) => {
  await mockRuns(page);
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Partly published')).toBeVisible();
  await expect(panel.getByRole('row', { name: /paid – Built, not published .* 2 No totals to check against/ })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
});

test('Start run asks first, then starts, and the new run shows at once', async ({ page }) => {
  const state = await mockRuns(page);
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await panel.getByRole('button', { name: 'Start run now' }).click();
  await expect(panel.getByText(/about 40 minutes and only one run can go at a time/)).toBeVisible();
  expect(state.started).toBe(0);
  await panel.getByRole('button', { name: 'Cancel' }).click();
  expect(state.started).toBe(0);
  await panel.getByRole('button', { name: 'Start run now' }).click();
  await panel.getByRole('button', { name: 'Yes, start the run' }).click();
  await expect(panel.getByText('Running', { exact: true })).toBeVisible();
  expect(state.started).toBe(1);
  expect(state.bodies).toEqual([{}]);
  expect(state.csrf).toBeGreaterThan(0);
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeDisabled();
});

test('a refused start (a run is already going) says so in plain words', async ({ page }) => {
  const state = await mockRuns(page);
  state.conflict = true;
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await panel.getByRole('button', { name: 'Start run now' }).click();
  await panel.getByRole('button', { name: 'Yes, start the run' }).click();
  await expect(panel.getByRole('alert')).toContainText('A run is already going. Wait for it to finish.');
});

test('someone who is not an admin sees no run panel and no error', async ({ page }) => {
  await mockRuns(page, { status: 403 });
  await open(page, ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical']);
  await page.getByRole('tab', { name: 'Data catalogue' }).click();
  await expect(page.getByRole('region', { name: 'Data Feeds catalogue' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Run now and progress' })).toHaveCount(0);
  await expect(page.getByText(/Run status could not be read/)).toHaveCount(0);
});

test('a queued run (waiting for a task) says so, blocks a second start, keeps polling and moves on when the task starts', async ({ page }) => {
  await page.clock.install();
  const queued = { run_id: 'run-3', started_at: new Date(Date.now() - 4 * 60_000).toISOString(), finished_at: null, requested_by: 'admin', year: '2025', status: 'queued', load_id: null, problem: '', measures: [], progress: null };
  const state = await mockRuns(page, { rows: [queued, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Queued', { exact: true })).toBeVisible();
  await expect(panel.getByText('Waiting for a task to start the run')).toBeVisible();
  await expect(panel.getByText('4 min')).toBeVisible();
  await expect(panel.getByText(/marked failed/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeDisabled();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  const before = state.polls;
  state.rows = [{ ...running({ percent: 5 }), run_id: 'run-3' }, finished];
  await tick(page, 12);
  expect(state.polls).toBeGreaterThan(before); // it kept asking while queued
  await expect(panel.getByText('Load: about 5% done')).toBeVisible();
});

test('a running run with a partial measures list shows the percentage and each measure, then updates on the next poll', async ({ page }) => {
  await page.clock.install();
  const longProblem = `${'Build failed: a required check did not pass. '.repeat(3)}${'Extra tail detail that must be cut off. '.repeat(3)}`;
  const buildingProgress = { phase: 'building', percent: null, eta_seconds: null, basis: null, rows_loaded: 0, tables_done: 20, tables_total: 20, last_table: null, last_slice: null, last_at: new Date().toISOString() };
  const row = {
    ...running(buildingProgress),
    measures: [
      { measure: 'invoiced', status: 'published', version: 3, problem: '' },
      { measure: 'paid', status: 'build-failed', version: null, problem: longProblem },
      { measure: 'received', status: 'running', version: null, problem: '' },
      { measure: 'committed', status: 'queued', version: null, problem: '' },
    ],
  };
  const state = await mockRuns(page, { rows: [row, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  const liveLine = panel.locator('[aria-live="polite"]');
  await expect(liveLine).toHaveCount(1);
  await expect(liveLine).toContainText('Measure progress: 2 of 4 finished (50%). Build phase.');
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveAttribute('value', '50');
  await expect(panel.getByText(/Percentage: measures with a final result divided by the measures returned/)).toBeVisible();
  await expect(panel.getByRole('row', { name: /invoiced – Published 3/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /paid – Build failed/ }).getByText(`${longProblem.slice(0, 117)}…`)).toBeVisible();
  await expect(panel.getByRole('row', { name: /paid – Build failed/ }).getByText(/Extra tail detail/)).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /received – Running/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /committed – Queued/ })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  // One more measure lands; the next poll (the panel asks again while a run is going) must show it.
  state.rows = [{
    ...row,
    progress: { ...buildingProgress, rows_loaded: 5, last_at: new Date().toISOString() },
    measures: [
      { measure: 'invoiced', status: 'published', version: 3, problem: '' },
      { measure: 'paid', status: 'build-failed', version: null, problem: longProblem },
      { measure: 'received', status: 'published', version: 2, problem: '' },
      { measure: 'committed', status: 'running', version: null, problem: '' },
    ],
  }, finished];
  await tick(page, 12);
  await expect(liveLine).toContainText('Measure progress: 3 of 4 finished (75%).');
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveAttribute('value', '75');
  await expect(panel.getByRole('row', { name: /received – Published 2/ })).toBeVisible();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
});

test('a running run whose payload has no planned total says so instead of inventing a percentage', async ({ page }) => {
  await mockRuns(page, { rows: [{ ...running({ phase: 'building', percent: null, eta_seconds: null, basis: null, tables_done: 20, tables_total: 20, last_table: null, last_slice: null }), measures: [{ measure: 'invoiced', status: 'published', version: 3, problem: '' }] }, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.locator('[aria-live="polite"]')).toContainText(/1 finished so far\. The service does not report how many measures are planned/);
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /invoiced – Published 3/ })).toBeVisible();
});

test('a finished run shows final counts by result alongside the per-measure table', async ({ page }) => {
  const done = {
    ...finished,
    run_id: 'run-9',
    measures: [
      { measure: 'invoiced', status: 'published', version: 4, problem: '' },
      { measure: 'paid', status: 'build-failed', version: null, problem: 'Build failed while staging' },
      { measure: 'received', status: 'not-published', version: 2, problem: 'No totals to check against' },
      { measure: 'committed', status: 'publish-refused', version: 1, problem: 'Publish step refused it' },
    ],
  };
  await mockRuns(page, { rows: [done] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Final counts: 1 published, 1 build failed, 1 not published, 1 publish refused.')).toBeVisible();
  await expect(panel.locator('[aria-live="polite"]')).toHaveCount(0);
  await expect(panel.getByRole('row', { name: /paid – Build failed .* Build failed while staging/ })).toBeVisible();
  await expect(panel.getByRole('row', { name: /committed – Checked, but the publish step refused it 1 Publish step refused it/ })).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
});

test('a live build-phase run shows the measure progress bar, every planned measure and its plain-English note', async ({ page }) => {
  const planned_measures = Object.keys(MEASURE_NOTES);
  const measure_notes = planned_measures.map((measure) => ({ measure, note: MEASURE_NOTES[measure] }));
  const longProblem = `${'Build failed: a required check did not pass. '.repeat(3)}${'Extra tail detail that must be cut off. '.repeat(3)}`;
  const buildingProgress = { phase: 'building', percent: null, eta_seconds: null, basis: null, rows_loaded: 0, tables_done: 20, tables_total: 20, last_table: null, last_slice: null, last_at: new Date().toISOString() };
  const row = {
    ...running(buildingProgress),
    planned_measures,
    measure_notes,
    measures: [
      { measure: 'invoiced', status: 'published', version: 3, problem: '' },
      { measure: 'paid', status: 'build-failed', version: null, problem: longProblem },
    ],
  };
  await mockRuns(page, { rows: [row, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.locator('[aria-live="polite"]')).toContainText(`Measure progress: 2 of ${planned_measures.length} finished (11%). Build phase.`);
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveAttribute('value', '11');
  await expect(panel.getByText('Percentage: measures with a final result divided by the measures planned for this run.')).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'What it does' })).toBeVisible();
  const table = panel.getByRole('region', { name: 'Run measures' });
  await expect(table.locator('tbody tr')).toHaveCount(planned_measures.length);
  for (const measure of planned_measures) {
    const tr = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: measure, exact: true }) });
    await expect(tr).toHaveCount(1);
    await expect(tr).toContainText(MEASURE_NOTES[measure]);
    if (measure !== 'invoiced' && measure !== 'paid') {
      await expect(tr.getByRole('cell').nth(1)).toHaveText('Pending');
      await expect(tr.getByRole('cell').nth(2)).toHaveText('–');
      await expect(tr.getByRole('cell').nth(3)).toHaveText('–');
    }
  }
  const invoicedRow = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: 'invoiced', exact: true }) });
  await expect(invoicedRow.getByRole('cell').nth(1)).toHaveText('Published');
  await expect(invoicedRow.getByRole('cell').nth(2)).toHaveText('3');
  await expect(invoicedRow.getByRole('cell').nth(3)).toHaveText('–');
  const paidRow = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: 'paid', exact: true }) });
  await expect(paidRow.getByRole('cell').nth(1)).toHaveText('Build failed');
  await expect(paidRow.getByText(`${longProblem.slice(0, 117)}…`)).toBeVisible();
  await expect(paidRow.getByText(/Extra tail detail/)).toHaveCount(0);
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  for (const width of [680, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.locator('html').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);
});

test('a queued run with a planned list shows every measure as Pending and zero percent finished', async ({ page }) => {
  const planned_measures = ['invoiced', 'paid', 'received'];
  const queued = {
    run_id: 'run-4', started_at: new Date(Date.now() - 2 * 60_000).toISOString(), finished_at: null, requested_by: 'admin', year: '2025',
    status: 'queued', load_id: null, problem: '', measures: [],
    planned_measures, measure_notes: planned_measures.map((measure) => ({ measure, note: MEASURE_NOTES[measure] })),
    progress: null,
  };
  await mockRuns(page, { rows: [queued, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.locator('[aria-live="polite"]')).toContainText('Measure progress: 0 of 3 finished (0%).');
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveAttribute('value', '0');
  const table = panel.getByRole('region', { name: 'Run measures' });
  await expect(table.locator('tbody tr')).toHaveCount(3);
  for (const measure of planned_measures) {
    const tr = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: measure, exact: true }) });
    await expect(tr).toContainText(MEASURE_NOTES[measure]);
    await expect(tr.getByRole('cell').nth(1)).toHaveText('Pending');
  }
});

test('a published run lists every planned measure as Published with its version and plain-English note', async ({ page }) => {
  const planned_measures = ['invoiced', 'paid', 'received'];
  const done = {
    ...finished,
    run_id: 'run-11',
    status: 'published',
    problem: '',
    planned_measures,
    measure_notes: planned_measures.map((measure) => ({ measure, note: MEASURE_NOTES[measure] })),
    measures: [
      { measure: 'invoiced', status: 'published', version: 5, problem: '' },
      { measure: 'paid', status: 'published', version: 2, problem: '' },
      { measure: 'received', status: 'published', version: 1, problem: '' },
    ],
  };
  await mockRuns(page, { rows: [done] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Final counts: 3 published, 0 build failed, 0 not published, 0 publish refused.')).toBeVisible();
  const table = panel.getByRole('region', { name: 'Run measures' });
  await expect(table.locator('tbody tr')).toHaveCount(3);
  for (const [measure, version] of [['invoiced', '5'], ['paid', '2'], ['received', '1']]) {
    const tr = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: measure, exact: true }) });
    await expect(tr).toContainText(MEASURE_NOTES[measure]);
    await expect(tr.getByRole('cell').nth(1)).toHaveText('Published');
    await expect(tr.getByRole('cell').nth(2)).toHaveText(version);
    await expect(tr.getByRole('cell').nth(3)).toHaveText('–');
  }
});

test('a canary run with an empty plan shows no measure progress bar or measures table', async ({ page }) => {
  const canary = {
    ...finished,
    run_id: 'run-13',
    status: 'canary',
    finished_at: '2026-12-14T09:05:00Z',
    problem: 'Canary S001 loaded: 12 rows in 2 tables, 120 MB peak, empty: none. Nothing built or published; the load was discarded.',
    planned_measures: [],
    measure_notes: [],
    measures: [],
  };
  await mockRuns(page, { rows: [canary] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Canary (one company, nothing built)', { exact: true })).toBeVisible();
  await expect(panel.getByText('No measure results have been reported yet.')).toBeVisible();
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Run measures' })).toHaveCount(0);
  await expect(panel.getByText(/Final counts:/)).toHaveCount(0);
});

test('a live run with an explicit empty plan shows no measure progress or measures table', async ({ page }) => {
  const row = {
    ...running({ phase: 'loading', percent: 10 }),
    planned_measures: [],
    measure_notes: [],
    measures: [],
  };
  await mockRuns(page, { rows: [row, finished] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Load: about 10% done')).toBeVisible();
  await expect(panel.getByRole('progressbar', { name: 'Measure progress' })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'Run measures' })).toHaveCount(0);
  await expect(panel.locator('[aria-live="polite"]')).toHaveCount(0);
});

test('a finished run keeps a failure problem in Why and shows a planned measure with no result as Not in this run', async ({ page }) => {
  const planned_measures = ['invoiced', 'paid', 'received'];
  const done = {
    ...finished,
    run_id: 'run-12',
    status: 'partial',
    planned_measures,
    measure_notes: planned_measures.map((measure) => ({ measure, note: MEASURE_NOTES[measure] })),
    measures: [
      { measure: 'invoiced', status: 'published', version: 4, problem: '' },
      { measure: 'paid', status: 'build-failed', version: null, problem: 'Build failed while staging' },
    ],
  };
  await mockRuns(page, { rows: [done] });
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('Final counts: 1 published, 1 build failed, 0 not published, 0 publish refused, 1 not in this run.')).toBeVisible();
  const table = panel.getByRole('region', { name: 'Run measures' });
  await expect(table.locator('tbody tr')).toHaveCount(3);
  const paidRow = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: 'paid', exact: true }) });
  await expect(paidRow).toContainText(MEASURE_NOTES.paid);
  await expect(paidRow.getByRole('cell').nth(1)).toHaveText('Build failed');
  await expect(paidRow.getByRole('cell').nth(2)).toHaveText('–');
  await expect(paidRow.getByRole('cell').nth(3)).toHaveText('Build failed while staging');
  const receivedRow = table.locator('tbody tr').filter({ has: page.getByRole('rowheader', { name: 'received', exact: true }) });
  await expect(receivedRow).toContainText(MEASURE_NOTES.received);
  await expect(receivedRow.getByRole('cell').nth(1)).toHaveText('Not in this run');
  await expect(receivedRow.getByRole('cell').nth(2)).toHaveText('–');
  await expect(receivedRow.getByRole('cell').nth(3)).toHaveText('–');
  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
});

test('the run panel opens with no company scope chosen, so the very first run can be started and followed', async ({ page }) => {
  await mockRuns(page, { rows: [] });
  await mockMyAccess(page);
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ value: [] }) }));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('link', { name: /Data & coverage/ }).click();
  await page.getByRole('tab', { name: 'Run & publish' }).click();
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText('No run has been started yet.')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Start run now' })).toBeEnabled();
  await expect(page.getByText('Choose a scope to continue')).toHaveCount(0);
  await expect(page.getByText(/Works without a company scope/)).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
});

test('other report pages still ask for a company scope', async ({ page }) => {
  await mockRuns(page, { status: 403 });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/invoiced'; });
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
});

test('run times are written in the one date format', async ({ page }) => {
  await mockRuns(page);
  await open(page);
  const panel = page.getByRole('region', { name: 'Run now and progress' });
  await expect(panel.getByText(/14 Dec 2026, 09:00/).first()).toBeVisible();
  await expect(panel.getByText(/14 Dec 2026, 09:41/).first()).toBeVisible();
});
