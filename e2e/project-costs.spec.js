// The draft project margin screen with figures on it. The report's service is stood in for here, so every figure, name
// and number below is made up.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const figures = (revenue, cost, margin, margin_percent, requisition = '0.00', purchase_order = '0.00') => ({
  revenue, cost, margin, margin_percent, revenue_year: revenue, cost_year: cost, margin_year: margin,
  margin_percent_year: margin_percent, requisition, purchase_order,
});
const HARBOUR = figures('1000.00', '750.00', '250.00', '25.0', '16.00', '136.00');
const BRIDGE = figures('0.00', '80.00', '-80.00', null);
const project = (company_code, key, number, name, amounts) => ({ company_code, project: key, project_number: number, project_name: name, ...amounts });
const LEFT_OUT = { unmatched_rows: 1, unplaced_elements: 2, other_postings: [{ company_code: 'S001', postings: 1, amount: '310.00' }] };

const wbs = (key, number, name, amounts) => ({ wbs: key, wbs_number: number, wbs_name: name, ...amounts });
const element = (cost_element, name, amounts) => ({ cost_element, name, ...amounts });
const DETAIL = {
  state: 'READY', company_code: 'S001', project: '00000001', project_number: 'AA12.0034', project_name: 'Made-up harbour works', total: HARBOUR,
  wbs: [wbs('00000011', 'AA12.0034.11', 'Made-up civils', HARBOUR), wbs('00000012', 'AA12.0034.12', 'Made-up cladding', BRIDGE)],
  cost_groups: [
    { group_code: 'LABOUR', group_name: 'Made-up labour', ...figures('0.00', '500.00', '-500.00', null, '0.00', '136.00'),
      elements: [element('100000', 'Made-up wages', figures('0.00', '500.00', '-500.00', null, '0.00', '136.00'))] },
    { group_code: '', group_name: null, ...figures('0.00', '250.00', '-250.00', null, '16.00'),
      elements: [element('900000', 'Made-up other', figures('0.00', '250.00', '-250.00', null, '16.00'))] },
  ],
  revenue_elements: [element('500000', 'Made-up works income', figures('1000.00', '0.00', '1000.00', '100.0'))],
};
const line = (item, more = {}) => ({ company_code: 'S001', document_number: '4500000001', item, document_date: '2025-03-10',
  supplier_code: '0000100001', currency: 'EUR', net: '75.00', received: '10.00', invoiced: '5.00', open: '65.00', shared: false,
  deleted: false, ...more });
const costLine = (wbs, wbsNumber, wbsName, costElement, name, groupCode, groupName, amounts) => ({
  wbs, wbs_number: wbsNumber, wbs_name: wbsName, cost_element: costElement, name, group_code: groupCode, group_name: groupName,
  fiscal_year: '2025', ...amounts,
});
const LINES = [
  costLine('00000011', 'AA12.0034.11', 'Made-up civils', '100000', 'Made-up wages', 'LABOUR', 'Made-up labour',
    { revenue: '0.00', cost: '500.00', requisition: '0.00', purchase_order: '136.00' }),
  costLine('00000011', 'AA12.0034.11', 'Made-up civils', '500000', 'Made-up works income', '', null,
    { revenue: '1000.00', cost: '0.00', requisition: '0.00', purchase_order: '0.00' }),
  costLine('00000011', 'AA12.0034.11', 'Made-up civils', '900000', 'Made-up other', '', null,
    { revenue: '0.00', cost: '250.00', requisition: '16.00', purchase_order: '0.00' }),
  costLine('00000012', 'AA12.0034.12', 'Made-up cladding', '100000', 'Made-up wages', 'LABOUR', 'Made-up labour',
    { revenue: '0.00', cost: '80.00', requisition: '0.00', purchase_order: '0.00' }),
];
const lineKeyOf = (row) => `${row.wbs}|${row.cost_element}`;

// Answers as the service does, the version check included. `publish` stands for a newer load being published.
async function mockProjects(page, { refuse, waiting, costLines = LINES } = {}) {
  const calls = [];
  let version = 5;
  await page.route(/\/odata\/v4\/project-costs\//, async (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    if (path.includes('/export')) {
      const [, name, asked] = /\/(export[A-Za-z]+)\((.*)\)$/.exec(path);
      const expected = Number(/expected_version=(\d+)/.exec(asked)[1]);
      calls.push({ action: name, body: { asked, expected_version: expected } });
      if (expected !== version) return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Made-up change' } } });
      return route.fulfill({ status: 200, contentType: 'text/csv', body: 'made-up file' });
    }
    if (request.method() === 'GET') return route.fulfill({ status: 200, headers: { 'x-csrf-token': 'made-up' }, body: '{}' });
    const action = new URL(request.url()).pathname.split('/project-costs/')[1];
    const body = request.postDataJSON();
    calls.push({ action, body });
    if (refuse) return route.fulfill({ status: refuse.status, json: { error: { code: refuse.code, message: 'Made-up refusal' } } });
    if (body.expected_version !== undefined && body.expected_version !== version) {
      return route.fulfill({ status: 409, json: { error: { code: 'VersionChanged', message: 'Made-up change' } } });
    }
    const head = { state: 'READY', version, published_at: '2026-01-02T10:00:00Z', fiscal_year: '2025', groups_state: 'READY', left_out: LEFT_OUT };
    if (action === 'projects') {
      const second = body.marker === 'S001|00000001';
      return route.fulfill({ json: { ...head, companies: ['S001', 'S002'],
        totals: [{ company_code: 'S001', projects: 1, ...HARBOUR }, { company_code: 'S002', projects: 1, ...BRIDGE }],
        total_projects: 2,
        rows: second ? [project('S002', '00000002', 'AA12.0005', 'Made-up bridge', BRIDGE)]
          : [project('S001', '00000001', 'AA12.0034', 'Made-up harbour works', HARBOUR)],
        next_marker: second ? '' : 'S001|00000001' } });
    }
    if (action === 'project') {
      return route.fulfill({ json: waiting ? { state: 'WAITING', version, published_at: head.published_at } : { ...head, ...DETAIL } });
    }
    if (action === 'lines') {
      const pool = costLines.filter((row) => !body.wbs || row.wbs === body.wbs);
      const start = body.marker ? pool.findIndex((row) => lineKeyOf(row) === body.marker) + 1 : 0;
      const rows = pool.slice(start, start + 2);
      const next = start + rows.length < pool.length ? lineKeyOf(rows.at(-1)) : '';
      return route.fulfill({ json: { ...head, company_code: 'S001', project: body.project, project_number: 'AA12.0034',
        project_name: 'Made-up harbour works', wbs: body.wbs || '', total_lines: pool.length, rows, next_marker: next } });
    }
    const second = body.marker === '4500000001|00010';
    return route.fulfill({ json: { state: 'READY', version, published_at: head.published_at, fiscal_year: '2025', total_lines: 2, hidden_lines: 1,
      rows: [second ? line('00020') : line('00010', { shared: true })], next_marker: second ? '' : '4500000001|00010' } });
  });
  return { calls, publish: () => { version += 1; } };
}

async function openReport(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/project-costs'; });
  await page.locator('.scope-summary').click();
  const scope = page.getByRole('dialog', { name: 'Report scope' });
  await scope.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await scope.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await scope.getByRole('button', { name: 'Show' }).click();
}

const table = (page, name) => page.getByRole('table', { name, exact: true });
const report = (page) => page.locator('.project-costs');
const openHarbour = (page) => table(page, 'Projects').getByRole('button', { name: 'AA12.0034' }).click();
const chooseCivils = (page) => table(page, 'WBS elements').getByRole('button', { name: 'AA12.0034.11' }).click();

async function accessible(page) {
  await page.addScriptTag({ content: axe.source });
  const found = await report(page).evaluate(async (node) => (await node.ownerDocument.defaultView.axe.run(node)).violations
    .map(({ id, nodes }) => ({ id, targets: nodes.map((each) => each.target) })));
  expect(found).toEqual([]);
}

async function fitsNarrow(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

test('the list, its next page, a project, its cost groups and an element’s order lines', async ({ page }) => {
  const service = await mockProjects(page);
  await openReport(page);
  await expect(report(page).getByText('Draft: Finance has not confirmed', { exact: false })).toBeVisible();
  await expect(report(page).getByText('Contract value, costs to come and a projected margin are not included in this report.')).toBeVisible();
  await expect(report(page).getByText('Projects with activity in 2025', { exact: false })).toBeVisible();
  await expect(report(page).getByText('2 WBS elements have no company and are in no figure.')).toBeVisible();
  await expect(report(page).getByText('1 project total belongs to no loaded WBS element and is in no figure.')).toBeVisible();
  await expect(report(page).getByText('Company S001: 1 actual posting is marked neither cost nor revenue', { exact: false })).toContainText('310.00');
  await expect(table(page, 'Totals by company').locator('tbody tr')).toHaveCount(2);
  await accessible(page);

  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(table(page, 'Projects').locator('tbody')).toContainText('Made-up bridge');
  await expect(table(page, 'Projects').locator('tbody')).toContainText('No revenue in 2025');
  const reads = service.calls.filter((call) => call.action === 'projects');
  expect(reads[0].body.expected_version).toBeUndefined();
  expect(reads.at(-1).body).toMatchObject({ marker: 'S001|00000001', expected_version: 5 });
  await page.getByRole('button', { name: 'First page' }).click();

  await openHarbour(page);
  await expect(report(page).getByText('These are company S001’s part of the project.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Show project commitment' }).click();
  await expect(table(page, 'Project commitment, dated up to 2025')).toContainText('136.00');
  const costs = table(page, 'Cost by cost group and cost element');
  await expect(costs.locator('tbody')).toContainText('Made-up labour');
  await expect(costs.locator('tbody')).toContainText('No group');
  await expect(costs.locator('tbody')).toContainText('100000 Made-up wages');
  // What is read out with an amount is its column's heading, not the name of a field.
  const spoken = report(page).locator('.report-number .visually-hidden');
  await expect(spoken.filter({ hasText: 'Purchase orders, dated up to 2025' }).first()).toBeAttached();
  await expect(spoken.filter({ hasText: /purchase_order|cost_year|requisition:/ })).toHaveCount(0);
  await expect(table(page, 'Revenue by cost element')).toContainText('Made-up works income');

  // The loaded year's stored lines are one read behind their own link, paged by the server's marker.
  await expect(table(page, 'Cost and revenue lines, fiscal year 2025')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show 2025 lines' }).click();
  const stored = table(page, 'Cost and revenue lines, fiscal year 2025');
  await expect(stored).toContainText('Made-up labour');
  await expect(stored).toContainText('100000 Made-up wages');
  await expect(stored).toContainText('500.00');
  await expect(stored).toContainText('1,000.00');
  await expect(report(page).getByText('4 lines in fiscal year 2025.')).toBeVisible();
  const linesRead = service.calls.filter((call) => call.action === 'lines');
  expect(linesRead.at(-1).body).toMatchObject({ company: 'S001', project: '00000001', wbs: '', expected_version: 5, marker: '' });
  await accessible(page);
  const linesSection = report(page).locator('.project-costs-section').filter({ has: stored });
  await linesSection.getByRole('button', { name: 'Next page' }).click();
  await expect(stored).toContainText('AA12.0034.12');
  await expect(stored).toContainText('16.00');
  expect(service.calls.filter((call) => call.action === 'lines').at(-1).body.marker).toBe('00000011|500000');
  await linesSection.getByRole('button', { name: 'First page' }).click();
  await expect(stored).toContainText('500.00');
  await page.getByRole('button', { name: 'Hide 2025 lines' }).click();
  await expect(report(page).getByRole('table', { name: 'Cost and revenue lines, fiscal year 2025' })).toHaveCount(0);
  expect(linesRead[0].body.marker).toBe('');

  await chooseCivils(page);
  const orders = table(page, 'Order lines dated 2025 for this WBS element');
  await expect(orders).toContainText('This element’s part of the line');
  await expect(report(page).getByText('1 line in companies you can’t see.')).toBeVisible();
  await accessible(page);
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(orders).toContainText('00020');
  // The lines link follows the chosen WBS element.
  await page.getByRole('button', { name: 'Show 2025 lines' }).click();
  const chosenLines = table(page, 'Cost and revenue lines, fiscal year 2025');
  await expect(chosenLines).toContainText('AA12.0034.11');
  await expect(report(page).getByText('Fiscal year 2025 lines of WBS element AA12.0034.11 only.')).toBeVisible();
  expect(service.calls.filter((call) => call.action === 'lines').at(-1).body).toMatchObject({ wbs: '00000011', expected_version: 5 });
  await accessible(page);
  await page.getByRole('button', { name: 'Hide 2025 lines' }).click();
  await fitsNarrow(page);
  await accessible(page);
});

test('after a newer publication, Refresh reads again without the old version', async ({ page }) => {
  const service = await mockProjects(page);
  await openReport(page);
  const changed = report(page).getByText('The data has changed since this view was loaded.');
  const refresh = report(page).getByRole('button', { name: 'Refresh' });

  // On the list: a later page of a publication that is gone leads back to the first page.
  await expect(table(page, 'Projects')).toBeVisible();
  service.publish();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(changed).toBeVisible();
  await refresh.click();
  await expect(table(page, 'Projects').locator('tbody')).toContainText('Made-up harbour works');
  await expect(changed).toHaveCount(0);

  // In a project: the element chosen is read as it is now.
  await openHarbour(page);
  await expect(table(page, 'WBS elements')).toBeVisible();
  service.publish();
  await chooseCivils(page);
  await expect(changed.first()).toBeVisible();
  await refresh.first().click();
  await expect(table(page, 'Order lines dated 2025 for this WBS element')).toBeVisible();
  await expect(changed).toHaveCount(0);

  // In the order lines alone: the project above them is read again too.
  service.publish();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(changed).toBeVisible();
  await refresh.click();
  await expect(table(page, 'Order lines dated 2025 for this WBS element')).toContainText('00010');
  await expect(changed).toHaveCount(0);
  expect(service.calls.filter((call) => call.action === 'orderLines').at(-1).body.expected_version).toBe(8);
});

test('with no stored lines for the loaded year, the lines panel says so and shows no table', async ({ page }) => {
  await mockProjects(page, { costLines: [] });
  await openReport(page);
  await openHarbour(page);
  await page.getByRole('button', { name: 'Show 2025 lines' }).click();
  await expect(report(page).getByText('No stored cost or revenue lines for fiscal year 2025 in your companies.')).toBeVisible();
  await expect(report(page).getByRole('table', { name: 'Cost and revenue lines, fiscal year 2025' })).toHaveCount(0);
  await expect(report(page).getByText('0 lines in fiscal year 2025.')).toBeVisible();
});

test('a project whose stored figures disagree shows none of them', async ({ page }) => {
  await mockProjects(page, { waiting: true });
  await openReport(page);
  await openHarbour(page);
  await expect(report(page).getByText('The stored figures of this project do not agree with each other, so nothing is shown.')).toBeVisible();
  await expect(report(page).getByRole('table')).toHaveCount(0);
  await expect(report(page).getByRole('button', { name: 'Back to all projects' })).toBeVisible();
});

for (const [name, refuse, words] of [
  ['figures that are not published', { status: 424, code: 'SourceNotPublished' }, 'Project figures have not been published for this selection.'],
  ['a company the person does not hold', { status: 403, code: 'Forbidden' }, 'Access denied'],
]) {
  test(`${name} shows words and no figure`, async ({ page }) => {
    await mockProjects(page, { refuse });
    await openReport(page);
    await expect(report(page).getByText(words, { exact: false }).first()).toBeVisible();
    await expect(report(page).getByRole('table')).toHaveCount(0);
  });
}

test('with Group EUR chosen, the bar says these figures are already EUR as SAP stores them', async ({ page }) => {
  await page.addInitScript(() => globalThis.sessionStorage.setItem('jod-group-eur', '1'));
  await mockProjects(page);
  await openReport(page);
  await expect(page.getByRole('note').filter({ hasText: 'These figures are in EUR as SAP stores them.' })).toBeVisible();
  await expect(page.getByText('Group EUR is not on this page yet')).toHaveCount(0);
});

test('the Exports tab downloads both files of the version it names, and reads again after a newer one', async ({ page }) => {
  const service = await mockProjects(page);
  await openReport(page);
  await openHarbour(page);
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(report(page).getByText('Data version 5, fiscal years to 2025.')).toBeVisible();
  await expect(report(page).getByText('Each file covers every project of the chosen companies', { exact: false })).toBeVisible();
  const projects = page.getByRole('group', { name: 'Export Projects' });
  const lines = page.getByRole('group', { name: 'Export Cost and revenue lines' });
  for (const [group, button, name] of [[projects, 'Export CSV', 'jod_project-margin_v5.csv'], [lines, 'Export Excel', 'jod_project-margin-lines_v5.xlsx']]) {
    const download = page.waitForEvent('download');
    await group.getByRole('button', { name: button }).click();
    expect((await download).suggestedFilename()).toBe(name);
  }
  expect(service.calls.find((call) => call.action === 'exportProjectFile').body.asked).toContain("companies='S001,S002',format='csv'");
  await accessible(page);
  await fitsNarrow(page);

  service.publish();
  await projects.getByRole('button', { name: 'Export CSV' }).click();
  await expect(report(page).getByText('The data has changed since this view was loaded.')).toBeVisible();
  await report(page).getByRole('button', { name: 'Refresh' }).click();
  await expect(report(page).getByText('Data version 6, fiscal years to 2025.')).toBeVisible();

  // The project opened before is still open on the way back, and the newer publication is read on request.
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(report(page).getByRole('button', { name: 'Back to all projects' })).toBeVisible();
  await report(page).getByRole('button', { name: 'Refresh' }).click();
  await expect(report(page).getByText('These are company S001’s part of the project.', { exact: false })).toBeVisible();
});
