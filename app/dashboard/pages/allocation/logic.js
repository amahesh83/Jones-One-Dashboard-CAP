// Pure logic for the Allocation report page: allow-listed server filters, exact-decimal
// checks, table columns, typed display formatting through the shared exact formatter
// (number-format.js; exact strings only, never Number/parseFloat for money), and
// data-quality notes. No React, DOM or service calls, so Node tests can import it
// directly. The bootstrap reader takes the JSON reader as a parameter.
import {
  NUMBER_FORMAT_DEFAULTS, formatAmount, formatCount, formatIdentifier,
} from '../../number-format.js';
import { EXPORT_ROW_LIMITS, rowLimitText } from '../../export-limits.js';

export const ALLOCATION_SERVICE = 'odata/v4/allocation/';
export const BOOTSTRAP_PAGE_SIZE = 200;

export const ACCOUNT_ASSIGNMENT_FIELDS = [
  'anln1', 'anln2', 'aufnr', 'nplnr', 'prctr', 'kokrs', 'kblnr', 'kblpos', 'projn', 'kstrg',
  'fipos', 'fistl', 'geber', 'grant_nbr', 'fkber', 'lstar', 'vbeln', 'vbelp', 'prznr',
];

export const ASSIGNMENT_OBJECT_FIELDS = ['cost_center', 'wbs_element', 'anln1', 'aufnr', 'nplnr'];

export const LINE_FIELDS = [
  'company_code', 'document_key', 'line_key', 'basis', 'account_line', 'category', 'currency',
  'cost_center', 'wbs_element', 'gl_account', ...ACCOUNT_ASSIGNMENT_FIELDS, 'amount',
];

export const GROUP_FIELDS = [
  'version', 'company_code', 'basis', 'currency', 'category', 'source_line_count',
  'allocated_share_count', 'unassigned_line_count', 'source_total', 'allocated_total',
];

export const COVERAGE_FIELDS = ['version', 'company_code', 'source_line_count', 'account_row_count'];

const blank = (row, field) => row?.[field] === null || row?.[field] === undefined || row?.[field] === '';
const text = (row, field) => (blank(row, field) ? '—' : String(row[field]));

// True only for a plain exact decimal string whose value is zero (including -0.00 and 0.000).
export function isExactZeroAmount(value) {
  if (typeof value !== 'string') return false;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return false;
  return !/[1-9]/.test(`${match[2]}${match[3] ?? ''}`);
}

// A canonical key for exact decimal strings; null when the text is not a plain decimal.
export function exactDecimalKey(value) {
  if (typeof value !== 'string') return null;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return null;
  const whole = match[2].replace(/^0+/, '') || '0';
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  const negative = match[1] === '-' && (whole !== '0' || fraction !== '');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

export function hasAssignmentObject(row) {
  return ASSIGNMENT_OBJECT_FIELDS.some((field) => typeof row?.[field] === 'string' && row[field].trim() !== '');
}

// An account line share with no account-assignment object among cost centre, WBS, asset, order or
// network, with or without a G/L account: the unassigned_account_line exception, conserved with
// blank assignment keys.
export function isUnassignedAccountLine(row) {
  return Boolean(row && !blank(row, 'account_line') && !hasAssignmentObject(row));
}

export function isWhollyUnassignedLine(row) {
  return Boolean(row && blank(row, 'account_line'));
}

const scopeParts = (row) => [row.company_code, row.basis, row.currency, row.category]
  .filter((value) => typeof value === 'string' && value !== '');

export function scopeLabel(parts) {
  return parts.join(' · ') || 'Unknown group';
}

// Data-quality notes derived only from the published rows already loaded. Counts are kept per
// company/basis/currency/category and are never combined across currencies. No amount is
// inferred, moved or guessed here.
export function dataQualityNotes({ groups = [], lines = [], linesIncomplete = false } = {}) {
  const notes = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const unassigned = Number(group.unassigned_line_count ?? 0);
    if (Number.isFinite(unassigned) && unassigned > 0) {
      notes.push({
        code: 'unassigned_line',
        severity: 'note',
        scope: scopeLabel(scopeParts(group)),
        count: unassigned,
        title: 'Line with no account lines',
        detail: `${unassigned} source line${unassigned === 1 ? '' : 's'} in this published group ${unassigned === 1 ? 'has' : 'have'} no planned account lines and ${unassigned === 1 ? 'is' : 'are'} conserved as wholly unassigned. Counts only; no amount is inferred here.`,
      });
    }
    if (group.source_total !== undefined && group.allocated_total !== undefined) {
      const source = exactDecimalKey(group.source_total);
      const allocated = exactDecimalKey(group.allocated_total);
      if (source === null || allocated === null || source !== allocated) {
        notes.push({
          code: 'group_reconciliation',
          severity: 'warn',
          scope: scopeLabel(scopeParts(group)),
          count: 1,
          title: 'Published totals do not reconcile',
          detail: 'The published source_total and allocated_total for this group differ or are not exact decimal strings. Neither amount is guessed or replaced here.',
        });
      }
    }
  }
  const loaded = new Map();
  for (const line of Array.isArray(lines) ? lines : []) {
    const key = scopeParts(line).join('\u0000');
    const found = loaded.get(key) ?? { scope: scopeLabel(scopeParts(line)), lines: 0, unassigned: 0, zero: 0 };
    found.lines += 1;
    if (isUnassignedAccountLine(line)) found.unassigned += 1;
    if (isExactZeroAmount(line.amount)) found.zero += 1;
    loaded.set(key, found);
  }
  const loadedSuffix = linesIncomplete
    ? ' Loaded share rows only: more rows exist beyond this loaded page.'
    : ' Loaded share rows only.';
  for (const found of loaded.values()) {
    if (found.unassigned > 0) {
      notes.push({
        code: 'unassigned_account_line',
        severity: 'note',
        scope: found.scope,
        count: found.unassigned,
        title: 'Unassigned account line',
        detail: `${found.unassigned} loaded share row${found.unassigned === 1 ? '' : 's'} ${found.unassigned === 1 ? 'has' : 'have'} no cost centre, WBS element, asset, order or network. The amount stays conserved in its published row; no amount is guessed or moved.${loadedSuffix}`,
      });
    }
    if (found.zero > 0) {
      notes.push({
        code: 'zero_amount_share',
        severity: 'note',
        scope: found.scope,
        count: found.zero,
        title: 'Zero-amount share',
        detail: `${found.zero} loaded share row${found.zero === 1 ? '' : 's'} ${found.zero === 1 ? 'has' : 'have'} an exact zero amount. This can come from a zero share or from rounding; the published view carries no reason code, so no cause or amount is guessed.${loadedSuffix}`,
      });
    }
  }
  return notes.sort((left, right) => `${left.code}|${left.scope}`.localeCompare(`${right.code}|${right.scope}`));
}

const COMPANY = /^[A-Z0-9]{1,4}$/;
const CURRENCY = /^[A-Z]{3}$/;
const CATEGORY = /^[A-Za-z0-9_+.-]{1,24}$/;
const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;

export function sanitizeAllocationFilters(filters) {
  const clean = {};
  if (typeof filters?.company_code === 'string' && COMPANY.test(filters.company_code)) clean.company_code = filters.company_code;
  if (filters?.basis === 'DOCUMENT' || filters?.basis === 'LOCAL') clean.basis = filters.basis;
  if (typeof filters?.currency === 'string' && CURRENCY.test(filters.currency)) clean.currency = filters.currency;
  if (typeof filters?.category === 'string' && CATEGORY.test(filters.category)) clean.category = filters.category;
  return clean;
}

export function allocationFilterPredicates(filters) {
  const clean = sanitizeAllocationFilters(filters);
  const parts = [];
  if (clean.company_code) parts.push(`company_code eq ${literal(clean.company_code)}`);
  if (clean.basis) parts.push(`basis eq ${literal(clean.basis)}`);
  if (clean.currency) parts.push(`currency eq ${literal(clean.currency)}`);
  if (clean.category) parts.push(`category eq ${literal(clean.category)}`);
  return parts;
}

export function allocationFilterFields(options = {}) {
  const { companies = [], currencies = [], categories = [] } = options;
  const bases = Array.isArray(options.bases)
    ? options.bases.filter((value) => value === 'DOCUMENT' || value === 'LOCAL')
    : ['DOCUMENT', 'LOCAL'];
  const basisLabel = (value) => (value === 'DOCUMENT' ? 'Document' : 'Local');
  return [
    {
      key: 'company_code',
      label: 'Company',
      options: [...new Set(companies.filter((value) => typeof value === 'string' && value))].sort()
        .map((value) => ({ value, label: value })),
      test: (value) => COMPANY.test(value),
      predicate: (value) => `company_code eq ${literal(value)}`,
    },
    {
      key: 'basis',
      label: 'Basis',
      options: [...new Set(bases)].map((value) => ({ value, label: basisLabel(value) })),
      test: (value) => value === 'DOCUMENT' || value === 'LOCAL',
      predicate: (value) => `basis eq ${literal(value)}`,
    },
    {
      key: 'currency',
      label: 'Currency',
      options: [...new Set(currencies.filter((value) => typeof value === 'string' && value))].sort()
        .map((value) => ({ value, label: value })),
      test: (value) => CURRENCY.test(value),
      predicate: (value) => `currency eq ${literal(value)}`,
    },
    {
      key: 'category',
      label: 'Category',
      options: [...new Set(categories.filter((value) => typeof value === 'string' && value))].sort()
        .map((value) => ({ value, label: value })),
      test: (value) => CATEGORY.test(value),
      predicate: (value) => `category eq ${literal(value)}`,
    },
  ];
}

// Every row of one view must carry the same publication version; empty responses carry null.
export function rowsVersion(rows, label = 'rows') {
  if (!Array.isArray(rows)) throw new Error(`The service returned an invalid ${label} response.`);
  if (rows.length === 0) return null;
  const version = rows[0]?.version ?? null;
  if (version === null || rows.some((row) => row?.version !== version)) {
    throw Object.assign(new Error(`The service returned ${label} from different or unknown versions.`), {
      code: 'VersionChanged',
    });
  }
  return version;
}

const queryText = (value) => `'${encodeURIComponent(String(value).replaceAll("'", "''"))}'`;

export function summaryUrl(companies) {
  return `${ALLOCATION_SERVICE}summary(companies=${queryText(companies)})`;
}

export function filterOptionsUrl(companies) {
  return `${ALLOCATION_SERVICE}filterOptions(companies=${queryText(companies)})`;
}

export function entityUrl(entity, companies, version, fields, order) {
  const pin = version === null || version === undefined ? '' : `&expected_version=${encodeURIComponent(version)}`;
  return `${ALLOCATION_SERVICE}${entity}?companies=${encodeURIComponent(companies)}${pin}`
    + `&$select=${fields.join(',')}&$orderby=${order.join(',')}&$top=${BOOTSTRAP_PAGE_SIZE}&$skip=0`;
}

// The page's bootstrap read: summary totals and full distinct filter options first, then one
// version-pinned first page of Coverage, Groups and Lines. Every response must describe the
// same publication version; a mixed version is refused with VersionChanged.
export async function readAllocation(view, signal, readJson) {
  const companies = view?.companies;
  const [summary, filterOptions] = await Promise.all([
    readJson(summaryUrl(companies), { signal }),
    readJson(filterOptionsUrl(companies), { signal }),
  ]);
  const version = summary?.version ?? null;
  if ((filterOptions?.version ?? null) !== version) {
    throw Object.assign(new Error('The Allocation filter options are from a different publication version than the summary.'), {
      code: 'VersionChanged',
    });
  }
  const read = async (entity, fields, order) => {
    const body = await readJson(entityUrl(entity, companies, version, fields, order), { signal });
    const rows = Array.isArray(body?.value) ? body.value : null;
    if (rows === null) throw new Error(`The service returned an invalid ${entity} response.`);
    const rowVersion = rowsVersion(rows, entity);
    if (rowVersion !== null && version !== null && rowVersion !== version) {
      throw Object.assign(new Error(`The ${entity} rows are from a different publication version than the summary.`), {
        code: 'VersionChanged',
      });
    }
    return rows;
  };
  const [coverage, groups, lines] = await Promise.all([
    read('Coverage', COVERAGE_FIELDS, ['company_code']),
    read('Groups', GROUP_FIELDS, ['company_code', 'basis', 'currency', 'category']),
    read('Lines', LINE_FIELDS, ['company_code', 'document_key', 'line_key', 'basis', 'account_line']),
  ]);
  return {
    summary: summary ?? null, filterOptions: filterOptions ?? null, version, coverage, groups, lines,
    coverageMore: coverage.length === BOOTSTRAP_PAGE_SIZE,
    groupsMore: groups.length === BOOTSTRAP_PAGE_SIZE,
    linesMore: lines.length === BOOTSTRAP_PAGE_SIZE,
  };
}

export function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

export function resolveNumberPreferences(preferences) {
  const source = preferences && typeof preferences === 'object' && !Array.isArray(preferences) ? preferences : {};
  const pick = (key, fallback) => (source[key] === undefined || source[key] === null ? fallback : source[key]);
  return {
    grouping: pick('grouping', NUMBER_FORMAT_DEFAULTS.grouping),
    decimalPlaces: pick('decimalPlaces', pick('precision', NUMBER_FORMAT_DEFAULTS.decimalPlaces)),
    display: pick('display', NUMBER_FORMAT_DEFAULTS.display),
    currencyDisplay: pick('currencyDisplay', NUMBER_FORMAT_DEFAULTS.currencyDisplay),
    negativeStyle: pick('negativeStyle', NUMBER_FORMAT_DEFAULTS.negativeStyle),
    percentDigits: pick('percentDigits', NUMBER_FORMAT_DEFAULTS.percentDigits),
  };
}

// Exact amount strings only; the ISO currency comes from the row, never inferred.
export function formatAllocationAmount(value, { iso, company, basis, preferences } = {}) {
  return formatAmount(value, { ...resolveNumberPreferences(preferences), iso, company, basis });
}

// Counts are whole integers; a service number that is a safe integer is converted to
// text without arithmetic. Fractions and non-finite values are refused, never rounded.
export function formatAllocationCount(value, preferences) {
  const prefs = resolveNumberPreferences(preferences);
  const source = typeof value === 'number'
    ? (Number.isInteger(value) && Number.isFinite(value) ? String(value) : value)
    : value;
  return formatCount(source, prefs);
}

// Company, document, line, account-line and assignment keys are verbatim text:
// never grouped, padded, truncated or parsed as numbers.
export function formatAllocationIdentifier(value, preferences) {
  return formatIdentifier(value, resolveNumberPreferences(preferences));
}

function failedAllocationCell(kind, result, sourceValue) {
  return {
    ok: false,
    status: result.status,
    kind,
    numeric: kind === 'amount' || kind === 'count',
    text: '—',
    exactText: null,
    accessibleText: null,
    hiddenExact: null,
    sourceValue,
    reason: result.reason || null,
    title: result.reason || undefined,
    isZero: false,
    negative: false,
    roundedToZero: false,
    residualNonZero: false,
    compactApplied: false,
  };
}

// Presentation for one table cell, keyed by the column's typed kind:
//   amount (exact decimal string + row ISO), count (whole integer), companyKey/identifier
//   (verbatim text). Display preferences change only the visible text; exactText and
//   sourceValue keep the full published precision for hover, accessible text and tests.
export function presentAllocationCell(column, row, preferences = NUMBER_FORMAT_DEFAULTS) {
  const key = column?.key;
  const raw = key ? row?.[key] : undefined;
  const kind = column?.kind || 'identifier';
  if (kind === 'amount') {
    const result = formatAllocationAmount(raw, {
      iso: row?.currency, company: row?.company_code, basis: row?.basis, preferences,
    });
    if (!result.ok) return failedAllocationCell(kind, result, typeof raw === 'string' ? raw : null);
    const hiddenExact = result.exactText && result.exactText !== result.text
      ? `(exact ${result.exactText})` : null;
    return {
      ok: true,
      status: result.status,
      kind,
      numeric: true,
      text: result.text,
      exactText: result.exactText,
      accessibleText: result.accessibleText,
      hiddenExact,
      sourceValue: result.sourceValue,
      reason: null,
      iso: result.iso,
      title: `Exact source value: ${result.iso ? `${result.iso} ` : ''}${result.sourceValue}`,
      isZero: result.isZero,
      negative: result.negative,
      roundedToZero: result.roundedToZero,
      residualNonZero: result.residualNonZero,
      compactApplied: result.compactApplied,
    };
  }
  if (kind === 'count') {
    const sourceValue = typeof raw === 'number'
      ? (Number.isInteger(raw) && Number.isFinite(raw) ? String(raw) : null)
      : (typeof raw === 'string' ? raw : null);
    const result = formatAllocationCount(raw, preferences);
    if (!result.ok) return failedAllocationCell(kind, result, sourceValue);
    const hiddenExact = result.exactText && result.exactText !== result.text
      ? `(exact ${result.exactText})` : null;
    return {
      ok: true,
      status: result.status,
      kind,
      numeric: true,
      text: result.text,
      exactText: result.exactText,
      accessibleText: result.accessibleText,
      hiddenExact,
      sourceValue: result.sourceValue,
      reason: null,
      iso: null,
      title: `Source count: ${result.sourceValue}`,
      isZero: result.isZero,
      negative: result.negative,
      roundedToZero: false,
      residualNonZero: false,
      compactApplied: false,
    };
  }
  const result = formatAllocationIdentifier(raw, preferences);
  if (!result.ok) return failedAllocationCell(kind, result, typeof raw === 'string' ? raw : null);
  return {
    ok: true,
    status: 'ok',
    kind,
    numeric: false,
    text: result.text,
    exactText: result.text,
    accessibleText: result.text,
    hiddenExact: null,
    sourceValue: result.sourceValue,
    reason: null,
    iso: null,
    title: undefined,
    isZero: false,
    negative: false,
    roundedToZero: false,
    residualNonZero: false,
    compactApplied: false,
  };
}

// Exact conservation check on already-published rows: compares source_total and
// allocated_total as canonical decimal strings. Counts only; no amount is summed or moved.
export function conservationSummary(rows = []) {
  const list = Array.isArray(rows) ? rows : [];
  let conserved = 0;
  let differing = 0;
  let invalid = 0;
  for (const row of list) {
    const source = exactDecimalKey(row?.source_total);
    const allocated = exactDecimalKey(row?.allocated_total);
    if (source === null || allocated === null) invalid += 1;
    else if (source === allocated) conserved += 1;
    else differing += 1;
  }
  return {
    checked: list.length,
    conserved,
    differing,
    invalid,
    ok: list.length === 0 ? true : differing === 0 && invalid === 0,
  };
}

export function allocationConservationNote(rows = [], subject = 'loaded groups') {
  const result = conservationSummary(rows);
  if (result.checked === 0) {
    return `Conservation check on ${subject}: no rows were loaded, so source_total and allocated_total cannot be compared here. This is not a zero total.`;
  }
  if (result.ok) {
    const phrase = result.checked === 1
      ? 'the single row has'
      : `all ${result.checked} rows have`;
    return `Conservation check on ${subject}: ${phrase} source_total equal to allocated_total as exact decimals.`;
  }
  const parts = [];
  if (result.differing > 0) parts.push(`${result.differing} differ`);
  if (result.invalid > 0) {
    parts.push(`${result.invalid} ${result.invalid === 1 ? 'is' : 'are'} not exact decimal strings`);
  }
  return `Conservation check on ${subject}: ${result.conserved} of ${result.checked} conserve source_total equal to allocated_total; ${parts.join(' and ')}. Neither amount is guessed or replaced here.`;
}

// Per-company reporting coverage for the shared Report coverage dialog. Only the
// published coverage rows and the summary's not_published companies are listed;
// missing publication is never shown as zero or empty.
export function allocationCoverageInfo(summary, coverage, preferences = NUMBER_FORMAT_DEFAULTS) {
  const published = new Map();
  for (const row of Array.isArray(coverage) ? coverage : []) {
    const code = row?.company_code;
    if (typeof code === 'string' && code && !published.has(code)) published.set(code, row);
  }
  const missing = [...new Set(
    (Array.isArray(summary?.not_published) ? summary.not_published : [])
      .filter((code) => typeof code === 'string' && code),
  )];
  const codes = [...new Set([...published.keys(), ...missing])].sort();
  if (codes.length === 0) return null;
  const items = codes.map((code) => {
    if (!published.has(code)) {
      return {
        code,
        state: 'unpublished',
        detail: 'No active publication for this company in the applied scope. Missing publication is not an empty result and not zero.',
      };
    }
    const row = published.get(code);
    const lines = formatAllocationCount(row.source_line_count, preferences);
    const accounts = formatAllocationCount(row.account_row_count, preferences);
    return {
      code,
      state: 'ready',
      detail: `Published · Source lines ${lines.ok ? lines.text : '—'} · Account rows ${accounts.ok ? accounts.text : '—'}`,
    };
  });
  return {
    reporting: published.size,
    total: codes.length,
    note: 'Coverage counts companies with published Allocation rows in the applied company scope. Companies named as not published come from the publication summary; they are not empty and not zero.',
    items,
  };
}

export const EXPORT_ENTITIES = Object.freeze([
  Object.freeze({ entity: 'Coverage', label: 'Coverage', description: 'Coverage counts per company' }),
  Object.freeze({ entity: 'Groups', label: 'Groups', description: 'Groups per company, basis, currency and category' }),
  Object.freeze({ entity: 'Lines', label: 'Share lines', description: 'Share lines with carried account-assignment keys' }),
]);

// The same in group currency EUR; the coverage file holds counts only and serves both.
export const EUR_EXPORT_ENTITIES = Object.freeze([
  EXPORT_ENTITIES[0],
  Object.freeze({ entity: 'GroupsEur', label: 'Groups in EUR', description: 'Groups per company and category in EUR' }),
  Object.freeze({ entity: 'LinesEur', label: 'Share lines in EUR', description: 'Share lines in EUR with the rate used' }),
]);

export function exportFileName(entity, version, format) {
  return `jod_allocation-${String(entity).replace(/Eur$/, '-eur').toLowerCase()}_v${version}.${format}`;
}

// What the export dialog names before any download starts: real entity, format,
// applied company scope, displayed live version, exactness and the service row cap.
export function exportDisclosure({ entity, format, companies, version }) {
  const spec = [...EXPORT_ENTITIES, ...EUR_EXPORT_ENTITIES].find((item) => item.entity === entity);
  const formatLabel = format === 'xlsx' ? 'Excel' : String(format ?? '').toUpperCase();
  return {
    entity: String(entity ?? ''),
    entityLabel: spec?.label ?? String(entity ?? ''),
    description: spec?.description ?? '',
    format: String(format ?? ''),
    formatLabel,
    scope: companyScopeText(companies),
    version: version === undefined || version === null ? '' : String(version),
    cap: EXPORT_ROW_LIMITS[format] ?? EXPORT_ROW_LIMITS.csv,
    capText: rowLimitText(format),
    fileName: exportFileName(entity, version, format),
    precision: 'Exact published decimal strings and integer counts; display number preferences, filters, sort and loaded-row search do not change export values.',
    endpoint: `AllocationService.export${spec?.entity ?? String(entity ?? '')}`,
  };
}

export const COVERAGE_COLUMNS = [
  { key: 'company_code', label: 'Company', kind: 'companyKey' },
  { key: 'source_line_count', label: 'Source lines', amount: true, kind: 'count' },
  { key: 'account_row_count', label: 'Account rows', amount: true, kind: 'count' },
];

export const GROUP_COLUMNS = [
  { key: 'company_code', label: 'Company', kind: 'companyKey' },
  { key: 'basis', label: 'Basis', kind: 'identifier' },
  { key: 'currency', label: 'Currency', kind: 'identifier' },
  { key: 'category', label: 'Category', kind: 'identifier' },
  { key: 'source_line_count', label: 'Source lines', amount: true, kind: 'count' },
  { key: 'allocated_share_count', label: 'Allocated shares', amount: true, kind: 'count' },
  { key: 'unassigned_line_count', label: 'Unassigned lines', amount: true, kind: 'count' },
  { key: 'source_total', label: 'Source total', amount: true, kind: 'amount' },
  { key: 'allocated_total', label: 'Allocated total', amount: true, kind: 'amount' },
];

const assignmentLabel = (field) => ({
  cost_center: 'Cost centre',
  wbs_element: 'WBS element',
  gl_account: 'G/L account',
  anln1: 'Asset main no.',
  anln2: 'Asset subno.',
  aufnr: 'Order',
  nplnr: 'Network',
  prctr: 'Profit centre',
  kokrs: 'Controlling area',
  kblnr: 'Commitment document',
  kblpos: 'Commitment item',
  projn: 'Project',
  kstrg: 'Cost object',
  fipos: 'Funds commitment',
  fistl: 'Funds centre',
  geber: 'Fund',
  grant_nbr: 'Grant',
  fkber: 'Functional area',
  lstar: 'Activity type',
  vbeln: 'Sales document',
  vbelp: 'Sales item',
  prznr: 'PRZNR',
}[field] ?? field);

export const ASSIGNMENT_COLUMNS = [
  'cost_center', 'wbs_element', 'gl_account', ...ACCOUNT_ASSIGNMENT_FIELDS,
].map((key) => ({ key, label: assignmentLabel(key), kind: 'identifier', render: (row) => text(row, key) }));

export const LINE_COLUMNS = [
  { key: 'company_code', label: 'Company', kind: 'companyKey' },
  { key: 'document_key', label: 'Document', kind: 'identifier' },
  { key: 'line_key', label: 'Line', kind: 'identifier' },
  { key: 'account_line', label: 'Account line', kind: 'identifier', render: (row) => text(row, 'account_line') },
  { key: 'basis', label: 'Basis', kind: 'identifier' },
  { key: 'currency', label: 'Currency', kind: 'identifier' },
  { key: 'category', label: 'Category', kind: 'identifier' },
  ...ASSIGNMENT_COLUMNS,
  { key: 'amount', label: 'Amount', amount: true, kind: 'amount', render: (row) => text(row, 'amount') },
];

const sortSpec = (columns, tieBreakers, fieldTypes, defaultField = 'company_code') => ({
  allowed: columns.map(({ key }) => key),
  tieBreakers,
  defaultField,
  defaultDirection: 'asc',
  fieldTypes,
  labels: Object.fromEntries(columns.map(({ key, label }) => [key, label])),
});

export const GROUP_SORT = sortSpec(GROUP_COLUMNS,
  ['company_code', 'basis', 'currency', 'category'],
  {
    source_line_count: 'count', allocated_share_count: 'count', unassigned_line_count: 'count',
    source_total: 'amount', allocated_total: 'amount',
  });

export const LINE_SORT = sortSpec(LINE_COLUMNS,
  ['company_code', 'document_key', 'line_key', 'basis', 'account_line'],
  { amount: 'amount' });
