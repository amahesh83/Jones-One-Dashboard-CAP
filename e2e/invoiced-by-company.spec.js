import { expect, test } from '@playwright/test';
import axe from 'axe-core';

// These tests exercise explicit Company currency; save that explicit choice ('0') before the app loads.
// The fresh-browser Group EUR default is covered by home-next-default-eur.spec.js.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { globalThis.sessionStorage.setItem('jod-group-eur', '0'); });
});

const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : 'Document');
const originLabel = (origin) => (origin === 'PO' ? 'PO' : 'No PO');
const chipLabel = (basis, currency) => `${basisLabel(basis)} · ${currency}: Show ${basisLabel(basis)} basis in ${currency}`;
const escapeRegExp = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const summaryRow = (item) => new RegExp(`^${escapeRegExp(item.company_code)} ${escapeRegExp(basisLabel(item.basis))} `
  + `${escapeRegExp(item.currency)} ${escapeRegExp(originLabel(item.origin))} `
  + `.*exact source ${escapeRegExp(item.total)} .*Lines: ${escapeRegExp(item.lines)};`);
const exactDecimal = (value) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(value));
  const fraction = (match?.[3] ?? '').replace(/0+$/, '');
  return { negative: match?.[1] === '-', whole: BigInt(match?.[2] ?? '0'), fraction };
};
const compareExactDecimal = (left, right) => {
  const a = exactDecimal(left); const b = exactDecimal(right);
  if (a.negative !== b.negative) return a.negative ? -1 : 1;
  const magnitude = a.whole === b.whole
    ? a.fraction.padEnd(Math.max(a.fraction.length, b.fraction.length), '0')
      .localeCompare(b.fraction.padEnd(Math.max(a.fraction.length, b.fraction.length), '0'))
    : (a.whole < b.whole ? -1 : 1);
  if (magnitude === 0) return 0;
  return a.negative ? -magnitude : magnitude;
};
const defaultSummaryOrder = (left, right) => compareExactDecimal(right.total, left.total)
  || left.company_code.localeCompare(right.company_code)
  || left.basis.localeCompare(right.basis)
  || left.currency.localeCompare(right.currency)
  || left.origin.localeCompare(right.origin);

async function panelViolations(page, panel) {
  await page.addScriptTag({ content: axe.source });
  return panel.evaluate(async (element) => {
    const { violations } = await element.ownerDocument.defaultView.axe.run(element);
    return violations.map(({ id, impact, help, nodes }) => ({
      id,
      impact,
      help,
      targets: nodes.map((node) => node.target),
    }));
  });
}

async function openScope(page) {
  const scopeButton = page.locator('.scope-summary');
  const scopePopover = page.getByRole('dialog', { name: 'Report scope' });
  await scopeButton.click();
  await expect(scopePopover).toBeVisible();
  await expect(scopePopover.locator('.scope-form')).toHaveCount(1);
}

async function openReport(page) {
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  // The rail starts collapsed, so expand Group finance before its reports
  // (including Invoiced by company) are rendered.
  await page.getByRole('button', { name: 'Expand Group finance reports' }).click();
  await page.getByRole('navigation', { name: 'Registered reports' })
    .getByRole('button', { name: 'Invoiced by company', exact: true }).click();
  return page.getByRole('region', { name: 'Invoiced by company report' });
}

async function mockSummary(page, body, status = 200) {
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  }));
}

const panelOf = (page) => page.getByRole('region', { name: 'Invoiced by company report' });

test('without a scope it shows the shell empty state and renders no report', async ({ page }) => {
  await openReport(page);
  await expect(page.getByText('Choose a scope to continue')).toBeVisible();
  await expect(panelOf(page)).toHaveCount(0);
  await expect(page.locator('.invoiced-by-company-bar')).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(`published summary drives one bar set per selected basis and currency in ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    if (theme === 'dark') await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.getByText('Unaudited management information')).toBeVisible();
    await page.getByRole('button', { name: 'Expand Group finance reports' }).click();
    await page.getByRole('navigation', { name: 'Registered reports' })
      .getByRole('button', { name: 'Invoiced by company', exact: true }).click();
    await openScope(page);
    await page.getByLabel('All companies I can access').check();
    await page.getByLabel('Posted from').fill('2026-01-01');
    await page.getByLabel('Posted to').fill('2026-01-31');

    const summaryResponse = page.waitForResponse((response) => response.url().includes('/odata/v4/invoiced/summary('));
    await page.getByRole('button', { name: 'Show' }).click();
    const summaryRequest = await summaryResponse;
    const summary = await summaryRequest.json();
    expect(summaryRequest.url()).toContain("companies='all'");
    expect(summaryRequest.url()).toContain('date_from=2026-01-01');
    expect(summaryRequest.url()).toContain('date_to=2026-01-31');

    const panel = panelOf(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Basis and currency totals' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Invoiced by company', exact: true })).toHaveCount(1);
    await expect(panel.locator('.invoiced-by-company-meta'))
      .toContainText(`Data version ${summary.version}`);
    await expect(panel.locator('.invoiced-by-company-meta'))
      .toContainText('1 Jan 2026 to 5 Jan 2026');

    const basisRank = (basis) => (basis === 'DOCUMENT' ? 0 : basis === 'LOCAL' ? 1 : 2);
    const combos = [...new Map(summary.totals.map((item) => [`${item.basis}|${item.currency}`, item])).values()]
      .sort((left, right) => (basisRank(left.basis) - basisRank(right.basis))
        || left.currency.localeCompare(right.currency));
    // AUD-69: the report opens on the company-currency figures when there are any.
    const opened = combos.find((entry) => entry.basis === 'LOCAL') ?? combos[0];
    const active = summary.totals.filter(
      (item) => item.basis === opened.basis && item.currency === opened.currency,
    ).sort(defaultSummaryOrder);
    expect(active.length).toBeGreaterThan(0);
    await expect(panel.getByLabel('Sort summary rows by')).toHaveValue('total:desc');

    const chips = panel.getByRole('group', { name: 'Basis and currency' });
    for (const combo of combos) {
      const chip = chips.getByRole('button', {
        name: chipLabel(combo.basis, combo.currency),
      });
      await expect(chip).toBeVisible();
      await expect(chip).toHaveAttribute('aria-pressed', combo === opened ? 'true' : 'false');
    }
    await expect(panel.locator('.invoiced-by-company-figure'))
      .toContainText(`${basisLabel(opened.basis)} · ${opened.currency}`);

    const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
    await expect(bars.getByRole('button')).toHaveCount(active.length);
    for (const [index, item] of active.entries()) {
      const bar = bars.getByRole('button').nth(index);
      await expect(bar).toHaveAttribute('aria-label', new RegExp(
        `^${escapeRegExp(item.company_code)} · ${escapeRegExp(originLabel(item.origin))} .*exact source ${escapeRegExp(item.total)}.*${escapeRegExp(item.lines)} lines`,
      ));
      await expect(bar).toHaveAttribute('title', new RegExp(`exact source ${escapeRegExp(item.total)}`));
      await expect(bar).toContainText(item.currency);
    }

    const table = panel.getByRole('table');
    const parentCount = active.reduce((count, item, index) => count
      + (index === 0 || active[index - 1].company_code !== item.company_code ? 1 : 0), 0);
    await expect(table.getByRole('row')).toHaveCount(active.length + parentCount + 1);
    for (const item of active) {
      await expect(table.getByRole('row', { name: summaryRow(item) })).toBeVisible();
    }
    if (combos.length > 1) {
      const other = summary.totals.find(
        (item) => !(item.basis === opened.basis && item.currency === opened.currency),
      );
      await expect(table.getByRole('row', { name: new RegExp(escapeRegExp(other.total)) })).toHaveCount(0);
    }

    const overflow = await panel.evaluate((element) => element.scrollWidth > element.clientWidth);
    expect(overflow).toBe(false);
    expect(await panelViolations(page, panel)).toEqual([]);
  });
}

test('currency chips isolate each basis and currency, with no combined total', async ({ page }) => {
  const invoicedRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/')) invoicedRequests.push(request.url());
  });
  const totals = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '-9007199254740993.125', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'JPY', origin: 'NON_PO', total: '100', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '9007199254740993.126', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '55.50', lines: 3 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '10.00', lines: 2 },
  ];
  await mockSummary(page, {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-01-31',
    not_published: [], totals,
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const chips = panel.getByRole('group', { name: 'Basis and currency' });
  const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
  const table = panel.getByRole('table');
  // Document basis chips come first, currencies in order, then Local.
  const chipNames = await chips.getByRole('button').evaluateAll(
    (buttons) => buttons.map((button) => button.getAttribute('aria-label')),
  );
  expect(chipNames).toEqual([
    'Document · BHD: Show Document basis in BHD',
    'Document · JPY: Show Document basis in JPY',
    'Local · EUR: Show Local basis in EUR',
  ]);
  for (const [index, name] of chipNames.entries()) {
    await expect(chips.getByRole('button').nth(index)).toHaveAccessibleName(name);
  }
  // AUD-69: opens on company currency; the document figures follow on choosing it.
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Local · EUR');
  await chips.getByRole('button', { name: 'Document · BHD: Show Document basis in BHD' }).click();
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Document · BHD');
  await expect(bars.getByRole('button')).toHaveCount(3);
  await expect(table.getByRole('row')).toHaveCount(7);
  await expect(table.getByRole('row', { name: summaryRow(totals[0]) })).toBeVisible();
  await expect(table.getByRole('row', { name: summaryRow(totals[2]) })).toBeVisible();
  await expect(table.getByRole('row', { name: /^S001 · basis, currency and origin children only; no mixed or cross-currency total$/ })).toHaveCount(2);
  await expect(table.getByRole('row', { name: /JPY/ })).toHaveCount(0);
  await expect(table.getByRole('row', { name: /EUR/ })).toHaveCount(0);
  await expect(panel.locator('.invoiced-by-company-scope-group')).toContainText('This page shows company and document currency only. Group EUR is converted by the server on the reports that have it; amounts are never converted or combined in the browser.');
  await expect(panel.locator('.invoiced-by-company-scope-group')).not.toContainText('Group EUR unavailable');
  await expect(panel.locator('.invoiced-by-company-figure .muted').last()).toContainText('Company and document currency only on this page; Group EUR is converted by the server where a report has it. Currencies are never converted or combined in the browser.');
  await expect(panel.locator('.invoiced-by-company-figure .muted').last()).not.toContainText('Group EUR unavailable');
  await expect(panel.getByRole('note').filter({ hasText: /Group EUR is converted by the server on the reports that have it; this page shows company and document currency only/ })).toBeVisible();
  await expect(panel).not.toContainText(/EUR group view: Coming later/);
  await expect(panel).not.toContainText(/Group EUR unavailable/);
  await expect(panel.locator('tfoot')).toHaveCount(0);
  await expect(panel.getByText('0.001')).toHaveCount(0);

  // Signed exact amounts scale within the selected currency only.
  const negative = bars.locator('.invoiced-by-company-bar').filter({ hasText: 'S001 · PO' })
    .locator('.invoiced-by-company-bar-fill');
  const positive = bars.locator('.invoiced-by-company-bar').filter({ hasText: 'S001 · No PO' })
    .locator('.invoiced-by-company-bar-fill');
  await expect(negative).toHaveClass(/negative/);
  const negativeWidth = await negative.evaluate((element) => Number.parseFloat(element.style.width));
  expect(negativeWidth).toBeGreaterThan(0);
  expect(negativeWidth).toBeLessThan(50);
  expect(await positive.evaluate((element) => Number.parseFloat(element.style.width))).toBe(50);

  // A bar is a keyboard-reachable button naming its exact amount; activating
  // it shows that bar's exact service values and nothing computed.
  const negativeBar = bars.getByRole('button', { name: /exact source -9007199254740993\.125/ });
  await negativeBar.focus();
  await expect(negativeBar).toBeFocused();
  await negativeBar.press('Enter');
  const detail = panel.locator('.invoiced-by-company-detail');
  await expect(detail).toContainText('S001');
  await expect(detail).toContainText('-9007199254740993.125 BHD');
  await expect(detail).toContainText('1 lines');

  await chips.getByRole('button', { name: chipLabel('DOCUMENT', 'JPY') }).click();
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Document · JPY');
  await expect(bars.getByRole('button')).toHaveCount(1);
  await expect(detail).toHaveCount(0);
  await expect(table.getByRole('row', { name: summaryRow(totals[1]) })).toBeVisible();
  await expect(table.getByRole('row', { name: /BHD/ })).toHaveCount(0);

  await chips.getByRole('button', { name: chipLabel('LOCAL', 'EUR') }).click();
  await expect(bars.getByRole('button')).toHaveCount(1);
  await expect(table.getByRole('row', { name: summaryRow(totals[3]) })).toBeVisible();
  await expect(table.getByRole('row', { name: /JPY/ })).toHaveCount(0);

  // Keyboard selection returns to the first (Document BHD) set.
  const bhdChip = chips.getByRole('button', { name: chipLabel('DOCUMENT', 'BHD') });
  await bhdChip.focus();
  await bhdChip.press('Enter');
  await expect(bars.getByRole('button')).toHaveCount(3);

  const exactRow = table.getByRole('row', { name: summaryRow(totals[0]) });
  const tableViewport = panel.getByRole('region', { name: 'Exact company totals table' });
  const scrollHint = panel.getByText('On narrow screens, scroll the exact totals table horizontally to read every amount.');
  await expect(scrollHint).toBeHidden();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(scrollHint).toBeVisible();
    const dimensions = await panel.evaluate((element) => ({
      panelWidth: element.clientWidth,
      panelScrollWidth: element.scrollWidth,
      tableViewportWidth: element.querySelector('.invoiced-by-company-table-wrap').clientWidth,
      tableViewportScrollWidth: element.querySelector('.invoiced-by-company-table-wrap').scrollWidth,
      tableWidth: element.querySelector('table').clientWidth,
    }));
    expect(dimensions.panelScrollWidth, `report panel at ${width}px`)
      .toBeLessThanOrEqual(dimensions.panelWidth);
    expect(dimensions.tableViewportWidth, `table viewport at ${width}px`)
      .toBeLessThanOrEqual(dimensions.panelWidth);
    expect(dimensions.tableViewportScrollWidth, `table scroll area at ${width}px`)
      .toBeGreaterThan(dimensions.tableViewportWidth);
    expect(dimensions.tableWidth).toBeGreaterThan(dimensions.tableViewportWidth);
    await expect(exactRow).toContainText('-9007199254740993.125');
    await tableViewport.evaluate((element) => { element.scrollLeft = 0; });
    await tableViewport.focus();
    await expect(tableViewport).toBeFocused();
    for (let step = 0; step < 20; step += 1) await tableViewport.press('ArrowRight');
    expect(await tableViewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  }
  await expect.poll(() => invoicedRequests.length).toBe(1);
  expect(invoicedRequests[0]).toContain('/odata/v4/invoiced/summary(');
});

test('partial coverage and not_published companies are stated beside the returned totals', async ({ page }) => {
  await mockSummary(page, {
    readiness: 'partial', version: 3, covered_from: '2026-01-05', covered_to: '2026-01-20',
    not_published: ['S002'],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '42.50', lines: 2 },
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '7.25', lines: 1 },
    ],
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(panel.locator('.invoiced-by-company-meta')).toContainText('Data version 3');
  await expect(panel.locator('.invoiced-by-company-meta'))
    .toContainText('Published coverage: 5 Jan 2026 to 20 Jan 2026');
  await expect(panel.getByText('Not published for: S002')).toBeVisible();
  await expect(panel.getByText(
    /Partial: the data covers 5 Jan 2026 to 20 Jan 2026, and you asked for 1 Jan 2026 to 31 Jan 2026/,
  )).toBeVisible();
  const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
  await expect(bars.getByRole('button')).toHaveCount(2);
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow({ company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '42.50', lines: 2 }) })).toBeVisible();
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow({ company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '7.25', lines: 1 }) })).toBeVisible();
});

for (const [readiness, message] of [
  ['wrong-period', 'No data for these dates. The data covers 1 Feb 2026 to 28 Feb 2026.'],
  ['no-data', 'No invoices in this selection.'],
]) {
  test(`${readiness} shows an honest empty state, never zero bars`, async ({ page }) => {
    await mockSummary(page, {
      readiness, version: 2, covered_from: '2026-02-01', covered_to: '2026-02-28',
      not_published: [], totals: [],
    });
    const panel = await openReport(page);
    await openScope(page);
    await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
    await page.getByRole('button', { name: 'Show' }).click();

    await expect(panel.getByText(message)).toBeVisible();
    await expect(panel.locator('.invoiced-by-company-bar')).toHaveCount(0);
    await expect(panel.getByRole('table')).toHaveCount(0);
  });
}

test('an unpublished summary says Not published for this selection and offers no bars or rows', async ({ page }) => {
  await mockSummary(page, {
    error: { code: 'SourceNotPublished', message: 'Not published for this selection' },
  }, 424);
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(panel.getByText('Not published for this selection. Missing publication is not an empty result and does not mean zero.')).toBeVisible();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('.invoiced-by-company-bar')).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
});

test('ready with no totals says amounts are unknown, not zero', async ({ page }) => {
  await mockSummary(page, {
    readiness: 'ready', version: 4, covered_from: '2026-01-01', covered_to: '2026-01-31',
    not_published: [], totals: [],
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(panel.getByText('No invoiced totals were returned for this selection. Amounts are unknown, not zero.')).toBeVisible();
  await expect(panel.locator('.invoiced-by-company-bar')).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
});

test('a generic failure shows an alert with Refresh report and retrying loads the totals', async ({ page }) => {
  let attempts = 0;
  await page.route(/\/odata\/v4\/invoiced\/summary\(/, (route) => {
    attempts += 1;
    if (attempts === 1) {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'Unavailable', message: 'Service temporarily unavailable' } }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        readiness: 'ready', version: 5, covered_from: '2026-01-01', covered_to: '2026-01-31',
        not_published: [],
        totals: [
          { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '42.50', lines: 2 },
        ],
      }),
    });
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const alert = panel.getByRole('alert');
  await expect(alert).toContainText('Invoiced by company could not be loaded: Service temporarily unavailable.');
  await expect(panel.locator('.invoiced-by-company-bar')).toHaveCount(0);
  await expect(panel.getByRole('table')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Refresh report' }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.locator('.invoiced-by-company-bar')).toHaveCount(1);
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow({ company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '42.50', lines: 2 }) })).toBeVisible();
  expect(attempts).toBe(2);
});

test('Rows tab shows the full summary totals table with a visible row count and makes no new read', async ({ page }) => {
  const invoicedRequests = [];
  page.on('request', (request) => {
    if (request.url().includes('/odata/v4/invoiced/')) invoicedRequests.push(request.url());
  });
  const totals = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '-9007199254740993.125', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '9007199254740993.126', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '55.50', lines: 3 },
  ];
  await mockSummary(page, {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-01-31',
    not_published: [], totals,
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(panel.getByRole('table')).toHaveCount(1);

  await panel.getByRole('tab', { name: 'Rows' }).click();
  await expect(panel.getByText('Showing 3 summary row(s) from the published summary.')).toBeVisible();
  const table = panel.getByRole('region', { name: 'Rows' }).getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(totals.length + 2);
  for (const item of totals) {
    await expect(table.getByRole('row', { name: summaryRow(item) })).toBeVisible();
  }
  await expect.poll(() => invoicedRequests.length).toBe(1);
  expect(invoicedRequests[0]).toContain('/odata/v4/invoiced/summary(');
});

test('default amount sort is exact highest-first and the visible sort control switches to lowest and company order', async ({ page }) => {
  const totals = [
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '100', lines: 10 },
    { company_code: 'S002', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '-9007199254740993.125', lines: 1 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '9007199254740993.126', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'NON_PO', total: '20.000001', lines: 10 },
  ];
  await mockSummary(page, {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-01-31',
    not_published: [], totals,
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('checkbox', { name: 'S002', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  const select = panel.getByLabel('Sort summary rows by');
  await expect(select).toBeVisible();
  await expect(select).toHaveValue('total:desc');
  const table = panel.getByRole('table');
  const rowOrder = () => table.locator('tbody tr:not(.invoiced-by-company-company-parent)').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}|${row.children[3].textContent}`));
  await expect.poll(rowOrder).toEqual(['S001|PO', 'S002|PO', 'S001|No PO', 'S002|No PO']);
  const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
  await expect(bars.locator('.invoiced-by-company-bar-label')).toHaveText([
    /S001 · PO/, /S002 · PO/, /S001 · No PO/, /S002 · No PO/,
  ]);

  await select.selectOption('total:asc');
  await expect.poll(rowOrder).toEqual(['S002|No PO', 'S001|No PO', 'S002|PO', 'S001|PO']);
  await select.selectOption('company_code:asc');
  await expect.poll(rowOrder).toEqual(['S001|No PO', 'S001|PO', 'S002|No PO', 'S002|PO']);
  await select.selectOption('lines:desc');
  await expect.poll(rowOrder).toEqual(['S001|No PO', 'S002|PO', 'S001|PO', 'S002|No PO']);
  await select.selectOption('company_code:desc');
  await expect.poll(rowOrder).toEqual(['S002|No PO', 'S002|PO', 'S001|No PO', 'S001|PO']);
  await expect(panel.getByLabel('Sort summary rows by')).toHaveAttribute('id', 'invoiced-by-company-sort-sort');
});

test('Exports tab states the summary has no export and points to the Invoiced Lines export', async ({ page }) => {
  await mockSummary(page, {
    readiness: 'ready', version: 1, covered_from: '2026-01-01', covered_to: '2026-01-31',
    not_published: [],
    totals: [
      { company_code: 'S001', basis: 'DOCUMENT', currency: 'EUR', origin: 'PO', total: '42.50', lines: 2 },
    ],
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByRole('button', { name: 'Show' }).click();

  await panel.getByRole('tab', { name: 'Exports' }).click();
  await expect(panel.getByRole('heading', { name: 'Exports' })).toBeVisible();
  await expect(panel.getByText(/The Invoiced summary service declares no export function/)).toBeVisible();
  const link = panel.getByRole('link', { name: 'Invoiced report' });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '#/report/invoiced');
  await expect(panel.getByRole('button', { name: /Export CSV|Export Excel/ })).toHaveCount(0);
});

test('Invoiced by company target report shell: back link, question, date semantics, coverage, basis control, loaded search, Invoiced drill link and Continue exploring', async ({ page }) => {
  const totals = [
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'PO', total: '1200.000000', lines: 2 },
    { company_code: 'S001', basis: 'DOCUMENT', currency: 'BHD', origin: 'NON_PO', total: '50.000000', lines: 1 },
    { company_code: 'S001', basis: 'LOCAL', currency: 'EUR', origin: 'PO', total: '300.000000', lines: 1 },
  ];
  await mockSummary(page, {
    readiness: 'ready', version: 31, covered_from: '2026-01-01', covered_to: '2026-01-31', not_published: [], totals,
  });
  const panel = await openReport(page);
  await openScope(page);
  await page.getByRole('checkbox', { name: 'S001', exact: true }).check();
  await page.getByLabel('Posted from').fill('2026-01-01');
  await page.getByLabel('Posted to').fill('2026-01-31');
  await page.getByRole('button', { name: 'Show' }).click();

  await expect(panel.getByRole('link', { name: /Group finance/ })).toHaveAttribute('href', '#/area/group-finance');
  const pin = panel.getByRole('button', { name: 'Pin Invoiced by company' });
  await pin.click();
  await expect(panel.getByRole('button', { name: 'Unpin Invoiced by company' })).toHaveAttribute('aria-pressed', 'true');
  await panel.getByRole('button', { name: 'Unpin Invoiced by company' }).click();
  await panel.getByRole('button', { name: /Definition/ }).click();
  await expect(page.getByRole('dialog').getByText(/Invoiced by company/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Close definition' }).click();

  await expect(panel.getByRole('heading', { name: 'How much was invoiced in each company?' })).toBeVisible();
  await expect(panel.getByText(/Posting date · 1 Jan 2026 to 31 Jan 2026 inclusive/)).toBeVisible();
  await expect(panel.getByText(/Published data · version 31/)).toBeVisible();
  await expect(panel.getByText('On-screen only')).toBeVisible();

  await panel.getByRole('button', { name: '1 / 1 reporting' }).click();
  const coverageDialog = page.getByRole('dialog');
  await expect(coverageDialog.getByText('Report coverage')).toBeVisible();
  await expect(coverageDialog.getByText('S001')).toBeVisible();
  await page.getByRole('button', { name: 'Close report coverage' }).click();

  const basis = panel.getByRole('group', { name: 'Currency basis' });
  await expect(basis.getByRole('button', { name: 'Company' })).toHaveAttribute('aria-pressed', 'true');
  await basis.getByRole('button', { name: 'Document' }).click();
  await basis.getByRole('button', { name: 'Company' }).click();
  await expect(basis.getByRole('button', { name: 'Company' })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Local · EUR');
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow(totals[2]) })).toBeVisible();
  await basis.getByRole('button', { name: 'Document' }).click();
  await expect(panel.locator('.invoiced-by-company-figure')).toContainText('Document · BHD');

  const search = panel.getByLabel('Search loaded rows');
  await search.fill('Local');
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow(totals[2]) })).toBeVisible();
  await expect(panel.getByRole('table').getByRole('row', { name: /Document/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(panel.getByRole('table').getByRole('row', { name: summaryRow(totals[0]) })).toBeVisible();

  const bars = panel.getByRole('group', { name: 'Invoiced amount bars by company' });
  await bars.getByRole('button').first().click();
  const detail = panel.locator('.invoiced-by-company-detail');
  await expect(detail).toContainText('1200.000000 BHD');
  const slice = 'company=S001;basis=DOCUMENT;currency=BHD;origin=PO';
  await expect(detail.getByRole('link', { name: /Open these company, source and currency lines in Invoiced/ }))
    .toHaveAttribute('href', `#/report/invoiced/rows?slice=${encodeURIComponent(slice)}`);

  await expect(panel.getByRole('heading', { name: 'Continue exploring' })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Fiscal Trend' })).toHaveAttribute('href', '#/report/fiscal-trend');
  await expect(panel.getByRole('link', { name: 'Invoiced', exact: true })).toHaveAttribute('href', '#/report/invoiced');
});
