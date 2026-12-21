import { addDecimal, parseDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

export type PaidClass = 'VENDOR_PAYMENT' | 'NON_CASH_21' | 'UNCLASSIFIED' | 'DOWN_PAYMENT';

export interface PaidGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  month: string;
  paid_total?: string;
  classes: PaidClassTotal[];
}

export interface PaidClassTotal {
  entry_class: PaidClass;
  total: string;
  row_keys: string[];
}

export interface PaidDetail {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  month: string;
  entry_class: PaidClass;
  payment_key: string;
  line_key: string;
  source_year: string;
  event_key: string;
  amount: string;
}

export interface PaymentRow {
  company_code: string;
  payment_key: string;
  line_key: string;
  source_year?: string;
  event_key?: string;
  payment_date: string;
  document_type: string;
  posting_key: string;
  debit_credit: string;
  entry_type: string;
  reversal: string;
  gross_document: string;
  currency_document: string;
  gross_local: string;
  currency_local: string;
}

interface ClassAccumulator {
  amount: Decimal;
  row_keys: string[];
}

interface GroupAccumulator extends Omit<PaidGroup, 'paid_total' | 'classes'> {
  paid_amount: Decimal;
  hasMonthlyPaidSource: boolean;
  classes: Map<PaidClass, ClassAccumulator>;
}

const fields = [
  'company_code', 'payment_key', 'line_key', 'payment_date', 'document_type', 'posting_key', 'debit_credit', 'entry_type',
  'reversal', 'gross_document', 'currency_document', 'gross_local', 'currency_local',
] as const;

function validDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Paid payment date must be YYYY-MM-DD');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Paid payment date is invalid');
  }
  return value;
}

/** The entry class of a Paid source row, or undefined when the row is not counted (shared with the CORE build). */
export function classifyPaidRow(row: PaymentRow): PaidClass | undefined {
  if (row.document_type === 'ZR') return undefined;
  if (row.entry_type === 'DOWN_PAYMENT_REQUEST') return undefined;
  if (row.posting_key === '21') return 'NON_CASH_21';
  if (row.entry_type === 'DOWN_PAYMENT') {
    return row.document_type === 'ZP' || row.document_type === 'KZ' ? 'DOWN_PAYMENT' : undefined;
  }
  if (row.entry_type === 'CASH_PAYMENT') {
    return row.document_type === 'ZP' || row.document_type === 'KZ' ? 'VENDOR_PAYMENT' : undefined;
  }
  if (row.entry_type === 'CLEARING') return 'UNCLASSIFIED';
  return undefined;
}

/** The sign a row's source amount carries in its class (shared with the CORE build). */
export function paidRowSign(row: PaymentRow, entryClass: PaidClass): number {
  return entryClass === 'VENDOR_PAYMENT' || entryClass === 'DOWN_PAYMENT'
    ? row.reversal === 'Y' ? -1 : 1
    : entryClass === 'NON_CASH_21' ? row.debit_credit === 'S' ? 1 : -1
      : row.debit_credit === 'H' ? 1 : -1;
}

function calculatePaidInternal(rows: PaymentRow[], currencyDecimals: Record<string, number>): { groups: PaidGroup[]; items: PaidDetail[] } {
  const groups = new Map<string, GroupAccumulator>();
  const seen = new Map<string, PaymentRow>();
  const items: PaidDetail[] = [];

  for (const row of rows) {
    if (fields.some((field) => typeof row[field] !== 'string')) throw new Error('Paid row is missing a required text field');
    if (!/^[A-Za-z0-9]{1,10}$/.test(row.company_code) || !/^\d{1,20}$/.test(row.payment_key) || !/^\d{1,3}$/.test(row.line_key)) {
      throw new Error('Paid row key is invalid');
    }
    const rowKey = `${row.payment_key}/${row.line_key}`;
    const uniqueKey = `${row.company_code}/${row.source_year ?? ''}/${rowKey}/${row.event_key ?? row.payment_key}`;
    const earlier = seen.get(uniqueKey);
    if (earlier) {
      // Codes, dates and flags only: enough to tell which two rules produced the same row.
      const describe = (r: PaymentRow): string => `${r.entry_type} on a ${r.document_type} document, reversal ${r.reversal}, dated ${r.payment_date}`;
      throw new Error(`Duplicate Paid row key: company ${row.company_code}, ${describe(earlier)}, and ${describe(row)}; event key ${
        (row.event_key ?? row.payment_key) === row.payment_key ? 'is' : 'is not'} the payment key`);
    }
    seen.set(uniqueKey, row);
    const day = validDate(row.payment_date);
    if (!['Y', 'N'].includes(row.reversal)) throw new Error('Paid reversal flag must be Y or N');
    if (!['S', 'H'].includes(row.debit_credit)) throw new Error('Paid debit/credit indicator must be S or H');
    if (!/^[A-Z]{3}$/.test(row.currency_document) || !/^[A-Z]{3}$/.test(row.currency_local)) {
      throw new Error('Paid source currency is invalid');
    }
    const entryClass = classifyPaidRow(row);
    if (!entryClass) continue;
    const sign = paidRowSign(row, entryClass);

    for (const [basis, currency, amountText] of [
      ['DOCUMENT', row.currency_document, row.gross_document],
      ['LOCAL', row.currency_local, row.gross_local],
    ] as const) {
      const places = currencyDecimals[currency];
      if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error(`Unsupported currency precision: ${currency}`);
      const amount = parseDecimal(amountText);
      if (amount.coefficient < 0n) throw new Error('Paid source amounts must be unsigned magnitudes');
      toFixedDecimal(amount, places);
      const signed = sign < 0 ? { ...amount, coefficient: -amount.coefficient } : amount;
      items.push({ basis, company_code: row.company_code, currency, month: day.slice(0, 7), entry_class: entryClass,
        payment_key: row.payment_key, line_key: row.line_key, source_year: row.source_year ?? '',
        event_key: row.event_key ?? row.payment_key, amount: toFixedDecimal(signed, places) });
      const key = [basis, row.company_code, currency, day.slice(0, 7)].join('|');
      let current = groups.get(key);
      if (!current) {
        current = {
          basis,
          company_code: row.company_code,
          currency,
          month: day.slice(0, 7),
          paid_amount: parseDecimal('0'),
          hasMonthlyPaidSource: false,
          classes: new Map(),
        };
        groups.set(key, current);
      }
      const classGroup = current.classes.get(entryClass);
      if (classGroup) {
        classGroup.amount = addDecimal(classGroup.amount, signed);
        classGroup.row_keys.push(rowKey);
      } else {
        current.classes.set(entryClass, { amount: signed, row_keys: [rowKey] });
      }
      if (entryClass !== 'DOWN_PAYMENT') current.hasMonthlyPaidSource = true;
      if (entryClass === 'VENDOR_PAYMENT') current.paid_amount = addDecimal(current.paid_amount, signed);
    }
  }

  const order: Record<string, number> = { DOCUMENT: 0, LOCAL: 1 };
  const result = [...groups.values()].sort((a, b) =>
    order[a.basis] - order[b.basis] || a.company_code.localeCompare(b.company_code) ||
    a.currency.localeCompare(b.currency) || a.month.localeCompare(b.month),
  ).map(({ paid_amount, hasMonthlyPaidSource, classes, ...group }) => ({
    ...group,
    ...(hasMonthlyPaidSource ? { paid_total: toFixedDecimal(paid_amount, currencyDecimals[group.currency]!) } : {}),
    classes: [...classes.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([entry_class, value]) => ({
      entry_class,
      total: toFixedDecimal(value.amount, currencyDecimals[group.currency]!),
      row_keys: value.row_keys,
    })),
  }));
  return { groups: result, items };
}

// The groups preserve the original parity contract; wiring can also publish the same validated signed rows.
export function calculatePaid(rows: PaymentRow[], currencyDecimals: Record<string, number>): { groups: PaidGroup[] } {
  return { groups: calculatePaidInternal(rows, currencyDecimals).groups };
}

export function calculatePaidDetails(rows: PaymentRow[], currencyDecimals: Record<string, number>): {
  groups: PaidGroup[]; items: PaidDetail[];
} {
  return calculatePaidInternal(rows, currencyDecimals);
}
