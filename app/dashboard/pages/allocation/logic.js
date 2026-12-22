// Pure logic for the Allocation report page: allow-listed server filters, exact-decimal
// checks, table columns and data-quality notes. No React, DOM, fetch or service calls, so
// Node tests can import it directly.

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

// A G/L account share with no account-assignment object among cost centre, WBS, asset, order or
// network: the unassigned_account_line exception, conserved with blank assignment keys.
export function isUnassignedAccountLine(row) {
  return Boolean(row && !blank(row, 'account_line') && !blank(row, 'gl_account') && !hasAssignmentObject(row));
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
        detail: `${found.unassigned} loaded share row${found.unassigned === 1 ? '' : 's'} ${found.unassigned === 1 ? 'has' : 'have'} a G/L account and no cost centre, WBS element, asset, order or network. The amount stays conserved in its published row; no amount is guessed or moved.${loadedSuffix}`,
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

export function allocationFilterFields({ companies = [], currencies = [], categories = [] } = {}) {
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
      options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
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

export function filterOptionsFromRows(...rowLists) {
  const companies = new Set();
  const currencies = new Set();
  const categories = new Set();
  for (const rows of rowLists) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.company_code) companies.add(row.company_code);
      if (row?.currency) currencies.add(row.currency);
      if (row?.category) categories.add(row.category);
    }
  }
  return {
    companies: [...companies].sort(),
    currencies: [...currencies].sort(),
    categories: [...categories].sort(),
  };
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

export const COVERAGE_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'source_line_count', label: 'Source lines', amount: true },
  { key: 'account_row_count', label: 'Account rows', amount: true },
];

export const GROUP_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  { key: 'source_line_count', label: 'Source lines', amount: true },
  { key: 'allocated_share_count', label: 'Allocated shares', amount: true },
  { key: 'unassigned_line_count', label: 'Unassigned lines', amount: true },
  { key: 'source_total', label: 'Source total', amount: true },
  { key: 'allocated_total', label: 'Allocated total', amount: true },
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
].map((key) => ({ key, label: assignmentLabel(key), render: (row) => text(row, key) }));

export const LINE_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'document_key', label: 'Document' },
  { key: 'line_key', label: 'Line' },
  { key: 'account_line', label: 'Account line', render: (row) => text(row, 'account_line') },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  ...ASSIGNMENT_COLUMNS,
  { key: 'amount', label: 'Amount', amount: true, render: (row) => text(row, 'amount') },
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
