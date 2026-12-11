import { addDecimal, parseDecimal, toFixedDecimal } from './decimal.ts';

export type PaidClass = 'VENDOR_PAYMENT' | 'NON_CASH_21' | 'UNCLASSIFIED' | 'DOWN_PAYMENT';

export interface PaidGroup {
  basis: 'DOCUMENT' | 'LOCAL';
  company_code: string;
  currency: string;
  entry_class: PaidClass;
  month: string;
  total: string;
  row_keys: string[];
}

interface PaymentRow {
  company_code: string;
  payment_key: string;
  line_key: string;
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

interface GroupAccumulator extends Omit<PaidGroup, 'total'> {
  amount: ReturnType<typeof parseDecimal>;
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

function classify(row: PaymentRow): PaidClass | undefined {
  if (row.document_type === 'ZR') return undefined;
  if (row.entry_type === 'DOWN_PAYMENT') {
    return row.document_type === 'ZP' || row.document_type === 'KZ' ? 'DOWN_PAYMENT' : undefined;
  }
  if (row.entry_type === 'CASH_PAYMENT') {
    return row.document_type === 'ZP' || row.document_type === 'KZ' ? 'VENDOR_PAYMENT' : undefined;
  }
  if (row.posting_key === '21') return 'NON_CASH_21';
  if (row.entry_type === 'CLEARING') return 'UNCLASSIFIED';
  return undefined;
}

export function calculatePaid(rows: PaymentRow[], currencyDecimals: Record<string, number>): { groups: PaidGroup[] } {
  const groups = new Map<string, GroupAccumulator>();
  const seen = new Set<string>();

  for (const row of rows) {
    if (fields.some((field) => typeof row[field] !== 'string')) throw new Error('Paid row is missing a required text field');
    if (!/^[A-Za-z0-9]{1,10}$/.test(row.company_code) || !/^\d{1,20}$/.test(row.payment_key) || !/^\d{1,3}$/.test(row.line_key)) {
      throw new Error('Paid row key is invalid');
    }
    const rowKey = `${row.payment_key}/${row.line_key}`;
    const uniqueKey = `${row.company_code}/${rowKey}`;
    if (seen.has(uniqueKey)) throw new Error('Duplicate Paid row key');
    seen.add(uniqueKey);
    const day = validDate(row.payment_date);
    if (!['Y', 'N'].includes(row.reversal)) throw new Error('Paid reversal flag must be Y or N');
    if (!['S', 'H'].includes(row.debit_credit)) throw new Error('Paid debit/credit indicator must be S or H');
    if (!/^[A-Z]{3}$/.test(row.currency_document) || !/^[A-Z]{3}$/.test(row.currency_local)) {
      throw new Error('Paid source currency is invalid');
    }
    const entryClass = classify(row);
    if (!entryClass) continue;
    const sign = entryClass === 'VENDOR_PAYMENT' || entryClass === 'DOWN_PAYMENT'
      ? row.reversal === 'Y' ? -1 : 1
      : entryClass === 'NON_CASH_21' ? row.debit_credit === 'S' ? 1 : -1
        : row.debit_credit === 'H' ? 1 : -1;

    for (const [basis, currency, amountText] of [
      ['DOCUMENT', row.currency_document, row.gross_document],
      ['LOCAL', row.currency_local, row.gross_local],
    ] as const) {
      const places = currencyDecimals[currency];
      if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error(`Unsupported currency precision: ${currency}`);
      const amount = parseDecimal(amountText);
      const signed = sign < 0 ? { ...amount, coefficient: -amount.coefficient } : amount;
      const key = [basis, row.company_code, currency, entryClass, day.slice(0, 7)].join('|');
      const current = groups.get(key);
      if (current) {
        current.amount = addDecimal(current.amount, signed);
        current.row_keys.push(rowKey);
      } else {
        groups.set(key, {
          basis,
          company_code: row.company_code,
          currency,
          entry_class: entryClass,
          month: day.slice(0, 7),
          row_keys: [rowKey],
          amount: signed,
        });
      }
    }
  }

  const order: Record<string, number> = { DOCUMENT: 0, LOCAL: 1 };
  const result = [...groups.values()].sort((a, b) =>
    order[a.basis] - order[b.basis] || a.company_code.localeCompare(b.company_code) ||
    a.currency.localeCompare(b.currency) || a.entry_class.localeCompare(b.entry_class) || a.month.localeCompare(b.month),
  ).map(({ amount, ...group }) => ({ ...group, total: toFixedDecimal(amount, currencyDecimals[group.currency]!) }));
  return { groups: result };
}
