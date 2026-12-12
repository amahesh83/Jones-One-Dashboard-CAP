import {
  addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal,
} from './decimal.ts';

export interface OpenCommitmentRow {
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
  delivery_completed: string;
  final_invoice: string;
  invoice_expected: string;
  received_document: string;
  received_local: string;
  invoiced_document: string;
  invoiced_local: string;
}

export interface OpenCommitmentSettings {
  metric_revision: string;
  categories: string[];
  included_states: string[];
}

export interface OpenCommitmentControl {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  count: number;
  total: string;
}

export interface OpenCommitmentProgressControl {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  received: string;
  invoiced: string;
}

export interface OpenCommitmentOptions {
  currency_decimals: Record<string, number>;
  company_currencies: Record<string, string>;
  controls: OpenCommitmentControl[];
  progress_controls: OpenCommitmentProgressControl[];
  settings: OpenCommitmentSettings;
  companies: string[];
  date_from?: string;
  date_to?: string;
}

export interface OpenCommitmentGroup {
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
const keyPattern = /^[A-Za-z0-9]{1,10}$/;
const bases = ['DOCUMENT', 'LOCAL'] as const;
const v2RowFields = [
  'company_code', 'document_key', 'line_key', 'document_date', 'document_category', 'item_state',
  'return_item', 'net_document', 'currency_document', 'net_local', 'currency_local', 'consumed_document',
  'consumed_local', 'delivery_completed', 'final_invoice', 'invoice_expected', 'received_document',
  'received_local', 'invoiced_document', 'invoiced_local',
] as const;

function fail(message: string): never {
  throw new Error(`Open commitment input rejected: ${message}`);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function validTextKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !/[\p{C}\p{Z}]/u.test(value.replaceAll(' ', ''));
}

function hasV2RowShape(value: unknown): value is OpenCommitmentRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return Object.keys(row).length === v2RowFields.length && v2RowFields.every((field) =>
    Object.hasOwn(row, field) && typeof row[field] === 'string');
}

function validateDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('document date required');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) fail('invalid document date');
}

function currencyPlaces(currency: string, options: OpenCommitmentOptions): number {
  const places = options.currency_decimals[currency];
  if (!Number.isInteger(places) || places < 0 || places > 9) fail('currency precision required');
  return places;
}

function money(value: string, currency: string, options: OpenCommitmentOptions): Decimal {
  if (typeof value !== 'string') fail('amount strings required');
  const parsed = parseDecimal(value);
  toFixedDecimal(parsed, currencyPlaces(currency, options));
  if (parsed.coefficient < 0n) fail('stored amounts must be unsigned');
  return parsed;
}

function uniqueAllowed(values: string[], allowed: string[], label: string): void {
  if (!Array.isArray(values) || values.length === 0 || new Set(values).size !== values.length ||
    values.some((value) => !allowed.includes(value))) fail(`invalid ${label}`);
}

function validateSettings(settings: OpenCommitmentSettings): void {
  if (!settings || settings.metric_revision !== 'committed-v1') fail('invalid settings revision');
  uniqueAllowed(settings.categories, selectableCategories, 'category settings');
  uniqueAllowed(settings.included_states, selectableStates, 'state settings');
  if (!settings.included_states.includes('ACTIVE')) fail('ACTIVE must be included in state settings');
}

function controlKey(basis: string, company: string, currency: string): string {
  return `${basis}\0${company}\0${currency}`;
}

function addTo(map: Map<string, Decimal>, key: string, value: Decimal): void {
  map.set(key, addDecimal(map.get(key) ?? parseDecimal('0'), value));
}

function verifyControls(rows: OpenCommitmentRow[], options: OpenCommitmentOptions): void {
  if (!Array.isArray(options.controls) || options.controls.length === 0 ||
    !Array.isArray(options.progress_controls) || options.progress_controls.length === 0) {
    fail('net and progress controls required');
  }
  const actualCount = new Map<string, number>();
  const actualNet = new Map<string, Decimal>();
  const actualReceived = new Map<string, Decimal>();
  const actualInvoiced = new Map<string, Decimal>();
  for (const row of rows) {
    for (const [basis, currency, net, received, invoiced] of [
      ['DOCUMENT', row.currency_document, row.net_document, row.received_document, row.invoiced_document],
      ['LOCAL', row.currency_local, row.net_local, row.received_local, row.invoiced_local],
    ] as const) {
      const key = controlKey(basis, row.company_code, currency);
      actualCount.set(key, (actualCount.get(key) ?? 0) + 1);
      addTo(actualNet, key, money(net, currency, options));
      addTo(actualReceived, key, money(received, currency, options));
      addTo(actualInvoiced, key, money(invoiced, currency, options));
    }
  }
  const expectedNet = new Map<string, { count: number; total: Decimal }>();
  for (const control of options.controls) {
    const key = controlKey(control.basis, control.company_code, control.currency);
    if (expectedNet.has(key) || !bases.includes(control.basis) || !Number.isInteger(control.count) || control.count < 1) {
      fail('invalid net controls');
    }
    expectedNet.set(key, { count: control.count, total: money(control.total, control.currency, options) });
  }
  if (actualCount.size !== expectedNet.size) fail('net control groups differ');
  for (const [key, actual] of actualNet) {
    const expected = expectedNet.get(key);
    if (!expected || expected.count !== actualCount.get(key) || compareDecimal(actual, expected.total) !== 0) {
      fail('net controls differ');
    }
  }
  const expectedProgress = new Map<string, { received: Decimal; invoiced: Decimal }>();
  for (const control of options.progress_controls) {
    const key = controlKey(control.basis, control.company_code, control.currency);
    if (expectedProgress.has(key) || !bases.includes(control.basis)) fail('invalid progress controls');
    expectedProgress.set(key, {
      received: money(control.received, control.currency, options),
      invoiced: money(control.invoiced, control.currency, options),
    });
  }
  if (actualReceived.size !== expectedProgress.size) fail('progress control groups differ');
  for (const [key, received] of actualReceived) {
    const expected = expectedProgress.get(key);
    const invoiced = actualInvoiced.get(key);
    if (!expected || !invoiced || compareDecimal(received, expected.received) !== 0 ||
      compareDecimal(invoiced, expected.invoiced) !== 0) fail('progress controls differ');
  }
}

export function calculateOpenCommitment(rows: OpenCommitmentRow[], options: OpenCommitmentOptions): OpenCommitmentGroup[] {
  if (!Array.isArray(rows) || rows.length === 0) fail('one complete PO-line ledger required');
  validateSettings(options.settings);
  if (!Array.isArray(options.companies) || options.companies.length === 0 ||
    new Set(options.companies).size !== options.companies.length ||
    options.companies.some((company) => typeof company !== 'string' || !keyPattern.test(company))) {
    fail('explicit company scope required');
  }
  if ((options.date_from === undefined) !== (options.date_to === undefined)) fail('ordered document-date bounds required');
  if (options.date_from !== undefined && options.date_to !== undefined) {
    validateDate(options.date_from);
    validateDate(options.date_to);
    if (options.date_from > options.date_to) fail('ordered document-date bounds required');
  }

  const identities = new Set<string>();
  for (const row of rows) {
    if (!hasV2RowShape(row) || typeof row.company_code !== 'string' || !keyPattern.test(row.company_code) ||
      !validTextKey(row.document_key) || !validTextKey(row.line_key)) fail('invalid line keys');
    const identity = JSON.stringify([row.company_code, row.document_key, row.line_key]);
    if (identities.has(identity)) fail('duplicate canonical PO line');
    identities.add(identity);
    validateDate(row.document_date);
    if (!categories.includes(row.document_category) || !states.includes(row.item_state) ||
      !['Y', 'N'].includes(row.return_item) || !['Y', 'N'].includes(row.delivery_completed) ||
      !['Y', 'N'].includes(row.final_invoice) || !['Y', 'N'].includes(row.invoice_expected)) {
      fail('unknown category, state, return or progress flag');
    }
    if (!/^[A-Z]{3}$/.test(row.currency_document) || !/^[A-Z]{3}$/.test(row.currency_local) ||
      options.company_currencies[row.company_code] !== row.currency_local) fail('declared currencies required');
    const netDocument = money(row.net_document, row.currency_document, options);
    const netLocal = money(row.net_local, row.currency_local, options);
    if (row.item_state === 'DELETED') {
      const consumedDocument = money(row.consumed_document, row.currency_document, options);
      const consumedLocal = money(row.consumed_local, row.currency_local, options);
      if (compareDecimal(consumedDocument, netDocument) > 0 || compareDecimal(consumedLocal, netLocal) > 0) {
        fail('consumed values cannot exceed net values');
      }
    } else if (row.consumed_document !== '' || row.consumed_local !== '') {
      fail('consumed values required only for deleted items');
    }
    money(row.received_document, row.currency_document, options);
    money(row.received_local, row.currency_local, options);
    money(row.invoiced_document, row.currency_document, options);
    money(row.invoiced_local, row.currency_local, options);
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
    if (row.item_state !== 'DELETED' && !selectedStates.has(row.item_state)) continue;
    const deleted = row.item_state === 'DELETED';
    const zero = parseDecimal('0');
    const openFor = (net: string, received: string, invoiced: string, currency: string): Decimal => {
      if (deleted || row.final_invoice === 'Y' || row.invoice_expected === 'N') return zero;
      const limit = money(row.delivery_completed === 'Y' ? received : net, currency, options);
      const billed = money(invoiced, currency, options);
      const difference = subtractDecimal(limit, billed);
      return difference.coefficient < 0n ? zero : difference;
    };
    const values = [
      ['DOCUMENT', row.currency_document, openFor(row.net_document, row.received_document,
        row.invoiced_document, row.currency_document)],
      ['LOCAL', row.currency_local, openFor(row.net_local, row.received_local,
        row.invoiced_local, row.currency_local)],
    ] as const;
    for (const [basis, currency, unsigned] of values) {
      const signed: Decimal = row.return_item === 'Y'
        ? { coefficient: -unsigned.coefficient, scale: unsigned.scale }
        : unsigned;
      const groupKey = `${basis}\0${row.company_code}\0${currency}\0${row.document_category}`;
      const group = groups.get(groupKey) ?? {
        basis,
        company_code: row.company_code,
        currency,
        category: row.document_category as 'PO' | 'SCHEDULING_AGREEMENT',
        total: zero,
        row_keys: [],
      };
      group.total = addDecimal(group.total, signed);
      group.row_keys.push([row.document_key, row.line_key]);
      groups.set(groupKey, group);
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
      total: toFixedDecimal(group.total, currencyPlaces(group.currency, options)),
      row_keys: group.row_keys.sort((a, b) => compareText(a[0], b[0]) || compareText(a[1], b[1])),
    }));
}
