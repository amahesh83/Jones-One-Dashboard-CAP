// Pure unit tests for the Report rules catalogue screen (#442).
import assert from 'node:assert/strict';
import test from 'node:test';
import { entryFor } from '../app/dashboard/registry.js';
import {
  AREA_ORDER, EDITABLE_SETTING_IDS, PAGE_SIZE, SORT_OPTIONS, TYPE_OPTIONS,
  UNUSED_WARNING, USE_OPTIONS, areaCounts, areaOptions, compareLabels, countActiveFilters,
  countEditable, describeRule, emptyFilters, filterAndSortRules, formatCatalogueValue,
  groupRulePage, hasActiveCriteria, isEditableRule, isUnusedSetting, mapRuleArea,
  paginateRules, ruleActionKind, ruleActionText, ruleMatchesFilters, ruleMatchesQuery,
  ruleSummary, sortRules, topicAreaKey, topicOptions, typeLabelFor, useLabelFor,
  valueStateLabel,
} from '../app/dashboard/pages/admin-rules/model.js';

function rule(overrides = {}) {
  return {
    id: 'test.rule',
    class: 'G',
    area: 'shared',
    group: 'Workspace',
    steward: 'Finance',
    label: 'Test rule',
    disposition: 'gated definition/dependency - blocked; edit control must stay hidden',
    status: 'register prose should never drive labels',
    summary: 'Documented constraint or proposal.',
    editable: false,
    consumer_status: 'gated',
    consumer_summary: 'Register consumer prose.',
    consumer_files: 'srv/example.ts:1-5',
    consumer_symbols: 'doThing; otherThing',
    effective_timing: null,
    help: null,
    default_value: null,
    current_value: null,
    is_default: null,
    search_text: 'test.rule test rule shared workspace finance',
    ...overrides,
  };
}

function catalogueOfSize(count) {
  return Array.from({ length: count }, (_, index) => rule({
    id: `rule.${String(index + 1).padStart(3, '0')}`,
    label: `Rule ${String(index + 1).padStart(3, '0')}`,
    class: 'G',
    consumer_status: 'gated',
  }));
}

test('area mapping follows Company First and maps every report ID through the registry', () => {
  assert.deepEqual(AREA_ORDER, [
    'workspace', 'procurement', 'payables', 'projects', 'suppliers', 'group-finance', 'operations', 'other',
  ]);
  const reportIds = [
    'po-overview', 'po-counts', 'committed', 'open-commitment', 'commitment-ageing', 'received', 'people',
    'invoiced', 'payables-ageing', 'recoverable-money', 'invoice-timing', 'paid',
    'down-payment-summary', 'dpc-chain-list',
    'supplier-classes', 'supplier-po-counts',
    'fiscal-trend', 'invoiced-by-company', 'allocation',
  ];
  const expectedArea = {
    procurement: 'procurement', payables: 'payables', projects: 'projects',
    suppliers: 'suppliers', 'group-finance': 'group-finance',
  };
  for (const id of reportIds) {
    const entry = entryFor(id);
    assert.ok(entry, `${id}: registry entry`);
    const mapped = mapRuleArea(id);
    assert.equal(mapped.areaKey, expectedArea[entry.area], id);
    assert.equal(mapped.reportId, id);
    assert.equal(mapped.reportLabel, entry.label, id);
    assert.equal(mapped.unknown, false, id);
  }
  assert.deepEqual(mapRuleArea('shared'), {
    areaKey: 'workspace', areaLabel: 'Workspace', reportId: null, reportLabel: null, rawArea: 'shared', unknown: false,
  });
  assert.equal(mapRuleArea('operations').areaKey, 'operations');
  assert.equal(mapRuleArea('operations').areaLabel, 'Operations');
  const unknown = mapRuleArea('mystery-area');
  assert.equal(unknown.areaKey, 'other');
  assert.equal(unknown.areaLabel, 'Other');
  assert.equal(unknown.unknown, true);
  assert.equal(unknown.rawArea, 'mystery-area');
  assert.equal(mapRuleArea(undefined).areaKey, 'other');
});

test('describeRule uses report labels and friendly area or group topics without duplicating groups', () => {
  assert.equal(describeRule(rule({ area: 'operations', group: 'descriptions' })).topicLabel, 'Descriptions');
  assert.equal(describeRule(rule({ area: 'operations', group: 'descriptions' })).contextLabel, 'Operations');
  assert.equal(describeRule(rule({ area: 'invoiced', group: 'invoiced' })).topicLabel, 'Invoiced');
  assert.equal(describeRule(rule({ area: 'invoiced', group: 'invoiced' })).contextLabel, 'Invoiced');
  const unknown = describeRule(rule({ area: 'mystery-area', group: 'Mystery' }));
  assert.equal(unknown.areaKey, 'other');
  assert.equal(unknown.contextLabel, 'Other');
});

test('search is case-insensitive, multi-term, literal and accepts PO / purchase order and ageing / aging', () => {
  const invoice = rule({
    id: 'invoice.ageing', label: 'Supplier invoice ageing', area: 'invoiced', group: 'invoiced',
    steward: 'Finance', search_text: 'invoice ageing supplier finance',
  });
  const po = rule({
    id: 'po.approval', label: 'Purchase order approval limit', area: 'committed', group: 'committed',
    steward: 'Procurement', search_text: 'purchase order approval procurement',
  });
  const retention = rule({
    id: 'diagnostics.retention_days', label: 'Log retention', area: 'operations', group: 'descriptions',
    steward: 'Operations', search_text: 'diagnostics.retention_days log retention operations descriptions',
  });
  assert.equal(ruleMatchesQuery(invoice, '  AGEING   Supplier  '), true);
  assert.equal(ruleMatchesQuery(invoice, 'aging supplier'), true);
  assert.equal(ruleMatchesQuery(po, 'po approval'), true);
  assert.equal(ruleMatchesQuery(po, 'purchase order approval'), true);
  assert.equal(ruleMatchesQuery(po, 'PO'), true);
  assert.equal(ruleMatchesQuery(invoice, 'po'), false, 'short PO must not match unrelated words');
  assert.equal(ruleMatchesQuery(retention, 'diagnostics.retention_days'), true);
  assert.equal(ruleMatchesQuery(retention, 'Log retention'), true);
  assert.equal(ruleMatchesQuery(retention, 'Operations'), true);
  assert.equal(ruleMatchesQuery(retention, 'no match here'), false);
  assert.equal(ruleMatchesQuery(retention, ''), true);
  // Register prose fields are not part of the searchable fields unless search_text includes them.
  const withProse = rule({ status: 'UNIQUE-STATUS-PROSE', disposition: 'UNIQUE-DISPOSITION-PROSE', consumer_summary: 'UNIQUE-SUMMARY-PROSE' });
  assert.equal(ruleMatchesQuery(withProse, 'unique-status-prose'), false);
  assert.equal(ruleMatchesQuery(withProse, 'unique-disposition-prose'), false);
  assert.equal(ruleMatchesQuery(withProse, 'unique-summary-prose'), false);
});

test('area and topic options narrow with the area and incompatible child selections are detectable', () => {
  const rows = [
    rule({ id: 'a', area: 'shared', group: 'Workspace' }),
    rule({ id: 'b', area: 'operations', group: 'descriptions' }),
    rule({ id: 'c', area: 'committed', group: 'committed', label: 'Committed rule' }),
    rule({ id: 'd', area: 'po-counts', group: 'po-counts', label: 'PO rule' }),
    rule({ id: 'e', area: 'parse-error', group: 'Other', label: 'Unknown area' }),
  ];
  assert.deepEqual(areaOptions(rows), [
    { value: 'workspace', label: 'Workspace' },
    { value: 'procurement', label: 'Procurement' },
    { value: 'operations', label: 'Operations' },
    { value: 'other', label: 'Other' },
  ]);
  const committedTopics = topicOptions(rows, 'procurement');
  assert.deepEqual(committedTopics.map((item) => item.label), ['Committed', 'PO counts']);
  assert.equal(committedTopics.some((item) => item.value === 'report:committed'), true);
  const allTopics = topicOptions(rows);
  assert.equal(allTopics.some((item) => item.value === 'report:committed'), true);
  assert.equal(allTopics.some((item) => item.value === 'other:parse-error'), true);
  assert.equal(topicAreaKey('report:committed'), 'procurement');
  assert.equal(topicAreaKey('topic:operations:descriptions'), 'operations');
  assert.equal(topicAreaKey('other:parse-error'), 'other');
  assert.equal(topicAreaKey('nonsense'), '');
});

test('filters combine with AND and keep contradictory filters empty instead of silently resetting', () => {
  const editable = rule({
    id: 'diagnostics.retention_days', class: 'E', area: 'operations', group: 'descriptions',
    label: 'Log retention', steward: 'Operations', consumer_status: 'verified', editable: true,
    help: 'Run problems older than this many days are removed. 1 to 365.',
    current_value: '45', default_value: '30', is_default: false, effective_timing: 'At the next clean-up sweep.',
    search_text: 'diagnostics.retention_days log retention operations',
  });
  const fixed = rule({
    id: 'invoice.posting', class: 'L', area: 'invoiced', group: 'invoiced',
    label: 'Posting period', steward: 'Finance', consumer_status: 'verified',
  });
  const rows = [editable, fixed];
  assert.deepEqual(emptyFilters(), {
    query: '', area: '', topic: '', type: '', use: '', editableOnly: false, sort: 'area',
  });
  const filters = { ...emptyFilters(), area: 'operations', topic: 'topic:operations:descriptions', type: 'E', use: 'verified', editableOnly: true, query: 'retention' };
  assert.deepEqual(filterAndSortRules(rows, filters).map((item) => item.id), ['diagnostics.retention_days']);
  assert.deepEqual(filterAndSortRules(rows, { ...filters, query: 'posting' }), []);
  // A topic from another area plus an explicit area is contradictory and empty.
  assert.deepEqual(filterAndSortRules(rows, { ...emptyFilters(), area: 'operations', topic: 'report:invoiced' }), []);
  assert.deepEqual(filterAndSortRules(rows, { ...emptyFilters(), editableOnly: true }).map((item) => item.id), ['diagnostics.retention_days']);
  assert.equal(ruleMatchesFilters(fixed, { ...emptyFilters(), type: 'E' }), false);
  assert.equal(ruleMatchesFilters(fixed, { ...emptyFilters(), use: 'not_implemented' }), false);
  assert.equal(countActiveFilters({ ...emptyFilters(), area: 'x', type: 'E', editableOnly: true }), 3);
  assert.equal(countActiveFilters(emptyFilters()), 0);
  assert.equal(hasActiveCriteria(emptyFilters()), false);
  assert.equal(hasActiveCriteria({ ...emptyFilters(), query: '  ' }), false);
  assert.equal(hasActiveCriteria({ ...emptyFilters(), query: 'x' }), true);
  assert.equal(hasActiveCriteria({ ...emptyFilters(), sort: 'name' }), true);
});

test('sorting is stable: area then name, name A-Z and editable first with ID tie-break', () => {
  const rows = [
    rule({ id: 'z', area: 'operations', group: 'descriptions', label: 'Alpha' }),
    rule({ id: 'a', area: 'shared', group: 'Workspace', label: 'Beta' }),
    rule({ id: 'people.show_creator', class: 'E', area: 'shared', group: 'Workspace', label: 'Zulu', consumer_status: 'verified', editable: true }),
    rule({ id: 'b', area: 'shared', group: 'Workspace', label: 'Alpha' }),
    rule({ id: 'c', area: 'invoiced', group: 'invoiced', label: 'Alpha' }),
  ];
  assert.deepEqual(sortRules(rows, 'area').map((item) => item.id), ['b', 'a', 'people.show_creator', 'c', 'z']);
  assert.deepEqual(sortRules(rows, 'name').map((item) => item.id), ['b', 'c', 'z', 'a', 'people.show_creator']);
  assert.deepEqual(sortRules(rows, 'editable').map((item) => item.id), ['people.show_creator', 'b', 'c', 'z', 'a']);
  assert.equal(compareLabels({ label: 'a', id: '2' }, { label: 'A', id: '1' }) > 0, true);
  assert.deepEqual(SORT_OPTIONS.map((option) => option.value), ['area', 'name', 'editable']);
});

test('pagination has six pages for 126 rules, one last row and grouped heading counts', () => {
  const rows = catalogueOfSize(126);
  const first = paginateRules(rows, 1, PAGE_SIZE);
  assert.equal(PAGE_SIZE, 25);
  assert.equal(first.pageCount, 6);
  assert.equal(first.items.length, 25);
  assert.equal(first.startIndex, 0);
  assert.equal(first.endIndex, 25);
  assert.equal(first.hasPrevious, false);
  assert.equal(first.hasNext, true);
  const last = paginateRules(rows, 6, PAGE_SIZE);
  assert.equal(last.items.length, 1);
  assert.equal(last.hasPrevious, true);
  assert.equal(last.hasNext, false);
  assert.equal(last.startIndex, 125);
  assert.equal(last.endIndex, 126);
  const empty = paginateRules([], 1, PAGE_SIZE);
  assert.equal(empty.pageCount, 0);
  assert.equal(empty.items.length, 0);
  const clamped = paginateRules(rows, 99, PAGE_SIZE);
  assert.equal(clamped.page, 6);
  assert.equal(clamped.items.length, 1);

  const groupedRows = [
    rule({ id: 'p1', area: 'committed', group: 'committed', label: 'P1' }),
    rule({ id: 'p2', area: 'po-counts', group: 'po-counts', label: 'P2' }),
    rule({ id: 'f1', area: 'invoiced', group: 'invoiced', label: 'F1' }),
  ];
  const sorted = sortRules(groupedRows, 'area');
  const pageOne = paginateRules(sorted, 1, 2);
  const groups = groupRulePage(pageOne.items, sorted);
  assert.deepEqual(groups.map((group) => [group.areaKey, group.count, group.items.map((item) => item.id)]), [
    ['procurement', 2, ['p1', 'p2']],
  ]);
  assert.deepEqual([...areaCounts(sorted).entries()], [['procurement', 2], ['payables', 1]]);
  // A continued group repeats its heading on the next page with the group total.
  const pageTwo = paginateRules(sorted, 2, 2);
  const continued = groupRulePage(pageTwo.items, sorted);
  assert.deepEqual(continued.map((group) => [group.areaKey, group.count, group.items.map((item) => item.id)]), [
    ['payables', 1, ['f1']],
  ]);
});

test('typed value formatting preserves false, zero, readable lists and units; unsupported values are unavailable', () => {
  assert.deepEqual(formatCatalogueValue('true'), { available: true, text: 'Yes' });
  assert.deepEqual(formatCatalogueValue('false'), { available: true, text: 'No' });
  assert.deepEqual(formatCatalogueValue('0', 'diagnostics.retention_days'), { available: true, text: '0 days' });
  assert.deepEqual(formatCatalogueValue('30', 'diagnostics.retention_days'), { available: true, text: '30 days' });
  assert.deepEqual(formatCatalogueValue('1', 'diagnostics.retention_days'), { available: true, text: '1 day' });
  assert.deepEqual(formatCatalogueValue('2', 'snapshots.rollback_steps'), { available: true, text: '2 versions' });
  assert.deepEqual(formatCatalogueValue('1', 'snapshots.rollback_steps'), { available: true, text: '1 version' });
  assert.deepEqual(formatCatalogueValue('["PO"]'), { available: true, text: 'Purchase orders' });
  assert.deepEqual(formatCatalogueValue('["technical","admin"]'), { available: true, text: 'Technical, Admin' });
  assert.deepEqual(formatCatalogueValue('["PO","SCHEDULING_AGREEMENT"]'), { available: true, text: 'Purchase orders, Scheduling agreements' });
  assert.deepEqual(formatCatalogueValue('[]'), { available: true, text: 'None' });
  for (const bad of ['{bad json', 'null', '{"a":1}', '1.5', '[1]', '"text"', 'undefined', '', null, undefined, 45, true]) {
    assert.deepEqual(formatCatalogueValue(bad, 'diagnostics.retention_days'), {
      available: false, text: 'Value unavailable',
    }, JSON.stringify(bad));
  }
  assert.equal(valueStateLabel(true), 'Using default');
  assert.equal(valueStateLabel(false), 'Custom');
  assert.equal(valueStateLabel('true'), 'Value unavailable');
  assert.equal(UNUSED_WARNING, 'This setting is not currently applied to reports.');
});

test('editable eligibility fails closed for missing or contradictory typed fields', () => {
  assert.deepEqual([...EDITABLE_SETTING_IDS].sort(), [
    'diagnostics.record_detail_roles', 'diagnostics.retention_days',
    'people.show_creator', 'snapshots.rollback_steps',
  ]);
  for (const id of EDITABLE_SETTING_IDS) {
    const good = rule({ id, class: 'E', consumer_status: 'verified', editable: true });
    assert.equal(isEditableRule(good), true, id);
    assert.equal(isEditableRule({ ...good, class: 'L' }), false, `${id}: non-E`);
    assert.equal(isEditableRule({ ...good, class: 'C' }), false, `${id}: candidate`);
    assert.equal(isEditableRule({ ...good, consumer_status: 'no_active_consumer' }), false, `${id}: unused`);
    assert.equal(isEditableRule({ ...good, consumer_status: 'gated' }), false, `${id}: gated`);
    assert.equal(isEditableRule({ ...good, customer_status: 'verified', consumer_status: undefined }), false, `${id}: missing status`);
    assert.equal(isEditableRule({ ...good, editable: false }), false, `${id}: false editable`);
    assert.equal(isEditableRule({ ...good, editable: 'true' }), false, `${id}: string editable`);
    assert.equal(isEditableRule({ ...good, editable: undefined }), false, `${id}: missing editable`);
  }
  assert.equal(isEditableRule(null), false);
  assert.equal(isEditableRule([]), false);
  assert.equal(isEditableRule(rule({ id: 'unknown.setting', class: 'E', consumer_status: 'verified', editable: true })), false);
  // Register prose claiming it is editable must not make a row editable.
  assert.equal(isEditableRule(rule({
    id: 'committed.categories', class: 'E', consumer_status: 'verified', editable: true,
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    status: 'Editable setting with verified consumers.',
  })), false, 'register prose never overrides the four-ID allow-list');
  assert.equal(isEditableRule(rule({
    id: 'committed.categories', class: 'E', consumer_status: 'no_active_consumer', editable: false,
    disposition: 'existing setting - consumer verified; keep editable under C2V contract',
    status: 'keep editable under C2V contract',
  })), false, 'contradictory prose never overrides typed eligibility');
  assert.equal(countEditable([
    rule({ id: 'people.show_creator', class: 'E', consumer_status: 'verified', editable: true }),
    rule({ id: 'diagnostics.retention_days', class: 'E', consumer_status: 'verified', editable: false }),
    rule({ id: 'x', class: 'E', consumer_status: 'verified', editable: true }),
  ]), 1);
});

test('type, use, summary and action helpers use typed fields and ignore register prose', () => {
  assert.deepEqual(TYPE_OPTIONS.map((option) => [option.value, option.label]), [
    ['E', 'Existing setting'], ['C', 'Proposed option'], ['G', 'Requires approval or data'],
    ['L', 'Fixed rule'], ['U', 'Personal preference'],
  ]);
  assert.deepEqual(USE_OPTIONS.map((option) => [option.value, option.label]), [
    ['verified', 'In use'], ['no_active_consumer', 'Not used'],
    ['not_implemented', 'Proposed'], ['gated', 'Waiting on approval or data'],
  ]);
  assert.equal(typeLabelFor(rule({ class: 'E' })), 'Existing setting');
  assert.equal(typeLabelFor(rule({ class: 'X' })), 'Not available');
  assert.equal(useLabelFor(rule({ consumer_status: 'no_active_consumer' })), 'Not used');
  assert.equal(useLabelFor(rule({ consumer_status: 'unknown' })), 'Not available');
  assert.equal(isUnusedSetting(rule({ class: 'E', consumer_status: 'no_active_consumer' })), true);
  assert.equal(isUnusedSetting(rule({ class: 'C', consumer_status: 'no_active_consumer' })), false);

  const editable = rule({
    id: 'diagnostics.retention_days', class: 'E', consumer_status: 'verified', editable: true,
    help: 'Run problems and run logs older than this many days are removed by the retention clean-up. 1 to 365.',
    summary: 'register summary ignored for settings',
    status: 'status prose', consumer_summary: 'consumer prose',
  });
  assert.match(ruleSummary(editable), /retention clean-up/);
  assert.equal(ruleActionKind(editable), 'editable');
  assert.match(ruleActionText(editable), /changed in Admin Settings/);
  const fixed = rule({ class: 'L', consumer_status: 'verified' });
  assert.equal(ruleActionKind(fixed), 'fixed');
  assert.match(ruleActionText(fixed), /fixed rule/);
  assert.equal(ruleSummary(fixed), 'Documented constraint or proposal.');
  const personal = rule({ class: 'U', consumer_status: 'verified' });
  assert.equal(ruleActionKind(personal), 'personal');
  assert.match(ruleActionText(personal), /personal preference/i);
  const proposed = rule({ class: 'C', consumer_status: 'not_implemented' });
  assert.equal(ruleActionKind(proposed), 'proposed');
  assert.match(ruleActionText(proposed), /not available yet/);
  const gated = rule({ class: 'G', consumer_status: 'gated' });
  assert.equal(ruleActionKind(gated), 'gated');
  assert.match(ruleActionText(gated), /approval or supporting data/);
  const unused = rule({ class: 'E', consumer_status: 'no_active_consumer' });
  assert.equal(ruleActionKind(unused), 'unused');
  assert.match(ruleActionText(unused), /not currently applied/);
});
