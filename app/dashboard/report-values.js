// Exact, typed report value presentation for the shared report shell.
//
// Pure module: no React, DOM or fetch, so Node tests can import it directly.
// Every number is an exact canonical signed decimal string rendered through
// number-format.js (BigInt/string maths only; never Number or parseFloat for
// money). Callers supply the role, ISO currency, basis, company and effective
// dates explicitly; nothing is inferred from magnitude.
//
// Public API (locked for per-report pages):
//   resolveReportValue(input, options) -> typed presentation result
//     input: canonical decimal string or typed cell object
//       { value, state, role, iso, basis, company, effectiveDates, reason,
//         hint, source, nextStep, alternative, preferences }
//     options: role ('amount' | 'count' | 'identifier' | 'fiscalYear' |
//              'companyKey' | 'ratio' | 'percentage' | 'percentagePoints' |
//              'rate' | 'quantity'), iso, basis, company, state, label,
//              effectiveDates (string or { from, to, asOf }), preferences
//              (defaults NUMBER_FORMAT_DEFAULTS), mixed, reason, hint,
//              nextStep, alternative.
//   typedColumnConfig(column) / resolveTypedColumn(row, column, preferences)
//     Column opts in with `typed: true` or `typed: { role, valueField, isoField,
//     iso, basis, basisField, companyField, company, stateField, state,
//     datesField, effectiveDates, mixed, label }`. Legacy `amount: true`
//     without `typed` keeps the existing page rendering untouched.
//   normalizeReportValueState(state), REPORT_VALUE_STATES,
//     REPORT_VALUE_STATE_WORDS
//
// States: ready | zero | partial | stale | loading | empty | no-match |
// no-activity | unpublished | unsupported | error | denied | truncated |
// null | blank | invalid. Denied returns no value or metadata (no company, ISO,
// dates or source). Partial and stale keep the exact value and add the
// limitation and effective dates. Null, blank, invalid and withheld states
// never render as zero. Published zero renders through the formatter.
import { NUMBER_FORMAT_DEFAULTS, formatNumber } from './number-format.js';
import { datedText } from './date-format.js';

export const REPORT_VALUE_STATES = Object.freeze([
  'ready', 'zero', 'partial', 'stale', 'loading', 'empty', 'no-match',
  'no-activity', 'unpublished', 'unsupported', 'error', 'denied', 'truncated',
  'null', 'blank', 'invalid',
]);

export const REPORT_VALUE_STATE_WORDS = Object.freeze({
  ready: 'Published',
  zero: 'Published zero',
  partial: 'Partial data',
  stale: 'Stale data',
  loading: 'Loading',
  empty: 'No matching data',
  'no-match': 'No rows match the current filters',
  'no-activity': 'No activity recorded',
  unpublished: 'Not published',
  unsupported: 'Not supported',
  error: 'Could not load',
  denied: 'Access denied',
  truncated: 'Incomplete results',
  null: 'No value',
  blank: 'Blank value',
  invalid: 'Invalid value',
});

const STATE_ALIASES = Object.freeze({
  'access-denied': 'denied',
  accessDenied: 'denied',
  'no-data': 'empty',
  missing: 'empty',
  incomplete: 'partial',
  'incomplete-coverage': 'partial',
  'not-published': 'unpublished',
  'valid-zero': 'zero',
  'published-zero': 'zero',
  'missing-currency': 'unsupported',
  'version-changed': 'stale',
});

const ISO_PATTERN = /^[A-Za-z]{3}$/;

export function normalizeReportValueState(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim();
  if (!key) return null;
  if (REPORT_VALUE_STATES.includes(key)) return key;
  if (Object.hasOwn(STATE_ALIASES, key)) return STATE_ALIASES[key];
  const lower = key.toLowerCase();
  if (REPORT_VALUE_STATES.includes(lower)) return lower;
  return Object.hasOwn(STATE_ALIASES, lower) ? STATE_ALIASES[lower] : null;
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function hasOwn(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function mergeDefined(base, overlay) {
  const result = { ...base };
  if (!overlay || typeof overlay !== 'object') return result;
  for (const [key, value] of Object.entries(overlay)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

function splitInput(input, options) {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return mergeDefined(input, options);
  }
  return mergeDefined(options, { value: input });
}

const effectiveDatesText = (opts) => datedText(writtenDates(opts));

function writtenDates(opts) {
  const explicit = opts.effectiveDates;
  if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
  if (explicit && typeof explicit === 'object' && !Array.isArray(explicit)) {
    const from = clean(explicit.from);
    const to = clean(explicit.to);
    const asOf = clean(explicit.asOf);
    if (from && to) return `${from} to ${to}`;
    if (from || to) return `${from || '?'} to ${to || '?'}`;
    if (asOf) return `as of ${asOf}`;
  }
  const from = clean(opts.from);
  const to = clean(opts.to);
  const asOf = clean(opts.asOf);
  if (from && to) return `${from} to ${to}`;
  if (from || to) return `${from || '?'} to ${to || '?'}`;
  if (asOf) return `as of ${asOf}`;
  return '';
}

function baseResult(state, extra = {}) {
  const word = REPORT_VALUE_STATE_WORDS[state] ?? REPORT_VALUE_STATE_WORDS.unsupported;
  return {
    ok: false,
    withheld: true,
    state,
    stateWord: word,
    status: state,
    role: null,
    iso: null,
    basis: null,
    company: null,
    display: null,
    accessibleText: null,
    exactText: null,
    fullText: null,
    sourceValue: null,
    title: null,
    ariaLabel: '',
    effectiveDates: null,
    limitation: null,
    reason: null,
    hint: null,
    nextStep: null,
    alternative: null,
    residualNonZero: false,
    compactApplied: false,
    roundedToZero: false,
    isZero: false,
    ...extra,
  };
}

function deniedResult() {
  return baseResult('denied', {
    ariaLabel: 'Access denied. No values or metadata are shown for this selection.',
  });
}

function withheldResult(state, opts, extra = {}) {
  const label = clean(opts.label);
  const prefix = label ? `${label}: ` : '';
  const reason = clean(extra.reason);
  const hint = clean(extra.hint);
  const nextStep = clean(extra.nextStep);
  const alternative = clean(extra.alternative);
  const iso = ISO_PATTERN.test(clean(opts.iso)) ? clean(opts.iso).toUpperCase() : null;
  let text;
  switch (state) {
    case 'loading':
      text = 'Loading. No value is shown until the request settles.';
      break;
    case 'empty':
      text = 'No matching data in this selection. This is not zero.';
      break;
    case 'no-match':
      text = 'No rows match the current filters. This does not change the published scope.';
      break;
    case 'no-activity':
      text = 'No activity is recorded in this selection. This is not zero.';
      break;
    case 'unpublished':
      text = 'Not published for this selection. Missing publication is not an empty result and does not mean zero.';
      break;
    case 'unsupported':
      text = `Not supported for this selection${reason ? `: ${reason}` : '.'}${alternative ? ` Alternative: ${alternative}` : ''}`;
      break;
    case 'error':
      text = `Could not load this figure${reason ? `: ${reason}` : '.'}`;
      break;
    case 'truncated':
      text = `Incomplete results${reason ? `: ${reason}` : '.'}${nextStep ? ` Next step: ${nextStep}` : ''}`;
      break;
    case 'null':
      text = 'No value was returned for this figure. This is not zero.';
      break;
    case 'blank':
      text = 'The figure is blank. This is not zero.';
      break;
    default:
      text = `${reason || 'The figure is not a valid exact value.'} This is not zero.`;
      break;
  }
  return baseResult(state, {
    role: clean(opts.role) || null,
    iso,
    basis: clean(opts.basis) || null,
    company: state === 'loading' ? null : (clean(opts.company) || null),
    ariaLabel: `${prefix}${text}${hint ? ` ${hint}` : ''}`,
    reason: reason || null,
    hint: hint || null,
    nextStep: nextStep || null,
    alternative: alternative || null,
  });
}

/**
 * Resolve one typed report value for display, tooltip/focus and accessible
 * name. Never returns a zero placeholder for missing, blank, invalid, loading
 * or withheld input.
 */
export function resolveReportValue(input, options = {}) {
  const opts = splitInput(input, options);
  const explicitState = normalizeReportValueState(opts.state) ?? normalizeReportValueState(opts.status);

  if (explicitState === 'denied') return deniedResult();
  const withheldStates = new Set([
    'loading', 'empty', 'no-match', 'no-activity', 'unpublished', 'unsupported',
    'error', 'denied', 'truncated',
  ]);
  if (explicitState && withheldStates.has(explicitState)) {
    return withheldResult(explicitState, opts, {
      reason: opts.reason, hint: opts.hint, nextStep: opts.nextStep, alternative: opts.alternative,
    });
  }
  // Explicit null/blank/invalid states carry no display value either.
  if (explicitState === 'null' || explicitState === 'blank' || explicitState === 'invalid') {
    return withheldResult(explicitState, opts, { reason: opts.reason, hint: opts.hint });
  }

  const rawRole = clean(opts.role);
  const role = rawRole || (opts.kind === 'money' ? 'amount' : opts.kind === 'count' ? 'count' : 'amount');
  const rawIso = clean(opts.iso);
  const iso = rawIso ? rawIso.toUpperCase() : null;
  const basis = clean(opts.basis) || null;
  const company = clean(opts.company) || null;
  const label = clean(opts.label);

  if (role === 'amount' && !ISO_PATTERN.test(rawIso)) {
    return withheldResult('invalid', { ...opts, role, iso: null, basis, company, label }, {
      reason: 'An explicit ISO 4217 currency is required for an amount.',
    });
  }

  const preferences = opts.preferences && typeof opts.preferences === 'object'
    ? opts.preferences
    : NUMBER_FORMAT_DEFAULTS;
  const formatOptions = {
    ...preferences,
    role,
    iso: iso ?? undefined,
    basis: basis ?? undefined,
    company: company ?? undefined,
  };
  if (opts.mixed === true || opts.context === 'mixed') formatOptions.mixed = true;

  const formatted = formatNumber(opts.value, formatOptions);
  if (!formatted.ok) {
    const badState = normalizeReportValueState(formatted.status) ?? 'invalid';
    return withheldResult(badState, { ...opts, role, iso, basis, company, label }, {
      reason: formatted.reason,
    });
  }

  const zero = formatted.status === 'zero';
  const state = explicitState === 'partial' || explicitState === 'stale'
    ? explicitState
    : (zero ? 'zero' : 'ready');
  const dates = effectiveDatesText(opts);
  const limitation = state === 'partial'
    ? (clean(opts.reason) || clean(opts.hint) || 'Coverage is partial for this figure.')
    : state === 'stale'
      ? (clean(opts.reason) || clean(opts.hint) || 'This figure may not reflect the latest publication.')
      : null;
  const showsDates = state === 'partial' || state === 'stale' || Boolean(dates);
  const datePhrase = showsDates ? `effective ${dates || 'dates not supplied'}` : null;
  const statusPhrase = state === 'partial'
    ? `status Partial data: ${limitation}; ${datePhrase}`
    : state === 'stale'
      ? `status Stale data: ${limitation}${datePhrase ? `; ${datePhrase}` : ''}`
      : `status ${state === 'zero' ? 'Published zero' : 'Published'}`;

  const parts = [];
  if (role === 'amount' || iso) parts.push(`currency ${iso ?? 'not supplied'}`);
  if (company) parts.push(`company ${company}`);
  if (basis) parts.push(`basis ${basis}`);
  if (datePhrase && state !== 'partial' && state !== 'stale') parts.push(datePhrase);
  parts.push(statusPhrase);
  parts.push(`exact source ${formatted.sourceValue}`);
  const body = [`${formatted.accessibleText}`, ...parts].join('; ');
  const ariaLabel = label ? `${label}: ${body}` : body;
  const title = `${formatted.fullText} · exact source ${formatted.sourceValue} · ${statusPhrase}`;

  return {
    ok: true,
    withheld: false,
    state,
    stateWord: REPORT_VALUE_STATE_WORDS[state],
    status: state,
    role,
    iso,
    basis,
    company,
    display: formatted.text,
    accessibleText: formatted.accessibleText,
    exactText: formatted.fullText,
    fullText: formatted.fullText,
    sourceValue: formatted.sourceValue,
    title,
    ariaLabel,
    effectiveDates: dates || null,
    limitation,
    reason: clean(opts.reason) || null,
    hint: clean(opts.hint) || null,
    nextStep: null,
    alternative: null,
    residualNonZero: Boolean(formatted.residualNonZero),
    compactApplied: Boolean(formatted.compactApplied),
    roundedToZero: Boolean(formatted.roundedToZero),
    isZero: Boolean(formatted.isZero),
  };
}

/**
 * Column declaration helper. Returns null for legacy columns unless the
 * column explicitly opts in with `typed: true` or `typed: { ... }`.
 */
export function typedColumnConfig(column) {
  if (!column || typeof column !== 'object') return null;
  const raw = column.typed;
  if (raw === true) return { explicit: true, config: {} };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { explicit: true, config: raw };
  return null;
}

/**
 * Resolve one row cell for a typed column, reading value/ISO/basis/company/
 * state/effective dates from the row by the declared field names. Returns null
 * for non-typed columns so legacy `render`, raw cell output and `amount: true`
 * styling stay exactly as before.
 */
export function resolveTypedColumn(row, column, preferences) {
  const typed = typedColumnConfig(column);
  if (!typed) return null;
  const { config } = typed;
  const source = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const readField = (field) => (typeof field === 'string' && field && hasOwn(source, field) ? source[field] : undefined);
  const pick = (directKey, fieldKey, columnFieldKey) => {
    if (hasOwn(config, directKey) && config[directKey] !== undefined) return config[directKey];
    const field = config[fieldKey] ?? column[columnFieldKey];
    return readField(field);
  };
  const valueField = typeof config.valueField === 'string' && config.valueField ? config.valueField : column.key;
  const role = config.role ?? column.role ?? (column.amount ? 'amount' : 'identifier');
  const iso = pick('iso', 'isoField', 'isoField');
  const basis = pick('basis', 'basisField', 'basisField');
  const company = pick('company', 'companyField', 'companyField');
  const state = pick('state', 'stateField', 'stateField') ?? 'ready';
  const effectiveDates = pick('effectiveDates', 'datesField', 'datesField');
  const mixed = config.mixed ?? column.mixed;
  const label = config.label ?? column.label;
  return resolveReportValue(source[valueField], {
    role,
    iso,
    basis,
    company,
    state,
    effectiveDates,
    mixed,
    label,
    preferences,
  });
}
