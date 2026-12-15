import cds from '@sap/cds';
import { knownSource } from './load-source.ts';
import { distinctNumbers, inBlocks, PO_BLOCK } from './raw-blocks.ts';
import { calculateReceivedEvent } from './measures/received.ts';
import { addDecimal, parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { addTo } from './group.ts';

const date = (value: string, label: string): string => {
  if (!/^\d{8}$/.test(value) || value === '00000000') throw new Error(`Received ${label} is invalid`);
  const result = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  if (Number.isNaN(Date.parse(`${result}T00:00:00Z`)) || new Date(`${result}T00:00:00Z`).toISOString().slice(0, 10) !== result) {
    throw new Error(`Received ${label} is invalid`);
  }
  return result;
};

function factorDate(value: string): string {
  if (!/^\d{8}$/.test(value)) throw new Error('Received TCURF date is invalid');
  const inverted = 99_999_999 - Number(value);
  if (!Number.isInteger(inverted)) throw new Error('Received TCURF date is invalid');
  return date(String(inverted).padStart(8, '0'), 'TCURF date');
}

function currencyPlaces(currency: string, places: Record<string, unknown>): number {
  if (!(currency in places)) return 2;
  const raw = places[currency];
  if (!(typeof raw === 'number' || (typeof raw === 'string' && /^\d+$/.test(raw)))) {
    throw new Error('Received currency precision is unsupported');
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 6) throw new Error('Received currency precision is unsupported');
  return value;
}

function requireIdentity(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    throw new Error(`Received ${label} is missing or malformed`);
  }
  return value;
}

export interface ReceivedControl {
  company_code: string; period: string; basis: string; currency: string; lines: number; total: string;
}

/** Build Received CORE from the RAW rows of one load (synthetic or a real extract); foreign conversion has no missing-factor fallback. */
export async function buildReceived(db: any, load_id: string, categories: string[] = ['F'], options: { block?: number } = {}): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  if (!categories.length || categories.some((category) => !['F', 'K', 'L'].includes(category))) {
    throw new Error('Received categories must be a nonempty subset of F, K and L');
  }
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: load.source, MANDT: load.client }));
  const [headers, companies, factors, currencies] = await Promise.all([
    read('EKKO'), read('T001'), read('TCURF'),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
  ]);
  const orders = new Map(headers.map((row: any) => [row.EBELN, row]));
  const companyCurrency = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const places = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const byPair = new Map<string, any[]>();
  for (const factor of factors) {
    const key = `${factor.KURST}\0${factor.FCURR}\0${factor.TCURR}`;
    addTo(byPair, key, factor);
  }
  // Receipts (goods-receipt history) and the items they belong to are read per block of PO numbers and written per block inside one
  // transaction: a rule that fails anywhere still leaves nothing behind, and memory holds one block of raw rows.
  const numbers = await distinctNumbers(db, 'EKBE', { load_id, source: load.source, MANDT: load.client, VGABE: '1' });
  await db.tx(async (tx: any) => {
    for (const block of inBlocks(numbers, options.block ?? PO_BLOCK)) {
      const [items, events] = await Promise.all([
        tx.run(SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: block } })),
        tx.run(SELECT.from('jod.raw.EKBE').where({ load_id, source: load.source, MANDT: load.client, VGABE: '1', EBELN: { in: block } })),
      ]);
      const poItems = new Map(items.map((row: any) => [`${row.EBELN}\0${row.EBELP}`, row]));
      const rows: Record<string, unknown>[] = [];
      for (const event of events) {
        const orderKey = requireIdentity(event.EBELN, 'PO key');
        const order = orders.get(orderKey) as any;
        if (!order) throw new Error('Received event has no PO header');
        if (!categories.includes(order.BSTYP)) continue;
        const lineKey = requireIdentity(event.EBELP, 'PO line key');
        const item = poItems.get(`${orderKey}\0${lineKey}`) as any;
        if (!item) throw new Error('Received event has no PO item');
        const localCurrency = companyCurrency.get(order.BUKRS) as string | undefined;
        if (!localCurrency || !/^[A-Z]{3}$/.test(localCurrency) || !/^[A-Z]{3}$/.test(order.WAERS)) {
          throw new Error('Received company or PO currency is missing');
        }
        if (!event.HSWAE || !/^[A-Z]{3}$/.test(event.HSWAE)) throw new Error('Received local event currency is missing');
        // The reference collector excludes explicit company-currency mismatches before valuation.
        if (event.HSWAE !== localCurrency) continue;
        const yearKey = requireIdentity(event.GJAHR, 'fiscal year key');
        const receiptKey = requireIdentity(event.BELNR, 'receipt document key');
        const receiptLine = requireIdentity(event.BUZEI, 'receipt line key');
        const accountAssignment = requireIdentity(event.ZEKKN, 'account-assignment key');
        if (!['S', 'H'].includes(event.SHKZG)) throw new Error('Received debit/credit indicator is invalid');
        const documentPlaces = currencyPlaces(order.WAERS, places);
        const localPlaces = currencyPlaces(localCurrency, places);
        const price = shiftDecimal(parseDecimal(String(item.NETPR)), 2 - documentPlaces);
        const documentDate = date(String(order.BEDAT), 'PO date');
        const input: any = {
          quantity: String(event.BPMNG), net_price: toFixedDecimal(price, Math.max(price.scale, documentPlaces)),
          price_unit: String(item.PEINH), currency_document: order.WAERS, currency_local: localCurrency,
          currency_decimals: { [order.WAERS]: documentPlaces, [localCurrency]: localPlaces }, shkzg: event.SHKZG,
        };
        if (order.WAERS !== localCurrency) {
          const matching = (byPair.get(`M\0${order.WAERS}\0${localCurrency}`) ?? []).map((factor: any) => ({
            factor, valid: factorDate(String(factor.GDATU)),
          })).filter(({ valid }) => valid <= documentDate).sort((a, b) => b.valid.localeCompare(a.valid));
          if (!matching.length) throw new Error('Received PO has no rate-type-M factors valid on its PO date');
          if (matching.length > 1 && matching[0].valid === matching[1].valid) throw new Error('Received PO has ambiguous TCURF factors');
          const found = matching[0].factor;
          input.exchange_rate = String(order.WKURS);
          input.from_factor = String(found.FFACT);
          input.to_factor = String(found.TFACT);
        }
        const valued = calculateReceivedEvent(input);
        rows.push({ load_id, company_code: order.BUKRS, document_key: orderKey, line_key: lineKey,
          year_key: yearKey, receipt_key: receiptKey, receipt_line: receiptLine,
          account_assignment: accountAssignment, posting_date: date(String(event.BUDAT), 'receipt posting date'),
          ...valued });
      }
      if (rows.length) await tx.run(INSERT.into('jod.core.ReceivedEvents').entries(rows));
    }
  });
}

export function receivedTotals(rows: any[]): ReceivedControl[] {
  const totals = new Map<string, ReceivedControl>();
  for (const row of rows) for (const [basis, amount, currency] of [
    ['DOCUMENT', row.amount_document, row.currency_document], ['LOCAL', row.amount_local, row.currency_local],
  ]) {
    const period = String(row.posting_date).slice(0, 7);
    const key = [row.company_code, period, basis, currency].join('\0');
    const found = totals.get(key) ?? { company_code: row.company_code, period, basis, currency, lines: 0, total: '0' };
    found.lines += 1;
    found.total = toFixedDecimal(addDecimal(parseDecimal(found.total), parseDecimal(String(amount))), 6);
    totals.set(key, found);
  }
  return [...totals.values()];
}
