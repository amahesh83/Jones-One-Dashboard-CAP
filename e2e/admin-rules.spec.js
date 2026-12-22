// Report rules catalogue acceptance (#442). Synthetic 126-row fixture only;
// no live service or SAP data. Runs against the isolated e2e server port.
import { expect, test } from '@playwright/test';
import axe from 'axe-core';

const ADMIN_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical', 'DASH_Admin'];
const TECHNICAL_ROLES = ['DASH_Viewer', 'DASH_Analyst', 'DASH_Technical'];
const VIEWER_ROLES = ['DASH_Viewer'];
const EDITABLE_IDS = [
  'people.show_creator',
  'diagnostics.record_detail_roles',
  'diagnostics.retention_days',
  'snapshots.rollback_steps',
];
const LONG_FILES = `srv/very/long/${'segment-'.repeat(40)}consumer-file.ts:141-151; ${'another/path/'.repeat(18)}core.ts`;
const LONG_SYMBOLS = `${'veryLongSymbolName'.repeat(20)}; anotherLongSymbolName; thirdSymbol`;

const json = (body, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});

function reportAreaCycle() {
  return [
    'shared', 'committed', 'open-commitment', 'commitment-ageing', 'received', 'po-counts',
    'po-overview', 'people', 'invoiced', 'paid', 'invoice-timing', 'payables-ageing',
    'down-payment-summary', 'dpc-chain-list', 'allocation', 'supplier-classes',
    'supplier-po-counts', 'fiscal-trend', 'invoiced-by-company', 'operations',
  ];
}

function fixtureRows() {
  const rows = [];
  const cycle = reportAreaCycle();
  const add = (overrides = {}) => {
    const base = {
      id: 'rule.unknown',
      class: 'G',
      area: 'shared',
      group: 'Workspace',
      steward: 'Finance',
      label: 'Unnamed rule',
      disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
      status: 'Register status prose that is not a live fact',
      summary: 'Documented constraint or proposal for this rule.',
      editable: false,
      consumer_status: 'gated',
      consumer_summary: 'Register consumer prose kept only in technical notes.',
      consumer_files: 'srv/example.ts:1-5',
      consumer_symbols: 'exampleSymbol; anotherSymbol',
      effective_timing: null,
      help: null,
      default_value: null,
      current_value: null,
      is_default: null,
      search_text: '',
      ...overrides,
    };
    if (!base.search_text) {
      base.search_text = `${base.id} ${base.label} ${base.area} ${base.group} ${base.steward}`.toLowerCase();
    }
    rows.push(base);
    return base;
  };

  // 7 existing settings: 4 verified editable, 3 unused read-only.
  add({
    id: 'people.show_creator', class: 'E', area: 'people', group: 'people', steward: 'Privacy',
    label: 'Creator visibility', editable: true, consumer_status: 'verified',
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    status: 'Register note says #408 and #417 are still open',
    summary: 'Default false. Additional D7, DPIA, authorized viewer and field policy always required.',
    consumer_summary: 'Confirmed build/publication and service reads; register note mentions old issues #408 and #417.',
    consumer_files: LONG_FILES, consumer_symbols: LONG_SYMBOLS,
    effective_timing: 'Off hides creator IDs at the next People read. On shows them only after a new People build and publication.',
    help: 'When off, creator IDs are hidden from the People service and published report. When on, each group shows its creator ID.',
    default_value: 'false', current_value: 'false', is_default: true,
  });
  add({
    id: 'diagnostics.record_detail_roles', class: 'E', area: 'operations', group: 'descriptions', steward: 'Operations',
    label: 'Detail access', editable: true, consumer_status: 'verified',
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    summary: 'technical and admin default. Preserve existing roles validation plus authorization.',
    effective_timing: 'From the next diagnostics request.',
    help: 'App roles allowed to see document-level run problems and download the run log.',
    default_value: '["technical","admin"]', current_value: '["technical","admin"]', is_default: true,
  });
  add({
    id: 'diagnostics.retention_days', class: 'E', area: 'operations', group: 'descriptions', steward: 'Operations',
    label: 'Log retention', editable: true, consumer_status: 'verified',
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    summary: '30 default, whole 1..365. Legal hold and approved housekeeping only.',
    effective_timing: 'At the next clean-up sweep.',
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    default_value: '30', current_value: '45', is_default: false,
  });
  add({
    id: 'snapshots.rollback_steps', class: 'E', area: 'operations', group: 'descriptions', steward: 'Operations',
    label: 'Rollback depth', editable: true, consumer_status: 'verified',
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    summary: '2 default, whole 1..5. No history deletion. Separate from policy rollback.',
    effective_timing: 'At the next snapshot overview.',
    help: 'After each new version goes live, an admin can go back this many versions, one at a time. 1 to 5.',
    default_value: '2', current_value: '2', is_default: true,
  });
  add({
    id: 'committed.categories', class: 'E', area: 'committed', group: 'committed', steward: 'Procurement',
    label: 'Eligible categories', editable: false, consumer_status: 'no_active_consumer',
    disposition: 'existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only',
    status: 'Register note says #408 is still open and awaits #417',
    summary: 'Nonempty unique subset PO, SCHEDULING_AGREEMENT. Registry default PO.',
    help: 'Nonempty unique subset PO, SCHEDULING_AGREEMENT. Registry default PO.',
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    default_value: '["PO"]', current_value: '["PO"]', is_default: true,
  });
  add({
    id: 'committed.included_states', class: 'E', area: 'committed', group: 'committed', steward: 'Procurement',
    label: 'Line states', editable: false, consumer_status: 'no_active_consumer',
    disposition: 'existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only',
    summary: 'ACTIVE mandatory, BLOCKED and UNRELEASED optional. Default ACTIVE.',
    help: 'ACTIVE mandatory, BLOCKED and UNRELEASED optional. Default ACTIVE.',
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    default_value: '["ACTIVE"]', current_value: '["ACTIVE"]', is_default: true,
  });
  add({
    id: 'timing.overdue_tolerance_days', class: 'E', area: 'invoice-timing', group: 'timing', steward: 'Finance',
    label: 'Delivery tolerance', editable: false, consumer_status: 'no_active_consumer',
    disposition: 'existing setting - NO ACTIVE RUNTIME CONSUMER; quarantine read-only',
    summary: 'Registry default 3, integer 0..30, strictly greater.',
    help: 'Registry default 3, integer 0..30, strictly greater.',
    effective_timing: 'No effect: this setting is not currently applied to reports.',
    default_value: '3', current_value: '5', is_default: false,
  });

  // 2 personal preferences.
  add({
    id: 'display.numbers', class: 'U', area: 'shared', group: 'Workspace', steward: 'Finance',
    label: 'Number appearance', editable: false, consumer_status: 'verified',
    disposition: 'personal setting - implemented; preserve',
    summary: 'Default 100,100,100.00. Offer locale separators, parentheses and reset.',
  });
  add({
    id: 'display.density', class: 'U', area: 'shared', group: 'Workspace', steward: 'Finance',
    label: 'Reading preference', editable: false, consumer_status: 'verified',
    disposition: 'personal setting - implemented; preserve',
    summary: 'Compact or comfortable, preferred chart/table and favourites.',
  });

  // 27 fixed rules.
  add({
    id: 'invoice.posting', class: 'L', area: 'invoiced', group: 'invoiced', steward: 'Finance',
    label: 'Posting period', editable: false, consumer_status: 'verified',
    disposition: 'retained invariant - implemented; preserve and regression-guard',
    summary: 'Inclusive posting dates. Never use a document date fallback.',
  });
  add({
    id: 'timing.lag', class: 'L', area: 'invoice-timing', group: 'timing', steward: 'Finance',
    label: 'Signed lag', editable: false, consumer_status: 'verified',
    disposition: 'retained invariant - implemented; preserve and regression-guard',
    summary: 'Invoice date minus GR date in calendar days. Retain negative lags.',
  });
  for (let index = 3; index <= 27; index += 1) {
    const area = cycle[index % cycle.length];
    add({
      id: `generated.fixed_${index}`, class: 'L', area, group: area === 'shared' ? 'Workspace' : area,
      steward: index % 2 ? 'Finance' : 'Operations', label: `Fixed rule ${String(index).padStart(2, '0')}`,
      editable: false, consumer_status: 'verified',
      disposition: 'retained invariant - implemented; preserve and regression-guard',
      summary: 'Fixed retained rule with an implemented invariant.',
    });
  }

  // 28 proposed options.
  add({
    id: 'approval.candidate', class: 'C', area: 'committed', group: 'committed', steward: 'Procurement',
    label: 'Candidate option', editable: false, consumer_status: 'not_implemented',
    disposition: 'candidate admin choice - not implemented; blocked until approved/adapter/tests',
    summary: 'Proposed candidate choice that is not implemented yet.',
  });
  for (let index = 2; index <= 28; index += 1) {
    const area = cycle[(index * 3) % cycle.length];
    add({
      id: `generated.proposed_${index}`, class: 'C', area,
      group: area === 'shared' ? 'Workspace' : area,
      steward: index % 2 ? 'Finance' : 'Procurement', label: `Proposed option ${String(index).padStart(2, '0')}`,
      editable: false, consumer_status: 'not_implemented',
      disposition: 'candidate admin choice - not implemented; blocked until approved/adapter/tests',
      summary: 'Proposed option waiting for approval and tests.',
    });
  }

  // 62 gated rules.
  add({
    id: 'supplier.ageing', class: 'G', area: 'invoiced', group: 'invoiced', steward: 'Finance',
    label: 'Supplier invoice ageing policy', editable: false, consumer_status: 'gated',
    disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
    summary: 'Documented constraint about supplier invoice ageing that needs approval.',
  });
  add({
    id: 'approval.po_limit', class: 'G', area: 'committed', group: 'committed', steward: 'Procurement',
    label: 'Purchase order approval limit', editable: false, consumer_status: 'gated',
    disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
    summary: 'Needs an approved purchase order approval limit.',
  });
  add({
    id: 'mystery.rule', class: 'G', area: 'mystery-area', group: 'Mystery', steward: 'Finance',
    label: 'Unrecognised area rule', editable: true, consumer_status: 'gated',
    disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
    status: 'Register prose claims this row is editable and in use.',
    summary: 'An unrecognised area identifier must remain under Other.',
  });
  for (let index = 4; index <= 62; index += 1) {
    const area = cycle[(index * 7) % cycle.length];
    add({
      id: `generated.gated_${index}`, class: 'G', area,
      group: area === 'shared' ? 'Workspace' : area,
      steward: index % 3 === 0 ? 'Privacy' : (index % 2 ? 'Finance' : 'Operations'),
      label: `Gated rule ${String(index).padStart(2, '0')}`,
      editable: false, consumer_status: 'gated',
      disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
      summary: 'Gated rule that needs approval or supporting data.',
    });
  }
  return rows;
}

function updateFixtureRow(rows, id, patch) {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

async function mockAdminApp(page, options = {}) {
  const state = {
    roles: options.roles ?? ADMIN_ROLES,
    catalogueCalls: 0,
    catalogueTimes: [],
    myAccessCalls: 0,
    listCalls: 0,
    setCalls: 0,
    resetCalls: 0,
    setPayloads: [],
    resetPayloads: [],
  };
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)$/, async (route) => {
    state.myAccessCalls += 1;
    if (options.myAccess) return options.myAccess(route, state);
    return route.fulfill(json({ roles: state.roles }));
  });
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)$/, async (route) => {
    if (options.companies) return options.companies(route, state);
    return route.fulfill(json({ value: [{ code: 'S001', name: 'Synthetic Company' }] }));
  });
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, async (route) => {
    state.catalogueCalls += 1;
    state.catalogueTimes.push(Date.now());
    if (options.catalogue) return options.catalogue(route, state);
    return route.fulfill(json({ value: fixtureRows() }));
  });
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, async (route) => {
    state.listCalls += 1;
    if (options.settingsList) return options.settingsList(route, state);
    return route.fulfill(json({ value: [] }));
  });
  return state;
}

async function openRules(page) {
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
}

const rows = (page) => page.locator('.rule-row');
const rowButton = (page, label) => page.locator('.rule-row').filter({ hasText: label }).locator('.rule-name-button');

async function openRule(page, label) {
  const button = rowButton(page, label).first();
  await expect(button).toBeVisible();
  await button.click();
  const dialog = page.getByRole('dialog', { name: label });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeDialog(page, dialog) {
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('catalogue shows 126 rules, 4 editable, six pages, grouped headings and no raw technical prose in the list', async ({ page }) => {
  const state = await mockAdminApp(page, { catalogue: (route) => route.fulfill(json({ value: fixtureRows() })) });
  await openRules(page);
  await expect(page.locator('.rules-count')).toContainText('126 rules');
  await expect(page.getByRole('button', { name: '4 editable in Admin Settings' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.rules-count')).not.toContainText('33 editable');

  await expect(rows(page)).toHaveCount(25);
  await expect(page.locator('.rules-summary')).toContainText('Showing 1–25 of 126 rules');
  await expect(page.locator('.rules-range')).toHaveText('Page 1 of 6');
  await expect(page.getByRole('button', { name: 'Previous', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeEnabled();

  // Area order starts with Workspace and then Procurement/Finance headings later.
  await expect(page.getByRole('heading', { name: 'Workspace', exact: true })).toBeVisible();
  const groupHeadings = await page.locator('.rules-group-head h3').allTextContents();
  expect(groupHeadings[0]).toBe('Workspace');
  const order = ['Workspace', 'Procurement', 'Finance & Payables', 'Projects & Margins', 'Suppliers', 'Group finance', 'Operations'];
  for (const heading of groupHeadings) {
    expect(order.indexOf(heading)).toBeGreaterThanOrEqual(order.indexOf(groupHeadings[0]));
  }
  // Heading counts are filtered group totals, not page counts.
  const workspaceGroup = page.locator('.rules-group').filter({ has: page.getByRole('heading', { name: 'Workspace', exact: true }) });
  await expect(workspaceGroup.locator('.rules-group-count')).toContainText('rules');

  // The list never shows raw technical fields, JSON values or stale register prose.
  const listText = await page.locator('.rules-results').innerText();
  expect(listText).not.toContain('srv/');
  expect(listText).not.toContain('creatorGroupsFor');
  expect(listText).not.toContain('Register note says #408');
  expect(listText).not.toContain('["technical"');
  expect(listText).not.toContain('not currently applied');
  expect(listText).not.toContain('Editable in Admin Settings\nEditable in Admin Settings');
  // Contradictory editable true on a gated G row never produces the editable label.
  await page.locator('#admin-rules-type').selectOption('G');
  await page.locator('#admin-rules-use').selectOption('gated');
  await expect(page.locator('.rules-count')).toContainText('126 rules');
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();

  // The editable toggle shows only the four eligible rules.
  await page.getByRole('button', { name: '4 editable in Admin Settings' }).click();
  await expect(page.getByRole('button', { name: '4 editable in Admin Settings' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator('.rule-editable')).toHaveCount(4);
  await expect(page.locator('.rules-summary')).toContainText('Showing 1–4 of 4 rules');
  await expect(rows(page).filter({ hasText: 'Log retention' })).toBeVisible();
  await page.getByRole('button', { name: '4 editable in Admin Settings' }).click();

  // Six pages with one entry on the last page; paging focuses the results heading.
  for (let index = 0; index < 5; index += 1) {
    await page.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(page.locator('.rules-range')).toHaveText('Page 6 of 6');
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('.rules-summary')).toContainText('Showing 126–126 of 126 rules');
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Report rules results', exact: true })).toBeFocused();
  expect(state.catalogueCalls).toBe(1);
  expect(state.setCalls).toBe(0);
  expect(state.resetCalls).toBe(0);
});

test('search is mixed-case multi-term and ID based, area narrows topic with an announcement, clear all and sorting work', async ({ page }) => {
  const state = await mockAdminApp(page);
  await openRules(page);
  await expect(rows(page)).toHaveCount(25);
  const search = page.getByLabel('Search rules');
  await expect(page.getByText('Try ageing, supplier or a setting name')).toBeVisible();

  await search.fill('  AGEING   invoice ');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Supplier invoice ageing policy');
  await expect(page.getByRole('status').filter({ hasText: '1 rule match' })).toBeVisible();

  await search.fill('diagnostics.retention_days');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Log retention');

  await search.fill('aging');
  await expect(rows(page).filter({ hasText: 'Supplier invoice ageing policy' })).toBeVisible();
  await search.fill('PO approval');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Purchase order approval limit');
  await search.fill('purchase order approval');
  await expect(rows(page).first()).toContainText('Purchase order approval limit');
  expect(state.catalogueCalls).toBe(1, 'typing does not request the catalogue again');

  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(search).toHaveValue('');
  await expect(rows(page)).toHaveCount(25);
  await expect(page.locator('.rules-range')).toHaveText('Page 1 of 6');

  // Area narrows Report or topic, and an incompatible child selection is cleared with an announcement.
  await page.getByLabel('Area').selectOption('procurement');
  const topics = await page.getByLabel('Report or topic').locator('option').allTextContents();
  expect(topics).toContain('Committed');
  expect(topics).toContain('PO counts');
  expect(topics).not.toContain('Invoiced');
  await page.getByLabel('Report or topic').selectOption({ label: 'Committed' });
  await page.getByLabel('Area').selectOption('suppliers');
  await expect(page.getByLabel('Report or topic')).toHaveValue('');
  await expect(page.getByText('Report or topic cleared because it does not apply to Suppliers.')).toBeVisible();
  await expect(page.locator('.rules-active')).toContainText('Area: Suppliers');

  // Contradictory filters stay empty with Clear all, never silently reset.
  await page.getByLabel('Type').selectOption('E');
  await page.getByLabel('Use').selectOption('verified');
  await expect(page.getByText('No rules match these filters')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear all', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all', exact: true }).click();
  await expect(page.getByLabel('Area')).toHaveValue('');
  await expect(page.getByLabel('Type')).toHaveValue('');
  await expect(page.getByLabel('Use')).toHaveValue('');
  await expect(rows(page)).toHaveCount(25);

  // Changing sort resets to page 1; Name A-Z is flat; Editable first puts the four first.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.rules-range')).toHaveText('Page 2 of 6');
  await page.getByLabel('Sort by').selectOption('name');
  await expect(page.locator('.rules-range')).toHaveText('Page 1 of 6');
  await expect(page.locator('.rules-group')).toHaveCount(0);
  await expect(rows(page)).toHaveCount(25);
  await page.getByLabel('Sort by').selectOption('editable');
  await expect(rows(page).first()).toContainText('Creator visibility');
  const editableLabels = await rows(page).locator('.rule-editable').count();
  expect(editableLabels).toBe(4);
  expect(state.catalogueCalls).toBe(1);
});

test('drawer is keyboard accessible, shows typed values, unused warnings, actions and collapsed technical notes', async ({ page }) => {
  const state = await mockAdminApp(page, { catalogue: (route) => route.fulfill(json({ value: fixtureRows() })) });
  await openRules(page);
  await page.getByLabel('Search rules').fill('Log retention');
  await expect(rows(page)).toHaveCount(1);

  const trigger = rowButton(page, 'Log retention').first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Log retention' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Log retention', exact: true, level: 2 })).toBeFocused();
  await expect(dialog).toContainText('Operations');
  await expect(dialog).toContainText('Existing setting');
  await expect(dialog).toContainText('In use');
  await expect(dialog).toContainText('Run problems and run logs older than this many days are removed');
  await expect(dialog).toContainText('45 days');
  await expect(dialog).toContainText('30 days');
  await expect(dialog).toContainText('Custom');
  await expect(dialog).toContainText('At the next clean-up sweep.');
  await expect(dialog).toContainText('This setting can be changed in Admin Settings.');
  await expect(dialog.getByRole('link', { name: 'Open in Admin Settings', exact: true })).toHaveAttribute('href', '#/admin/admin-settings');
  await expect(dialog.getByRole('button', { name: /setup|review|publish|activate|save|reset/i })).toHaveCount(0);

  // Focus trap both ways.
  const inDialog = async () => dialog.evaluate((node) => node.contains(globalThis.document.activeElement));
  expect(await inDialog()).toBe(true);
  for (const key of ['Shift+Tab', 'Tab', 'Shift+Tab', 'Tab']) {
    await page.keyboard.press(key);
    await expect.poll(inDialog).toBe(true);
  }

  // Technical reference is collapsed, wraps long text as plain text and separates register notes.
  const technical = dialog.locator('details.rules-technical');
  await expect(technical).not.toHaveAttribute('open', '');
  await technical.locator('summary').click();
  await expect(technical).toContainText('ID');
  await expect(technical).toContainText('diagnostics.retention_days');
  await expect(technical).toContainText('Consumer files');
  await expect(technical).toContainText('Register notes · may be out of date');
  await expect(technical).toContainText('Register status prose that is not a live fact');
  await expect(technical.locator('a')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // Unused setting: warning first, Stored value / Default value, No effect on reports and no edit link.
  await page.getByLabel('Search rules').fill('Eligible categories');
  const unused = await openRule(page, 'Eligible categories');
  await expect(unused.locator('.rules-warning')).toHaveText('This setting is not currently applied to reports.');
  const order = await unused.locator('.rules-drawer-body').evaluate((body) => {
    const warning = body.querySelector('.rules-warning');
    const values = body.querySelector('.rules-values');
    return Boolean(warning && values && (warning.compareDocumentPosition(values) & globalThis.Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(order).toBe(true);
  await expect(unused).toContainText('Stored value');
  await expect(unused).toContainText('Default value');
  await expect(unused).toContainText('Purchase orders');
  await expect(unused).toContainText('Using default');
  await expect(unused).toContainText('No effect on reports');
  await expect(unused.getByRole('link', { name: 'Open in Admin Settings' })).toHaveCount(0);
  await expect(unused.getByRole('link', { name: 'Open Preferences' })).toHaveCount(0);
  await closeDialog(page, unused);

  await page.getByLabel('Search rules').fill('Delivery tolerance');
  const tolerance = await openRule(page, 'Delivery tolerance');
  await expect(tolerance).toContainText('5 days');
  await expect(tolerance).toContainText('3 days');
  await expect(tolerance).toContainText('Custom');
  await expect(tolerance).toContainText('No effect on reports');
  await closeDialog(page, tolerance);

  await page.getByLabel('Search rules').fill('Creator visibility');
  const creator = await openRule(page, 'Creator visibility');
  await expect(creator).toContainText('No');
  await expect(creator).toContainText('Using default');
  await expect(creator.getByRole('link', { name: 'Open in Admin Settings' })).toBeVisible();
  await closeDialog(page, creator);

  // Fixed, personal, gated and proposed cases explain themselves and offer no edit controls.
  await page.getByLabel('Search rules').fill('Posting period');
  const fixed = await openRule(page, 'Posting period');
  await expect(fixed).toContainText('fixed rule');
  await expect(fixed.getByRole('link', { name: 'Open in Admin Settings' })).toHaveCount(0);
  await closeDialog(page, fixed);

  await page.getByLabel('Search rules').fill('Number appearance');
  const personal = await openRule(page, 'Number appearance');
  await expect(personal).toContainText('personal preference');
  await expect(personal.getByRole('link', { name: 'Open Preferences' })).toHaveAttribute('href', '#/settings/appearance');
  await closeDialog(page, personal);

  await page.getByLabel('Search rules').fill('Supplier invoice ageing policy');
  const gated = await openRule(page, 'Supplier invoice ageing policy');
  await expect(gated).toContainText('approval or supporting data');
  await closeDialog(page, gated);

  await page.getByLabel('Search rules').fill('Candidate option');
  const proposed = await openRule(page, 'Candidate option');
  await expect(proposed).toContainText('not available yet');
  await closeDialog(page, proposed);

  // Unknown area is under Other and keeps the original identifier in detail.
  await page.getByLabel('Search rules').fill('');
  await page.getByLabel('Area').selectOption('other');
  const unknown = await openRule(page, 'Unrecognised area rule');
  await expect(unknown).toContainText('Other (original identifier: mystery-area)');
  await closeDialog(page, unknown);
  expect(state.catalogueCalls).toBe(1);
  expect(state.setCalls).toBe(0);
  expect(state.resetCalls).toBe(0);
});

test('malformed values are unavailable, while false and zero are preserved', async ({ page }) => {
  let malformed = updateFixtureRow(fixtureRows(), 'diagnostics.retention_days', {
    current_value: '{bad json', default_value: '{"a":1}',
  });
  // Add a zero-valued unused setting by adjusting the existing tolerance row.
  const rowsWithZero = updateFixtureRow(malformed, 'timing.overdue_tolerance_days', {
    current_value: '0', default_value: '0', is_default: true,
  });
  const state = await mockAdminApp(page, { catalogue: (route) => route.fulfill(json({ value: rowsWithZero })) });
  await openRules(page);
  await page.getByLabel('Search rules').fill('Log retention');
  const broken = await openRule(page, 'Log retention');
  await expect(broken.locator('.rules-values')).toContainText('Value unavailable');
  await expect(broken.locator('.rules-value-card')).toHaveCount(2);
  await closeDialog(page, broken);
  await page.getByLabel('Search rules').fill('Delivery tolerance');
  const zero = await openRule(page, 'Delivery tolerance');
  await expect(zero).toContainText('0 days');
  await expect(zero).toContainText('Using default');
  await closeDialog(page, zero);
  expect(state.catalogueCalls).toBe(1);
});

test('loading, empty, error/HTML/invalid responses and retry retaining filters are honest', async ({ page }) => {
  let resolveCatalogue;
  let mode = 'delayed';
  let catalogueHandler = async (route) => {
    if (mode === 'delayed') {
      await new Promise((resolve) => { resolveCatalogue = resolve; });
      await route.fulfill(json({ value: fixtureRows() }));
    } else if (mode === 'empty') {
      await route.fulfill(json({ value: [] }));
    } else if (mode === '500') {
      await route.fulfill(json({ error: { message: 'Synthetic failure' } }, 500));
    } else if (mode === 'invalid') {
      await route.fulfill(json({ value: null }));
    } else if (mode === 'html') {
      await route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><html><body><h1>Sign in</h1></body></html>' });
    } else {
      await route.fulfill(json({ value: fixtureRows() }));
    }
  };
  const state = await mockAdminApp(page, { catalogue: catalogueHandler });
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText('Loading report rules…')).toBeVisible();
  await expect(page.locator('.rules-count')).toHaveCount(0);
  await expect(page.locator('.rules-busy-list')).toBeVisible();
  resolveCatalogue();
  await expect(page.locator('.rules-count')).toContainText('126 rules');
  await expect(rows(page)).toHaveCount(25);

  // Empty successful array.
  mode = 'empty';
  await page.reload();
  await expect(page.getByText('No rules are listed yet.')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.rules-count')).toContainText('0 rules');

  // 500 error: no technical text, Retry, filters retained across retry.
  mode = '500';
  await page.reload();
  await expect(page.getByText('We couldn’t load report rules.')).toBeVisible();
  await expect(page.getByRole('alert')).not.toContainText('Synthetic failure');
  await expect(page.getByLabel('Search rules')).toBeVisible();
  await page.getByLabel('Search rules').fill('retention');
  const callsBefore = state.catalogueCalls;
  mode = 'success';
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.rules-count')).toContainText('126 rules');
  await expect(page.getByLabel('Search rules')).toHaveValue('retention');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Log retention');
  expect(state.catalogueCalls).toBe(callsBefore + 1);

  // Invalid envelope and HTML bodies yield the same concise error and Retry.
  mode = 'invalid';
  await page.reload();
  await expect(page.getByText('We couldn’t load report rules.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();

  mode = 'html';
  await page.reload();
  await expect(page.getByText('We couldn’t load report rules.')).toBeVisible();
  await expect(page.locator('h1', { hasText: 'Sign in' })).toHaveCount(0);
});

test('401 uses existing sign-in recovery and never retries automatically', async ({ page }) => {
  let catalogue401 = true;
  const state401 = await mockAdminApp(page, {
    catalogue: async (route) => {
      if (catalogue401) { catalogue401 = false; return route.fulfill(json({ error: { message: 'expired' } }, 401)); }
      return route.fulfill(json({ value: fixtureRows() }));
    },
  });
  await openRules(page);
  await expect(page.getByText('We couldn’t load report rules.')).toBeVisible();
  await expect(page.locator('[data-session-expired="true"]')).toContainText('Your session has expired. Sign in again to reload this data.');
  await page.waitForTimeout(350);
  expect(state401.catalogueCalls).toBe(1);
  await expect(page.getByRole('button', { name: 'Retry', exact: true })).toHaveCount(0);
});

test('403 denies with a return link, clears rows/counts/search and does not retry automatically', async ({ page }) => {
  const state403 = await mockAdminApp(page, {
    catalogue: (route) => route.fulfill(json({ error: { message: 'denied' } }, 403)),
  });
  await openRules(page);
  await expect(page.getByText('You don’t have access to report rules')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Return to Overview' })).toHaveAttribute('href', '#/home');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.rules-count')).toHaveCount(0);
  await expect(page.getByLabel('Search rules')).toHaveCount(0);
  await page.waitForTimeout(350);
  expect(state403.catalogueCalls).toBe(1);
});

test('revocation while a drawer is open closes detail and clears rows, counts and search data', async ({ page }) => {
  const stateRevoke = await mockAdminApp(page);
  await openRules(page);
  await expect(rows(page)).toHaveCount(25);
  await page.getByLabel('Search rules').fill('retention');
  await expect(rows(page)).toHaveCount(1);
  const dialog = await openRule(page, 'Log retention');
  await page.evaluate(() => {
    globalThis.dispatchEvent(new globalThis.CustomEvent('jod:access-changed', { detail: { roles: ['DASH_Viewer'] } }));
  });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('You don’t have access to report rules')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.rules-count')).toHaveCount(0);
  await expect(page.getByLabel('Search rules')).toHaveCount(0);
  expect(await page.locator('.admin-rules-page').innerText()).not.toContain('Log retention');
  expect(stateRevoke.catalogueCalls).toBe(1);
});

test('revocation mid-load ignores the late successful response and stays denied', async ({ page }) => {
  let resolveLate;
  const stateLate = await mockAdminApp(page, {
    catalogue: async (route) => {
      await new Promise((resolve) => { resolveLate = resolve; });
      await route.fulfill(json({ value: fixtureRows() }));
    },
  });
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByText('Loading report rules…')).toBeVisible();
  await expect.poll(() => Boolean(resolveLate)).toBe(true);
  await page.evaluate(() => {
    globalThis.dispatchEvent(new globalThis.CustomEvent('jod:access-changed', { detail: { roles: ['DASH_Viewer'] } }));
  });
  await expect(page.getByText('You don’t have access to report rules')).toBeVisible();
  resolveLate();
  await page.waitForTimeout(150);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator('.rules-count')).toHaveCount(0);
  expect(stateLate.catalogueCalls).toBe(1);
});

test('Viewer, Technical and signed-out users cannot retrieve the catalogue; report surfaces never fetch it', async ({ page }) => {
  const viewer = await mockAdminApp(page, { roles: VIEWER_ROLES });
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toHaveCount(0);
  expect(viewer.catalogueCalls).toBe(0);
  await expect(page.getByText('Report rules')).toHaveCount(0);

  const technical = await mockAdminApp(page, { roles: TECHNICAL_ROLES });
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Administration/ }).click();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('[data-admin-card]')).toHaveCount(1);
  await expect(page.locator('[data-admin-card="data-coverage"]')).toBeVisible();
  await page.getByLabel('What would you like to change?').fill('ageing');
  await expect(page.locator('[data-admin-rules-search]')).toHaveCount(0);
  expect(await page.locator('#main-content').innerText()).not.toContain('Report rules');
  await page.evaluate(() => { globalThis.location.hash = '#/admin/admin-rules'; });
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
  expect(technical.catalogueCalls).toBe(0);

  // Signed-out: myAccess 401 keeps the Admin gate closed and never requests the catalogue.
  const signedOut = await mockAdminApp(page, {
    myAccess: (route) => route.fulfill(json({ error: { message: 'expired' } }, 401)),
  });
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found', exact: true, level: 1 })).toBeVisible();
  expect(signedOut.catalogueCalls).toBe(0);

  // Reporting/reference surfaces never request or display the catalogue.
  const reportNav = await mockAdminApp(page);
  await page.goto('/#/reports');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Reports', exact: true, level: 1 })).toBeVisible();
  expect(reportNav.catalogueCalls).toBe(0);
  expect(await page.locator('#main-content').innerText()).not.toContain('Find a rule');
});

test('Admin home offers Find a rule, a separate Admin Settings shortcut and a memory search handoff', async ({ page }) => {
  const state = await mockAdminApp(page);
  await page.goto('/');
  await expect(page.getByText('Unaudited management information')).toBeVisible();
  await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: /Administration/ }).click();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  expect(state.catalogueCalls).toBe(0, 'Admin home never prefetches the catalogue');

  const card = page.locator('[data-admin-card="report-rules"]');
  await expect(card.locator('a.admin-home-card-action')).toContainText('Find a rule');
  await expect(card.locator('a.admin-home-card-action')).toHaveAttribute('href', '#/admin/admin-rules');
  await expect(card.locator('a.admin-home-card-secondary')).toContainText('Admin Settings');
  await expect(card.locator('a.admin-home-card-secondary')).toHaveAttribute('href', '#/admin/admin-settings');
  await expect(card).not.toContainText('View Admin Settings');
  await expect(card).not.toContainText('catalogue');

  const search = page.getByLabel('What would you like to change?');
  await search.fill('Supplier invoice ageing');
  const rulesSearch = page.locator('[data-admin-rules-search]');
  await expect(rulesSearch).toContainText('Search report rules for “Supplier invoice ageing”');
  const beforeSearch = state.catalogueCalls;
  await rulesSearch.click();
  await expect(page).toHaveURL(/#\/admin\/admin-rules$/);
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByLabel('Search rules')).toHaveValue('Supplier invoice ageing');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Supplier invoice ageing policy');
  expect(state.catalogueCalls).toBe(beforeSearch + 1);
  await page.getByLabel('Search rules').fill('Supplier invoice ageing policy');
  await expect(rows(page)).toHaveCount(1);
  expect(state.catalogueCalls).toBe(beforeSearch + 1, 'no extra GET per keystroke');

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Admin home', exact: true, level: 1 })).toBeVisible();
  expect(state.catalogueCalls).toBe(beforeSearch + 1);
});

function settingsForFixture(fixture) {
  const groups = {
    'people.show_creator': 'People',
    'diagnostics.record_detail_roles': 'Diagnostics',
    'diagnostics.retention_days': 'Diagnostics',
    'snapshots.rollback_steps': 'Snapshots',
    'committed.categories': 'Committed',
    'committed.included_states': 'Committed',
    'timing.overdue_tolerance_days': 'Delivery timing',
  };
  return fixture.filter((row) => row.class === 'E').map((row) => ({
    name: row.id,
    group: groups[row.id],
    label: row.label,
    help: row.help,
    value: row.current_value,
    default_value: row.default_value,
    is_default: row.is_default,
    changed_by: null,
    changed_at: null,
    editable: row.editable,
    consumer_status: row.consumer_status,
  }));
}

async function installHandoffMocks(page, { mutateFixture } = {}) {
  let fixture = fixtureRows();
  if (mutateFixture) fixture = mutateFixture(fixture);
  let settings = settingsForFixture(fixture);
  const state = {
    fixture,
    settings,
    catalogueCalls: 0,
    listCalls: 0,
    setCalls: 0,
    resetCalls: 0,
  };
  await page.route(/\/odata\/v4\/companies\/myAccess\(\)$/, (route) => route.fulfill(json({ roles: ADMIN_ROLES })));
  await page.route(/\/odata\/v4\/companies\/myCompanies\(\)$/, (route) => route.fulfill(json({ value: [{ code: 'S001', name: 'Synthetic Company' }] })));
  await page.route(/\/odata\/v4\/rules\/catalogue\(\)$/, (route) => {
    state.catalogueCalls += 1;
    return route.fulfill(json({ value: state.fixture.map((row) => ({ ...row })) }));
  });
  await page.route(/\/odata\/v4\/settings\/list\(\)$/, (route) => {
    state.listCalls += 1;
    return route.fulfill(json({ value: state.settings.map((row) => ({ ...row })) }));
  });
  await page.route(/\/odata\/v4\/settings\/$/, (route) => route.fulfill({
    status: 200,
    headers: { 'x-csrf-token': 'SYNTHETIC-CATALOGUE-TOKEN' },
    contentType: 'application/json',
    body: '{}',
  }));
  await page.route(/\/odata\/v4\/settings\/set$/, async (route) => {
    state.setCalls += 1;
    const body = route.request().postDataJSON();
    const target = state.settings.find((row) => row.name === body.name);
    if (target) {
      target.value = body.value;
      target.is_default = body.value === target.default_value;
      state.fixture = state.fixture.map((row) => (row.id === body.name
        ? { ...row, current_value: body.value, is_default: target.is_default }
        : row));
    }
    return route.fulfill({ status: 204, body: '' });
  });
  await page.route(/\/odata\/v4\/settings\/reset$/, async (route) => {
    state.resetCalls += 1;
    const body = route.request().postDataJSON();
    const target = state.settings.find((row) => row.name === body.name);
    if (target) {
      target.value = target.default_value;
      target.is_default = true;
      state.fixture = state.fixture.map((row) => (row.id === body.name
        ? { ...row, current_value: target.default_value, is_default: true }
        : row));
    }
    return route.fulfill({ status: 204, body: '' });
  });
  return state;
}

test('all four editable settings hand off to Admin Settings, focus the labelled control, and Back restores context and refreshes values', async ({ page }) => {
  const state = await installHandoffMocks(page);
  await openRules(page);
  const labels = {
    'people.show_creator': 'Creator visibility',
    'diagnostics.record_detail_roles': 'Detail access',
    'diagnostics.retention_days': 'Log retention',
    'snapshots.rollback_steps': 'Rollback depth',
  };
  for (const id of EDITABLE_IDS) {
    await page.getByLabel('Search rules').fill(id);
    await expect(rows(page)).toHaveCount(1);
    const dialog = await openRule(page, labels[id]);
    const handoff = dialog.getByRole('link', { name: 'Open in Admin Settings', exact: true });
    await expect(handoff).toHaveAttribute('href', '#/admin/admin-settings');
    await handoff.click();
    await expect(page).toHaveURL(/#\/admin\/admin-settings$/);
    await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const active = globalThis.document.activeElement;
      return active?.closest?.('[data-setting-name]')?.getAttribute('data-setting-name') ?? null;
    })).toBe(id);
    expect(page.url()).not.toContain('60');
    expect(page.url()).not.toContain('reason');
    expect(page.url()).not.toContain('user');
    expect(state.setCalls).toBe(0);
    expect(state.resetCalls).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(/#\/admin\/admin-rules$/);
    await expect(page.getByLabel('Search rules')).toHaveValue(id);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first().locator('.rule-name-button')).toBeFocused();
  }

  // Edit retention in Admin Settings, return with Back and see the refreshed value in the catalogue drawer.
  await page.getByLabel('Search rules').fill('diagnostics.retention_days');
  const retentionDialog = await openRule(page, 'Log retention');
  await retentionDialog.getByRole('link', { name: 'Open in Admin Settings', exact: true }).click();
  await expect(page).toHaveURL(/#\/admin\/admin-settings$/);
  const input = page.getByRole('spinbutton', { name: 'New value (days) for Log retention', exact: true });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('45');
  await input.fill('60');
  await page.getByRole('button', { name: 'Save change — Log retention', exact: true }).click();
  await expect.poll(() => state.setCalls).toBe(1);
  await expect.poll(() => state.listCalls).toBeGreaterThanOrEqual(2);
  expect(page.url()).not.toContain('60');
  await page.goBack();
  await expect(page).toHaveURL(/#\/admin\/admin-rules$/);
  await expect(page.getByLabel('Search rules')).toHaveValue('diagnostics.retention_days');
  await expect(rows(page).first().locator('.rule-name-button')).toBeFocused();
  const refreshed = await openRule(page, 'Log retention');
  await expect(refreshed).toContainText('60 days');
  await closeDialog(page, refreshed);
  expect(state.catalogueCalls).toBeGreaterThanOrEqual(2);
  expect(state.resetCalls).toBe(0);
});

test('handoff to an unavailable read-only setting explains and stays read-only without auto-save', async ({ page }) => {
  const state = await installHandoffMocks(page, {
    mutateFixture: (rowsValue) => rowsValue,
  });
  // Make the server refusal visible after the catalogue handoff: the setting arrives read-only.
  state.settings = state.settings.map((row) => (row.name === 'snapshots.rollback_steps'
    ? { ...row, editable: false, consumer_status: 'no_active_consumer' }
    : row));
  await openRules(page);
  await page.getByLabel('Search rules').fill('snapshots.rollback_steps');
  const dialog = await openRule(page, 'Rollback depth');
  await dialog.getByRole('link', { name: 'Open in Admin Settings', exact: true }).click();
  await expect(page).toHaveURL(/#\/admin\/admin-settings$/);
  await expect(page.getByRole('status').filter({ hasText: /read-only/i })).toContainText('That setting is read-only, so no edit field was opened.');
  const card = page.locator('[data-setting-name="snapshots.rollback_steps"]');
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /Save change|Reset to default/ })).toHaveCount(0);
  expect(state.setCalls).toBe(0);
  expect(state.resetCalls).toBe(0);
});

test('catalogue stays within 320px and 1440px, light and dark themes pass axe and the drawer scrolls full-screen', async ({ page }) => {
  const state = await mockAdminApp(page);

  // 320px: disclosure filters, one-column rows, count outside disclosure, full-screen drawer.
  await page.setViewportSize({ width: 320, height: 844 });
  await openRules(page);
  await expect(rows(page)).toHaveCount(25);
  await expect(page.locator('.rules-filters-toggle')).toBeVisible();
  await expect(page.locator('.rules-filters')).toBeHidden();
  await expect(page.locator('.rules-summary')).toBeVisible();
  const searchBox = await page.getByLabel('Search rules').boundingBox();
  expect(searchBox.width).toBeGreaterThan(260);
  const rowColumns = await page.locator('.rule-row').first().evaluate((element) => (
    globalThis.getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length
  ));
  expect(rowColumns).toBe(1);
  await expect(page.locator('.rule-cell-label').first()).toBeVisible();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);

  await page.locator('.rules-filters-toggle').click();
  await expect(page.locator('.rules-filters')).toBeVisible();
  await page.getByLabel('Area').selectOption('operations');
  await expect(page.locator('.rules-filters-toggle')).toContainText('1 active');

  await page.getByLabel('Search rules').scrollIntoViewIfNeeded();
  await page.getByLabel('Area').selectOption('');
  await page.getByLabel('Search rules').fill('Creator visibility');
  await expect(rows(page)).toHaveCount(1);
  const dialog = await openRule(page, 'Creator visibility');
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox.width).toBeGreaterThanOrEqual(318);
  expect(dialogBox.height).toBeGreaterThanOrEqual(840);
  await dialog.locator('details.rules-technical summary').click();
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await expect(dialog.locator('.rules-drawer-close')).toBeVisible();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Light and dark axe checks, plus 200% zoom-like narrow viewport.
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto('/#/admin/admin-rules');
    await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
    if (theme === 'dark') {
      await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    await page.addScriptTag({ content: axe.source });
    const violations = await page.locator('.admin-rules-page').evaluate(async (element) => {
      const result = await element.ownerDocument.defaultView.axe.run(element);
      return result.violations.map(({ id, help, nodes }) => ({ id, help, targets: nodes.map((node) => node.target) }));
    });
    expect(violations, `${theme} axe violations`).toEqual([]);
    expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth), `${theme} overflow`).toBe(true);
  }

  // 1440px inline filters and multi-column rows.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/admin/admin-rules');
  await expect(page.locator('.rules-count')).toContainText('126 rules');
  await expect(page.locator('.rules-filters-toggle')).toBeHidden();
  await expect(page.locator('.rules-filters')).toBeVisible();
  const columns = await page.locator('.rules-filters').evaluate((element) => (
    globalThis.getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length
  ));
  expect(columns).toBe(5);
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.window.innerWidth)).toBe(true);
  // 44px targets and visible focus on key controls.
  const searchHeight = (await page.getByLabel('Search rules').boundingBox()).height;
  expect(searchHeight).toBeGreaterThanOrEqual(44);
  const toggleHeight = (await page.getByRole('button', { name: '4 editable in Admin Settings' }).boundingBox()).height;
  expect(toggleHeight).toBeGreaterThanOrEqual(44);
  await page.getByLabel('Search rules').focus();
  await expect(page.getByLabel('Search rules')).toBeFocused();
  expect(state.catalogueCalls).toBeGreaterThanOrEqual(1);
});

test('existing admin routes, aliases and new Report rules tab remain reachable', async ({ page }) => {
  const state = await mockAdminApp(page);
  await page.goto('/#/admin/admin-rules');
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Administration' })).toBeVisible();
  const sections = page.getByRole('navigation', { name: 'Admin sections' });
  for (const title of ['Report rules', 'Data Feeds', 'Snapshots', 'Admin Settings', 'Users & Access']) {
    await expect(sections.getByRole('button', { name: title, exact: true })).toBeVisible();
  }
  await page.evaluate(() => { globalThis.location.hash = '#/admin/settings-admin'; });
  await expect.poll(() => page.evaluate(() => globalThis.location.hash)).toBe('#/admin/admin-settings');
  await expect(page.getByRole('heading', { name: 'Admin Settings', exact: true, level: 1 })).toBeVisible();
  await page.evaluate(() => { globalThis.location.hash = '#/admin/admin-rules'; });
  await expect(page.getByRole('heading', { name: 'Report rules', exact: true, level: 1 })).toBeVisible();
  // Admin Settings also reads rules/catalogue() for server metadata (#445), so the calls are:
  // initial Report rules (1), Admin Settings catalogue metadata (2), Report rules after return (3).
  expect(state.catalogueCalls).toBe(3);
});
