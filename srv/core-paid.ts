import cds from '@sap/cds';
import { calculatePaidDetails } from './measures/paid.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';

const PAYMENT_TYPES = new Set(['ZP', 'KZ']);
const INVOICE_KEYS = new Set(['31', '32']);

const sapDay = (value: unknown): string => {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text) || text === '00000000') throw new Error('Paid posting date is missing or invalid');
  const day = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day) throw new Error('Paid posting date is invalid');
  return day;
};

const headerKey = (row: any) => `${row.BUKRS}\0${row.GJAHR}\0${row.BELNR}`;
const docKey = (row: any) => `${row.BUKRS}\0${row.BELNR}`;

function reversalHeaders(headers: any[]): Set<string> {
  const byNumber = new Map<string, any[]>();
  for (const row of headers) byNumber.set(docKey(row), [...(byNumber.get(docKey(row)) ?? []), row]);
  const reversed = new Set<string>();
  for (const row of headers) {
    if (!row.STBLG || !PAYMENT_TYPES.has(String(row.BLART ?? ''))) continue;
    const candidates = byNumber.get(`${row.BUKRS}\0${row.STBLG}`) ?? [];
    const sameYear = candidates.filter((candidate) => candidate.GJAHR === row.GJAHR);
    const target = sameYear.length === 1 ? sameYear[0] : candidates.length === 1 ? candidates[0] : undefined;
    if (!target) throw new Error('Paid reversal reference has no document in the load');
    const rowDate = sapDay(row.BUDAT);
    const targetDate = sapDay(target.BUDAT);
    if (targetDate < rowDate || (targetDate === rowDate && String(target.BELNR) < String(row.BELNR))) {
      reversed.add(headerKey(row));
    }
  }
  return reversed;
}

function externalAmount(value: unknown, currency: string, decimals: Record<string, number>): string {
  const places = decimals[currency] ?? 2;
  if (!Number.isInteger(places) || places < 0 || places > 6) throw new Error(`Unsupported Paid currency precision: ${currency}`);
  return toFixedDecimal(shiftDecimal(parseDecimal(String(value)), 2 - places), places);
}

export async function buildPaid(db: any, load_id: string): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where(
    table === 'TCURX' ? { load_id } : { load_id, MANDT: load.client },
  ));
  const [open, cleared, headers, companies, currencies, postingKeys] = await Promise.all([
    read('BSIK'), read('BSAK'), read('BKPF'), read('T001'), read('TCURX'), read('TBSL'),
  ]);
  const headerByKey = new Map<string, any>();
  const headerKeys = new Set<string>();
  for (const header of headers) {
    if (headerKeys.has(headerKey(header))) throw new Error('Duplicate Paid accounting document header');
    headerKeys.add(headerKey(header));
    headerByKey.set(headerKey(header), header);
  }
  const reversed = reversalHeaders(headers);
  const localCurrency = Object.fromEntries(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const decimals = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const paymentKey = new Map(postingKeys.map((row: any) => [row.BSCHL, row.XZAHL === 'X']));
  const seen = new Set<string>();
  const rows = [...open, ...cleared].map((item: any) => {
    const unique = `${item.BUKRS}\0${item.GJAHR}\0${item.BELNR}\0${item.BUZEI}`;
    if (seen.has(unique)) throw new Error('A Paid vendor item is both open and cleared');
    seen.add(unique);
    const header = headerByKey.get(headerKey(item));
    if (!header) throw new Error('Paid vendor item has no accounting document header');
    const documentType = String(header.BLART ?? '');
    const specialGl = String(item.UMSKZ ?? '');
    let entry_type: string;
    if (PAYMENT_TYPES.has(documentType)) {
      if (specialGl === 'A') entry_type = 'DOWN_PAYMENT';
      else if (specialGl === 'F') entry_type = 'DOWN_PAYMENT_REQUEST';
      else if (specialGl) throw new Error('Paid special G/L code is not mapped');
      else if (paymentKey.get(item.BSCHL) === true) entry_type = 'CASH_PAYMENT';
      else entry_type = INVOICE_KEYS.has(String(item.BSCHL)) ? 'INVOICE' : 'CLEARING';
    } else if (String(item.BSCHL) === '21') entry_type = 'CREDIT_OFFSET';
    else if (INVOICE_KEYS.has(String(item.BSCHL))) entry_type = 'INVOICE';
    else entry_type = 'CLEARING';
    const documentCurrency = String(item.WAERS ?? '');
    const local = localCurrency[item.BUKRS];
    if (!/^[A-Z]{3}$/.test(documentCurrency) || !/^[A-Z]{3}$/.test(local ?? '')) throw new Error('Paid currency is missing or invalid');
    return {
      company_code: item.BUKRS,
      payment_key: item.BELNR,
      line_key: item.BUZEI,
      payment_date: sapDay(header.BUDAT),
      document_type: documentType,
      posting_key: item.BSCHL,
      debit_credit: item.SHKZG,
      entry_type,
      reversal: reversed.has(headerKey(item)) ? 'Y' : 'N',
      gross_document: externalAmount(item.WRBTR, documentCurrency, decimals),
      currency_document: documentCurrency,
      gross_local: externalAmount(item.DMBTR, local, decimals),
      currency_local: local,
    };
  });
  const { items } = calculatePaidDetails(rows, decimals);
  const entries = items.map((item) => ({
    load_id,
    company_code: item.company_code,
    basis: item.basis,
    currency: item.currency,
    month: item.month,
    entry_class: item.entry_class,
    payment_key: item.payment_key,
    line_key: item.line_key,
    amount: item.amount,
  }));
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.PaidLines').entries(entries));
  });
}
