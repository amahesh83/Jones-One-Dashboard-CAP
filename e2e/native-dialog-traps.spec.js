// Playwright regressions for the remaining native <dialog> sites:
// FilterDialog (scope.jsx), AgedLinesDrawer (area-page.jsx), JoDialog
// (compare-common.jsx) and the Snapshots rollback dialog. Synthetic fixture
// responses only; no SAP or business data.
import { expect, test } from '@playwright/test';
import { chooseScope, installAcceptanceRoutes } from './v3-fixtures.js';

const FOCUSABLE = [
  'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])',
  'button:not([disabled])', '[href]', '[tabindex]:not([tabindex="-1"])',
].join(', ');

async function activeInfo(dialog) {
  return dialog.evaluate((node, selector) => {
    const active = globalThis.document.activeElement;
    const controls = [...node.querySelectorAll(selector)].filter((el) => {
      if (el.disabled || el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      return el.getClientRects().length > 0;
    });
    return { inside: active === node || node.contains(active), activeIndex: controls.indexOf(active), count: controls.length };
  }, FOCUSABLE);
}

async function focusControl(dialog, which) {
  return dialog.evaluate((node, { selector, which }) => {
    const controls = [...node.querySelectorAll(selector)].filter((el) => {
      if (el.disabled || el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
      return el.getClientRects().length > 0;
    });
    const target = which === 'first' ? controls[0] : controls[controls.length - 1];
    target?.focus();
    return controls.length;
  }, { selector: FOCUSABLE, which });
}

async function expectInside(dialog) {
  await expect.poll(async () => (await activeInfo(dialog)).inside).toBe(true);
}

async function expectImmediateCyclesStayInside(page, dialog) {
  await expectInside(dialog);
  for (const key of ['Shift+Tab', 'Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await expectInside(dialog);
  }
}

async function expectBoundaryWrap(page, dialog) {
  expect(await focusControl(dialog, 'first')).toBeGreaterThan(0);
  await page.keyboard.press('Shift+Tab');
  await expectInside(dialog);
  const backward = await activeInfo(dialog);
  expect(backward.activeIndex).toBe(backward.count - 1);
  await focusControl(dialog, 'last');
  await page.keyboard.press('Tab');
  await expectInside(dialog);
  const forward = await activeInfo(dialog);
  expect(forward.activeIndex).toBe(0);
}

test('FilterDialog traps initial and boundary Tab/Shift+Tab, closes on Escape and restores the invoker', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  const bar = page.getByRole('region', { name: 'Report filters' });
  const editFilters = bar.getByRole('button', { name: 'Edit filters' });
  await editFilters.click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Search companies')).toBeFocused();
  await expectImmediateCyclesStayInside(page, dialog);
  await expectBoundaryWrap(page, dialog);

  // Dynamic controls added by the period select stay inside the same trap.
  await dialog.getByLabel('Period').selectOption('Custom');
  await expect(dialog.getByLabel('Posted from')).toBeVisible();
  await expectBoundaryWrap(page, dialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(editFilters).toBeFocused();
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => globalThis.document.activeElement?.closest('dialog') === null)).toBe(true);
});

const AGEING_COVERAGE = {
  version: 61, company_code: 'IE01', business_date: '2026-12-10', time_zone: 'Europe/London',
  metric_revision: 'commitment-ageing-v1', max_lookback_days: 730, categories: 'PO',
  included_states: 'ACTIVE', included_lines: 3, lines_outside_window: 0, lines_truncated: false,
};
const AGEING_DETAIL = {
  version: 61, as_of: '2026-12-10', company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
  category: 'PO', bucket: '91+', open_commitment: '95.00', lines: 2, total_lines: 2, truncated: false,
  coverage: { ...AGEING_COVERAGE },
  rows: [{
    document_key: '4500000010', line_key: '10', document_date: '2026-06-01', age_days: 192,
    open_document: '60.00', currency_document: 'EUR', open_local: '60.00', currency_local: 'EUR',
  }],
};

test('Area ageing drawer traps initial and boundary Tab/Shift+Tab and Escape returns focus to View lines', async ({ page }) => {
  await installAcceptanceRoutes(page, {
    handle: async (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname);
      if (path.includes('/commitment-ageing/Coverage')) {
        await route.fulfill({ json: { value: [AGEING_COVERAGE] } });
        return true;
      }
      if (path.includes('/commitment-ageing/Groups')) {
        await route.fulfill({ json: { value: [{
          version: 61, company_code: 'IE01', basis: 'DOCUMENT', currency: 'EUR',
          category: 'PO', bucket: '91+', open_commitment: '95.00', lines: 2,
        }] } });
        return true;
      }
      if (path.includes('/po-ageing/detail')) {
        await route.fulfill({ json: AGEING_DETAIL });
        return true;
      }
      return false;
    },
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/area/procurement'; });
  await expect(page.getByRole('heading', { name: 'Procurement', level: 1 })).toBeVisible();
  const invoker = page.getByRole('button', { name: 'View lines for IE01 DOCUMENT EUR PO 91+' });
  await expect(invoker).toBeVisible();
  await invoker.click();
  const dialog = page.locator('dialog.area-drawer');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: /Commitment ageing lines/ })).toBeFocused();
  await expect(dialog.getByText('4500000010')).toBeVisible();
  await expectImmediateCyclesStayInside(page, dialog);
  await expectBoundaryWrap(page, dialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(invoker).toBeFocused();
});

test('Compare JoDialog traps initial and boundary Tab/Shift+Tab and Escape restores the invoker', async ({ page }) => {
  await installAcceptanceRoutes(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Business overview', level: 1 })).toBeVisible();
  await chooseScope(page, { companies: ['IE01', 'AE01'] });
  await page.evaluate(() => { globalThis.location.hash = '#/compare'; });
  await expect(page.getByRole('heading', { name: 'Compare companies', level: 1 })).toBeVisible();
  const invoker = page.getByRole('button', { name: 'How to read the indicators' });
  await expect(invoker).toBeVisible();
  await invoker.click();
  const dialog = page.getByRole('dialog', { name: 'How to read the indicators' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await expectImmediateCyclesStayInside(page, dialog);
  await expectBoundaryWrap(page, dialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(invoker).toBeFocused();
});

test('Snapshots rollback dialog traps Tab/Shift+Tab and Escape returns focus to the rollback button', async ({ page }) => {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    json: { roles: ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'] },
  }));
  await page.route(/\/odata\/v4\/snapshots\/overview\(\)$/, (route) => route.fulfill({ json: { value: [{
    measure: 'invoiced', live_version: 7, live_since: '2026-12-10T08:15:00Z',
    previous_version: 6, rollback_targets: [6], can_roll_back: true,
  }] } }));
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Admin' }).click();
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('button', { name: 'Snapshots', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Snapshots history' });
  const invoker = panel.getByRole('button', { name: 'Roll back invoiced to version 6' });
  await expect(invoker).toBeVisible();
  await invoker.click();
  const dialog = page.getByRole('dialog', { name: 'Confirm rollback for invoiced' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Confirm rollback' })).toBeFocused();
  await expectInside(dialog);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expectImmediateCyclesStayInside(page, dialog);
  await expectBoundaryWrap(page, dialog);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(invoker).toBeFocused();
});
