import {
  addDecimal, compareDecimal, parseDecimal, toFixedDecimal, type Decimal,
} from './decimal.ts';
import type { InvoiceOptions, InvoiceRow } from '../invoiced.ts';
import { calculateInvoiced } from '../invoiced.ts';
import type { OpenCommitmentOptions, OpenCommitmentRow } from './openCommitment.ts';
import { calculateOpenCommitment } from './openCommitment.ts';
import { calculatePaid } from './paid.ts';

export const DELIVERY = ['CANCELLED', 'COMPLETED', 'NOT_DELIVERED', 'PARTIALLY_DELIVERED', 'DELIVERED'] as const;
export const INVOICE = ['CANCELLED', 'NOT_EXPECTED', 'FINAL', 'NOT_INVOICED', 'PARTIALLY_INVOICED', 'INVOICED'] as const;
export const PAYMENT = ['REVERSED', 'UNPAID', 'PARTIALLY_SETTLED', 'PAID', 'SETTLED_WITHOUT_CASH', 'CURRENCY_MISMATCH'] as const;
export const UNKNOWN = 'UNKNOWN' as const;
export const PO_LINE_VOCABULARY = {
  DELIVERY: [...DELIVERY, UNKNOWN],
  INVOICE: [...INVOICE, UNKNOWN],
} as const;

export type LifecycleDimension = 'DELIVERY' | 'INVOICE';
export type PoLineStatus = typeof DELIVERY[number] | typeof INVOICE[number] | typeof UNKNOWN;
export type PaymentStatus = typeof PAYMENT[number];

export interface PoLineStatusGroup {
  company_code: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  dimension: LifecycleDimension;
  status: PoLineStatus;
  currency: string;
  line_count: number;
  document_net: string;
  row_keys: Array<[string, string]>;
}

export interface PaymentStatusRow {
  company_code: string;
  payment_key: string;
  line_key: string;
  payment_date: string;
  entry_type: string;
  reversal: string;
  invoice_key: string;
  gross_document: string;
  currency_document: string;
  gross_local: string;
  currency_local: string;
  net_document: string;
  net_local: string;
  document_type: string;
  posting_key: string;
  debit_credit: string;
}

export interface PaymentStatusGroup {
  company_code: string;
  origin: 'PO' | 'NON_PO';
  status: PaymentStatus;
  currency: string;
  invoice_count: number;
  document_net: string;
}

export interface PaymentStatusControl {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  count: number;
  gross: string;
  net: string;
}

export interface PaymentStatusOptions {
  currency_decimals: Record<string, number>;
  company_currencies: Record<string, string>;
  controls: PaymentStatusControl[];
  // Companies whose payment ledger was independently confirmed complete, including zero-row ledgers.
  complete_companies: string[];
  source_id: string;
  max_rows?: number;
}

export interface LifecycleResult {
  po_line_statuses: PoLineStatusGroup[];
  payment_statuses: PaymentStatusGroup[];
  down_payments: Array<{ company_code: string; count: number }>;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function fixedAmount(value: Decimal, currency: string, precision: Record<string, number>): string {
  const places = precision[currency];
  if (!Number.isInteger(places) || places < 0 || places > 9) throw new Error(`Unsupported currency precision: ${currency}`);
  return toFixedDecimal(value, places);
}

function poDeliveryStatus(row: OpenCommitmentRow): typeof DELIVERY[number] {
  const received = parseDecimal(row.received_document);
  const net = parseDecimal(row.net_document);
  if (row.item_state === 'DELETED') return 'CANCELLED';
  if (row.delivery_completed === 'Y') return 'COMPLETED';
  if (compareDecimal(received, parseDecimal('0')) === 0) return 'NOT_DELIVERED';
  return compareDecimal(received, net) < 0 ? 'PARTIALLY_DELIVERED' : 'DELIVERED';
}

function poInvoiceStatus(row: OpenCommitmentRow): typeof INVOICE[number] {
  const invoiced = parseDecimal(row.invoiced_document);
  const net = parseDecimal(row.net_document);
  if (row.item_state === 'DELETED') return 'CANCELLED';
  if (row.invoice_expected === 'N') return 'NOT_EXPECTED';
  if (row.final_invoice === 'Y') return 'FINAL';
  if (compareDecimal(invoiced, parseDecimal('0')) === 0) return 'NOT_INVOICED';
  return compareDecimal(invoiced, net) < 0 ? 'PARTIALLY_INVOICED' : 'INVOICED';
}

export function calculatePoLineStatuses(rows: OpenCommitmentRow[], options: OpenCommitmentOptions): PoLineStatusGroup[] {
  // Reuse the complete v2 validation, including net/progress controls, before applying status filters.
  calculateOpenCommitment(rows, options);
  const companies = new Set(options.companies);
  const categories = new Set(options.settings.categories);
  const states = new Set(options.settings.included_states);
  const groups = new Map<string, { company_code: string; category: 'PO' | 'SCHEDULING_AGREEMENT';
    dimension: LifecycleDimension; status: PoLineStatus; currency: string; count: number; net: Decimal;
    row_keys: Array<[string, string]> }>();

  for (const row of rows) {
    if (!companies.has(row.company_code) || !categories.has(row.document_category) ||
      (row.item_state !== 'DELETED' && !states.has(row.item_state)) ||
      (options.date_from !== undefined && row.document_date < options.date_from) ||
      (options.date_to !== undefined && row.document_date > options.date_to)) continue;
    const sign = row.return_item === 'Y' ? -1n : 1n;
    const amount = parseDecimal(row.net_document);
    const signed = { ...amount, coefficient: amount.coefficient * sign };
    const statuses: Array<[LifecycleDimension, PoLineStatus]> = [
      ['DELIVERY', poDeliveryStatus(row)], ['INVOICE', poInvoiceStatus(row)],
    ];
    for (const [dimension, status] of statuses) {
      const currency = row.currency_document;
      const key = JSON.stringify([row.company_code, row.document_category, dimension, status, currency]);
      const group = groups.get(key) ?? {
        company_code: row.company_code,
        category: row.document_category as 'PO' | 'SCHEDULING_AGREEMENT',
        dimension,
        status,
        currency,
        count: 0,
        net: parseDecimal('0'),
        row_keys: [],
      };
      group.count += 1;
      group.net = addDecimal(group.net, signed);
      group.row_keys.push([row.document_key, row.line_key]);
      groups.set(key, group);
    }
  }

  return [...groups.values()].sort((a, b) => compareText(a.company_code, b.company_code) ||
    compareText(a.category, b.category) || compareText(a.dimension, b.dimension) ||
    compareText(a.status, b.status) || compareText(a.currency, b.currency)).map((group) => ({
      company_code: group.company_code,
      category: group.category,
      dimension: group.dimension,
      status: group.status,
      currency: group.currency,
      line_count: group.count,
      document_net: fixedAmount(group.net, group.currency, options.currency_decimals),
      row_keys: group.row_keys.sort(([ld, ll], [rd, rl]) => compareText(ld, rd) || compareText(ll, rl)),
    }));
}

export interface PoLineStatusLine {
  company_code: string;
  dimension: LifecycleDimension;
  document_key: string;
  line_key: string;
  category: 'PO' | 'SCHEDULING_AGREEMENT';
  status: PoLineStatus;
  currency: string;
  document_net: string;
}

/** The order lines behind the status groups, one for each line a group counts, with the amount it adds to the group. */
export function poLineStatusLines(rows: OpenCommitmentRow[], groups: PoLineStatusGroup[],
  precision: Record<string, number>): PoLineStatusLine[] {
  const id = (company: string, document: string, line: string): string => JSON.stringify([company, document, line]);
  const byId = new Map(rows.map((row) => [id(row.company_code, row.document_key, row.line_key), row]));
  return groups.flatMap((group) => group.row_keys.map(([document_key, line_key]) => {
    const row = byId.get(id(group.company_code, document_key, line_key))!;
    const amount = parseDecimal(row.net_document);
    const signed = row.return_item === 'Y' ? { ...amount, coefficient: -amount.coefficient } : amount;
    return { company_code: group.company_code, dimension: group.dimension, document_key, line_key,
      category: group.category, status: group.status, currency: group.currency,
      document_net: fixedAmount(signed, group.currency, precision) };
  }));
}

function paymentSign(row: PaymentStatusRow): 1n | -1n {
  return row.reversal === 'Y' ? -1n : 1n;
}

function paymentControlKey(basis: string, company: string, currency: string): string {
  return JSON.stringify([basis, company, currency]);
}

function validatePaymentCompleteness(rows: PaymentStatusRow[], options: PaymentStatusOptions): void {
  const maximum = options.max_rows ?? 100_000;
  if (typeof options.source_id !== 'string' || !options.source_id.trim() || options.source_id.length > 128 ||
    !Number.isInteger(maximum) || maximum < 1 || maximum > 100_000 || !Array.isArray(rows) ||
    rows.length > maximum) throw new Error('Complete bounded payment ledger required');
  if (!Array.isArray(options.complete_companies) || !options.complete_companies.length ||
    new Set(options.complete_companies).size !== options.complete_companies.length ||
    options.complete_companies.some((company) => !/^[A-Za-z0-9]{1,10}$/.test(company))) {
    throw new Error('Explicit complete payment-company coverage required');
  }
  if (!Array.isArray(options.controls) || (rows.length > 0 && options.controls.length === 0) ||
    (rows.length === 0 && options.controls.length > 0)) throw new Error('Payment ledger controls do not match its row coverage');
  if (rows.length === 0) return;

  const expected = new Map<string, PaymentStatusControl>();
  for (const control of options.controls) {
    if (!control || !['DOCUMENT', 'LOCAL'].includes(control.basis) ||
      !/^[A-Za-z0-9]{1,10}$/.test(control.company_code) || !/^[A-Z]{3}$/.test(control.currency) ||
      !Number.isInteger(control.count) || control.count < 1 ||
      typeof control.gross !== 'string' || typeof control.net !== 'string') throw new Error('Invalid payment ledger control');
    const key = paymentControlKey(control.basis, control.company_code, control.currency);
    if (expected.has(key)) throw new Error('Duplicate payment ledger control');
    const places = options.currency_decimals[control.currency];
    if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error(`Unsupported currency precision: ${control.currency}`);
    const gross = parseDecimal(control.gross);
    const net = parseDecimal(control.net);
    if (gross.coefficient < 0n || net.coefficient < 0n) throw new Error('Payment controls must be unsigned');
    toFixedDecimal(gross, places);
    toFixedDecimal(net, places);
    expected.set(key, control);
  }

  const actual = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company_code: string; currency: string;
    count: number; gross: Decimal; net: Decimal }>();
  for (const row of rows) {
    if (options.company_currencies[row.company_code] !== row.currency_local) {
      throw new Error('Payment local currency does not match company currency');
    }
    for (const [basis, currency, grossText, netText] of [
      ['DOCUMENT', row.currency_document, row.gross_document, row.net_document],
      ['LOCAL', row.currency_local, row.gross_local, row.net_local],
    ] as const) {
      const places = options.currency_decimals[currency];
      if (!/^[A-Z]{3}$/.test(currency) || !Number.isInteger(places) || places < 0 || places > 6) {
        throw new Error(`Unsupported currency precision: ${currency}`);
      }
      const gross = parseDecimal(grossText);
      const net = parseDecimal(netText);
      if (gross.coefficient < 0n || net.coefficient < 0n) throw new Error('Payment amounts must be unsigned');
      toFixedDecimal(gross, places);
      toFixedDecimal(net, places);
      const key = paymentControlKey(basis, row.company_code, currency);
      const group = actual.get(key) ?? { basis, company_code: row.company_code, currency, count: 0,
        gross: parseDecimal('0'), net: parseDecimal('0') };
      group.count += 1;
      group.gross = addDecimal(group.gross, gross);
      group.net = addDecimal(group.net, net);
      actual.set(key, group);
    }
  }
  if (actual.size !== expected.size) throw new Error('Payment count, gross or net controls differ');
  for (const [key, control] of expected) {
    const group = actual.get(key);
    if (!group || group.count !== control.count || compareDecimal(group.gross, parseDecimal(control.gross)) !== 0 ||
      compareDecimal(group.net, parseDecimal(control.net)) !== 0) throw new Error('Payment count, gross or net controls differ');
  }
}

interface InvoiceDocument {
  origins: Map<'PO' | 'NON_PO', Decimal>;
  currency: string;
  reversed: boolean;
  first_date: string;
}

export function calculatePaymentStatuses(
  invoiceRows: InvoiceRow[], invoiceOptions: InvoiceOptions,
  paymentRows: PaymentStatusRow[], paymentOptions: PaymentStatusOptions, companies: string[],
): { groups: PaymentStatusGroup[]; down_payments: Array<{ company_code: string; count: number }> } {
  if (!Array.isArray(companies) || !companies.length || new Set(companies).size !== companies.length ||
    companies.some((company) => !/^[A-Za-z0-9]{1,10}$/.test(company))) throw new Error('Explicit company scope required');
  // Lifecycle requires complete invoice and payment ledgers; callers cannot omit the source control boundary.
  if (!Array.isArray(invoiceOptions.controls) || !invoiceOptions.controls.length) {
    throw new Error('Complete invoice ledger controls required');
  }
  calculateInvoiced(invoiceRows, invoiceOptions);
  validatePaymentCompleteness(paymentRows, paymentOptions);
  const completePaymentCompanies = new Set(paymentOptions.complete_companies);
  if (invoiceRows.some((row) => !completePaymentCompanies.has(row.company_code)) ||
    paymentRows.some((row) => !completePaymentCompanies.has(row.company_code))) {
    throw new Error('Payment source coverage is missing for an invoice company');
  }
  calculatePaid(paymentRows, paymentOptions.currency_decimals);
  const selected = new Set(companies);
  const invoiceLines = new Map<string, InvoiceRow>();
  for (const row of invoiceRows) invoiceLines.set(JSON.stringify([row.company_code, row.document_key, row.line_key]), row);

  const documents = new Map<string, InvoiceDocument>();
  for (const row of invoiceRows) {
    if (!selected.has(row.company_code)) continue;
    const source = row.event_kind === 'REVERSAL'
      ? invoiceLines.get(JSON.stringify([row.company_code, row.reversal_document, row.reversal_line])) : row;
    if (!source || source.event_kind !== 'INVOICE') continue; // Credit memos and their reversals have no payment status.
    const document = row.event_kind === 'REVERSAL' ? row.reversal_document : row.document_key;
    const key = JSON.stringify([row.company_code, document]);
    const found = documents.get(key) ?? {
      origins: new Map<'PO' | 'NON_PO', Decimal>(), currency: row.currency_document,
      reversed: false, first_date: row.posting_date,
    };
    if (found.currency !== row.currency_document) throw new Error('Invoice document lines must share one document currency');
    found.origins.set(row.origin, addDecimal(found.origins.get(row.origin) ?? parseDecimal('0'), parseDecimal(row.net_document)));
    found.reversed ||= row.event_kind === 'REVERSAL';
    if (row.event_kind !== 'REVERSAL' && row.posting_date < found.first_date) found.first_date = row.posting_date;
    documents.set(key, found);
  }

  const inRange = (day: string): boolean => (invoiceOptions.date_from === undefined || day >= invoiceOptions.date_from) &&
    (invoiceOptions.date_to === undefined || day <= invoiceOptions.date_to);
  for (const [key, document] of documents) if (!inRange(document.first_date)) documents.delete(key);

  const settled = new Map<string, Map<string, Decimal>>();
  const mismatched = new Set<string>();
  const downPayments = new Map<string, number>();
  for (const row of paymentRows) {
    if (typeof row.invoice_key !== 'string' || typeof row.net_document !== 'string' ||
      !['CASH_PAYMENT', 'DOWN_PAYMENT', 'CLEARING', 'CREDIT_OFFSET'].includes(row.entry_type) ||
      !['Y', 'N'].includes(row.reversal) || !/^[A-Z]{3}$/.test(row.currency_document)) {
      throw new Error('Invalid lifecycle payment row');
    }
    const places = paymentOptions.currency_decimals[row.currency_document];
    if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error(`Unsupported currency precision: ${row.currency_document}`);
    const net = parseDecimal(row.net_document);
    toFixedDecimal(net, places);
    if (net.coefficient < 0n) throw new Error('Payment net amount must be unsigned');
    if ((row.entry_type === 'DOWN_PAYMENT') !== (row.invoice_key === '')) throw new Error('Invoice reference required except for down payments');
    if (!selected.has(row.company_code)) continue;
    if (row.entry_type === 'DOWN_PAYMENT') {
      if (!inRange(row.payment_date)) continue;
      downPayments.set(row.company_code, (downPayments.get(row.company_code) ?? 0) + (row.reversal === 'Y' ? -1 : 1));
      continue;
    }
    if (!row.invoice_key) throw new Error('Invoice reference required except for down payments');
    const documentKey = JSON.stringify([row.company_code, row.invoice_key]);
    const document = documents.get(documentKey);
    if (document && row.currency_document !== document.currency) mismatched.add(documentKey);
    const currencyKey = `${row.entry_type === 'CASH_PAYMENT' ? 'CASH' : 'OTHER'}\0${row.currency_document}`;
    const byCurrency = settled.get(documentKey) ?? new Map<string, Decimal>();
    const sign = paymentSign(row);
    const signed = { ...net, coefficient: net.coefficient * sign };
    byCurrency.set(currencyKey, addDecimal(byCurrency.get(currencyKey) ?? parseDecimal('0'), signed));
    settled.set(documentKey, byCurrency);
  }

  const groups = new Map<string, { company_code: string; origin: 'PO' | 'NON_PO'; status: PaymentStatus;
    currency: string; count: number; net: Decimal }>();
  for (const [documentKey, item] of documents) {
    const [company_code] = JSON.parse(documentKey) as [string, string];
    const net = [...item.origins.values()].reduce((sum, value) => addDecimal(sum, value), parseDecimal('0'));
    const payments = settled.get(documentKey) ?? new Map<string, Decimal>();
    const cash = payments.get(`CASH\0${item.currency}`) ?? parseDecimal('0');
    const other = payments.get(`OTHER\0${item.currency}`) ?? parseDecimal('0');
    const totalSettled = addDecimal(cash, other);
    const status: PaymentStatus = mismatched.has(documentKey) ? 'CURRENCY_MISMATCH'
      : item.reversed && compareDecimal(net, parseDecimal('0')) === 0 ? 'REVERSED'
      : compareDecimal(totalSettled, parseDecimal('0')) <= 0 ? 'UNPAID'
        : compareDecimal(totalSettled, net) < 0 ? 'PARTIALLY_SETTLED'
          : compareDecimal(cash, parseDecimal('0')) > 0 ? 'PAID' : 'SETTLED_WITHOUT_CASH';
    for (const [origin, amount] of item.origins) {
      const key = JSON.stringify([company_code, origin, status, item.currency]);
      const group = groups.get(key) ?? { company_code, origin, status, currency: item.currency, count: 0, net: parseDecimal('0') };
      group.count += 1;
      group.net = addDecimal(group.net, amount);
      groups.set(key, group);
    }
  }
  const result = [...groups.values()].sort((a, b) => compareText(a.company_code, b.company_code) ||
    compareText(a.origin, b.origin) || compareText(a.status, b.status) || compareText(a.currency, b.currency)).map((group) => ({
      company_code: group.company_code, origin: group.origin, status: group.status, currency: group.currency,
      invoice_count: group.count, document_net: fixedAmount(group.net, group.currency, paymentOptions.currency_decimals),
    }));
  return { groups: result, down_payments: [...downPayments].sort(([a], [b]) => compareText(a, b)).map(([company_code, count]) => ({ company_code, count })) };
}

export function calculateLifecycle(
  poRows: OpenCommitmentRow[], poOptions: OpenCommitmentOptions,
  invoiceRows: InvoiceRow[], invoiceOptions: InvoiceOptions,
  paymentRows: PaymentStatusRow[], paymentOptions: PaymentStatusOptions,
): LifecycleResult {
  const payments = calculatePaymentStatuses(invoiceRows, invoiceOptions, paymentRows, paymentOptions, poOptions.companies);
  return {
    po_line_statuses: calculatePoLineStatuses(poRows, poOptions),
    payment_statuses: payments.groups,
    down_payments: payments.down_payments,
  };
}
