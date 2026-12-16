import {
  addDecimal,
  compareDecimal,
  parseDecimal,
  toFixedDecimal,
  type Decimal,
} from './decimal.ts';
import { BUILD_FIELDS, reconcileRow, type ControlAdjustment } from './reconcile.ts';

export interface CommittedRow {
  company_code: string;
  document_key: string;
  line_key: string;
  document_date: string;
  document_category: string;
  item_state: string;
  return_item: string;
  net_document: string;
  currency_document: string;
  net_local: string;
  currency_local: string;
  consumed_document: string;
  consumed_local: string;
  loekz?: string;
}

export interface CommittedSettings {
  metric_revision: string;
  categories: string[];
  included_states: string[];
}

export interface CommittedControl {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  count: number;
  total: string;
}

export interface CommittedOptions {
  currency_decimals: Record<string, number>;
  company_currencies: Record<string, string>;
  controls: CommittedControl[];
  settings: CommittedSettings;
  companies: string[];
  date_from?: string;
  date_to?: string;
  /** Listed rows taken out of the source groups when the direct total does not match (F5, §12 D2). */
  control_adjustments?: ControlAdjustment[];
  /** Count-only groups for listed lines with no known currency; added to both the expected and the actual side. */
  control_markers?: ControlMarker[];
  /** True when the only PO lines of the population were listed: an empty valued ledger is then allowed, with its markers. */
  empty_explained?: boolean;
}

export interface ControlMarker { basis: string; company_code: string; currency: string; count: number }

export interface CommittedGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  total: string;
  row_keys: Array<[string, string]>;
}

const categories = ['PO', 'CONTRACT', 'SCHEDULING_AGREEMENT', 'RFQ'];
const states = ['ACTIVE', 'BLOCKED', 'UNRELEASED', 'HELD', 'DELETED'];
const selectableCategories = ['PO', 'SCHEDULING_AGREEMENT'];
const selectableStates = ['ACTIVE', 'BLOCKED', 'UNRELEASED'];
const bases = ['DOCUMENT', 'LOCAL'] as const;
const keyPattern = /^[A-Za-z0-9]{1,10}$/;

function fail(message: string): never {
  throw new Error(`Committed input rejected: ${message}`);
}

function amount(value: string, currency: string, options: CommittedOptions): Decimal {
  const decimals = options.currency_decimals[currency];
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 9) fail('currency precision required');
  const parsed = parseDecimal(value);
  toFixedDecimal(parsed, decimals);
  if (compareDecimal(parsed, parseDecimal('0')) < 0) fail('stored values must be unsigned');
  return parsed;
}

function uniqueAllowed(values: string[], allowed: string[], label: string): void {
  if (!Array.isArray(values) || values.length === 0 || new Set(values).size !== values.length ||
    values.some((value) => !allowed.includes(value))) fail(`invalid ${label}`);
}

function validateSettings(settings: CommittedSettings): void {
  if (!settings || settings.metric_revision !== 'committed-v1') fail('invalid settings revision');
  uniqueAllowed(settings.categories, selectableCategories, 'category settings');
  uniqueAllowed(settings.included_states, selectableStates, 'state settings');
  if (!settings.included_states.includes('ACTIVE')) fail('ACTIVE must be included in state settings');
}

function validateDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('document date required');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) fail('invalid document date');
}

function validTextKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !/[\p{C}\p{Z}]/u.test(value.replaceAll(' ', ''));
}

function key(row: CommittedRow): [string, string] {
  return [row.document_key, row.line_key];
}

function compareRowKey(left: [string, string], right: [string, string]): number {
  return compareText(left[0], right[0]) || compareText(left[1], right[1]);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function controlKey(basis: string, company: string, currency: string): string {
  return `${basis}\0${company}\0${currency}`;
}

function verifyControls(rows: CommittedRow[], options: CommittedOptions): void {
  const markers = options.control_markers ?? [];
  if (!Array.isArray(options.controls) || (options.controls.length === 0 && markers.length === 0 && !options.empty_explained)) {
    fail('control totals required');
  }
  const actual = new Map<string, { basis: string; company_code: string; currency: string; count: number; total: Decimal }>();
  for (const row of rows) {
    for (const [basis, currency, raw] of [
      ['DOCUMENT', row.currency_document, row.net_document],
      ['LOCAL', row.currency_local, row.net_local],
    ] as const) {
      const key = controlKey(basis, row.company_code, currency);
      const previous = actual.get(key) ?? { basis, company_code: row.company_code, currency, count: 0, total: parseDecimal('0') };
      actual.set(key, { ...previous, count: previous.count + 1, total: addDecimal(previous.total, amount(raw, currency, options)) });
    }
  }
  // A listed line with no known currency group is reported on both sides: count only, never a value.
  for (const marker of markers) {
    const key = controlKey(marker.basis, marker.company_code, marker.currency);
    const previous = actual.get(key) ?? { basis: marker.basis, company_code: marker.company_code, currency: marker.currency, count: 0, total: parseDecimal('0') };
    actual.set(key, { ...previous, count: previous.count + marker.count });
  }
  const expected = new Map<string, { basis: string; company_code: string; currency: string; count: number; total: Decimal }>();
  for (const control of options.controls) {
    const key = controlKey(control.basis, control.company_code, control.currency);
    if (expected.has(key) || !Number.isInteger(control.count) || control.count < 1) fail('invalid controls');
    expected.set(key, {
      basis: control.basis, company_code: control.company_code, currency: control.currency,
      count: control.count,
      total: amount(control.total, control.currency, options),
    });
  }
  for (const marker of markers) {
    const key = controlKey(marker.basis, marker.company_code, marker.currency);
    expected.set(key, { basis: marker.basis, company_code: marker.company_code, currency: marker.currency, count: marker.count, total: parseDecimal('0') });
  }
  for (const key of new Set([...actual.keys(), ...expected.keys()])) {
    if (reconcileRow(actual.get(key), expected.get(key), options.control_adjustments ?? [], 'none', BUILD_FIELDS) === 'none') {
      fail('control totals differ');
    }
  }
}

export function calculateCommitted(rows: CommittedRow[], options: CommittedOptions): CommittedGroup[] {
  if (!Array.isArray(rows)) fail('one complete ledger required');
  if (rows.length === 0 && !options.empty_explained) fail('one complete ledger required');
  validateSettings(options.settings);
  if (!Array.isArray(options.companies) || options.companies.length === 0 ||
    new Set(options.companies).size !== options.companies.length ||
    options.companies.some((company) => !keyPattern.test(company))) fail('explicit company scope required');
  if ((options.date_from === undefined) !== (options.date_to === undefined)) fail('ordered document-date bounds required');
  if (options.date_from !== undefined && options.date_to !== undefined) {
    validateDate(options.date_from);
    validateDate(options.date_to);
    if (options.date_from > options.date_to) fail('ordered document-date bounds required');
  }

  const identities = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || !keyPattern.test(row.company_code) ||
      !validTextKey(row.document_key) || !validTextKey(row.line_key)) fail('invalid line keys');
    const identity = JSON.stringify([row.company_code, row.document_key, row.line_key]);
    if (identities.has(identity)) fail('duplicate canonical PO line');
    identities.add(identity);
    validateDate(row.document_date);
    if (!categories.includes(row.document_category) || !states.includes(row.item_state) ||
      !['Y', 'N'].includes(row.return_item)) fail('unknown category, state, or return flag');
    if (row.loekz !== undefined) {
      if (!['', 'L', 'S'].includes(row.loekz)) fail('unknown LOEKZ deletion indicator');
      if ((row.loekz === 'L' && row.item_state !== 'DELETED') ||
        (row.loekz === 'S' && !['BLOCKED', 'HELD'].includes(row.item_state)) ||
        (row.loekz === '' && ['BLOCKED', 'DELETED'].includes(row.item_state))) fail('LOEKZ and canonical state differ');
    }
    if (!/^[A-Z]{3}$/.test(row.currency_document) || !/^[A-Z]{3}$/.test(row.currency_local) ||
      options.company_currencies[row.company_code] !== row.currency_local) fail('declared currencies required');
    amount(row.net_document, row.currency_document, options);
    amount(row.net_local, row.currency_local, options);
    const deleted = row.item_state === 'DELETED';
    const bothConsumed = row.consumed_document !== '' && row.consumed_local !== '';
    const anyConsumed = row.consumed_document !== '' || row.consumed_local !== '';
    if (deleted !== bothConsumed || (!deleted && anyConsumed)) fail('consumed values required only for deleted lines');
    if (deleted) {
      const consumedDocument = amount(row.consumed_document, row.currency_document, options);
      const consumedLocal = amount(row.consumed_local, row.currency_local, options);
      if (compareDecimal(consumedDocument, parseDecimal(row.net_document)) > 0 ||
        compareDecimal(consumedLocal, parseDecimal(row.net_local)) > 0) fail('consumed value exceeds net value');
    }
  }
  verifyControls(rows, options);

  const selectedCompanies = new Set(options.companies);
  const selectedCategories = new Set(options.settings.categories);
  const selectedStates = new Set(options.settings.included_states);
  const groups = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company_code: string; currency: string;
    category: 'PO' | 'SCHEDULING_AGREEMENT'; total: Decimal; row_keys: Array<[string, string]> }>();

  for (const row of rows) {
    if (!selectedCompanies.has(row.company_code) || !selectedCategories.has(row.document_category) ||
      (options.date_from !== undefined && row.document_date < options.date_from) ||
      (options.date_to !== undefined && row.document_date > options.date_to)) continue;
    const deleted = row.item_state === 'DELETED';
    if (!deleted && !selectedStates.has(row.item_state)) continue;
    const sign = row.return_item === 'Y' ? -1n : 1n;
    for (const [basis, currency, net, consumed] of [
      ['DOCUMENT', row.currency_document, row.net_document, row.consumed_document],
      ['LOCAL', row.currency_local, row.net_local, row.consumed_local],
    ] as const) {
      const groupKey = `${basis}\0${row.company_code}\0${currency}\0${row.document_category}`;
      const found = groups.get(groupKey) ?? {
        basis,
        company_code: row.company_code,
        currency,
        category: row.document_category as 'PO' | 'SCHEDULING_AGREEMENT',
        total: parseDecimal('0'),
        row_keys: [],
      };
      const value = amount(deleted ? consumed : net, currency, options);
      found.total = addDecimal(found.total, { coefficient: value.coefficient * sign, scale: value.scale });
      found.row_keys.push(key(row));
      groups.set(groupKey, found);
    }
  }

  return [...groups.values()]
    .sort((a, b) => compareText(a.basis, b.basis) || compareText(a.company_code, b.company_code) ||
      compareText(a.currency, b.currency) || compareText(a.category, b.category))
    .map((group) => ({
      basis: group.basis,
      company_code: group.company_code,
      currency: group.currency,
      category: group.category,
      total: toFixedDecimal(group.total, options.currency_decimals[group.currency]),
      row_keys: group.row_keys.sort(compareRowKey),
    }));
}
