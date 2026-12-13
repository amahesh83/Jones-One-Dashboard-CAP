import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 12;
const LONG_AMOUNT = '12345678901234567890.123456';

function coverageRow(company_code, overrides = {}) {
  return {
    version: VERSION, company_code, business_date: '2026-12-10', time_zone: 'Europe/London',
    metric_revision: 'open-ageing-v1', max_lookback_days: 730, categories: 'NB, ZB', included_states: 'OPEN',
    included_lines: 124, lines_outside_window: 5, lines_truncated: true,
    company_name: 'Synthetic company name must stay hidden', ...overrides,
  };
}

function groupRow(index = 0, overrides = {}) {
  const defaults = [
    ['S001', 'DOCUMENT', 'EUR', 'PO', '0-30', LONG_AMOUNT, 2],
    ['S001', 'DOCUMENT', 'EUR', 'PO', '31-60', '-12.340000', 1],
    ['S001', 'LOCAL', 'GBP', 'NB', '61-90', '0.000000', 1],
    ['S002', 'DOCUMENT', 'JPY', 'NB', '91+', '7.125000', 3],
  ];
  const [company_code, basis, currency, category, bucket, open_commitment, lines] = defaults[index] ?? [
    index % 2 ? 'S002' : 'S001', index % 3 ? 'DOCUMENT' : 'LOCAL', index % 2 ? 'EUR' : 'GBP',
    `SYNTHETIC_${index}`, `${index % 4}`, `${index}.000000`, 1,
  ];
  return { version: VERSION, company_code, basis, currency, category, bucket, open_commitment, lines, ...overrides };
}

function makeRows(count, factory) { return Array.from({ length: count }, (_, index) => factory(index)); }

async function mockAgeing(page, {
  coverage = [coverageRow('S001'), coverageRow('S002')],
  groups = [groupRow(0), groupRow(1), groupRow(2), groupRow(3)],
  failPage = null, failExport = null, failInitial = null, holdInitial = false, holdNextPage = false,
} = {}) {
  const requests = [];
  let didFailPage = false;
  let didFailExport = false;
  let startHeldPage;
  const heldPageStarted = new Promise((resolve) => { startHeldPage = resolve; });
  let releaseHeldPage;
  const heldPageGate = new Promise((resolve) => { releaseHeldPage = resolve; });
  let startInitialRead;
  const initialReadStarted = new Promise((resolve) => { startInitialRead = resolve; });
  let releaseInitialRead;
  const initialReadGate = new Promise((resolve) => { releaseInitialRead = resolve; });
  await page.route(/\/odata\/v4\/commitment-ageing\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const query = url.searchParams;
    const isCoverage = path.endsWith('/Coverage');
    const isGroups = path.endsWith('/Groups');
    const isList = isCoverage || isGroups;
    const skip = Number(query.get('$skip') ?? 0);
    requests.push({ path, query, method: route.request().method() });

    if (isList) {
      const entity = isCoverage ? 'Coverage' : 'Groups';
      if (holdInitial && isCoverage && skip === 0 && requests.filter(({ path }) => path.endsWith('/Coverage')).length === 1) {
        startInitialRead();
        await initialReadGate;
      }
      if (failInitial === entity && skip === 0) {
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Synthetic service failure' } }) });
        return;
      }
      if (holdNextPage && isGroups && skip > 0 && query.get('companies') === 'S001') {
        startHeldPage();
        await heldPageGate;
        try { await route.fulfill({ json: { value: groups.slice(skip, skip + Number(query.get('$top') ?? 200)) } }); }
        catch { /* The scope change aborted this synthetic page request. */ }
        return;
      }
      if (!didFailPage && failPage === entity && skip > 0 && query.get('expected_version') === String(VERSION)) {
        didFailPage = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }) });
        return;
      }
      const selected = query.get('companies');
      const source = isCoverage ? coverage : groups;
      const scoped = selected === 'all' ? source : source.filter((row) => selected.split(',').includes(row.company_code));
      const top = Number(query.get('$top') ?? 200);
      await route.fulfill({ json: { value: scoped.slice(skip, skip + top) } });
      return;
    }

    if (path.includes('/export')) {
      if (!didFailExport && failExport && path.includes(`/export${failExport.entity}(`)) {
        didFailExport = true;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }) });
        return;
      }
      const xlsx = path.includes("format='xlsx'");
      await route.fulfill({ status: 200, contentType: xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv', body: 'synthetic Commitment Ageing export' });
      return;
    }
    await route.continue();
  });
  return { requests, heldPageStarted, releaseHeldPage, initialReadStarted, releaseInitialRead };
}

async function openAgeing(page, { companies = ['S001', 'S002'], dates = true } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  if (companies.length === 0) await page.getByRole('checkbox', { name: /All companies I can access/ }).check();
  else for (const company of companies) await page.getByRole('checkbox', { name: company, exact: true }).check();
  if (dates) {
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-03-31');
  }
  await page.getByRole('button', { name: 'Show' }).click();
  await page.getByRole('button', { name: 'Commitment Ageing', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Commitment Ageing report' })).toBeVisible();
}

async function violations(panel) {
  return panel.evaluate(async (element) => {
    const result = await element.ownerDocument.defaultView.axe.run(element);
    return result.violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) }));
  });
}

test('Commitment Ageing keeps exact signed groups and coverage separate, with version-pinned exports', async ({ page }) => {
  const mock = await mockAgeing(page, { holdInitial: true });
  await openAgeing(page);
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await mock.initialReadStarted;
  await expect(panel.getByRole('status')).toContainText('Loading Commitment Ageing snapshot');
  mock.releaseInitialRead();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('The global dashboard date range (2026-01-01 to 2026-03-31) does not filter this age snapshot.')).toBeVisible();
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 2026-12-10 Europe/London open-ageing-v1 730 NB, ZB OPEN 124 5 Yes' })).toBeVisible();
  await expect(panel.getByRole('row', { name: `S001 DOCUMENT EUR PO 0-30 ${LONG_AMOUNT} 2` })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 DOCUMENT EUR PO 31-60 -12.340000 1' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S001 LOCAL GBP NB 61-90 0.000000 1' })).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S002 DOCUMENT JPY NB 91+ 7.125000 3' })).toBeVisible();
  await expect(panel.getByText('Synthetic company name must stay hidden')).toHaveCount(0);
  await expect(panel.getByText(/future-dated lines as well as older lines/)).toBeVisible();
  await expect(panel.getByText(/5,000-row limit applies only to line detail/)).toBeVisible();

  const { requests } = mock;
  const coverageRead = requests.find(({ path }) => path.endsWith('/Coverage'));
  const groupsRead = requests.find(({ path }) => path.endsWith('/Groups'));
  expect(coverageRead.query.get('companies')).toBe('S001,S002');
  expect(groupsRead.query.get('companies')).toBe('S001,S002');
  expect(coverageRead.query.get('expected_version')).toBeNull();
  expect(groupsRead.query.get('expected_version')).toBe('12');
  expect(coverageRead.query.get('$select')).not.toContain('company_name');
  expect(groupsRead.query.get('$select')).not.toContain('company_name');
  for (const read of [coverageRead, groupsRead]) expect(read.query.has('$filter')).toBe(false);

  await page.addScriptTag({ content: axe.source });
  expect(await violations(panel)).toEqual([]);
  await page.screenshot({ path: 'test-results/commitment-ageing-desktop.png' });

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const table = panel.getByRole('region', { name: 'Commitment Ageing groups table' });
    expect(await table.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await table.evaluate((el) => el.clientWidth));
    await table.evaluate((el) => { el.scrollLeft = 0; });
    await table.focus();
    await table.press('ArrowRight');
    expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  }
  expect(await violations(panel)).toEqual([]);
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  expect(await violations(panel)).toEqual([]);

  const downloads = [
    ['Export Commitment Ageing coverage', 'CSV', `jod_commitment-ageing-coverage_v${VERSION}.csv`],
    ['Export Commitment Ageing coverage', 'Excel', `jod_commitment-ageing-coverage_v${VERSION}.xlsx`],
    ['Export Commitment Ageing groups', 'CSV', `jod_commitment-ageing-groups_v${VERSION}.csv`],
    ['Export Commitment Ageing groups', 'Excel', `jod_commitment-ageing-groups_v${VERSION}.xlsx`],
  ];
  for (const [group, button, filename] of downloads) {
    const download = page.waitForEvent('download');
    await panel.getByRole('group', { name: group }).getByRole('button', { name: button }).click();
    expect((await download).suggestedFilename()).toBe(filename);
  }
  const exports = requests.filter(({ path }) => path.includes('/export'));
  expect(exports).toHaveLength(4);
  for (const item of exports) {
    expect(item.path).toContain("companies='S001,S002'");
    expect(item.path).toContain('expected_version=12');
    expect(item.path).toMatch(/format='(?:csv|xlsx)'/);
    expect(item.path).not.toMatch(/date_from|date_to/);
  }
});

test('Commitment Ageing pins later pages and keeps the shared version across coverage and groups', async ({ page }) => {
  const coverage = makeRows(201, (index) => coverageRow(`A${String(index).padStart(3, '0')}`));
  const groups = makeRows(201, (index) => groupRow(index));
  const { requests } = await mockAgeing(page, { coverage, groups });
  await openAgeing(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByRole('button', { name: 'More coverage' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'More groups' })).toBeVisible();
  await panel.getByRole('button', { name: 'More coverage' }).click();
  await expect(panel.getByRole('row', { name: /A200/ })).toBeVisible();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('row', { name: /S001.*SYNTHETIC_200/ })).toBeVisible();
  const pages = requests.filter(({ path, query }) => (path.endsWith('/Coverage') || path.endsWith('/Groups')) && Number(query.get('$skip') ?? 0) > 0);
  expect(pages).toHaveLength(2);
  for (const item of pages) {
    expect(item.query.get('expected_version')).toBe('12');
    expect(item.query.get('$skip')).toBe('200');
  }
  await expect(panel.getByText(/global dashboard date range \(none selected\) does not filter/)).toBeVisible();
});

test('an empty scope has unknown version and no exports; an observed zero remains a row', async ({ page }) => {
  const { requests } = await mockAgeing(page, { coverage: [coverageRow('S002')], groups: [groupRow(2, { company_code: 'S002' })] });
  await openAgeing(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText(/No row version was returned for this empty scope/)).toBeVisible();
  await expect(panel.getByText(/No coverage rows were returned/)).toBeVisible();
  await expect(panel.getByText(/No age-bucket groups were returned/)).toBeVisible();
  await expect(panel.getByRole('button', { name: /CSV|Excel/ })).toHaveCount(0);
  expect(requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'))).toHaveLength(2);
  await expect(panel.getByText('$0')).toHaveCount(0);
  await page.getByRole('button', { name: /S001/ }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await expect(panel.getByRole('row', { name: 'S002 LOCAL GBP NB 61-90 0.000000 1' })).toBeVisible();
  await expect(panel.getByText(/No age-bucket groups were returned/)).toHaveCount(0);
  const reads = requests.filter(({ path }) => path.endsWith('/Coverage') || path.endsWith('/Groups'));
  expect(reads.at(-1).query.get('expected_version')).toBe('12');
});

test('a version conflict withholds every old value and export action', async ({ page }) => {
  await mockAgeing(page, {
    coverage: makeRows(201, (index) => coverageRow(`A${String(index).padStart(3, '0')}`)),
    groups: makeRows(201, (index) => groupRow(index)), failPage: 'Groups',
  });
  await openAgeing(page, { companies: [], dates: false });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByText('Data version 12')).toBeVisible();
  await panel.getByRole('button', { name: 'More groups' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: /Export Commitment Ageing/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByText('Data version 12')).toBeVisible();

  await page.unroute(/\/odata\/v4\/commitment-ageing\//);
  await mockAgeing(page, { failExport: { entity: 'Groups' } });
  await panel.getByRole('group', { name: 'Export Commitment Ageing groups' }).getByRole('button', { name: 'CSV' }).click();
  await expect(panel.getByRole('alert')).toContainText('Previous values and export actions are withheld');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('group', { name: /Export Commitment Ageing/ })).toHaveCount(0);
});

test('changing company scope cancels a pending later page and reloads only the new scope', async ({ page }) => {
  await page.addInitScript(() => {
    globalThis.abortedAgeingPages = [];
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, options) => {
      if (typeof input === 'string' && input.startsWith('odata/v4/commitment-ageing/Groups?')) {
        const url = new URL(input, globalThis.location.href);
        const skip = url.searchParams.get('$skip');
        if (skip !== '0') options?.signal?.addEventListener('abort', () => globalThis.abortedAgeingPages.push(skip), { once: true });
      }
      return originalFetch(input, options);
    };
  });
  const pagedRows = [
    ...makeRows(201, (index) => groupRow(index, { company_code: 'S001' })),
    groupRow(3),
  ];
  const mock = await mockAgeing(page, { groups: pagedRows, holdNextPage: true });
  await openAgeing(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await panel.getByRole('button', { name: 'More groups' }).click();
  await mock.heldPageStarted;
  await page.getByRole('button', { name: /S001/ }).first().click();
  await page.getByRole('checkbox', { name: 'S001', exact: true }).uncheck();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.abortedAgeingPages)).toEqual(['200']);
  await expect(panel.getByText('Applied company scope: S002')).toBeVisible();
  await expect(panel.getByRole('row', { name: /S002 DOCUMENT JPY NB 91\+/ })).toBeVisible();
  expect(mock.requests.filter(({ path }) => path.endsWith('/Coverage')).at(-1).query.get('companies')).toBe('S002');
  mock.releaseHeldPage();
});

test('Commitment Ageing reports initial service failures without displaying exports', async ({ page }) => {
  await mockAgeing(page, { failInitial: 'Coverage' });
  await openAgeing(page, { companies: ['S001'], dates: false });
  const panel = page.getByRole('region', { name: 'Commitment Ageing report' });
  await expect(panel.getByRole('alert')).toContainText('Synthetic service failure');
  await expect(panel.getByRole('button', { name: /CSV|Excel/ })).toHaveCount(0);
});
