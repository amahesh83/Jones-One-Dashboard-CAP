// Responsive and visual-layout audit for the V3 redesign (brief sections 9 and 15;
// handover sections 4, 6 and 10). Uses the existing synthetic e2e server and
// fixtures only: no real data, no SAP reads. Checks are semantic and measured
// (bounding boxes, scroll widths, computed styles), not colour snapshots.
//
// Known findings deliberately NOT asserted here because they fail on the audited
// main (reported separately as defects, not weakened):
// 1. Home `.jo-card:hover` still applies translateY(-3px) under
//    `prefers-reduced-motion: reduce` (transition is removed, lift remains).
// 2. Invoiced Rows at 390x844 and 320x844: sticky `thead th` inside the
//    horizontally scrolling wrapper is displaced by --topbar-height and covers
//    the first data row's detail button, intercepting pointer clicks.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 844 },
];

const AUTHORISED_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];

const SCREENS = [
  { hash: '#/home-classic', heading: 'Home', showFilter: true },
  { hash: '#/area/procurement', heading: 'Procurement', showFilter: true },
  { hash: '#/area/payables', heading: 'Finance & Payables', showFilter: true },
  { hash: '#/area/projects', heading: 'Projects & Margins', showFilter: true },
  { hash: '#/area/suppliers', heading: 'Suppliers', showFilter: true },
  { hash: '#/area/group-finance', heading: 'Group finance', showFilter: true },
  { hash: '#/reports', heading: 'Reports', showFilter: false },
  { hash: '#/report/invoiced', heading: 'Invoiced', showFilter: true },
  { hash: '#/admin/data-feeds', heading: 'Data Feeds', showFilter: false },
];

async function mockAdminAccess(page) {
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)/, (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ roles: AUTHORISED_ROLES }),
  }));
}

async function openApp(page) {
  await page.goto('/#/home-classic', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();
}

async function chooseScope(page, { companies = [], all = false } = {}) {
  const bar = page.getByRole('region', { name: 'Report filters' });
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Edit filters' }).click();
  const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
  await expect(dialog).toBeVisible();
  if (all) {
    await dialog.getByRole('radio', { name: 'All companies' }).check();
  } else {
    await dialog.getByRole('radio', { name: 'Selected companies' }).check();
    for (const code of companies) {
      await dialog.getByRole('checkbox', { name: new RegExp(`\\b${code}\\b`) }).check();
    }
  }
  await dialog.getByRole('button', { name: 'Apply filters' }).click();
  await expect(dialog).toHaveCount(0);
}

async function setTheme(page, theme) {
  const current = await page.evaluate(() => globalThis.document.documentElement.dataset.theme || 'light');
  if (current !== theme) {
    await page.getByRole('button', { name: /^Switch to (light|dark) theme$/ }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.waitForTimeout(220);
  }
}

async function openScreen(page, { hash, heading }) {
  await page.evaluate((nextHash) => {
    if (globalThis.location.hash !== nextHash) globalThis.location.hash = nextHash;
  }, hash);
  await expect(page.getByRole('heading', { name: heading, exact: true, level: 1 })).toBeVisible();
}

// Measures the visible layout at the current viewport and returns human-readable issues.
async function measureLayout(page, { showFilter }) {
  return page.evaluate(({ showFilter }) => {
    const doc = globalThis.document;
    const de = doc.documentElement;
    const body = doc.body;
    const vw = globalThis.innerWidth;
    const vh = globalThis.innerHeight;
    const issues = [];
    const styles = (el) => globalThis.getComputedStyle(el);
    const isVisible = (el) => {
      if (!el) return false;
      const style = styles(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0.5 && r.height > 0.5;
    };
    const rect = (el) => el.getBoundingClientRect();
    const overlap = (a, b) => {
      const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      return x > 1 && y > 1 ? { x, y } : null;
    };
    const tag = (el) => (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName)
      .trim().replace(/\s+/g, ' ').slice(0, 48);

    if (de.scrollWidth > de.clientWidth + 0.5 || body.scrollWidth > body.clientWidth + 0.5
      || de.scrollWidth > vw + 0.5 || body.scrollWidth > vw + 0.5) {
      issues.push(`page-level horizontal overflow: html ${de.scrollWidth}/${de.clientWidth}, body ${body.scrollWidth}/${body.clientWidth}, viewport ${vw}`);
    }

    const headings = [...doc.querySelectorAll('h1')].filter(isVisible);
    if (headings.length !== 1) issues.push(`expected one visible h1, found ${headings.length}`);
    for (const heading of headings) {
      const r = rect(heading);
      if (r.left < -0.5 || r.right > vw + 0.5) issues.push(`h1 "${tag(heading)}" outside viewport horizontally: ${r.left.toFixed(1)}-${r.right.toFixed(1)} / ${vw}`);
      if (heading.scrollWidth > heading.clientWidth + 1) issues.push(`h1 "${tag(heading)}" text clipped: ${heading.scrollWidth}/${heading.clientWidth}`);
    }

    const topbar = doc.querySelector('.topbar');
    if (!topbar) {
      issues.push('missing topbar');
    } else {
      const controls = [...topbar.querySelectorAll('button, a[href], input, select')].filter(isVisible);
      const boxes = [];
      for (const el of controls) {
        const r = rect(el);
        const name = tag(el);
        if (r.left < -0.5 || r.right > vw + 0.5 || r.top < -0.5 || r.bottom > vh + 0.5) {
          issues.push(`topbar control "${name}" outside viewport: ${r.left.toFixed(1)}-${r.right.toFixed(1)} x ${r.top.toFixed(1)}-${r.bottom.toFixed(1)} / ${vw}x${vh}`);
        }
        const hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit || !(hit === el || el.contains(hit))) {
          issues.push(`topbar control "${name}" covered at center by ${hit ? tag(hit) : 'nothing'}`);
        }
        boxes.push({ el, name, r });
      }
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const o = overlap(a.r, b.r);
          if (o) issues.push(`topbar controls overlap: "${a.name}" / "${b.name}" (${o.x.toFixed(0)}x${o.y.toFixed(0)})`);
        }
      }
      if (!controls.some((el) => /Search/i.test(el.getAttribute('aria-label') || ''))) issues.push('search control not visible in topbar');
      if (!controls.some((el) => /^Switch to (light|dark) theme$/.test(el.getAttribute('aria-label') || ''))) issues.push('theme control not visible in topbar');
    }

    const menu = doc.querySelector('.mobile-menu-button');
    const sidebar = doc.querySelector('.sidebar');
    const narrow = vw <= 825;
    if (narrow) {
      if (!isVisible(menu)) issues.push('mobile navigation button not visible below 826px');
      if (isVisible(sidebar)) issues.push('sidebar visible before the mobile drawer is opened');
      if (menu && menu.getAttribute('aria-expanded') !== 'false') issues.push('mobile navigation button aria-expanded is not false');
    } else {
      if (menu && isVisible(menu)) issues.push('mobile navigation button visible on desktop');
      if (!isVisible(sidebar)) issues.push('desktop sidebar not visible');
    }

    const filterBar = doc.querySelector('[aria-label="Report filters"]');
    if (showFilter) {
      if (!filterBar || !isVisible(filterBar)) {
        issues.push('Report filters region not visible');
      } else {
        const edit = filterBar.querySelector('.filter-bar-toggle');
        if (!edit || !isVisible(edit)) {
          issues.push('Edit filters control not visible');
        } else {
          const r = rect(edit);
          if (r.left < -0.5 || r.right > vw + 0.5) issues.push(`Edit filters outside viewport: ${r.left.toFixed(1)}-${r.right.toFixed(1)} / ${vw}`);
        }
      }
    } else if (filterBar && isVisible(filterBar)) {
      issues.push('unexpected Report filters region on this route');
    }

    const scrollableAncestor = (el) => {
      let parent = el.parentElement;
      while (parent && parent !== body) {
        const style = styles(parent);
        if (['auto', 'scroll'].includes(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1) return parent;
        parent = parent.parentElement;
      }
      return null;
    };
    const controlSelector = '#main-content button, #main-content a[href], #main-content input, #main-content select, #main-content summary, .sidebar button, .sidebar a[href]';
    for (const el of doc.querySelectorAll(controlSelector)) {
      if (!isVisible(el)) continue;
      const r = rect(el);
      if (r.left < -0.5 || r.right > vw + 0.5) {
        if (!scrollableAncestor(el)) issues.push(`control "${tag(el)}" clipped outside viewport: ${r.left.toFixed(1)}-${r.right.toFixed(1)} / ${vw}`);
      }
    }

    for (const card of doc.querySelectorAll('.library-area-card')) {
      const title = card.querySelector('.library-area-heading h2');
      const count = card.querySelector('.library-area-count');
      if (title && count && isVisible(title) && isVisible(count)) {
        const o = overlap(rect(title), rect(count));
        if (o) issues.push(`library card title/count overlap "${tag(title)}" / "${tag(count)}" (${o.x.toFixed(0)}x${o.y.toFixed(0)})`);
        const cardBox = rect(card);
        const countBox = rect(count);
        if (countBox.left < cardBox.left - 0.5 || countBox.right > cardBox.right + 0.5) issues.push(`library card count outside card "${tag(title)}"`);
      }
    }
    for (const row of doc.querySelectorAll('.jo-card-row')) {
      const label = row.querySelector('.jo-card-label');
      const arrow = row.querySelector('.jo-card-arrow');
      if (label && arrow && isVisible(label) && isVisible(arrow)) {
        const o = overlap(rect(label), rect(arrow));
        if (o) issues.push(`indicator title/arrow overlap "${tag(label)}" (${o.x.toFixed(0)}x${o.y.toFixed(0)})`);
      }
    }
    for (const selector of ['.jo-card', '.area-card', '.library-area-card', '.jo-moneycard']) {
      for (const card of doc.querySelectorAll(selector)) {
        const children = [...card.children].filter((el) => isVisible(el) && styles(el).position !== 'absolute');
        for (let i = 0; i < children.length; i += 1) {
          for (let j = i + 1; j < children.length; j += 1) {
            const o = overlap(rect(children[i]), rect(children[j]));
            if (o) issues.push(`${selector} child overlap: "${tag(children[i])}" / "${tag(children[j])}" (${o.x.toFixed(0)}x${o.y.toFixed(0)})`);
          }
        }
      }
    }
    return issues;
  }, { showFilter });
}

async function assertLayout(page, viewport, options, label) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(60);
  const issues = await measureLayout(page, options);
  expect(issues, label).toEqual([]);
}

test('key screens hold layout at desktop, tablet and phone widths in light and dark themes', async ({ page }) => {
  await mockAdminAccess(page);
  await openApp(page);
  await chooseScope(page, { companies: ['S001'] });

  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setTheme(page, theme);
    for (const screen of SCREENS) {
      await openScreen(page, screen);
      if (screen.hash === '#/reports') {
        const library = page.getByRole('region', { name: 'Reports library' });
        await expect(library.locator('.library-area-card')).toHaveCount(5);
        for (const count of await library.locator('.library-area-count').all()) {
          await expect(count).toHaveText(/^\d+ reports?$/);
        }
      }
      for (const viewport of VIEWPORTS) {
        await assertLayout(
          page,
          viewport,
          { showFilter: screen.showFilter },
          `${theme} theme, ${screen.hash}, ${screen.heading}, ${viewport.width}x${viewport.height}`,
        );
      }
    }
  }
});

test('Overview default, single, multi and All scopes keep layout and scope evidence at every width', async ({ page }) => {
  await mockAdminAccess(page);
  await openApp(page);

  const scopes = [
    { name: 'default', apply: null, filterText: 'Not selected' },
    { name: 'single', apply: { companies: ['S001'] }, filterText: 'S001', scopeText: 'S001', currencyText: 'Company currency ·' },
    { name: 'multi', apply: { companies: ['S002'] }, filterText: 'S001, S002', scopeText: '2 companies selected · S001, S002', currencyText: 'Company currencies · 2 currencies kept separate' },
    { name: 'all', apply: { all: true }, filterText: 'All companies I can access', scopeText: 'All authorised companies (2)', currencyText: 'Company currencies · 2 currencies kept separate' },
  ];

  for (const scope of scopes) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setTheme(page, 'light');
    if (scope.apply) await chooseScope(page, scope.apply);
    const filterBar = page.getByRole('region', { name: 'Report filters' });
    await expect(filterBar).toContainText(scope.filterText);
    if (scope.name === 'default') {
      await expect(page.getByRole('region', { name: 'Choose a scope' })).toBeVisible();
    } else {
      const appliedScope = page.getByRole('region', { name: 'Applied scope and filters' });
      await expect(appliedScope).toContainText(scope.scopeText);
      await expect(appliedScope).toContainText(scope.currencyText);
      await expect(appliedScope).toContainText('Group EUR is not shown on this page');
      await expect(appliedScope).not.toContainText('Group EUR unavailable');
    }
    for (const viewport of VIEWPORTS) {
      await assertLayout(
        page,
        viewport,
        { showFilter: true },
        `Overview ${scope.name} scope, light theme, ${viewport.width}x${viewport.height}`,
      );
    }
    await setTheme(page, 'dark');
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 844 }]) {
      await assertLayout(
        page,
        viewport,
        { showFilter: true },
        `Overview ${scope.name} scope, dark theme, ${viewport.width}x${viewport.height}`,
      );
    }
  }

  // Compact filter dialog stays inside 320x844 and 720x450 (200% zoom reflow).
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTheme(page, 'light');
  for (const viewport of [{ width: 320, height: 844 }, { width: 720, height: 450 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => globalThis.scrollTo(0, 0));
    const bar = page.getByRole('region', { name: 'Report filters' });
    await bar.getByRole('button', { name: 'Edit filters' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dashboard filters' });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box.x, `filter dialog x at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
    expect(box.y, `filter dialog y at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `filter dialog right at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width + 0.5);
    expect(box.y + box.height, `filter dialog bottom at ${viewport.width}px`).toBeLessThanOrEqual(viewport.height + 0.5);
    await expect(dialog.getByRole('button', { name: 'Apply filters' })).toBeInViewport();
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeInViewport();
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(bar.getByRole('button', { name: 'Edit filters' })).toBeFocused();
  }
});

test('mobile rail drawer is accessible and keyboard operable at 768, 390 and 320 widths', async ({ page }) => {
  await openApp(page);
  await chooseScope(page, { companies: ['S001'] });
  const primary = page.getByRole('navigation', { name: 'Primary' });
  const reportsNav = page.getByRole('navigation', { name: 'Registered reports' });

  for (const viewport of [{ width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => globalThis.scrollTo(0, 0));
    const menuButton = page.getByRole('button', { name: 'Open navigation' });
    const sidebar = page.locator('.sidebar');
    await expect(menuButton).toBeVisible();
    await expect(sidebar).toBeHidden();
    await menuButton.focus();
    await page.keyboard.press('Enter');
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await expect(sidebar).toHaveClass(/menu-open/);
    await expect(sidebar).toBeVisible();
    const box = await sidebar.boundingBox();
    expect(box.x, `drawer x at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
    expect(box.width, `drawer width at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width);
    expect(box.x + box.width, `drawer right at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width + 0.5);
    await expect(primary.getByRole('button', { name: 'Home', exact: true })).toBeFocused();
    for (const label of ['Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance']) {
      await expect(reportsNav.getByRole('button', { name: label, exact: true })).toBeVisible();
    }
    const outside = await sidebar.evaluate((element) => {
      const vw = globalThis.innerWidth;
      return [...element.querySelectorAll('button, a[href]')]
        .filter((control) => {
          const style = globalThis.getComputedStyle(control);
          const r = control.getBoundingClientRect();
          return style.display !== 'none' && r.width > 0 && r.height > 0 && (r.left < -0.5 || r.right > vw + 0.5);
        })
        .map((control) => (control.getAttribute('aria-label') || control.textContent || '').trim().slice(0, 40));
    });
    expect(outside, `drawer controls outside ${viewport.width}px viewport`).toEqual([]);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await expect(menuButton).toBeFocused();
    await expect(sidebar).toBeHidden();
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  }

  // Navigate from the drawer at phone width: All reports, then an area overview.
  await page.setViewportSize({ width: 320, height: 844 });
  const menuButton = page.getByRole('button', { name: 'Open navigation' });
  await menuButton.click();
  await primary.getByRole('link', { name: 'Reports' }).click();
  await expect(page).toHaveURL(/#\/reports$/);
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await menuButton.click();
  await page.getByRole('navigation', { name: 'Registered reports' }).getByRole('button', { name: 'Suppliers', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers', exact: true, level: 1 })).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
});

test('admin hub sections stay reachable at desktop, tablet and phone widths in both themes', async ({ page }) => {
  await mockAdminAccess(page);
  await openApp(page);
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setTheme(page, theme);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 844 }]) {
      await openScreen(page, { hash: '#/admin/data-feeds', heading: 'Data Feeds' });
      await assertLayout(page, viewport, { showFilter: false }, `Admin ${theme} theme, ${viewport.width}x${viewport.height}`);
      const sections = page.getByRole('navigation', { name: 'Admin sections' });
      for (const title of ['Data Feeds', 'Snapshots', 'Admin Settings', 'Users & Access']) {
        await expect(sections.getByRole('button', { name: title, exact: true })).toBeVisible();
      }
      const tabs = page.locator('.admin-hub-tabs');
      const dimensions = await tabs.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        overflowX: globalThis.getComputedStyle(element).overflowX,
      }));
      if (dimensions.scrollWidth > dimensions.clientWidth + 1) {
        expect(['auto', 'scroll'], `admin tab strip scrolls at ${viewport.width}px`).toContain(dimensions.overflowX);
        await tabs.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
      }
      const users = sections.getByRole('button', { name: 'Users & Access', exact: true });
      const usersBox = await users.boundingBox();
      expect(usersBox.x, `Users & Access left at ${viewport.width}px`).toBeGreaterThanOrEqual(0);
      expect(usersBox.x + usersBox.width, `Users & Access right at ${viewport.width}px`).toBeLessThanOrEqual(viewport.width + 0.5);
      await users.click();
      await expect(page.getByRole('heading', { name: 'Users & Access', exact: true, level: 1 })).toBeVisible();
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
      await openScreen(page, { hash: '#/admin/data-feeds', heading: 'Data Feeds' });
    }
  }
});

test('representative report Invoiced keeps tabs, table region and drawer inside the viewport', async ({ page }) => {
  await openApp(page);
  await chooseScope(page, { companies: ['S001'] });
  await openScreen(page, { hash: '#/report/invoiced', heading: 'Invoiced' });

  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.getByRole('tab', { name: 'Overview' }).click();
      await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
      const tabs = await page.getByRole('tab').evaluateAll((elements, vw) => elements.map((element) => {
        const r = element.getBoundingClientRect();
        return {
          text: element.textContent,
          left: r.left,
          right: r.right,
          clipped: element.scrollWidth > element.clientWidth + 1,
          vw,
        };
      }), viewport.width);
      expect(tabs.map((tab) => tab.text)).toEqual(['Overview', 'Rows', 'Exports']);
      for (const tab of tabs) {
        expect(tab.left, `${theme} ${viewport.width}px tab ${tab.text} left`).toBeGreaterThanOrEqual(-0.5);
        expect(tab.right, `${theme} ${viewport.width}px tab ${tab.text} right`).toBeLessThanOrEqual(viewport.width + 0.5);
        expect(tab.clipped, `${theme} ${viewport.width}px tab ${tab.text} clipped`).toBe(false);
      }

      await page.getByRole('tab', { name: 'Rows' }).click();
      const rowsRegion = page.getByRole('region', { name: 'Rows', exact: true });
      await expect(rowsRegion).toBeVisible();
      const tableRegion = page.getByRole('region', { name: 'Invoiced rows table' });
      await expect(tableRegion).toBeVisible();
      const dims = await tableRegion.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        overflowX: globalThis.getComputedStyle(element).overflowX,
      }));
      if (dims.scrollWidth > dims.clientWidth + 1) {
        expect(['auto', 'scroll'], `${theme} ${viewport.width}px rows table scrolls inside its region`).toContain(dims.overflowX);
      }
      if (viewport.width <= 390) {
        expect(dims.scrollWidth, `${theme} ${viewport.width}px rows table overflows its region`).toBeGreaterThan(dims.clientWidth);
      }
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

      const firstRow = rowsRegion.getByRole('button', { name: /View details for document/ }).first();
      await expect(firstRow).toBeVisible();
      await firstRow.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Invoice line details' });
      await expect(dialog).toBeVisible();
      const dialogBox = await dialog.boundingBox();
      expect(dialogBox.x, `${theme} ${viewport.width}px drawer x`).toBeGreaterThanOrEqual(-0.5);
      expect(dialogBox.y, `${theme} ${viewport.width}px drawer y`).toBeGreaterThanOrEqual(-0.5);
      expect(dialogBox.x + dialogBox.width, `${theme} ${viewport.width}px drawer right`).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(dialogBox.y + dialogBox.height, `${theme} ${viewport.width}px drawer bottom`).toBeLessThanOrEqual(viewport.height + 0.5);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      await page.getByRole('tab', { name: 'Exports' }).click();
      await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
      await page.getByRole('tab', { name: 'Overview' }).click();
      await expect(page.getByRole('heading', { name: 'Invoiced', exact: true, level: 1 })).toBeVisible();
    }
  }
});

test('reduced-motion preference disables transition and animation timing on Overview and Reports', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openApp(page);
  await chooseScope(page, { companies: ['S001'] });
  await expect(page.getByRole('heading', { name: 'Home', exact: true, level: 1 })).toBeVisible();

  const home = await page.evaluate(() => {
    const read = (selector) => {
      const element = globalThis.document.querySelector(selector);
      if (!element) return null;
      const style = globalThis.getComputedStyle(element);
      return {
        transitionDuration: style.transitionDuration,
        animationName: style.animationName,
        animationDuration: style.animationDuration,
      };
    };
    return {
      mediaMatches: globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
      card: read('.jo-card'),
      button: read('.jo-btn'),
    };
  });
  expect(home.mediaMatches).toBe(true);
  for (const [name, style] of [['Overview card', home.card], ['Overview button', home.button]]) {
    expect(style, `${name} exists`).not.toBeNull();
    expect(style.transitionDuration.split(',').every((part) => part.trim() === '0s'), `${name} transition duration`).toBe(true);
    expect(style.animationName, `${name} animation name`).toBe('none');
    expect(style.animationDuration.split(',').every((part) => part.trim() === '0s'), `${name} animation duration`).toBe(true);
  }
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  await openScreen(page, { hash: '#/reports', heading: 'Reports' });
  const libraryReport = page.locator('.library-report').first();
  await expect(libraryReport).toBeVisible();
  await libraryReport.hover();
  const reportHover = await libraryReport.evaluate((element) => {
    const style = globalThis.getComputedStyle(element);
    return {
      transform: style.transform,
      transitionDuration: style.transitionDuration,
      animationName: style.animationName,
    };
  });
  expect(reportHover.transform).toBe('none');
  expect(reportHover.transitionDuration.split(',').every((part) => part.trim() === '0s')).toBe(true);
  expect(reportHover.animationName).toBe('none');
});

test('1440x900 at 200% zoom reflow (720x450 CSS px) keeps key screens inside the viewport', async ({ page }) => {
  await mockAdminAccess(page);
  await page.setViewportSize({ width: 720, height: 450 });
  await openApp(page);
  await chooseScope(page, { companies: ['S001'] });

  const zoomScreens = SCREENS.filter((screen) => [
    '#/home-classic', '#/area/payables', '#/reports', '#/report/invoiced', '#/admin/data-feeds',
  ].includes(screen.hash));
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    for (const screen of zoomScreens) {
      await openScreen(page, screen);
      await assertLayout(
        page,
        { width: 720, height: 450 },
        { showFilter: screen.showFilter },
        `200% zoom reflow (${theme}), ${screen.hash}`,
      );
    }
  }

  // At 720 CSS px the layout is in mobile mode: the drawer opens within the viewport.
  await openScreen(page, { hash: '#/home-classic', heading: 'Home' });
  const menuButton = page.getByRole('button', { name: 'Open navigation' });
  await expect(menuButton).toBeVisible();
  await menuButton.click();
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).toBeVisible();
  const box = await sidebar.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(721);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeHidden();
});
