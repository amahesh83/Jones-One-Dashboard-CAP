import cds from '@sap/cds';
import { calculatePaidDetails, classifyPaidRow, paidRowSign, type PaidClass, type PaymentRow } from './measures/paid.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { addTo } from './group.ts';
import { paidEur, paidLineKey, type Translated } from './paid-eur.ts';
import { sapBlank, tcurxCompleteForLoad, type TcurxPlaces } from './source-values.ts';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import { assertIndicator, compositeValue, dateProblem, loadYearFor, orphanClassByGjahr, parseRawAmount, rawCurrencyPlaces, stopped, type RawContext } from './problem-values.ts';
import { contribution, type ExceptionContribution, type MeasureException } from './measure-exceptions.ts';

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

interface DaySource { table_name: string; row: any; field_name: string }

const sapDay = (value: unknown, source?: DaySource): string | undefined => {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text) || text === '00000000') return undefined;
  const ctx: RawContext = {
    company_code: source?.row?.BUKRS ? String(source.row.BUKRS) : undefined,
    table_name: source?.table_name ?? 'BKPF', field_name: source?.field_name ?? 'BUDAT',
    document: source?.row?.BELNR ? String(source.row.BELNR) : undefined,
    item: source?.row?.BUZEI ? String(source.row.BUZEI) : undefined,
  };
  // A present date in year 0000 is malformed, never a real day: only 00000000 is blank (§11.1 #3).
  // JavaScript's Date accepts 0000-01-01, so without this it would be counted as a month that never was.
  if (text.startsWith('0000')) {
    const record: ProblemRecord = {
      company_code: ctx.company_code, table_name: ctx.table_name, field_name: ctx.field_name,
      document: ctx.document, item: ctx.item, value: text,
    };
    for (const key of Object.keys(record) as (keyof ProblemRecord)[]) if (record[key] === undefined) delete record[key];
    throw new RunProblem('malformed_value', [record]);
  }
  // An unusable present date is the shared named malformed_value STOP (F7 review, DQ-16), with
  // the source row's company/document/line: never the bare sentence this helper used to throw.
  const checked = dateProblem(text, ctx);
  if (checked.kind === 'invalid') throw checked.problem;
  return checked.kind === 'ok' ? checked.iso : undefined;
};

/**
 * A down-payment line's SHKZG selects whether the row is counted, so it is validated first:
 * a blank or unknown indicator is a broken extract (unknown_code STOP naming the line), never
 * a silent drop (F7 review, DQ-13). H stays allowed and keeps the existing selection rules.
 */
const assertDownPaymentIndicator = (item: any): void => {
  if (!DOWN_PAYMENTS.has(String(item.UMSKZ ?? ''))) return;
  assertIndicator(item.SHKZG, ['S', 'H'], { company_code: String(item.BUKRS), table_name: 'BSIK/BSAK',
    field_name: 'SHKZG', document: String(item.BELNR), item: String(item.BUZEI) });
};

const headerKey = (row: any) => `${row.BUKRS}\0${row.GJAHR}\0${row.BELNR}`;
const itemKey = (row: any) => `${row.BUKRS}\0${row.GJAHR}\0${row.BELNR}\0${row.BUZEI}`;
const documentKey = (row: any) => `${row.BUKRS}\0${row.BELNR}`;
// SAP blank: null, '', all spaces. A real 0 amount stays a value.
const sourceText = (value: unknown): string => (sapBlank(value) ? '' : String(value).trim());

function reversalTarget(byNumber: Map<string, any[]>, company: string, document: string, year: string): any | undefined {
  const candidates = byNumber.get(`${company}\0${document}`) ?? [];
  const sameYear = candidates.filter((candidate) => String(candidate.GJAHR) === String(year));
  const found = sameYear.length === 1 ? sameYear[0] : sameYear.length > 1 ? undefined : candidates.length === 1 ? candidates[0] : undefined;
  if (sameYear.length > 1 || (!sameYear.length && candidates.length > 1)) throw new Error('Paid reversal reference is ambiguous in the load');
  return found;
}

interface ReversalPair { header?: any; document: string; identity: string }

function reversalPairs(headers: any[], byNumber: Map<string, any[]>, itemsByDocument: Map<string, any[]>): Map<string, ReversalPair> {
  const pairs = new Map<string, ReversalPair>();
  const reversalOwners = new Map<string, string>();
  // The original's items are cleared by its reversal (AUGBL), so a clearing link says who is who even when a date is blank.
  const clearedBy = (owner: any, other: any): boolean =>
    (itemsByDocument.get(headerKey(owner)) ?? []).some((item) => String(item.AUGBL ?? '') === String(other.BELNR));
  for (const header of headers) {
    if (!header.STBLG || !PAYMENT_TYPES.has(String(header.BLART ?? ''))) continue;
    const target = reversalTarget(byNumber, String(header.BUKRS), String(header.STBLG), String(header.GJAHR));
    const targetType = String(target?.BLART ?? '');
    // A reversal document of a type that only reverses payments (KA) is never the payment: the payment is the original whatever the dates say.
    const reversalOnly = Boolean(target) && !PAYMENT_TYPES.has(targetType) && REVERSAL_TYPES[String(header.BLART)]?.has(targetType) === true;
    if (target && !PAYMENT_TYPES.has(targetType) && !reversalOnly) throw new Error('Paid reversal target is not a payment document');
    if (target?.STBLG && String(target.STBLG) !== String(header.BELNR)) throw new Error('Paid reversal links are contradictory');
    if (reversalOnly && String(target.STBLG ?? '') !== String(header.BELNR)) throw new Error('Paid reversal document does not link back to the payment');
    const ownDate = sapDay(header.BUDAT, { table_name: 'BKPF', row: header, field_name: 'BUDAT' });
    const targetDate = target ? sapDay(target.BUDAT, { table_name: 'BKPF', row: target, field_name: 'BUDAT' }) : undefined;
    // A reversal cannot come before what it reverses: a KA dated earlier than its KZ is wrong data, not a payment reversing a document.
    if (reversalOnly && ownDate && targetDate && targetDate < ownDate) throw new Error('Paid reversal document is dated before its payment');
    // Who is the original comes from the links first (the reversal-only type, then the clearing link), never from
    // one date alone: a blank date must not flip the pair. The dates decide only when the links cannot.
    let isReversing: boolean;
    if (reversalOnly) isReversing = false;
    else if (!target) isReversing = false;
    else {
      const headerClearedByTarget = clearedBy(header, target);
      const targetClearedByHeader = clearedBy(target, header);
      if (headerClearedByTarget && targetClearedByHeader) throw new Error('Paid reversal clearing links are contradictory');
      if (headerClearedByTarget) isReversing = false;
      else if (targetClearedByHeader) isReversing = true;
      else if (ownDate && targetDate) isReversing = targetDate < ownDate || (targetDate === ownDate && String(target.BELNR) < String(header.BELNR));
      else {
        // Neither link nor date can tell the payment from its reversal: refuse rather than guess (a blank date never decides).
        // Each header keeps its own date state: a dated header is never reported as blank just because its partner is.
        throw new RunProblem('blank_mandatory_date', [
          { company_code: String(header.BUKRS), table_name: 'BKPF', field_name: 'BUDAT', document: String(header.BELNR), value: ownDate ?? '(blank)' },
          { company_code: String(target.BUKRS), table_name: 'BKPF', field_name: 'BUDAT', document: String(target.BELNR), value: targetDate ?? '(blank)' },
        ]);
      }
    }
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

function externalAmount(value: unknown, currency: string, decimals: TcurxPlaces, tcurxComplete: boolean, ctx: RawContext): string {
  // TCURX split (F7): an incomplete extract or an unusable CURRDEC is a named STOP, never a bare sentence.
  const places = rawCurrencyPlaces(currency, decimals, tcurxComplete, { ...ctx, table_name: 'TCURX', field_name: 'CURRDEC' });
  // A blank or malformed stored amount is a named STOP too (DQ-9/16), never a zero.
  return toFixedDecimal(shiftDecimal(parseRawAmount(value, ctx), 2 - places), places);
}

/** What a Paid build lists and leaves out: exception-only, no CORE row. */
export interface PaidBuild { exceptions: MeasureException[] }

export async function buildPaid(db: any, load_id: string): Promise<PaidBuild> {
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
  const localCurrency: Record<string, string> = Object.fromEntries(companies.map((row: any) => [row.BUKRS, sourceText(row.WAERS)]));
  const decimals: Record<string, unknown> = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const paymentKey = new Map(postingKeys.map((row: any) => [String(row.BSCHL), row.XZAHL === 'X']));
  const source = [...open, ...cleared];

  // Company currency is configuration: a company without one stops the build, and every company is named.
  const companyCodes = [...new Set(source.map((item: any) => String(item.BUKRS)))].sort();
  const noCompanyCurrency = companyCodes.filter((company) => !localCurrency[company]);
  if (noCompanyCurrency.length) {
    throw new RunProblem('company_currency_missing', noCompanyCurrency.map((company) => ({ company_code: company, table_name: 'T001', field_name: 'WAERS' })));
  }
  const badCompanyCurrency = companyCodes.filter((company) => !/^[A-Z]{3}$/.test(localCurrency[company]));
  if (badCompanyCurrency.length) {
    throw new RunProblem('malformed_value', badCompanyCurrency.map((company) => ({ company_code: company, table_name: 'T001', field_name: 'WAERS', value: localCurrency[company] })));
  }

  const itemsByDocument = new Map<string, any[]>();
  const clearedBy = new Map<string, any[]>();
  const seen = new Set<string>();
  const exceptions: MeasureException[] = [];
  // Window orphans (F7): a vendor line whose accounting header is not in this load is judged by
  // its own GJAHR against the load year (read once, only when an orphan is actually met).
  let paidLoadYear: string | null | undefined;
  const paidOrphanClass = async (gjahr: unknown) => {
    if (paidLoadYear === undefined) paidLoadYear = await loadYearFor(db, load_id);
    return orphanClassByGjahr(gjahr, paidLoadYear);
  };
  for (const item of source) {
    if (seen.has(itemKey(item))) throw new Error('A Paid vendor item is both open and cleared');
    seen.add(itemKey(item));
    if (!headerByKey.has(headerKey(item))) {
      const cls = await paidOrphanClass(item.GJAHR);
      const record = {
        company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name: 'BELNR',
        document: String(item.BELNR), item: String(item.BUZEI),
        value: compositeValue({ gjahr: item.GJAHR == null ? null : String(item.GJAHR) }),
      };
      if (cls === 'malformed') {
        throw new RunProblem('malformed_value', [{ ...record, field_name: 'GJAHR', value: String(item.GJAHR ?? 'blank') }]);
      }
      if (cls === 'stop') throw stopped('orphan_item', [record]);
      exceptions.push({ code: 'orphan_item', record, contributions: [] });
      continue;
    }
    addTo(itemsByDocument, headerKey(item), item);
    const when = sapDay(item.AUGDT, { table_name: 'BSIK/BSAK', row: item, field_name: 'AUGDT' });
    if (item.AUGBL && when) {
      const year = when.slice(0, 4);
      const key = `${item.BUKRS}\0${year}\0${item.AUGBL}`;
      addTo(clearedBy, key, item);
    }
  }
  const pairs = reversalPairs(headers, byNumber, itemsByDocument);
  const reversalHeaders = new Set([...pairs.values()].filter((pair) => pair.header).map((pair) => headerKey(pair.header)));

  const rows: any[] = [];
  // For group currency EUR: the translation date of the document of each line's event.
  const translated = new Map<string, Translated>();
  // Items a payment or reversal rule has already emitted: the clearing loop never emits them again (it would be
  // the same source line twice under two rules). Genuine duplicates between clearing groups still stop in measures/paid.
  const owned = new Set<string>();
  const placeOf = (currency: string, ctx: RawContext) => rawCurrencyPlaces(currency, decimals, tcurxComplete,
    { ...ctx, table_name: 'TCURX', field_name: 'CURRDEC' });
  const signedText = (gross: string, sign: number, places: number): string => {
    const amount = parseDecimal(gross);
    return toFixedDecimal(sign < 0 ? { ...amount, coefficient: -amount.coefficient } : amount, places);
  };
  const amountCtx = (item: any, field_name: string, currency: string): RawContext => ({
    company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name,
    document: String(item.BELNR), item: String(item.BUZEI), currency_document: currency,
  });
  const amountOf = (item: any, basis: 'DOCUMENT' | 'LOCAL', currency: string): string => {
    const field = basis === 'DOCUMENT' ? 'WRBTR' : 'DMBTR';
    return externalAmount(basis === 'DOCUMENT' ? item.WRBTR : item.DMBTR, currency, decimals, tcurxComplete, amountCtx(item, field, currency));
  };
  const listEvent = (code: string, item: any, header: any, entryType: string, eventDate: string | undefined, reversal: boolean, eventKey: string) => {
    owned.add(itemKey(item));
    const company = String(item.BUKRS);
    const debitCredit = String(item.SHKZG ?? '');
    // A listed row is never valued from an indicator the counted path would refuse: an unknown code
    // (a blank included) is `unknown_code`, a malformed shape `malformed_value`.
    assertIndicator(item.SHKZG, ['S', 'H'], { company_code: company, table_name: 'BSIK/BSAK', field_name: 'SHKZG',
      document: String(item.BELNR), item: String(item.BUZEI) });
    const documentCurrency = sourceText(item.WAERS);
    const local = localCurrency[company];
    const period = eventDate ? eventDate.slice(0, 7) : undefined;
    const probe: PaymentRow = {
      company_code: company, payment_key: String(item.BELNR), line_key: String(item.BUZEI), source_year: String(item.GJAHR ?? ''),
      event_key: eventKey, payment_date: eventDate ?? '', document_type: String(header?.BLART ?? ''), posting_key: String(item.BSCHL),
      debit_credit: debitCredit, entry_type: entryType, reversal: reversal ? 'Y' : 'N', gross_document: '0',
      currency_document: documentCurrency || 'XXX', gross_local: '0', currency_local: local,
    };
    const entryClass: PaidClass | undefined = classifyPaidRow(probe);
    const contributions: ExceptionContribution[] = [];
    let amountDocument: string | undefined;
    let amountCurrency: string | undefined;
    if (entryClass) {
      const sign = paidRowSign(probe, entryClass);
      if (!period) {
        // Period unknown: the row belongs to no month total on either side; one count-only marker per set.
        contributions.push(contribution({ set: 'total', company_code: company, basis: 'UNVALUED', currency: 'XXX' }));
        contributions.push(contribution({ set: 'class', company_code: company, basis: 'UNVALUED', currency: 'XXX', entry_class: entryClass }));
      } else {
        for (const basis of ['DOCUMENT', 'LOCAL'] as const) {
          const currency = basis === 'DOCUMENT' ? documentCurrency : local;
          if (!currency) {
            contributions.push(contribution({ set: 'total', company_code: company, basis: 'UNVALUED', period, currency: 'XXX' }));
            contributions.push(contribution({ set: 'class', company_code: company, basis: 'UNVALUED', period, currency: 'XXX', entry_class: entryClass }));
            continue;
          }
          const places = placeOf(currency, amountCtx(item, basis === 'DOCUMENT' ? 'WRBTR' : 'DMBTR', currency));
          const signed = signedText(amountOf(item, basis, currency), sign, places);
          if (basis === 'DOCUMENT') amountDocument = signed; else amountCurrency = currency;
          contributions.push(contribution({ set: 'total', company_code: company, basis, period, currency,
            amount: entryClass === 'VENDOR_PAYMENT' ? signed : '0' }));
          contributions.push(contribution({ set: 'class', company_code: company, basis, period, currency,
            entry_class: entryClass, amount: signed }));
        }
      }
    }
    exceptions.push({
      code,
      record: {
        company_code: company, table_name: 'BSIK/BSAK',
        field_name: code === 'blank_document_currency' ? 'WAERS' : code === 'blank_mandatory_date' ? 'BUDAT' : 'BLART',
        document: String(item.BELNR), item: String(item.BUZEI),
        value: code === 'blank_document_currency' ? '(blank)' : code === 'blank_mandatory_date' ? '(blank)' : String(header?.BLART ?? '(blank)'),
        amount_document: amountDocument, currency_document: amountCurrency, count: 1,
      },
      contributions,
    });
  };
  // `paidBy` is the document of this event, whose translation date applies: the reversal's own for a reversal.
  const addRow = (item: any, header: any, entry_type: string, eventDate: string, reversal: boolean, eventKey: string,
    paidBy: any) => {
    owned.add(itemKey(item));
    translated.set(paidLineKey({ company_code: item.BUKRS, source_year: String(item.GJAHR), payment_key: item.BELNR,
      line_key: item.BUZEI, event_key: eventKey }), { wwert: paidBy?.WWERT, date: eventDate });
    const documentCurrency = sourceText(item.WAERS);
    const local = localCurrency[item.BUKRS];
    // The valued path refuses exactly what the listed path refuses: an indicator outside S/H is a STOP.
    assertIndicator(item.SHKZG, ['S', 'H'], { company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name: 'SHKZG',
      document: String(item.BELNR), item: String(item.BUZEI) });
    if (!documentCurrency) throw new Error('Paid row with a blank currency reached valuation');
    if (!/^[A-Z]{3}$/.test(documentCurrency)) {
      throw new RunProblem('malformed_value', [{ company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: documentCurrency }]);
    }
    if (!/^[A-Z]{3}$/.test(local ?? '')) {
      throw new RunProblem('company_currency_missing', [{ company_code: String(item.BUKRS), table_name: 'T001', field_name: 'WAERS' }]);
    }
    rows.push({
      company_code: item.BUKRS, payment_key: item.BELNR, line_key: item.BUZEI, source_year: String(item.GJAHR), event_key: eventKey,
      payment_date: eventDate, document_type: String(header?.BLART ?? ''), posting_key: String(item.BSCHL), debit_credit: item.SHKZG,
      entry_type, reversal: reversal ? 'Y' : 'N', gross_document: externalAmount(item.WRBTR, documentCurrency, decimals, tcurxComplete, amountCtx(item, 'WRBTR', documentCurrency)),
      currency_document: documentCurrency, gross_local: externalAmount(item.DMBTR, local, decimals, tcurxComplete, amountCtx(item, 'DMBTR', local)), currency_local: local,
    });
  };
  // One place for the blank rules: a malformed present currency stops, a blank currency or an undatable event is listed.
  const emit = (item: any, header: any, entryType: string, eventDate: string | undefined, reversal: boolean, eventKey: string,
    paidBy: any): 'counted' | 'listed' => {
    const documentCurrency = sourceText(item.WAERS);
    if (documentCurrency && !/^[A-Z]{3}$/.test(documentCurrency)) {
      throw new RunProblem('malformed_value', [{ company_code: String(item.BUKRS), table_name: 'BSIK/BSAK', field_name: 'WAERS',
        document: String(item.BELNR), item: String(item.BUZEI), value: documentCurrency }]);
    }
    if (!documentCurrency) { listEvent('blank_document_currency', item, header, entryType, eventDate, reversal, eventKey); return 'listed'; }
    if (!eventDate) { listEvent('blank_mandatory_date', item, header, entryType, eventDate, reversal, eventKey); return 'listed'; }
    addRow(item, header, entryType, eventDate, reversal, eventKey, paidBy);
    return 'counted';
  };

  // Reversed payments contribute their original source line twice: once on posting and once on the
  // linked reversal date. The reversal document's own amount and line key never replace the source.
  for (const [originalKey, pair] of pairs) {
    const original = headerByKey.get(originalKey)!;
    const posted = sapDay(original.BUDAT, { table_name: 'BKPF', row: original, field_name: 'BUDAT' });
    const reversed = pair.header ? sapDay(pair.header.BUDAT, { table_name: 'BKPF', row: pair.header, field_name: 'BUDAT' }) : undefined;
    const originalItems = (itemsByDocument.get(originalKey) ?? []).filter((item) => {
      const special = String(item.UMSKZ ?? '');
      // Validate before selecting: a down-payment row with a blank/unknown SHKZG must STOP, not vanish.
      assertDownPaymentIndicator(item);
      return (paymentKey.get(String(item.BSCHL)) === true && !special) || (DOWN_PAYMENTS.has(special) && item.SHKZG === 'S');
    });
    const fallback = originalItems.map((item) => sapDay(item.AUGDT, { table_name: 'BSIK/BSAK', row: item, field_name: 'AUGDT' })).find(Boolean);
    const undo = reversed ?? fallback;
    for (const item of originalItems) {
      const downPayment = DOWN_PAYMENTS.has(String(item.UMSKZ ?? ''));
      const entry = downPayment ? 'DOWN_PAYMENT' : 'CASH_PAYMENT';
      // Both events of a reversed pair go to the report: the source control holds the posting line and the
      // reversal line, so listing only the first would leave the reversal month's contribution unexplained.
      emit(item, original, entry, posted, false, String(original.BELNR), original);
      if (undo) emit(item, original, entry, undo, true, pair.document, pair.header);
      else listEvent('blank_mandatory_date', item, original, entry, undefined, true, pair.document);
    }
  }

  // Non-reversed cash and down payments follow the pinned admission and event-date rules.
  for (const header of headers) {
    const key = headerKey(header);
    if (!PAYMENT_TYPES.has(String(header.BLART ?? ''))) {
      // DQ-8: a blank document type stays skipped, but as a counted note (never silently).
      if (sapBlank(header.BLART)) {
        const count = (itemsByDocument.get(key) ?? []).length || 1;
        exceptions.push({ code: 'blank_document_type', record: { company_code: String(header.BUKRS), table_name: 'BKPF',
          field_name: 'BLART', document: String(header.BELNR), count }, contributions: [] });
      }
      continue;
    }
    if (pairs.has(key) || reversalHeaders.has(key)) continue;
    const posted = sapDay(header.BUDAT, { table_name: 'BKPF', row: header, field_name: 'BUDAT' });
    for (const item of itemsByDocument.get(key) ?? []) {
      const posting = String(item.BSCHL);
      const special = String(item.UMSKZ ?? '');
      if (DOWN_PAYMENT_REQUESTS.has(special)) continue;
      if (DOWN_PAYMENTS.has(special)) {
        // Validate before the S test: a blank/unknown SHKZG on a down-payment row is a STOP, never a silent drop.
        assertDownPaymentIndicator(item);
        if (item.SHKZG === 'S') {
          emit(item, header, 'DOWN_PAYMENT', posted, false, String(header.BELNR), header);
          continue;
        }
      }
      if (special || paymentKey.get(posting) !== true) continue;
      // Open payments on account have neither clearing nor explicit invoice evidence (P8).
      if (!item.AUGBL && !item.REBZG) continue;
      const when = item.REBZG ? posted : sapDay(item.AUGDT, { table_name: 'BSIK/BSAK', row: item, field_name: 'AUGDT' }) ?? posted;
      emit(item, header, 'CASH_PAYMENT', when, false, String(header.BELNR), header);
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
    const when = sapDay(items[0].AUGDT, { table_name: 'BSIK/BSAK', row: items[0], field_name: 'AUGDT' });
    if (!when) continue;
    // A present clearing header with a blank document type: its would-be CLEARING rows are listed, not guessed.
    // A header absent, or from another year, keeps the pinned UNCLASSIFIED behaviour.
    const blankType = Boolean(clearingHeader) && sapBlank(clearingHeader.BLART);
    for (const item of items) {
      if (owned.has(itemKey(item))) continue;
      if (String(item.BELNR) === clearing && String(item.GJAHR) === String(year)) continue;
      if (item.UMSKZ || (PAYMENT_TYPES.has(clearingType) && ownPayment.length &&
          (!ownCurrencies.has(String(item.WAERS)) || !CREDIT_MEMO_KEYS.has(String(item.BSCHL))))) continue;
      if (blankType) { listEvent('blank_document_type', item, clearingHeader, 'CLEARING', when, false, clearing); continue; }
      addRow(item, clearingHeader, 'CLEARING', when, false, clearing, clearingHeader);
    }
  }

  // TCURX lists only the currencies that are NOT two places (EUR has no row), so a currency used here without a row has 2 places.
  // Junk rows for currencies nobody uses (QAS has keys like '11'..'14') are never looked at.
  const usedPlaces: Record<string, number> = {};
  for (const row of rows) for (const currency of [row.currency_document, row.currency_local]) {
    usedPlaces[currency] = rawCurrencyPlaces(currency, decimals, tcurxComplete, { company_code: row.company_code,
      table_name: 'TCURX', field_name: 'CURRDEC', document: row.payment_key, item: row.line_key, currency_document: currency });
  }
  const { items } = calculatePaidDetails(rows, usedPlaces);
  const eur = await paidEur(db, load_id, items, translated);
  const entries = items.map((item) => ({
    load_id, company_code: item.company_code, basis: item.basis, currency: item.currency, month: item.month,
    entry_class: item.entry_class, source_year: item.source_year, payment_key: item.payment_key, line_key: item.line_key,
    event_key: item.event_key, amount: item.amount, ...eur.columns.get(item),
  }));
  await db.tx(async (tx: any) => {
    // One statement takes the columns of its first row: the two bases have different ones.
    for (const basis of ['DOCUMENT', 'LOCAL']) {
      const own = entries.filter((entry) => entry.basis === basis);
      if (own.length) await tx.run(INSERT.into('jod.core.PaidLines').entries(own));
    }
    for (const [entity, stored] of [['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps]] as const) {
      if (stored.length) await tx.run(INSERT.into(entity).entries(stored));
    }
  });
  return { exceptions };
}
