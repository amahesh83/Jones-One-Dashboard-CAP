// Allocation report (18th page) Company First acceptance: direct URL load,
// typed exact formatting, coverage / totals / groups / lines panels, route
// tabs, conservation and data-quality notes, export disclosure dialog with
// real version-pinned service exports, keyboard focus, 320/1440 overflow and
// the unpublished state. All data is synthetic route-mocked fixture data from
// e2e/v3-fixtures.js or local synthetic rows; no live SAP or business data.
import { expect, test } from '@playwright/test';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

test.describe.configure({ timeout: 180_000 });

async function pageOverflow(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    const root = doc.documentElement;
    const body = doc.body;
    return {
      viewport: globalThis.innerWidth,
      documentScrollWidth: root.scrollWidth,
      documentClientWidth: root.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      bodyClientWidth: body.clientWidth,
      overflow: Math.max(root.scrollWidth - root.clientWidth, body.scrollWidth - body.clientWidth),
    };
  });
}

async function expectNoPageOverflow(page, label) {
  await expect.poll(async () => (await pageOverflow(page)).overflow, `${label}: page overflow`, { timeout: 15_000 })
    .toBeLessThanOrEqual(1);
}

async function openAllocation(page, { companies = ['IE01'], hash = '#/report/allocation' } = {}) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies });
  await page.goto(`/${hash}`);
  await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
}

test('Allocation direct URL and reload show question, scope, coverage, totals, groups and conservation notes', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openAllocation(page);

  await expect(page.getByRole('heading', { name: 'Which account assignments receive each planned order?' })).toBeVisible();
  const main = page.locator('#main-content');
  await expect(main).toContainText('Synthetic calculation with account-assignment mapping · not reconciled to SAP');
  await expect(main).toContainText('Applied company scope: IE01');
  await expect(main).toContainText('Scope change applies here and to every tab and export below');
  await expect(main).toContainText('does not filter this publication');
  await expect(main).toContainText('Data version 8');

  const coverage = page.getByRole('region', { name: 'Allocation coverage table' });
  await expect(coverage).toContainText('IE01');
  await expect(coverage).toContainText('2');

  const totals = page.getByRole('region', { name: 'Allocation summary totals table' });
  await expect(totals).toContainText('EUR 160.00');
  await expect(totals).toContainText('DOCUMENT');
  await expect(totals).toContainText('LOCAL');
  await expect(totals.locator('[data-exact="160.00"]').first()).toHaveAttribute(
    'title', 'Exact source value: EUR 160.00',
  );

  const groups = page.getByRole('region', { name: 'Allocation groups table' });
  await expect(groups).toContainText('IE01');
  await expect(groups).toContainText('EUR 160.00');
  await expect(groups.getByText('(exact EUR 160.000000)').first()).toBeAttached();

  const notes = page.getByRole('region', { name: 'Data quality notes' });
  await expect(notes).toContainText('Conservation check on loaded groups: all 2 rows have source_total equal to allocated_total as exact decimals.');
  await expect(notes).toContainText('Conservation check on summary totals');

  // No drill-down row detail is published for Allocation: no inert drill buttons.
  await expect(groups.getByRole('button', { name: /^View/ })).toHaveCount(0);

  // Coverage dialog reports the single published company without inventing a second one.
  const coverageButton = page.getByRole('button', { name: '1 / 1 reporting' });
  await expect(coverageButton).toBeVisible();
  await coverageButton.click();
  const dialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(dialog).toContainText('IE01');
  await expect(dialog).toContainText('Source lines 2');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(coverageButton).toBeFocused();

  // Reload on the direct URL keeps the scope and the report.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toContainText('EUR 160.00');
  expect(state.requests.some((item) => item.path.includes('/allocation/export'))).toBe(false);
});

test('Allocation edge fixtures show BHD/JPY, negatives, long keys, zero-share and unassigned notes', async ({ page }) => {
  const VERSION = 9;
  const longKey = '4500000001234567890123456789012345678901';
  const edgeCoverage = [
    { version: VERSION, company_code: 'IE01', source_line_count: 2, account_row_count: 3 },
  ];
  const edgeGroups = [
    {
      version: VERSION, company_code: 'IE01', basis: 'DOCUMENT', currency: 'BHD', category: 'PO',
      source_line_count: 2, allocated_share_count: 2, unassigned_line_count: 1,
      source_total: '2.000000000', allocated_total: '2.000000000',
    },
    {
      version: VERSION, company_code: 'IE01', basis: 'LOCAL', currency: 'JPY', category: 'PO',
      source_line_count: 1, allocated_share_count: 1, unassigned_line_count: 0,
      source_total: '100', allocated_total: '90',
    },
  ];
  const baseLine = {
    version: VERSION, company_code: 'IE01', basis: 'DOCUMENT', category: 'PO', account_line: '001',
    cost_center: '', wbs_element: '', gl_account: '', anln1: '', anln2: '', aufnr: '', nplnr: '',
    prctr: '', kokrs: '', kblnr: '', kblpos: '', projn: '', kstrg: '', fipos: '', fistl: '',
    geber: '', grant_nbr: '', fkber: '', lstar: '', vbeln: '', vbelp: '', prznr: '',
  };
  const edgeLines = [
    { ...baseLine, document_key: '4500000001', line_key: '00010', currency: 'BHD', amount: '0.000000000' },
    {
      ...baseLine, document_key: longKey, line_key: '00020', currency: 'EUR', cost_center: 'CC10',
      amount: '-155245.800000',
    },
  ];

  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (!path.includes('/allocation/')) return false;
      const send = (body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      if (path.includes('/allocation/summary(')) {
        await send({
          readiness: 'ready', version: VERSION, not_published: ['IE02'], totals: edgeGroups,
        });
        return true;
      }
      if (path.includes('/allocation/filterOptions(')) {
        await send({
          version: VERSION, companies: ['IE01'], bases: ['DOCUMENT', 'LOCAL'],
          currencies: ['BHD', 'EUR', 'JPY'], categories: ['PO'],
        });
        return true;
      }
      if (path.endsWith('/allocation/Coverage')) {
        await send({ '@odata.count': edgeCoverage.length, value: edgeCoverage });
        return true;
      }
      if (path.endsWith('/allocation/Groups')) {
        await send({ '@odata.count': edgeGroups.length, value: edgeGroups });
        return true;
      }
      if (path.endsWith('/allocation/Lines')) {
        await send({ '@odata.count': edgeLines.length, value: edgeLines });
        return true;
      }
      return false;
    },
  });
  await openAllocation(page);

  const totals = page.getByRole('region', { name: 'Allocation summary totals table' });
  await expect(totals).toContainText('BHD 2.00');
  await expect(totals).toContainText('JPY 100.00');
  await expect(totals).toContainText('JPY 90.00');
  await expect(totals.locator('[data-exact="2.000000000"]').first()).toBeVisible();
  await expect(page.getByText('(exact BHD 2.000000000)').first()).toBeAttached();

  const notes = page.getByRole('region', { name: 'Data quality notes' });
  await expect(notes).toContainText('1 of 2 conserve source_total equal to allocated_total; 1 differ');
  await expect(notes).toContainText('Line with no account lines');
  await expect(notes).toContainText('Unassigned account line');
  await expect(notes).toContainText('Zero-amount share');
  await expect(notes).toContainText('Loaded share rows only.');

  // Coverage names the published and not-published companies separately.
  await page.getByRole('button', { name: '1 / 2 reporting' }).click();
  const coverageDialog = page.getByRole('dialog', { name: 'Report coverage' });
  await expect(coverageDialog).toContainText('IE01');
  await expect(coverageDialog).toContainText('Source lines 2');
  await expect(coverageDialog).toContainText('IE02');
  await expect(coverageDialog).toContainText('Unpublished');
  await page.keyboard.press('Escape');
  await expect(coverageDialog).toHaveCount(0);

  // Rows route opens Rows directly and keeps exact identifiers and accounting negatives.
  await page.evaluate(() => { globalThis.location.hash = '#/report/allocation/rows'; });
  await expect(page.getByRole('tab', { name: 'Rows' })).toHaveAttribute('aria-selected', 'true');
  const linesRegion = page.getByRole('region', { name: 'Allocation share lines table' });
  await expect(page.locator('section.allocation-section[aria-label="Allocation share lines rows"]')).toContainText('Blank keys show —');
  await expect(linesRegion).toContainText(longKey);
  await expect(linesRegion).toContainText('00020');
  await expect(linesRegion.getByRole('cell', { name: '00010', exact: true })).toBeVisible();
  await expect(linesRegion).toContainText('EUR (155,245.80)');
  await expect(linesRegion.locator('[data-exact="-155245.800000"]')).toBeVisible();
  await expect(linesRegion).toContainText('BHD 0.00');
  await expect(linesRegion.locator('[title="Exact source value: EUR -155245.800000"]')).toBeVisible();
  // Searching loaded rows never claims a full-population result.
  await expect(page.locator('.report-rows-search-hint')).toHaveText(['Searches all 2 rows.', 'Searches all 2 rows.']);
});

test('Allocation exports dialog names scope and version before a real version-pinned download', async ({ page }) => {
  const state = await installAcceptanceRoutes(page);
  await openAllocation(page, { hash: '#/report/allocation/exports' });
  await expect(page.getByRole('tab', { name: 'Exports' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#main-content')).toContainText('Exports cover the full applied company scope and the displayed live version.');
  await expect(page.locator('#main-content')).toContainText('CSV takes up to 500,000 rows and Excel up to 5,000');

  const coverageGroup = page.getByRole('group', { name: 'Export Allocation coverage' });
  const exportCsv = coverageGroup.getByRole('button', { name: 'Export CSV' });
  await exportCsv.click();
  const dialog = page.getByRole('dialog', { name: 'Export Coverage · CSV' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Applied company scope');
  await expect(dialog).toContainText('IE01');
  await expect(dialog).toContainText('Publication version');
  await expect(dialog).toContainText('Version 8');
  await expect(dialog).toContainText('Up to 500,000 rows');
  await expect(dialog).toContainText('jod_allocation-coverage_v8.csv');
  await expect(dialog).toContainText('Exact published decimal strings and integer counts');
  await expect(dialog).toContainText('Filters, sort and loaded-row search do not change the export');
  expect(state.requests.some((item) => item.path.includes('/allocation/export'))).toBe(false);

  // Focus starts on the dialog container. Shift+Tab and Tab must stay inside the
  // modal from the container and from the first and last buttons.
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => Boolean(globalThis.document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Download CSV' })).toBeFocused();
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press(step % 2 === 0 ? 'Tab' : 'Shift+Tab');
    expect(await page.evaluate(() => Boolean(globalThis.document.activeElement?.closest('[role="dialog"]'))))
      .toBe(true);
  }

  // Escape cancels without any request and restores focus to the triggering button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(exportCsv).toBeFocused();
  expect(state.requests.some((item) => item.path.includes('/allocation/export'))).toBe(false);

  // Confirming downloads the real mocked service bytes with the disclosed name.
  await exportCsv.click();
  const csvDialog = page.getByRole('dialog', { name: 'Export Coverage · CSV' });
  await expect(csvDialog).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await csvDialog.getByRole('button', { name: 'Download CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('jod_allocation-coverage_v8.csv');
  await expect(csvDialog).toHaveCount(0);
  const csvRequest = state.requests.map((item) => decodeURIComponent(item.url))
    .find((url) => url.includes('/allocation/exportCoverage('));
  expect(csvRequest).toBeTruthy();
  expect(csvRequest).toContain("companies='IE01'");
  expect(csvRequest).toContain("format='csv'");
  expect(csvRequest).toContain('expected_version=8');

  // The Excel variant discloses its own file name and format before download.
  const groupsGroup = page.getByRole('group', { name: 'Export Allocation groups' });
  await groupsGroup.getByRole('button', { name: 'Export Excel' }).click();
  const excelDialog = page.getByRole('dialog', { name: 'Export Groups · Excel' });
  await expect(excelDialog).toContainText('jod_allocation-groups_v8.xlsx');
  await expect(excelDialog).toContainText('Download Excel');
  await excelDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(excelDialog).toHaveCount(0);

  // Share lines export exists as a real third service entity.
  const linesGroup = page.getByRole('group', { name: 'Export Allocation share lines' });
  await expect(linesGroup.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  await expect(linesGroup.getByRole('button', { name: 'Export Excel' })).toBeVisible();
});

test('Allocation stays inside 320 and 1440 viewports with keyboard table scroll, focus return and no page overflow', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAllocation(page);
  await expectNoPageOverflow(page, 'Allocation 1440');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  for (const width of [1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoPageOverflow(page, `Allocation ${width}`);
  }

  await page.setViewportSize({ width: 320, height: 844 });
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toBeVisible();
  await expectNoPageOverflow(page, 'Allocation 320');

  // Wide tables live in labelled, focusable scroll regions with a keyboard scroll cue.
  const groupsRegion = page.getByRole('region', { name: 'Allocation groups table' });
  await expect(page.getByText('Wide table: focus the table region').first()).toBeVisible();
  await groupsRegion.focus();
  await expect(groupsRegion).toBeFocused();
  const before = await groupsRegion.evaluate((node) => node.scrollLeft);
  expect(before).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => groupsRegion.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => groupsRegion.evaluate((node) => node.scrollLeft)).toBe(0);

  // Export dialog fits at 320, traps focus, closes on Escape and returns focus.
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/report/allocation/exports');
  const trigger = page.getByRole('group', { name: 'Export Allocation share lines' }).getByRole('button', { name: 'Export CSV' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Export Share lines · CSV' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toBeFocused();
  const box = await dialog.boundingBox();
  expect(box).toBeTruthy();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(321);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(845);
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => Boolean(globalThis.document.activeElement?.closest('[role="dialog"]')));
  expect(inside).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Host dark theme tokens keep the surface readable without page overflow.
  const themeToggle = page.getByRole('button', { name: /Switch to dark theme/i });
  if (await themeToggle.count()) {
    await themeToggle.click();
    await expectNoPageOverflow(page, 'Allocation 320 dark');
    await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  }
});

test('Allocation unpublished state is honest on every tab with no values or fake exports', async ({ page }) => {
  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/allocation/summary(') || path.includes('/allocation/filterOptions(')) {
        await route.fulfill({
          status: 424,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'SourceNotPublished', message: 'This measure has not been published for the selection' } }),
        });
        return true;
      }
      return false;
    },
  });
  // Open the direct hash after a scope is selected.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/report/allocation'; });
  await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);

  const unpublished = page.locator('[data-report-state="unpublished"]');
  await expect(unpublished).toBeVisible();
  await expect(unpublished).toContainText('Not published for this selection');
  await expect(unpublished).toContainText('Missing publication is not an empty result and does not mean zero.');
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toHaveCount(0);
  await expect(page.locator('#main-content')).not.toContainText('EUR 0.00');

  await page.getByRole('tab', { name: 'Rows' }).click();
  await expect(page.locator('[data-report-state="unpublished"]')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Allocation groups rows table' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.locator('[data-report-state="unpublished"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export Excel' })).toHaveCount(0);
});
