import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const VERSION = 7;

const coverageRow = (company_code, more = {}) => ({
  version: VERSION, company_code, date_from: '2026-01-01', date_to: '2026-01-31',
  state: 'available', documents: 3, unclassified_documents: 0, reason: '',
  ruleset: 'creator-classification-v1', company_name: 'Hidden Company Name', ...more,
});

const groupRow = (company_code, document_kind, classification, currency_code, amount_text, documents, more = {}) => ({
  version: VERSION, company_code, document_kind, classification, currency_code, amount_text, documents,
  basis: classification === 'BUSINESS' ? 'floor' : 'exact', label: '', ruleset: 'creator-classification-v1',
  creator_name: 'Hidden Creator Name', ...more,
});

async function mockPeople(page, options = {}) {
  const requests = [];
  await page.route(/\/odata\/v4\/people\//, async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname);
    const query = url.searchParams;
    requests.push({ path, query });
    if (!path.endsWith('/Coverage') && !path.endsWith('/Groups') && !path.endsWith('/Creators')) return route.continue();
    if (options.unpublished) {
      return route.fulfill({ status: 424, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'Not published for this selection' } }) });
    }
    if (options.empty) {
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ value: [], ...(options.omitCount ? {} : { '@odata.count': 0 }) }) });
    }
    const expected = query.get('expected_version');
    if (expected && expected !== String(VERSION)) {
      return route.fulfill({ status: 409, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'VersionChanged', message: 'The published snapshot changed' } }) });
    }
    const entity = { Coverage: options.coverage, Groups: options.groups, Creators: options.creators }[path.split('/').at(-1)];
    const selected = query.get('companies');
    const scoped = selected === 'all' || !selected ? entity : entity.filter((row) => selected.split(',').includes(row.company_code));
    const skip = Number(query.get('$skip') ?? 0);
    const top = Number(query.get('$top') ?? 200);
    return route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({
        value: scoped.slice(skip, skip + top),
        ...(options.omitCount ? {} : { '@odata.count': options.total ?? scoped.length }),
      }) });
  });
  return { requests };
}

// Home and report pages share the compact filter bar. Edit filters opens the
// Dashboard filters dialog; Apply updates the scope and Home stays mounted, so
// openPeople can then navigate to the report by hash.
async function openScope(page) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await expect(page.locator('.scope-summary')).toHaveCount(0);
  await bar.getByRole('button', { name: /^(Edit filters|Companies:)/ }).click();
  const filterDialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(filterDialog).toBeVisible();
  return filterDialog;
}

async function openPeople(page, { all = false } = {}) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  const dialog = await openScope(page);
  if (all) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    await dialog.getByRole('checkbox', { name: 'S001' }).check();
    await dialog.getByRole('checkbox', { name: 'S002' }).check();
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/report/people'; });
  await expect(page.getByRole('region', { name: 'People report' })).toBeVisible();
}

test('an unpublished People service says Not published for this selection and offers no rows', async ({ page }) => {
  const mock = await mockPeople(page, { unpublished: true });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText('Not published for this selection', { exact: true })).toBeVisible();
  await expect(panel.getByText(/SourceNotPublished/)).toHaveCount(0);
  // AUD-26: plain wording; no code or status on a business screen.
  await expect(panel).toContainText('Ask your dashboard administrator');
  await expect(panel).not.toContainText('HTTP 424');
  await expect(panel).not.toContainText('Not loaded yet');
  await expect(panel).not.toContainText('No published data is available');
  await expect(panel.getByRole('table')).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  expect(mock.requests).toHaveLength(1);
  expect(mock.requests[0].path.endsWith('/Coverage')).toBe(true);
  expect(mock.requests[0].query.get('companies')).toBe('S001,S002');
  expect(mock.requests[0].query.get('$select')).not.toMatch(/name|creator/i);
  expect(mock.requests[0].query.get('$orderby')).toBe('documents desc,company_code');
});

test('an empty 200 response leaves publication state unknown rather than zero', async ({ page }) => {
  await mockPeople(page, { empty: true });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText('No row version was returned for this company scope. Publication state is unknown.')).toBeVisible();
  await expect(panel.getByText('No coverage rows were returned for this company scope. Publication state is unknown.')).toBeVisible();
  await expect(panel.getByRole('table')).toHaveCount(0);
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText('No group rows were returned for this company scope. Empty rows do not establish a zero amount or zero document count.')).toBeVisible();
  await expect(panel.getByText('Not published for this selection', { exact: true })).toHaveCount(0);
  await expect(panel.getByText('Not loaded yet. No published data is available for this selection.')).toHaveCount(0);
  await expect(panel.locator('table tbody tr')).toHaveCount(0);
});

test('published coverage and groups keep exact amount text, scope and no combined total', async ({ page }) => {
  const coverage = [
    coverageRow('S001', { documents: 3, unclassified_documents: 1 }),
    coverageRow('S002', { documents: 1, unclassified_documents: 0 }),
  ];
  const groups = [
    groupRow('S001', 'PO', 'BUSINESS', 'EUR', '12345678901234567890.123456', 1),
    groupRow('S001', 'PR', 'TECHNICAL', 'EUR', '1E-7', 1),
    groupRow('S001', 'PR', 'UNCLASSIFIED', 'JPY', '1E+50', 1),
    groupRow('S002', 'PO', 'TECHNICAL', 'USD', '12.50', 1),
  ];
  const mock = await mockPeople(page, { coverage, groups });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText('Data version 7')).toBeVisible();
  await expect(panel.getByText('Applied company scope: S001, S002')).toBeVisible();
  await expect(panel.getByText('Synthetic calculation · not reconciled or certified to SAP')).toBeVisible();
  await expect(panel.getByText(/dashboard date range \(none selected\) does not filter this publication/)).toBeVisible();
  await expect(page.locator('.report-title-definition')).toHaveText(/PR and PO documents counted separately on the published document-date basis/);
  await expect(panel.getByText('How is this calculated?')).toHaveCount(1);
  await panel.getByText('How is this calculated?').click();
  await expect(panel.getByText('Valuation', { exact: true })).toBeVisible();
  await expect(panel.getByText(/Without any technical key/)).toBeVisible();
  const calculation = panel.locator('.report-frame-calculation');
  await expect(calculation.getByText('Date rule', { exact: true })).toBeVisible();
  await expect(calculation).toContainText('PO document date (EKKO.BEDAT)');
  await expect(calculation).toContainText(/document[- ]date/i);
  await expect(calculation).not.toContainText('Creation date');
  await expect(calculation).not.toContainText('creation date');

  const coverageTable = panel.getByRole('region', { name: 'People coverage table' });
  await expect(coverageTable.getByRole('row', { name: /S001.*1 Jan 2026.*31 Jan 2026.*available.*3.*1/ })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: /S002.*1 Jan 2026.*31 Jan 2026.*available.*1.*0/ })).toBeVisible();
  await expect(panel.getByText('Showing 1–2 of 2 rows')).toBeVisible();
  await expect(panel.getByText('Hidden Company Name')).toHaveCount(0);

  await page.addScriptTag({ content: axe.source });
  const runAxe = () => panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el))
    .violations.map(({ id, impact, help, nodes }) => ({ id, impact, help, targets: nodes.map((node) => node.target) })));
  expect(await runAxe()).toEqual([]);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupTable = panel.getByRole('region', { name: 'People groups table' });
  for (const name of [
    /S001.*PO.*BUSINESS.*EUR.*12345678901234567890\.123456.*1$/,
    /S001.*PR.*TECHNICAL.*EUR.*0\.0000001.*1$/,
    /S001.*PR.*UNCLASSIFIED.*JPY.*1[0]{50}.*1$/,
    /S002.*PO.*TECHNICAL.*USD.*12\.50.*1$/,
  ]) await expect(groupTable.getByRole('row', { name })).toBeVisible();
  await expect(groupTable.locator('tbody tr')).toHaveCount(4);
  await expect(groupTable.getByRole('rowheader', { name: 'S001' }).first()).toBeVisible();
  await expect(groupTable.locator('tfoot')).toHaveCount(0);
  await expect(panel.getByText(/no combined total is shown/)).toBeVisible();
  await expect(panel.getByText('Showing 1–4 of 4 rows')).toBeVisible();
  await expect(panel.getByText('Hidden Creator Name')).toHaveCount(0);
  expect(await runAxe()).toEqual([]);

  const coverageReads = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  const groupReads = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(coverageReads).toHaveLength(1);
  expect(groupReads).toHaveLength(1);
  expect(coverageReads[0].query.get('companies')).toBe('S001,S002');
  expect(coverageReads[0].query.get('$select')).not.toMatch(/name|creator/i);
  expect(groupReads[0].query.get('companies')).toBe('S001,S002');
  expect(groupReads[0].query.get('expected_version')).toBe('7');
  expect(groupReads[0].query.get('$orderby')).toBe('documents desc,company_code,document_kind,currency_code,classification');
  expect(groupReads[0].query.get('$select')).toContain('amount_text');
  expect(groupReads[0].query.get('$select')).not.toMatch(/name|creator/i);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const groupsRegion = panel.getByRole('region', { name: 'People groups table' });
  expect(await groupsRegion.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await groupsRegion.evaluate((el) => el.clientWidth));
  await groupsRegion.focus();
  await groupsRegion.press('ArrowRight');
  expect(await groupsRegion.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  await panel.getByRole('tab', { name: 'Overview' }).click();
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const coverageRegion = panel.getByRole('region', { name: 'People coverage table' });
  expect(await coverageRegion.evaluate((el) => el.scrollWidth)).toBeGreaterThan(await coverageRegion.evaluate((el) => el.clientWidth));
  await coverageRegion.focus();
  await coverageRegion.press('ArrowRight');
  expect(await coverageRegion.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByText('Exports are not available for People. The People service declares no export functions, so no CSV or Excel file can be produced from this screen.')).toBeVisible();
  await expect(panel.getByRole('button', { name: /export/i })).toHaveCount(0);
});

test('a not_available company shows coverage counts only and no class figures', async ({ page }) => {
  const coverage = [
    coverageRow('S001', { documents: 2, unclassified_documents: 0 }),
    coverageRow('S002', {
      documents: 5, unclassified_documents: null, state: 'not_available',
      reason: 'creator classification not available: no technical-creator list supplied',
    }),
  ];
  const groups = [
    groupRow('S001', 'PO', 'BUSINESS', 'EUR', '10.00', 1),
    groupRow('S001', 'PR', 'TECHNICAL', 'EUR', '20.00', 1),
  ];
  await mockPeople(page, { coverage, groups });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  const coverageTable = panel.getByRole('region', { name: 'People coverage table' });
  const unavailable = coverageTable.getByRole('row', { name: /S002/ });
  await expect(unavailable).toContainText('not_available');
  await expect(unavailable).toContainText('classification not available');
  await expect(unavailable).toContainText('5');
  await expect(unavailable).toContainText('No value');
  await expect(unavailable).toContainText('This is not zero');
  await expect(unavailable).toContainText('creator classification not available: no technical-creator list supplied');
  await expect(panel.getByText(/Classification is not available for S002/)).toBeVisible();
  await expect(panel.getByText(/Only coverage counts are shown for that company/)).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupTable = panel.getByRole('region', { name: 'People groups table' });
  await expect(groupTable.locator('tbody tr')).toHaveCount(2);
  await expect(groupTable.getByRole('row', { name: /S002/ })).toHaveCount(0);
  await expect(groupTable.getByText('0', { exact: true })).toHaveCount(0);
});

test('Coverage sorts and pages on the server with pinned later requests and a truthful total', async ({ page }) => {
  const coverage = Array.from({ length: 55 }, (_, index) => coverageRow(
    `A${String(index + 1).padStart(3, '0')}`,
    { documents: 1, unclassified_documents: 0 },
  ));
  const mock = await mockPeople(page, { coverage, groups: [] });
  await openPeople(page, { all: true });
  const panel = page.getByRole('region', { name: 'People report' });
  const coverageTable = panel.getByRole('region', { name: 'People coverage table' });
  await expect(panel.getByText('Showing 1–50 of 55 rows')).toBeVisible();
  await expect(panel.locator('.report-rows-page-number')).toHaveText('Page 1 of 2');
  await expect(panel.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Next page' })).toBeEnabled();

  const initial = mock.requests.filter(({ path }) => path.endsWith('/Coverage'));
  expect(initial).toHaveLength(1);
  expect(initial[0].query.get('companies')).toBe('all');
  expect(initial[0].query.get('expected_version')).toBeNull();
  expect(initial[0].query.get('$count')).toBe('true');
  expect(initial[0].query.get('$top')).toBe('50');
  expect(initial[0].query.get('$skip')).toBe('0');
  expect(initial[0].query.get('$orderby')).toBe('documents desc,company_code');
  expect(initial[0].query.get('$select')).not.toMatch(/name|creator/i);
  await expect(coverageTable.getByRole('columnheader', { name: 'Documents', exact: true })).toHaveAttribute('aria-sort', 'descending');
  const coverageSort = panel.getByRole('region', { name: 'People coverage table' }).locator('..').getByLabel('Sort by');
  // AUD-81: People's own list looks like the other fields.
  const look = await coverageSort.evaluate((select) => {
    const { borderTopLeftRadius, fontSize } = globalThis.getComputedStyle(select);
    const label = globalThis.getComputedStyle(select.labels[0]).fontSize;
    return { height: select.getBoundingClientRect().height, radius: borderTopLeftRadius, size: fontSize, label };
  });
  expect(look).toEqual({ height: 34, radius: '8px', size: '13px', label: '12px' });
  await expect(coverageSort).toHaveValue('documents:desc');

  const sorted = page.waitForResponse((response) => response.url().includes('/odata/v4/people/Coverage?')
    && new URL(response.url()).searchParams.get('$orderby') === 'documents,company_code');
  await coverageTable.getByRole('button', { name: 'Documents', exact: true }).click();
  const sortedUrl = new URL((await sorted).url());
  expect(sortedUrl.searchParams.get('expected_version')).toBe(String(VERSION));
  expect(sortedUrl.searchParams.get('$skip')).toBe('0');
  await expect(coverageTable.getByRole('columnheader', { name: 'Documents', exact: true })).toHaveAttribute('aria-sort', 'ascending');
  await expect(coverageTable.getByRole('columnheader', { name: 'Company', exact: true })).toHaveAttribute('aria-sort', 'none');
  await expect(coverageSort).toHaveValue('documents:asc');

  const second = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/people/Coverage?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$skip') === '50' && query.get('$orderby') === 'documents,company_code';
  });
  await panel.getByRole('button', { name: 'Next page' }).click();
  const secondUrl = new URL((await second).url());
  expect(secondUrl.searchParams.get('$top')).toBe('50');
  expect(secondUrl.searchParams.get('$count')).toBe('true');
  expect(secondUrl.searchParams.get('expected_version')).toBe(String(VERSION));
  await expect(panel.getByText('Showing 51–55 of 55 rows')).toBeVisible();
  await expect(panel.locator('.report-rows-page-number')).toHaveText('Page 2 of 2');
  await expect(panel.getByRole('button', { name: 'Next page' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Previous page' })).toBeEnabled();
});

test('Groups sorts and pages on the server with aria-sort and a truthful @odata.count total', async ({ page }) => {
  const coverage = [coverageRow('S001', { documents: 1, unclassified_documents: 0 })];
  const groups = Array.from({ length: 60 }, (_, index) => groupRow(
    'S001', 'PO', `C${String(index + 1).padStart(3, '0')}`, 'EUR', `${index}.00`, 1,
  ));
  const mock = await mockPeople(page, { coverage, groups });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await panel.getByRole('tab', { name: 'Rows' }).click();
  const groupTable = panel.getByRole('region', { name: 'People groups table' });
  await expect(panel.getByText('Showing 1–50 of 60 rows')).toBeVisible();
  await expect(panel.locator('.report-rows-page-number')).toHaveText('Page 1 of 2');
  await expect(panel.getByRole('button', { name: 'Next page' })).toBeEnabled();

  const first = mock.requests.filter(({ path }) => path.endsWith('/Groups'));
  expect(first).toHaveLength(1);
  expect(first[0].query.get('companies')).toBe('S001,S002');
  expect(first[0].query.get('expected_version')).toBe(String(VERSION));
  expect(first[0].query.get('$count')).toBe('true');
  expect(first[0].query.get('$top')).toBe('50');
  expect(first[0].query.get('$skip')).toBe('0');
  expect(first[0].query.get('$orderby')).toBe('documents desc,company_code,document_kind,currency_code,classification');
  expect(first[0].query.get('$select')).toContain('amount_text');
  expect(first[0].query.get('$select')).not.toMatch(/name|creator/i);
  await expect(groupTable.getByRole('columnheader', { name: 'Documents' })).toHaveAttribute('aria-sort', 'descending');
  await expect(groupTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');

  const sorted = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/people/Groups?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$orderby') === 'documents,company_code,document_kind,currency_code,classification';
  });
  await groupTable.getByRole('button', { name: 'Documents' }).click();
  const sortedUrl = new URL((await sorted).url());
  expect(sortedUrl.searchParams.get('expected_version')).toBe(String(VERSION));
  expect(sortedUrl.searchParams.get('$skip')).toBe('0');
  await expect(groupTable.getByRole('columnheader', { name: 'Documents' })).toHaveAttribute('aria-sort', 'ascending');
  await expect(groupTable.getByRole('columnheader', { name: 'Company' })).toHaveAttribute('aria-sort', 'none');

  const second = page.waitForResponse((response) => {
    if (!response.url().includes('/odata/v4/people/Groups?')) return false;
    const query = new URL(response.url()).searchParams;
    return query.get('$skip') === '50' && query.get('$orderby') === 'documents,company_code,document_kind,currency_code,classification';
  });
  await panel.getByRole('button', { name: 'Next page' }).click();
  const secondUrl = new URL((await second).url());
  expect(secondUrl.searchParams.get('$top')).toBe('50');
  expect(secondUrl.searchParams.get('expected_version')).toBe(String(VERSION));
  await expect(panel.getByText('Showing 51–60 of 60 rows')).toBeVisible();
  await expect(panel.locator('.report-rows-page-number')).toHaveText('Page 2 of 2');
  await expect(panel.getByRole('button', { name: 'Next page' })).toBeDisabled();
});

test('without @odata.count the rows table shows only the returned page count, not an invented total', async ({ page }) => {
  const coverage = [coverageRow('S001', { documents: 1, unclassified_documents: 0 })];
  const groups = [
    groupRow('S001', 'PO', 'BUSINESS', 'EUR', '10.00', 1),
    groupRow('S002', 'PO', 'TECHNICAL', 'USD', '20.00', 1),
  ];
  await mockPeople(page, { coverage, groups, omitCount: true });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText('Showing 1 row on page 1')).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText(/Showing 2 rows on page 1/)).toBeVisible();
  await expect(panel.getByText(/of 2 rows/)).toHaveCount(0);
});

test('with creator display on, the creators are listed with their IDs, counted and paged row by row', async ({ page }) => {
  const coverage = [coverageRow('S001', { documents: 60, unclassified_documents: 60, unvalued_documents: 2, ids_shown: true })];
  const groups = [groupRow('S001', 'PO', 'UNCLASSIFIED', 'EUR', '600.00', 60)];
  // Sixty creators of one group: the same company, kind, class and currency, told apart only by the ID.
  const creators = Array.from({ length: 60 }, (_, index) => groupRow(
    'S001', 'PO', 'UNCLASSIFIED', 'EUR', '10.00', 1, { creator_id: `USER${String(index + 1).padStart(3, '0')}` },
  ));
  const mock = await mockPeople(page, { coverage, groups, creators });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText(/creator IDs are shown because an administrator has switched creator display on/)).toBeVisible();
  await expect(panel.getByText(/no creator IDs or names are requested or shown/)).toHaveCount(0);
  // The orders with no currency are numbered per company and said to be left out.
  const coverageTable = panel.getByRole('region', { name: 'People coverage table' });
  await expect(coverageTable.getByRole('columnheader', { name: 'Orders with no currency' })).toBeVisible();
  await expect(coverageTable.getByRole('row', { name: /S001.*available.*60.*60.*2/ })).toBeVisible();
  await expect(panel.getByText(/An order with no currency is left out of the counts and amounts/)).toBeVisible();
  expect(mock.requests.find(({ path }) => path.endsWith('/Coverage')).query.get('$select')).toContain('unvalued_documents');
  await panel.getByRole('tab', { name: 'Rows' }).click();

  const table = panel.getByRole('region', { name: 'People creators table' });
  await expect(table.locator('tbody tr')).toHaveCount(50);
  await expect(table.getByRole('columnheader', { name: 'Creator ID' })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /to be confirmed/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /S001.*USER001.*PO.*UNCLASSIFIED.*EUR.*10\.00.*1$/ })).toBeVisible();
  await expect(table.getByRole('button', { name: /Documents|Amount/ })).toHaveCount(0);
  await expect(panel.getByText('Showing 1–50 of 60 rows')).toBeVisible();
  await expect(panel.getByText('Hidden Creator Name')).toHaveCount(0);
  await expect(panel.getByText(/creator IDs and names are not requested or displayed/)).toHaveCount(0);
  await expect(panel.getByRole('region', { name: 'People groups table' }).locator('tbody tr')).toHaveCount(1);

  const creatorReads = () => mock.requests.filter(({ path }) => path.endsWith('/Creators'));
  expect(creatorReads()).toHaveLength(1);
  expect(creatorReads()[0].query.get('$select')).toContain('creator_id');
  expect(creatorReads()[0].query.get('$select')).not.toMatch(/name/i);
  expect(creatorReads()[0].query.get('expected_version')).toBe(String(VERSION));
  expect(creatorReads()[0].query.get('$orderby')).toBe('company_code,creator_id,document_kind,currency_code,classification');
  // Totals by class still never ask for an ID.
  for (const { query } of mock.requests.filter(({ path }) => path.endsWith('/Groups'))) {
    expect(query.get('$select')).not.toMatch(/name|creator/i);
  }

  await panel.getByRole('region', { name: 'People creators rows' }).getByRole('button', { name: 'Next page' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await expect(table.getByRole('row', { name: /USER060/ })).toBeVisible();
  await expect(panel.getByText('Showing 51–60 of 60 rows')).toBeVisible();
  expect(creatorReads().at(-1).query.get('$skip')).toBe('50');

  await page.addScriptTag({ content: axe.source });
  expect(await panel.evaluate(async (el) => (await el.ownerDocument.defaultView.axe.run(el))
    .violations.map(({ id, help }) => ({ id, help })))).toEqual([]);
});

test('a reader allowed to see names gets the name beside each creator ID', async ({ page }) => {
  const coverage = [coverageRow('S001', { documents: 2, unclassified_documents: 2, unvalued_documents: 0, ids_shown: true, labels_shown: true })];
  const groups = [groupRow('S001', 'PO', 'UNCLASSIFIED', 'EUR', '20.00', 2)];
  const creators = [
    groupRow('S001', 'PO', 'UNCLASSIFIED', 'EUR', '10.00', 1, { creator_id: 'USER001', creator_name: 'Test Person One' }),
    groupRow('S001', 'PO', 'UNCLASSIFIED', 'EUR', '10.00', 1, { creator_id: 'USER002', creator_name: null }),
  ];
  const mock = await mockPeople(page, { coverage, groups, creators });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText(/creator IDs and names are shown because an administrator has switched creator display on and your role may see names/)).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();

  const table = panel.getByRole('region', { name: 'People creators table' });
  await expect(table.getByRole('columnheader', { name: 'Creator name' })).toBeVisible();
  await expect(table.getByRole('row', { name: /USER001.*Test Person One.*PO/ })).toBeVisible();
  await expect(table.getByRole('row', { name: /USER002.*Not available.*PO/ })).toBeVisible();
  const reads = mock.requests.filter(({ path }) => path.endsWith('/Creators'));
  expect(reads[0].query.get('$select')).toContain('creator_name');
  // Totals by class never ask for a person.
  for (const { query } of mock.requests.filter(({ path }) => path.endsWith('/Groups'))) {
    expect(query.get('$select')).not.toMatch(/name|creator/i);
  }
});

test('with creator display off, no creator row is asked for and the page says IDs are not displayed', async ({ page }) => {
  const coverage = [coverageRow('S001', { documents: 1, unclassified_documents: 0, ids_shown: false })];
  const groups = [groupRow('S001', 'PO', 'BUSINESS', 'EUR', '10.00', 1)];
  const creators = [groupRow('S001', 'PO', 'BUSINESS', 'EUR', '10.00', 1, { creator_id: 'USER001' })];
  const mock = await mockPeople(page, { coverage, groups, creators });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  await expect(panel.getByText(/no creator IDs or names are requested or shown/)).toBeVisible();
  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText(/creator IDs and names are not requested or displayed/)).toBeVisible();
  await expect(panel.getByRole('region', { name: 'People groups table' }).locator('tbody tr')).toHaveCount(1);
  await expect(panel.getByRole('region', { name: 'People creators table' })).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Creators by company' })).toHaveCount(0);
  await expect(panel.getByText('USER001')).toHaveCount(0);
  expect(mock.requests.filter(({ path }) => path.endsWith('/Creators'))).toHaveLength(0);
});

test('AUD-80: the chosen tab is in the address, and a link to the Rows tab opens it', async ({ page }) => {
  await mockPeople(page, { coverage: [coverageRow('S001'), coverageRow('S002')], groups: [] });
  await openPeople(page);
  const panel = page.getByRole('region', { name: 'People report' });
  const tab = (name) => panel.getByRole('tab', { name, exact: true });
  await tab('Rows').click();
  await expect.poll(() => new URL(page.url()).hash).toBe('#/report/people/rows');
  await tab('Overview').click();
  await expect.poll(() => new URL(page.url()).hash).toBe('#/report/people');
  await page.goBack();
  await expect(tab('Rows')).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(tab('Rows')).toHaveAttribute('aria-selected', 'true');
  await expect(panel).toContainText('so there can be more orders than in PO counts');
});
