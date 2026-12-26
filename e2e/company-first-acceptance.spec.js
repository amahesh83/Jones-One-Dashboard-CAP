// Company First acceptance skeleton (lane D / package 0).
//
// This spec is safe to run on the current main: it guards the frozen 23-entry
// route inventory (19 business reports, Allocation and Intercompany among them),
// direct route loads, Back restoring the applied scope, 320/1440 viewports and
// keyboard operation of the existing shell.
//
// The future Company First DOM is gated behind COMPANY_FIRST_SELECTOR so this
// file never fails required CI while that screen is still being built. Future
// failing/behaviour-specific assertions live in the private run folder; when
// the new DOM lands, replace the fallback branch with those assertions.
// All data is synthetic route-mocked fixture data; no live SAP reads.
import { expect, test } from '@playwright/test';
import { entries } from '../app/dashboard/registry.js';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

test.describe.configure({ timeout: 180_000 });

const ALLOCATION_VERSION = 5;
const ALLOCATION_SUMMARY = {
  readiness: 'ready',
  version: ALLOCATION_VERSION,
  not_published: [],
  totals: [{
    company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
    source_line_count: 1, allocated_share_count: 1, unassigned_line_count: 0,
    source_total: '100.00', allocated_total: '100.00',
  }],
};
const ALLOCATION_OPTIONS = {
  version: ALLOCATION_VERSION,
  companies: ['IE01'], bases: ['DOCUMENT'], currencies: ['EUR'], categories: ['PO'],
};
const ALLOCATION_ROWS = {
  Coverage: [{
    version: ALLOCATION_VERSION, company_code: 'IE01', source_line_count: 1, account_row_count: 1,
  }],
  Groups: [{
    version: ALLOCATION_VERSION, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR', category: 'PO',
    source_line_count: 1, allocated_share_count: 1, unassigned_line_count: 0,
    source_total: '100.00', allocated_total: '100.00',
  }],
  Lines: [{
    version: ALLOCATION_VERSION, company_code: 'IE01', document_key: '4500000001', line_key: '00010',
    basis: 'DOCUMENT', account_line: '001', category: 'PO', currency: 'EUR',
    cost_center: 'CC10', wbs_element: '', gl_account: '600000',
    anln1: '', anln2: '', aufnr: '', nplnr: '', prctr: '', kokrs: '', kblnr: '', kblpos: '',
    projn: '', kstrg: '', fipos: '', fistl: '', geber: '', grant_nbr: '', fkber: '', lstar: '',
    vbeln: '', vbelp: '', prznr: '', amount: '100.00',
  }],
};

// Future Company First screen markers (approved design root class .jo-cf or an
// explicit data-company-first attribute). Current main has neither.
const COMPANY_FIRST_SELECTOR = '[data-company-first], .jo-cf';

async function allocationHandler(route) {
  const path = decodeURIComponent(new URL(route.request().url()).pathname);
  if (path.includes('/allocation/summary(')) {
    await route.fulfill({ json: ALLOCATION_SUMMARY });
    return true;
  }
  if (path.includes('/allocation/filterOptions(')) {
    await route.fulfill({ json: ALLOCATION_OPTIONS });
    return true;
  }
  for (const entity of ['Coverage', 'Groups', 'Lines']) {
    if (path.endsWith(`/allocation/${entity}`)) {
      await route.fulfill({ json: { value: ALLOCATION_ROWS[entity] } });
      return true;
    }
  }
  return false;
}

async function hasCompanyFirstDom(page) {
  return (await page.locator(COMPANY_FIRST_SELECTOR).count()) > 0;
}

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
      overflow: Math.max(root.scrollWidth - root.clientWidth, body.scrollWidth - body.clientWidth),
    };
  });
}

async function expectNoPageOverflow(page, label) {
  await expect.poll(async () => (await pageOverflow(page)).overflow, `${label}: page overflow`, { timeout: 15_000 })
    .toBeLessThanOrEqual(1);
}

test('Company First inventory: all 21 registered reports (including Allocation, Intercompany, Recoverable money and Project margin draft) open by direct hash with one h1', async ({ page }) => {
  await installAcceptanceRoutes(page, { handle: allocationHandler });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-02-28' });

  const reports = entries.filter((entry) => entry.kind === 'report');
  expect(reports).toHaveLength(21);
  expect(reports.map((entry) => entry.id)).toEqual(expect.arrayContaining([
    'allocation', 'intercompany', 'recoverable-money', 'project-costs',
  ]));

  for (const entry of reports) {
    await page.evaluate((hash) => { globalThis.location.hash = hash; }, entry.path);
    await expect.poll(() => page.evaluate(() => globalThis.location.hash), `${entry.id}: route hash`).toBe(entry.path);
    await expect(page.getByRole('heading', { name: entry.label, exact: true, level: 1 }), `${entry.id}: title`).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 }), `${entry.id}: single h1`).toHaveCount(1);
  }

  // Allocation exposes its synthetic state, totals, filters
  // tab and export controls from the same route.
  const allocation = page.locator('#main-content');
  await expect(allocation).toContainText('Applied company scope: IE01');
  await expect(allocation).toContainText('Data version 5');
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toContainText('100.00');
  await expect(page.getByRole('tab', { name: 'Rows' })).toBeVisible();
  await page.getByRole('tab', { name: 'Exports' }).click();
  await expect(page.getByRole('button', { name: 'Export CSV' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export Excel' }).first()).toBeVisible();
});

test('Company First skeleton: Back restores Home scope after opening Allocation', async ({ page }) => {
  await installAcceptanceRoutes(page, { handle: allocationHandler });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'], from: '2026-01-01', to: '2026-02-28' });

  await page.evaluate(() => { globalThis.location.hash = '#/report/allocation'; });
  await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toContainText('IE01');

  if (await hasCompanyFirstDom(page)) {
    // Future Company First screen: root is present with one h1 inside it.
    const root = page.locator(COMPANY_FIRST_SELECTOR).first();
    await expect(root).toBeVisible();
    await expect(root.getByRole('heading', { level: 1 })).toHaveCount(1);
  }

  await page.goBack();
  await expect.poll(() => page.evaluate(() => globalThis.location.hash), 'Back returns to Home')
    .toMatch(/^(#\/(home)?)?$/);
  const homeRegion = page.getByRole('region', { name: 'Home', exact: true });
  await expect(homeRegion).toBeVisible();
  await expect(homeRegion.getByRole('heading', {
    level: 1, name: 'Synthetic Euro Company One', exact: true,
  })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const scope = page.getByRole('region', { name: 'Report filters' }).or(page.locator('.jo-scopeband, .scopeband')).first();
  await expect(scope).toContainText('IE01');
  await expect(scope).toContainText('1 Jan 2026');
  await expect(scope).toContainText('28 Feb 2026');
});

test('Company First skeleton: keyboard opens/closes filters with focus return and 320/1440 avoid page overflow', async ({ page }) => {
  await installAcceptanceRoutes(page, { handle: allocationHandler });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });

  const edit = page.getByRole('button', { name: /^(Edit filters|Companies:)/ });
  await edit.focus();
  await expect(edit).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();

  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#main-content')).toBeFocused();

  for (const viewport of [{ width: 1440, height: 900 }, { width: 320, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => { globalThis.location.hash = '#/home'; });
    const homeRegion = page.getByRole('region', { name: 'Home', exact: true });
    await expect(homeRegion).toBeVisible();
    await expect(homeRegion.getByRole('heading', {
      level: 1, name: 'Synthetic Euro Company One', exact: true,
    })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expectNoPageOverflow(page, `Home ${viewport.width}`);

    await page.evaluate(() => { globalThis.location.hash = '#/report/allocation'; });
    await expect(page.getByRole('heading', { name: 'Allocation', exact: true, level: 1 })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Allocation summary totals table' })).toContainText('100.00');
    await expectNoPageOverflow(page, `Allocation ${viewport.width}`);

    if (await hasCompanyFirstDom(page)) {
      const root = page.locator(COMPANY_FIRST_SELECTOR).first();
      await expect(root).toBeVisible();
      await expect(root.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
  }
});
