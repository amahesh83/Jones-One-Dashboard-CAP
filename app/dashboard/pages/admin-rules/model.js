// Pure helpers for the Report rules catalogue screen (#442).
//
// No React, no DOM and no network access, so Node tests can import this file
// directly and the screen build bundles the same code unchanged. Every label,
// eligibility check and value format comes from typed response fields only.
// Register prose (status, disposition, consumer_summary) is never used for a
// label, action, badge or freshness claim.
import { entryFor } from '../../registry.js';

export const PAGE_SIZE = 25;

export const EDITABLE_SETTING_IDS = Object.freeze([
  'people.show_creator',
  'diagnostics.record_detail_roles',
  'diagnostics.retention_days',
  'snapshots.rollback_steps',
]);

// Company First area order for the catalogue groups.
export const RULE_AREAS = Object.freeze([
  Object.freeze({ key: 'workspace', label: 'Workspace' }),
  Object.freeze({ key: 'procurement', label: 'Procurement' }),
  Object.freeze({ key: 'payables', label: 'Finance & Payables' }),
  Object.freeze({ key: 'projects', label: 'Projects & Margins' }),
  Object.freeze({ key: 'suppliers', label: 'Suppliers' }),
  Object.freeze({ key: 'group-finance', label: 'Group finance' }),
  Object.freeze({ key: 'operations', label: 'Operations' }),
]);

export const AREA_LABELS = Object.freeze({
  workspace: 'Workspace',
  procurement: 'Procurement',
  payables: 'Finance & Payables',
  projects: 'Projects & Margins',
  suppliers: 'Suppliers',
  'group-finance': 'Group finance',
  operations: 'Operations',
  other: 'Other',
});

export const AREA_ORDER = Object.freeze([
  'workspace', 'procurement', 'payables', 'projects', 'suppliers', 'group-finance', 'operations', 'other',
]);

export const TYPE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'E', label: 'Existing setting' }),
  Object.freeze({ value: 'C', label: 'Proposed option' }),
  Object.freeze({ value: 'G', label: 'Requires approval or data' }),
  Object.freeze({ value: 'L', label: 'Fixed rule' }),
  Object.freeze({ value: 'U', label: 'Personal preference' }),
]);

export const TYPE_LABELS = Object.freeze({
  E: 'Existing setting',
  C: 'Proposed option',
  G: 'Requires approval or data',
  L: 'Fixed rule',
  U: 'Personal preference',
});

export const USE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'verified', label: 'In use' }),
  Object.freeze({ value: 'no_active_consumer', label: 'Not used' }),
  Object.freeze({ value: 'not_implemented', label: 'Proposed' }),
  Object.freeze({ value: 'gated', label: 'Waiting on approval or data' }),
]);

export const USE_LABELS = Object.freeze({
  verified: 'In use',
  no_active_consumer: 'Not used',
  not_implemented: 'Proposed',
  gated: 'Waiting on approval or data',
});

export const SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'area', label: 'Area then name' }),
  Object.freeze({ value: 'name', label: 'Name A–Z' }),
  Object.freeze({ value: 'editable', label: 'Editable first' }),
]);

export const UNUSED_WARNING = 'This setting is not currently applied to reports.';
export const VALUE_UNAVAILABLE = 'Value unavailable';

const REPORT_AREA_KEYS = new Set(['procurement', 'payables', 'projects', 'suppliers', 'group-finance']);

// Friendly labels for known enumerated values in parsed JSON lists.
const LIST_VALUE_LABELS = Object.freeze({
  PO: 'Purchase orders',
  SCHEDULING_AGREEMENT: 'Scheduling agreements',
  ACTIVE: 'Active',
  BLOCKED: 'Blocked',
  UNRELEASED: 'Not yet released',
  viewer: 'Viewer',
  analyst: 'Analyst',
  technical: 'Technical',
  admin: 'Admin',
});

const INTEGER_UNITS = Object.freeze({
  'diagnostics.retention_days': Object.freeze({ one: 'day', many: 'days' }),
  'snapshots.rollback_steps': Object.freeze({ one: 'version', many: 'versions' }),
  'timing.overdue_tolerance_days': Object.freeze({ one: 'day', many: 'days' }),
});

function humanizeIdentifier(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  return text
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^./, (character) => character.toUpperCase());
}

// Map a rule's area identifier through the report registry to its parent area
// and report display label. Shared -> Workspace, operations -> Operations and
// anything unknown -> Other (with the original identifier kept for detail).
export function mapRuleArea(rawArea) {
  const raw = typeof rawArea === 'string' ? rawArea.trim() : '';
  if (raw === 'shared') {
    return {
      areaKey: 'workspace', areaLabel: 'Workspace', reportId: null, reportLabel: null,
      rawArea: raw, unknown: false,
    };
  }
  if (raw === 'operations') {
    return {
      areaKey: 'operations', areaLabel: 'Operations', reportId: null, reportLabel: null,
      rawArea: raw, unknown: false,
    };
  }
  const report = entryFor(raw);
  if (report && report.kind === 'report' && REPORT_AREA_KEYS.has(report.area)) {
    return {
      areaKey: report.area,
      areaLabel: AREA_LABELS[report.area],
      reportId: report.id,
      reportLabel: report.label,
      rawArea: raw,
      unknown: false,
    };
  }
  return {
    areaKey: 'other', areaLabel: 'Other', reportId: null, reportLabel: null,
    rawArea: raw, unknown: true,
  };
}

export function describeRule(rule) {
  const mapped = mapRuleArea(rule?.area);
  let topicValue;
  let topicLabel;
  if (mapped.reportId) {
    topicValue = `report:${mapped.reportId}`;
    topicLabel = mapped.reportLabel;
  } else if (mapped.areaKey === 'other') {
    topicValue = `other:${mapped.rawArea || 'unknown'}`;
    topicLabel = mapped.rawArea || 'Other';
  } else {
    const group = typeof rule?.group === 'string' ? rule.group.trim() : '';
    if (group && group.toLowerCase() !== mapped.areaLabel.toLowerCase()) {
      topicValue = `topic:${mapped.areaKey}:${group}`;
      topicLabel = humanizeIdentifier(group);
    } else {
      topicValue = `topic:${mapped.areaKey}`;
      topicLabel = mapped.areaLabel;
    }
  }
  return {
    ...mapped,
    topicValue,
    topicLabel,
    // The short line under a rule name: the report label, or the friendly area for shared/operations.
    contextLabel: mapped.reportId ? mapped.reportLabel : mapped.areaLabel,
  };
}

export function typeLabelFor(rule) {
  const key = typeof rule?.class === 'string' ? rule.class : '';
  return TYPE_LABELS[key] ?? 'Not available';
}

export function useLabelFor(rule) {
  const key = typeof rule?.consumer_status === 'string' ? rule.consumer_status : '';
  return USE_LABELS[key] ?? 'Not available';
}

// Fail closed: only one of the four named editable settings, class E, a
// verified consumer and the boolean editable === true can be edited. Missing
// or contradictory fields never enable an edit label or handoff.
export function isEditableRule(rule) {
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return false;
  if (typeof rule.id !== 'string' || !EDITABLE_SETTING_IDS.includes(rule.id)) return false;
  if (rule.class !== 'E') return false;
  if (rule.consumer_status !== 'verified') return false;
  if (rule.editable !== true) return false;
  return true;
}

export function countEditable(rules) {
  return (Array.isArray(rules) ? rules : []).reduce((total, rule) => total + (isEditableRule(rule) ? 1 : 0), 0);
}

export function isUnusedSetting(rule) {
  return Boolean(rule) && typeof rule === 'object'
    && rule.class === 'E' && rule.consumer_status === 'no_active_consumer';
}

// Search is case-insensitive, trims and collapses whitespace, and accepts
// PO / purchase order and ageing / aging. Every query term must match a term
// in the allowed searchable fields. Alias expansion happens on the indexed
// fields only, so short words such as PO never match unrelated substrings.
export function normalizeRuleText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(value) {
  const normalized = normalizeRuleText(value);
  return normalized ? normalized.split(' ') : [];
}

function expandCandidateTokens(tokens) {
  const expanded = new Set(tokens);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === 'po') {
      expanded.add('po');
      expanded.add('purchase');
      expanded.add('order');
    }
    if (token === 'ageing' || token === 'aging') {
      expanded.add('ageing');
      expanded.add('aging');
    }
    if (token === 'purchase' && (tokens[index + 1] === 'order' || tokens[index + 1] === 'orders')) {
      expanded.add('po');
    }
  }
  return expanded;
}

function searchableTextParts(rule) {
  const description = describeRule(rule);
  return [
    rule?.search_text,
    rule?.id,
    rule?.label,
    description.areaLabel,
    description.reportLabel,
    description.topicLabel,
    rule?.group,
    rule?.steward,
  ].filter((part) => part !== null && part !== undefined && part !== '');
}

export function searchTokensForRule(rule) {
  const tokens = [];
  for (const part of searchableTextParts(rule)) tokens.push(...tokenize(part));
  return expandCandidateTokens(tokens);
}

function tokenMatches(term, candidateTokens) {
  if (candidateTokens.has(term)) return true;
  if (term.length >= 3) {
    for (const token of candidateTokens) {
      if (token.startsWith(term)) return true;
    }
  }
  return false;
}

export function ruleMatchesQuery(rule, query) {
  const terms = tokenize(query);
  if (terms.length === 0) return true;
  if (!rule || typeof rule !== 'object') return false;
  const candidates = searchTokensForRule(rule);
  return terms.every((term) => tokenMatches(term, candidates));
}

export function emptyFilters() {
  return { query: '', area: '', topic: '', type: '', use: '', editableOnly: false, sort: 'area' };
}

export function topicAreaKey(topicValue) {
  if (typeof topicValue !== 'string' || topicValue === '') return '';
  if (topicValue.startsWith('report:')) {
    const report = entryFor(topicValue.slice('report:'.length));
    return report?.kind === 'report' && REPORT_AREA_KEYS.has(report.area) ? report.area : '';
  }
  if (topicValue.startsWith('topic:')) {
    const rest = topicValue.slice('topic:'.length);
    return rest.split(':')[0];
  }
  if (topicValue.startsWith('other:')) return 'other';
  return '';
}

export function ruleMatchesFilters(rule, filters = {}) {
  const description = describeRule(rule);
  if (filters.area && description.areaKey !== filters.area) return false;
  if (filters.topic) {
    if (description.topicValue !== filters.topic) return false;
    const topicArea = topicAreaKey(filters.topic);
    if (filters.area && topicArea && topicArea !== filters.area) return false;
  }
  if (filters.type && rule?.class !== filters.type) return false;
  if (filters.use && rule?.consumer_status !== filters.use) return false;
  if (filters.editableOnly && !isEditableRule(rule)) return false;
  if (!ruleMatchesQuery(rule, filters.query)) return false;
  return true;
}

export function areaOptions(rules) {
  const present = new Set();
  for (const rule of Array.isArray(rules) ? rules : []) present.add(describeRule(rule).areaKey);
  const options = RULE_AREAS
    .filter((area) => present.has(area.key))
    .map((area) => ({ value: area.key, label: area.label }));
  if (present.has('other')) options.push({ value: 'other', label: 'Other' });
  return options;
}

export function topicOptions(rules, areaKey = '') {
  const seen = new Map();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const description = describeRule(rule);
    if (areaKey && description.areaKey !== areaKey) continue;
    if (!seen.has(description.topicValue)) {
      seen.set(description.topicValue, { value: description.topicValue, label: description.topicLabel });
    }
  }
  return [...seen.values()].sort((left, right) => (
    left.label.localeCompare(right.label, 'en', { sensitivity: 'base' })
    || left.value.localeCompare(right.value)
  ));
}

export function compareLabels(left, right) {
  const leftLabel = typeof left?.label === 'string' ? left.label : '';
  const rightLabel = typeof right?.label === 'string' ? right.label : '';
  return leftLabel.localeCompare(rightLabel, 'en', { sensitivity: 'base' })
    || String(left?.id ?? '').localeCompare(String(right?.id ?? ''));
}

export function sortRules(rules, sort = 'area') {
  const list = Array.isArray(rules) ? [...rules] : [];
  if (sort === 'area') {
    return list.sort((left, right) => {
      const leftIndex = AREA_ORDER.indexOf(describeRule(left).areaKey);
      const rightIndex = AREA_ORDER.indexOf(describeRule(right).areaKey);
      const leftRank = leftIndex < 0 ? AREA_ORDER.length : leftIndex;
      const rightRank = rightIndex < 0 ? AREA_ORDER.length : rightIndex;
      return leftRank - rightRank || compareLabels(left, right);
    });
  }
  if (sort === 'editable') {
    return list.sort((left, right) => (
      Number(isEditableRule(right)) - Number(isEditableRule(left)) || compareLabels(left, right)
    ));
  }
  return list.sort(compareLabels);
}

export function filterAndSortRules(rules, filters = {}) {
  const list = Array.isArray(rules) ? rules : [];
  return sortRules(list.filter((rule) => ruleMatchesFilters(rule, filters)), filters.sort);
}

export function areaCounts(rules) {
  const counts = new Map();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const key = describeRule(rule).areaKey;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function paginateRules(rules, page = 1, pageSize = PAGE_SIZE) {
  const list = Array.isArray(rules) ? rules : [];
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : PAGE_SIZE;
  const total = list.length;
  const pageCount = Math.ceil(total / size);
  const requested = Number.isInteger(page) ? page : 1;
  const safePage = pageCount === 0 ? 1 : Math.min(Math.max(requested, 1), pageCount);
  const startIndex = total === 0 ? 0 : (safePage - 1) * size;
  const endIndex = total === 0 ? 0 : Math.min(startIndex + size, total);
  const items = list.slice(startIndex, endIndex);
  return {
    page: safePage,
    pageCount,
    total,
    startIndex,
    endIndex,
    items,
    hasPrevious: safePage > 1,
    hasNext: safePage < pageCount,
  };
}

// Page slice grouped by area, preserving the sorted item order. Headings are
// repeated when a page starts partway through a group; counts cover all
// filtered rules in that area, not only the current page.
export function groupRulePage(items, allFiltered = []) {
  const counts = areaCounts(allFiltered);
  const groups = [];
  for (const rule of Array.isArray(items) ? items : []) {
    const description = describeRule(rule);
    let group = groups[groups.length - 1];
    if (!group || group.areaKey !== description.areaKey) {
      group = {
        areaKey: description.areaKey,
        label: description.areaLabel,
        count: counts.get(description.areaKey) ?? 0,
        items: [],
      };
      groups.push(group);
    }
    group.items.push(rule);
  }
  return groups;
}

export function countActiveFilters(filters = {}) {
  let count = 0;
  if (filters.area) count += 1;
  if (filters.topic) count += 1;
  if (filters.type) count += 1;
  if (filters.use) count += 1;
  if (filters.editableOnly) count += 1;
  return count;
}

export function hasActiveCriteria(filters = {}) {
  return countActiveFilters(filters) > 0 || normalizeRuleText(filters.query) !== '' || (filters.sort && filters.sort !== 'area');
}

// Format one stored JSON value. The value is parsed once and checked by type:
// booleans become Yes/No, arrays become readable lists, whole numbers use the
// documented unit for the known setting IDs, and anything else is unsupported.
export function formatCatalogueValue(rawText, ruleId = '') {
  if (typeof rawText !== 'string') return { available: false, text: VALUE_UNAVAILABLE };
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { available: false, text: VALUE_UNAVAILABLE };
  }
  if (parsed === true) return { available: true, text: 'Yes' };
  if (parsed === false) return { available: true, text: 'No' };
  if (typeof parsed === 'number') {
    if (!Number.isSafeInteger(parsed)) return { available: false, text: VALUE_UNAVAILABLE };
    const unit = INTEGER_UNITS[ruleId];
    if (!unit) return { available: true, text: String(parsed) };
    const absolute = Math.abs(parsed);
    return { available: true, text: `${parsed} ${absolute === 1 ? unit.one : unit.many}` };
  }
  if (Array.isArray(parsed)) {
    if (!parsed.every((item) => typeof item === 'string')) {
      return { available: false, text: VALUE_UNAVAILABLE };
    }
    if (parsed.length === 0) return { available: true, text: 'None' };
    return {
      available: true,
      text: parsed.map((item) => LIST_VALUE_LABELS[item] ?? item).join(', '),
    };
  }
  return { available: false, text: VALUE_UNAVAILABLE };
}

export function valueStateLabel(isDefault) {
  if (isDefault === true) return 'Using default';
  if (isDefault === false) return 'Custom';
  return 'Value unavailable';
}

export function ruleSummary(rule) {
  if (!rule || typeof rule !== 'object') return 'No description is available.';
  if (rule.class === 'E') {
    const help = typeof rule.help === 'string' ? rule.help.trim() : '';
    return help || 'No explanation is available for this setting.';
  }
  const summary = typeof rule.summary === 'string' ? rule.summary.trim() : '';
  return summary || 'No description is available.';
}

export function ruleActionKind(rule) {
  if (!rule || typeof rule !== 'object') return 'unknown';
  if (rule.class === 'L') return 'fixed';
  if (rule.class === 'U') return 'personal';
  if (rule.class === 'C') return 'proposed';
  if (rule.class === 'G') return 'gated';
  if (rule.class === 'E') {
    if (rule.consumer_status === 'no_active_consumer') return 'unused';
    if (isEditableRule(rule)) return 'editable';
    return 'readonly';
  }
  return 'unknown';
}

export function ruleActionText(rule) {
  switch (ruleActionKind(rule)) {
    case 'fixed':
      return 'This is a fixed rule applied by the reports. It cannot be changed here.';
    case 'personal':
      return 'This is a personal preference. Change it in your own personal Preferences.';
    case 'proposed':
      return 'This option is proposed and is not available yet. There is no setup control for it here.';
    case 'gated':
      return 'This rule is waiting on approval or supporting data. It cannot be changed here.';
    case 'unused':
      return 'This setting is not currently applied to reports. Its stored value is kept and cannot be changed here.';
    case 'editable':
      return 'This setting can be changed in Admin Settings.';
    default:
      return 'This rule cannot be changed here.';
  }
}
