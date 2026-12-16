import cds from '@sap/cds';
import { calculatePaidDetails } from './measures/paid.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { addTo } from './group.ts';
import { currencyPlaces, tcurxCompleteForLoad, type TcurxPlaces } from './source-values.ts';

const PAYMENT_TYPES = new Set(['ZP', 'KZ']);
// The document type that reverses a payment of each type, besides the payment types themselves. On QAS FY2025 every one of the 274 KZ payments
// with a reversal points to a KA document that is not earlier and points back (reciprocal links), so KA is how KZ is reversed there.
// A KA dated before its KZ is refused (it cannot be a reversal of it).
// Read from the data, not from customizing (T003 is not loaded): Finance confirms. ZP payments are reversed by ZP (962 of 962).
const REVERSAL_TYPES: Record<string, Set<string>> = { ZP: new Set(), KZ: new Set(['KA']) };
const EXCLUDED_TYPES = new Set(['ZR']);
const DOWN_PAYMENTS = new Set(['A']);
const DOWN_PAYMENT_REQUESTS = new Set(['F']);
const CREDIT_MEMO_KEYS = new Set(['21']);

const sapDay = (value: unknown): string | undefined => {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text) || text === '00000000') return undefined;
  const day = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== day) throw new Error('Paid source date is invalid');
  return day;
};

const headerKey = (row: any) => `${row.BUKRS}\0${row.GJAHR}\0${row.BELNR}`;
const itemKey = (row: any) => `${row.BUKRS}\0${row.GJAHR}\0${row.BELNR}\0${row.BUZEI}`;
const documentKey = (row: any) => `${row.BUKRS}\0${row.BELNR}`;

function reversalTarget(byNumber: Map<string, any[]>, company: string, document: string, year: string): any | undefined {
  const candidates = byNumber.get(`${company}\0${document}`) ?? [];
  const sameYear = candidates.filter((candidate) => String(candidate.GJAHR) === String(year));
  const found = sameYear.length === 1 ? sameYear[0] : sameYear.length > 1 ? undefined : candidates.length === 1 ? candidates[0] : undefined;
  if (sameYear.length > 1 || (!sameYear.length && candidates.length > 1)) throw new Error('Paid reversal reference is ambiguous in the load');
  return found;
}

interface ReversalPair { header?: any; document: string; identity: string }

function reversalPairs(headers: any[], byNumber: Map<string, any[]>): Map<string, ReversalPair> {
  const pairs = new Map<string, ReversalPair>();
  const reversalOwners = new Map<string, string>();
  for (const header of headers) {
    if (!header.STBLG || !PAYMENT_TYPES.has(String(header.BLART ?? ''))) continue;
    const target = reversalTarget(byNumber, String(header.BUKRS), String(header.STBLG), String(header.GJAHR));
    const targetType = String(target?.BLART ?? '');
    // A reversal document of a type that only reverses payments (KA) is never the payment: the payment is the original whatever the dates say.
    const reversalOnly = Boolean(target) && !PAYMENT_TYPES.has(targetType) && REVERSAL_TYPES[String(header.BLART)]?.has(targetType) === true;
    if (target && !PAYMENT_TYPES.has(targetType) && !reversalOnly) throw new Error('Paid reversal target is not a payment document');
    if (target?.STBLG && String(target.STBLG) !== String(header.BELNR)) throw new Error('Paid reversal links are contradictory');
    if (reversalOnly && String(target.STBLG ?? '') !== String(header.BELNR)) throw new Error('Paid reversal document does not link back to the payment');
    const ownDate = sapDay(header.BUDAT);
    const targetDate = target ? sapDay(target.BUDAT) : undefined;
    const reciprocal = target && String(target.STBLG ?? '') === String(header.BELNR);
    // A reversal cannot come before what it reverses: a KA dated earlier than its KZ is wrong data, not a payment reversing a document.
    if (reversalOnly && ownDate && targetDate && targetDate < ownDate) throw new Error('Paid reversal document is dated before its payment');
    const isReversing = reversalOnly ? false : ownDate && targetDate
      ? targetDate < ownDate || (targetDate === ownDate && String(target.BELNR) < String(header.BELNR))
      : Boolean(reciprocal && !ownDate && targetDate);
    const original = isReversing ? target : header;
    const reversal = isReversing ? header : target;
    const key = headerKey(original);
    const reversalKey = reversal ? headerKey(reversal) : `${header.BUKRS}\0${header.GJAHR}\0${header.STBLG}`;
    const pair: ReversalPair = { header: reversal, document: String(reversal?.BELNR ?? header.STBLG), identity: reversalKey };
    const owner = reversalOwners.get(reversalKey);
    if (owner && owner !== key) throw new Error('Paid reversal document is linked to multiple payments');
    reversalOwners.set(reversalKey, key);
    const previous = pairs.get(key);
    if (previous && previous.identity !== pair.identity) throw new Error('Paid payment has multiple reversal targets');
    pairs.set(key, pair);
  }
  return pairs;
}

function externalAmount(value: unknown, currency: string, decimals: TcurxPlaces, tcurxComplete: boolean): string {
  const places = currencyPlaces(currency, decimals, tcurxComplete);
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
  const byNumber = new Map<string, any[]>();
  for (const header of headers) {
    if (headerByKey.has(headerKey(header))) throw new Error('Duplicate Paid accounting document header');
    headerByKey.set(headerKey(header), header);
    addTo(byNumber, documentKey(header), header);
  }
  const pairs = reversalPairs(headers, byNumber);
  const reversalHeaders = new Set([...pairs.values()].filter((pair) => pair.header).map((pair) => headerKey(pair.header)));
  const localCurrency = Object.fromEntries(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const decimals: Record<string, unknown> = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const paymentKey = new Map(postingKeys.map((row: any) => [String(row.BSCHL), row.XZAHL === 'X']));
  const source = [...open, ...cleared];
  const itemsByDocument = new Map<string, any[]>();
  const clearedBy = new Map<string, any[]>();
  const seen = new Set<string>();
  for (const item of source) {
    if (seen.has(itemKey(item))) throw new Error('A Paid vendor item is both open and cleared');
    seen.add(itemKey(item));
    if (!headerByKey.has(headerKey(item))) throw new Error('Paid vendor item has no accounting document header');
    addTo(itemsByDocument, headerKey(item), item);
    const when = sapDay(item.AUGDT);
    if (item.AUGBL && when) {
      const year = when.slice(0, 4);
      const key = `${item.BUKRS}\0${year}\0${item.AUGBL}`;
      addTo(clearedBy, key, item);
    }
  }
  const rows: any[] = [];
  const addRow = (item: any, header: any, entry_type: string, eventDate: string, reversal: boolean, eventKey: string) => {
    const documentCurrency = String(item.WAERS ?? '');
    const local = localCurrency[item.BUKRS];
    if (!/^[A-Z]{3}$/.test(documentCurrency) || !/^[A-Z]{3}$/.test(local ?? '')) throw new Error('Paid currency is missing or invalid');
    rows.push({
      company_code: item.BUKRS, payment_key: item.BELNR, line_key: item.BUZEI, source_year: String(item.GJAHR), event_key: eventKey,
      payment_date: eventDate, document_type: String(header?.BLART ?? ''), posting_key: String(item.BSCHL), debit_credit: item.SHKZG,
      entry_type, reversal: reversal ? 'Y' : 'N', gross_document: externalAmount(item.WRBTR, documentCurrency, decimals, tcurxComplete),
      currency_document: documentCurrency, gross_local: externalAmount(item.DMBTR, local, decimals, tcurxComplete), currency_local: local,
    });
  };

  // Reversed payments contribute their original source line twice: once on posting and once on the
  // linked reversal date. The reversal document's own amount and line key never replace the source.
  for (const [originalKey, pair] of pairs) {
    const original = headerByKey.get(originalKey)!;
    const posted = sapDay(original.BUDAT);
    const reversed = pair.header ? sapDay(pair.header.BUDAT) : undefined;
    const originalItems = (itemsByDocument.get(originalKey) ?? []).filter((item) => {
      const special = String(item.UMSKZ ?? '');
      return (paymentKey.get(String(item.BSCHL)) === true && !special) || (DOWN_PAYMENTS.has(special) && item.SHKZG === 'S');
    });
    const fallback = originalItems.map((item) => sapDay(item.AUGDT)).find(Boolean);
    const undo = reversed ?? fallback;
    for (const item of originalItems) {
      const downPayment = DOWN_PAYMENTS.has(String(item.UMSKZ ?? ''));
      if (!posted) throw new Error('Paid posting date is missing or invalid');
      const entry = downPayment ? 'DOWN_PAYMENT' : 'CASH_PAYMENT';
      addRow(item, original, entry, posted, false, String(original.BELNR));
      if (!undo) throw new Error('Paid reversal date is missing');
      addRow(item, original, entry, undo, true, pair.document);
    }
  }

  // Non-reversed cash and down payments follow the pinned admission and event-date rules.
  for (const header of headers) {
    const key = headerKey(header);
    if (!PAYMENT_TYPES.has(String(header.BLART ?? '')) || pairs.has(key) || reversalHeaders.has(key)) continue;
    const posted = sapDay(header.BUDAT);
    for (const item of itemsByDocument.get(key) ?? []) {
      const posting = String(item.BSCHL);
      const special = String(item.UMSKZ ?? '');
      if (DOWN_PAYMENT_REQUESTS.has(special)) continue;
      if (DOWN_PAYMENTS.has(special) && item.SHKZG === 'S') {
        if (!posted) throw new Error('Paid posting date is missing or invalid');
        addRow(item, header, 'DOWN_PAYMENT', posted, false, String(header.BELNR));
        continue;
      }
      if (special || paymentKey.get(posting) !== true) continue;
      // Open payments on account have neither clearing nor explicit invoice evidence (P8).
      if (!item.AUGBL && !item.REBZG) continue;
      const when = item.REBZG ? posted : sapDay(item.AUGDT) ?? posted;
      if (!when) throw new Error('Paid posting date is missing or invalid');
      addRow(item, header, 'CASH_PAYMENT', when, false, String(header.BELNR));
    }
  }

  // Cleared items describe settlements. The clearing document's own line and special G/L lines
  // are excluded; cash payments retain only their own amount, while other signed rows stay separate.
  for (const [groupKey, items] of clearedBy) {
    const [company, year, clearing] = groupKey.split('\0');
    const clearingKey = `${company}\0${year}\0${clearing}`;
    const clearingHeader = headerByKey.get(clearingKey);
    const clearingType = String(clearingHeader?.BLART ?? '');
    if (EXCLUDED_TYPES.has(clearingType) || pairs.has(clearingKey) || reversalHeaders.has(clearingKey)) continue;
    const ownPayment = (clearingHeader ? itemsByDocument.get(headerKey(clearingHeader)) ?? [] : [])
      .filter((item) => paymentKey.get(String(item.BSCHL)) === true && !item.UMSKZ);
    const ownCurrencies = new Set(ownPayment.map((item) => String(item.WAERS)));
    const when = sapDay(items[0].AUGDT);
    if (!when) continue;
    for (const item of items) {
      if (String(item.BELNR) === clearing && String(item.GJAHR) === String(year)) continue;
      if (item.UMSKZ || (PAYMENT_TYPES.has(clearingType) && ownPayment.length &&
          (!ownCurrencies.has(String(item.WAERS)) || !CREDIT_MEMO_KEYS.has(String(item.BSCHL))))) continue;
      addRow(item, clearingHeader, 'CLEARING', when, false, clearing);
    }
  }

  // TCURX lists only the currencies that are NOT two places (EUR has no row), so a currency used here without a row has 2 places.
  // Junk rows for currencies nobody uses (QAS has keys like '11'..'14') are never looked at.
  const usedPlaces: Record<string, number> = {};
  for (const row of rows) for (const currency of [row.currency_document, row.currency_local]) usedPlaces[currency] = currencyPlaces(currency, decimals, tcurxComplete);
  const { items } = calculatePaidDetails(rows, usedPlaces);
  const entries = items.map((item) => ({
    load_id, company_code: item.company_code, basis: item.basis, currency: item.currency, month: item.month,
    entry_class: item.entry_class, source_year: item.source_year, payment_key: item.payment_key, line_key: item.line_key,
    event_key: item.event_key, amount: item.amount,
  }));
  await db.tx(async (tx: any) => {
    if (entries.length) await tx.run(INSERT.into('jod.core.PaidLines').entries(entries));
  });
}
