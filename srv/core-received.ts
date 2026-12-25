import cds from '@sap/cds';
import { knownSource } from './load-source.ts';
import { distinctNumbers, inBlocks, PO_BLOCK } from './raw-blocks.ts';
import { calculateReceivedDocument, calculateReceivedEvent } from './measures/received.ts';
import { addDecimal, parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { poLedger } from './po-ledger.ts';
import { receivedEur } from './received-eur.ts';
import { addTo } from './group.ts';
import type { ReceivedReceiptRow } from './received-diagnosis.ts';
import { receivedExceptionNotes, type ReceivedException } from './received-exceptions.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { ambiguousTcurfRecord, assertIndicator, compositeValue, dateProblem, loadYearFor, orphanClassByGjahr, parseRawAmount, rawCurrencyCode, rawCurrencyPlaces, requiredIdentity, stopped, type RawContext } from './problem-values.ts';
import { RunProblem, dataNotes, type ProblemRecord } from './run-problems.ts';

/**
 * A mandatory receipt date (PO date, posting date), wired through `dateProblem` (F7 review):
 * Received has always refused a blank or invalid date here (never listed), so both stay a STOP —
 * now the named `malformed_value` with table/field/company/PO/line and the raw value, instead of
 * the bare sentence the local date helper threw. A blank keeps the `(blank)` marker (a literal
 * `00000000` keeps its raw text), an invalid date its raw text verbatim.
 */
const requiredDate = (value: unknown, ctx: RawContext): string => {
  const checked = dateProblem(value, ctx);
  if (checked.kind === 'ok') return checked.iso;
  if (checked.kind === 'invalid') throw checked.problem;
  const record: ProblemRecord = {
    company_code: ctx.company_code, table_name: ctx.table_name, field_name: ctx.field_name,
    document: ctx.document, item: ctx.item, value: sapBlank(value) ? '(blank)' : String(value),
  };
  for (const key of Object.keys(record) as (keyof ProblemRecord)[]) {
    if (record[key] === undefined) delete record[key];
  }
  throw new RunProblem('malformed_value', [record]);
};

/** TCURF GDATU inverted, or null when unreadable (the caller throws the named STOP with its context). */
const factorDateOrNull = (value: unknown): string | null => {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text)) return null;
  const checked = dateProblem(String(99_999_999 - Number(text)).padStart(8, '0'), { table_name: 'TCURF', field_name: 'GDATU' });
  return checked.kind === 'ok' ? checked.iso : null;
};

export interface ReceivedControl {
  company_code: string; period: string; basis: string; currency: string; lines: number; total: string;
}

export interface ReceivedBuild {
  /**
   * The receipts left out (LIST), one per receipt: blank PO currency, no PO rate, or a receipt history
   * currency that is blank or not the company currency. Counted receipts are the ReceivedEvents rows.
   */
  exceptions: ReceivedException[];
  /**
   * Window orphans listed (F7, DQ-18): receipt history whose PO header or item is not in this load
   * but whose fiscal year is outside the load year, plus the ledger's EKPO/EKET window orphans.
   * Complete records with no control contribution; run-now persists them as `orphan_item`
   * RunProblems keyed by the run, and the build writes their DataNotes by load.
   */
  orphanRecords: ProblemRecord[];
}

/**
 * Build Received CORE from the RAW rows of one load (synthetic or a real extract).
 *
 * PO-line eligibility comes from the PO ledger (poLedger, no year: every PO of the load), and only its
 * eligibility decision is read -- never its received/invoiced/valuation figures. The ledger's STOPs
 * propagate. Its exclusions are applied per the F4 rulings:
 * - 'unknown category': the line is out of the PO measures, so its receipts are out of Received too.
 * - 'negative net': IGNORED. Received values a receipt from NETPR x BPMNG, never from the line net, so a
 *   receipt on a negative-net line still counts (documented here and in the PR).
 * - 'history currency': IGNORED for receipt eligibility (D3, per receipt): a bad VGABE=2 invoice currency
 *   on the line never drops a good goods receipt.
 * - 'no PO rate': re-classified per receipt below -- blank PO currency first, then no rate.
 *
 * Per VGABE=1 receipt, structural, format and amount inputs are checked FIRST (identity keys, SHKZG,
 * TCURX places, BPMNG/NETPR/PEINH, PO and posting dates): any failure STOPs the whole build atomically
 * (nothing of the block, or its list, is left behind). Only then is the receipt classified, in this
 * precedence: blank PO currency, no PO rate, receipt history currency, counted.
 */
export async function buildReceived(
  db: any, load_id: string, categories: string[] = ['F'], options: { block?: number } = {},
): Promise<ReceivedBuild> {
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
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const eur = await receivedEur(db, load_id);
  const byPair = new Map<string, any[]>();
  for (const factor of factors) {
    const key = `${factor.KURST}\0${factor.FCURR}\0${factor.TCURR}`;
    addTo(byPair, key, factor);
  }
  // Eligibility from the ledger only (see the header): its lines are in the PO measures, its exclusions are
  // what it could not value. Anything else it raises (a malformed currency, an ambiguous rate, a missing
  // company currency, a broken deletion indicator) is a STOP for Received too.
  const ledger = await poLedger(db, load_id);
  // Window orphans (F7): this build's own are decided per receipt below by its GJAHR against the
  // load year (read once, only when an orphan is actually met); the ledger's EKPO/EKET orphans ride along.
  const orphanRecords: ProblemRecord[] = [...ledger.orphanRecords];
  let loadYear: string | null | undefined;
  const orphanClass = async (gjahr: unknown) => {
    if (loadYear === undefined) loadYear = await loadYearFor(db, load_id);
    return orphanClassByGjahr(gjahr, loadYear);
  };
  const orphanRecord = (event: any, field_name: string): ProblemRecord => ({
    table_name: 'EKBE', field_name,
    document: String(event.BELNR ?? ''), item: String(event.BUZEI ?? ''),
    value: compositeValue({
      ebeln: String(event.EBELN ?? ''), ebelp: String(event.EBELP ?? ''),
      gjahr: event.GJAHR == null ? null : String(event.GJAHR),
    }),
  });
  const ledgerReason = new Map<string, string>();
  for (const line of ledger.excluded) ledgerReason.set(`${line.document_key}\0${line.line_key}`, line.reason);
  // Receipts (goods-receipt history) and the items they belong to are read per block of PO numbers and written per block inside one
  // transaction: a rule that fails anywhere still leaves nothing behind, and memory holds one block of raw rows.
  const numbers = await distinctNumbers(db, 'EKBE', { load_id, source: load.source, MANDT: load.client, VGABE: '1' });
  const exceptions: ReceivedException[] = [];
  // Ambiguous TCURF rates (DQ-21): collected per affected receipt, thrown capped (20 + total) before commit.
  const ambiguousRecords: ProblemRecord[] = [];
  await db.tx(async (tx: any) => {
    for (const block of inBlocks(numbers, options.block ?? PO_BLOCK)) {
      const [items, events] = await Promise.all([
        tx.run(SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: block } })),
        tx.run(SELECT.from('jod.raw.EKBE').where({ load_id, source: load.source, MANDT: load.client, VGABE: '1', EBELN: { in: block } })),
      ]);
      const poItems = new Map(items.map((row: any) => [`${row.EBELN}\0${row.EBELP}`, row]));
      const rows: Record<string, unknown>[] = [];
      for (const event of events) {
        // Structural keys are named malformed_value STOPs now (F7 review), via requiredIdentity:
        // EKBE/EBELN for the PO key (the event's own EBELP rides along as the attempted line).
        const orderKey = requiredIdentity(event.EBELN, { table_name: 'EKBE', field_name: 'EBELN',
          document: String(event.EBELN ?? ''), item: String(event.EBELP ?? '') });
        const order = orders.get(orderKey) as any;
        if (!order) {
          // Window orphan (F7): no PO header in this load. In-year or unjudgeable STOPs named;
          // another year LISTs the complete record and carries on; a blank/malformed year STOPs malformed.
          const cls = await orphanClass(event.GJAHR);
          if (cls === 'malformed') throw new RunProblem('malformed_value', [{ ...orphanRecord(event, 'GJAHR'), value: String(event.GJAHR ?? 'blank') }]);
          if (cls === 'stop') throw stopped('orphan_item', [orphanRecord(event, 'EBELN')]);
          orphanRecords.push(orphanRecord(event, 'EBELN'));
          continue;
        }
        if (!categories.includes(order.BSTYP)) continue;
        const lineKey = requiredIdentity(event.EBELP, { company_code: String(order.BUKRS), table_name: 'EKBE',
          field_name: 'EBELP', document: orderKey, item: String(event.EBELP ?? '') });
        const item = poItems.get(`${orderKey}\0${lineKey}`) as any;
        if (!item) {
          const cls = await orphanClass(event.GJAHR);
          if (cls === 'malformed') throw new RunProblem('malformed_value', [{ ...orphanRecord(event, 'GJAHR'), value: String(event.GJAHR ?? 'blank') }]);
          if (cls === 'stop') throw stopped('orphan_item', [orphanRecord(event, 'EBELP')]);
          orphanRecords.push(orphanRecord(event, 'EBELP'));
          continue;
        }
        // The ledger's eligibility decision, with the F4 rulings on its exclusion reasons (header above).
        if (ledgerReason.get(`${orderKey}\0${lineKey}`) === 'unknown category') continue;
        // Structural, format and amount inputs first: a failure here is a STOP, never a listed row.
        // Company currency is configuration (F7 review): no T001 row or a blank currency is the named
        // company_currency_missing STOP naming the company; a present but malformed company or PO
        // currency is named malformed_value (via rawCurrencyCode, never the bare helper). A blank PO
        // currency stays null here and is listed as blank_po_currency below, as before.
        const companyCurrencyCode = companyCurrency.get(order.BUKRS) as string | undefined;
        if (companyCurrencyCode == null || sapBlank(companyCurrencyCode)) {
          throw new RunProblem('company_currency_missing', [{
            company_code: String(order.BUKRS), table_name: 'T001', field_name: 'WAERS',
            document: orderKey, item: lineKey,
          }]);
        }
        const localCurrency = rawCurrencyCode(companyCurrencyCode, {
          company_code: String(order.BUKRS), table_name: 'T001', field_name: 'WAERS',
          document: orderKey, item: lineKey,
        }) as string;
        const poCurrency = rawCurrencyCode(order.WAERS, {
          company_code: String(order.BUKRS), table_name: 'EKKO', field_name: 'WAERS',
          document: orderKey, item: lineKey,
        });
        const documentPlaces = poCurrency === null ? null : rawCurrencyPlaces(poCurrency, places, tcurxComplete,
          { company_code: String(order.BUKRS), table_name: 'TCURX', field_name: 'CURRDEC', document: orderKey, item: lineKey });
        const localPlaces = rawCurrencyPlaces(localCurrency, places, tcurxComplete,
          { company_code: String(order.BUKRS), table_name: 'TCURX', field_name: 'CURRDEC', document: orderKey, item: lineKey });
        const yearKey = requiredIdentity(event.GJAHR, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'GJAHR', document: orderKey, item: lineKey });
        const receiptKey = requiredIdentity(event.BELNR, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'BELNR', document: orderKey, item: lineKey });
        const receiptLine = requiredIdentity(event.BUZEI, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'BUZEI', document: orderKey, item: lineKey });
        const accountAssignment = requiredIdentity(event.ZEKKN, { company_code: String(order.BUKRS), table_name: 'EKBE', field_name: 'ZEKKN', document: orderKey, item: lineKey });
        assertIndicator(event.SHKZG, ['S', 'H'], { company_code: String(order.BUKRS), table_name: 'EKBE',
          field_name: 'SHKZG', document: orderKey, item: lineKey });
        // Mandatory receipt dates: blank or invalid stays a STOP, now named (requiredDate, F7 review).
        const poDate = requiredDate(order.BEDAT, { company_code: String(order.BUKRS), table_name: 'EKKO',
          field_name: 'BEDAT', document: orderKey, item: lineKey });
        const postingDate = requiredDate(event.BUDAT, { company_code: String(order.BUKRS), table_name: 'EKBE',
          field_name: 'BUDAT', document: orderKey, item: lineKey });
        // NETPR is in external PO currency units (TCURX shift happens before the pure calculation); the
        // parse itself also STOPs a blank or malformed price, even when there is no PO currency (DQ-9/16).
        const storedPrice = parseRawAmount(item.NETPR, { company_code: String(order.BUKRS), table_name: 'EKPO',
          field_name: 'NETPR', document: orderKey, item: lineKey, currency_document: poCurrency ?? undefined });
        const price = documentPlaces === null ? storedPrice : shiftDecimal(storedPrice, 2 - documentPlaces);
        const priceText = toFixedDecimal(price, Math.max(price.scale, documentPlaces ?? 2));
        // The document leg is the same rounding as the valuation (never a second copy of the rule). It is
        // null for a blank PO currency, but the inputs are validated first all the same.
        const documentAmount = calculateReceivedDocument({
          quantity: String(event.BPMNG), net_price: priceText, price_unit: String(item.PEINH),
          currency_document: poCurrency,
          currency_decimals: { ...(poCurrency === null ? {} : { [poCurrency]: documentPlaces as number }), [localCurrency]: localPlaces },
          shkzg: event.SHKZG,
        });
        // Classification, in precedence order.
        let code: ReceivedException['code'] | null = null;
        let rate: { exchange_rate: string; from_factor: string; to_factor: string } | null = null;
        if (poCurrency === null) code = 'blank_po_currency';
        else if (poCurrency !== localCurrency) {
          const matching = (byPair.get(`M\0${poCurrency}\0${localCurrency}`) ?? []).map((factor: any) => {
            const valid = factorDateOrNull(factor.GDATU);
            if (valid === null) {
              throw new RunProblem('malformed_value', [{ company_code: String(order.BUKRS), table_name: 'TCURF',
                field_name: 'GDATU', document: orderKey, item: lineKey, value: String(factor.GDATU ?? '') }]);
            }
            return { factor, valid };
          }).filter(({ valid }) => valid <= poDate).sort((a, b) => b.valid.localeCompare(a.valid));
          if (matching.length > 1 && matching[0].valid === matching[1].valid) {
            ambiguousRecords.push(ambiguousTcurfRecord({ company_code: String(order.BUKRS), table_name: 'TCURF',
              field_name: 'GDATU', document: orderKey, item: lineKey }, `${poCurrency}/${localCurrency}`,
              matching[0].valid, matching.filter((entry) => entry.valid === matching[0].valid).map((entry) => entry.factor)));
            continue;
          }
          if (!matching.length || order.WKURS == null || sapBlank(order.WKURS) || Number(order.WKURS) === 0) code = 'no_po_rate';
          else rate = { exchange_rate: String(order.WKURS), from_factor: String(matching[0].factor.FFACT), to_factor: String(matching[0].factor.TFACT) };
        }
        if (!code && (sapBlank(event.HSWAE) || event.HSWAE !== localCurrency)) code = 'history_currency_mismatch';
        if (code) {
          // Only a history_currency_mismatch receipt can be valued: its PO currency, company currency and
          // PO rate/TCURF factors are all known, so use the same event rule as a counted receipt for its
          // local leg. blank_po_currency and no_po_rate have no verifiable local leg and stay count-only.
          const localAmount = code === 'history_currency_mismatch'
            ? calculateReceivedEvent({
              quantity: String(event.BPMNG), net_price: priceText, price_unit: String(item.PEINH),
              currency_document: poCurrency as string, currency_local: localCurrency,
              currency_decimals: { [poCurrency as string]: documentPlaces as number, [localCurrency]: localPlaces },
              shkzg: event.SHKZG, ...(rate ?? {}),
            }).amount_local
            : undefined;
          exceptions.push({
            code, company_code: String(order.BUKRS), document_key: orderKey, line_key: lineKey,
            year_key: yearKey, receipt_key: receiptKey, receipt_line: receiptLine, account_assignment: accountAssignment,
            posting_date: postingDate,
            field_value: code === 'blank_po_currency' ? '' : code === 'no_po_rate' ? String(order.WKURS ?? '') : String(event.HSWAE ?? ''),
            ...(poCurrency === null ? {} : { currency_document: poCurrency }),
            ...(documentAmount === null ? {} : { amount_document: documentAmount }),
            ...(localAmount === undefined ? {} : { amount_local: localAmount }),
            currency_local: localCurrency,
          });
          continue;
        }
        const valued = calculateReceivedEvent({
          quantity: String(event.BPMNG), net_price: priceText, price_unit: String(item.PEINH),
          currency_document: poCurrency as string, currency_local: localCurrency,
          currency_decimals: { [poCurrency as string]: documentPlaces as number, [localCurrency]: localPlaces },
          shkzg: event.SHKZG, ...(rate ?? {}),
        });
        const row = { load_id, company_code: order.BUKRS, document_key: orderKey, line_key: lineKey,
          year_key: yearKey, receipt_key: receiptKey, receipt_line: receiptLine,
          account_assignment: accountAssignment, posting_date: postingDate, ...valued };
        rows.push({ ...row, ...eur.columns(row) });
      }
      if (rows.length) await tx.run(INSERT.into('jod.core.ReceivedEvents').entries(rows));
    }
    for (const [entity, stored] of [['jod.core.EurRatesUsed', eur.used()], ['jod.core.EurGaps', eur.gaps()]] as const) {
      if (stored.length) await tx.run(INSERT.into(entity).entries(stored));
    }
    if (ambiguousRecords.length) throw stopped('ambiguous_rate', ambiguousRecords);
    // The listed receipts' counts and amounts, in the same transaction as the CORE rows: a STOP anywhere
    // rolls all of it back, so there is never a partial CORE, DataNotes or list.
    const notes = receivedExceptionNotes(load_id, exceptions);
    if (notes.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(notes));
    if (orphanRecords.length) {
      await tx.run(INSERT.into('jod.core.DataNotes').entries(
        dataNotes(load_id, 'received', 'orphan_item', 'LIST', orphanRecords)));
    }
  });
  return { exceptions, orphanRecords };
}

/** The same non-throwing identity predicate `requiredIdentity` enforces, for rows the diagnosis simply cannot key. */
const presentIdentity = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && value === value.trim();

/**
 * The receipts the control side expects for one load, derived from RAW only -- never from the app's own
 * ReceivedEvents rows -- shaped like those rows (the ReceivedReceiptRow the key-diff engine groups by
 * posting month and DOCUMENT/LOCAL currency, mirroring `receivedTotals` below). Selection is the one
 * `buildReceived` applies before valuation: the PO header exists, its BSTYP is one of `categories`
 * (default F, as the run job builds), the PO item exists, and every identity key buildReceived requires
 * (EBELN, EBELP, GJAHR, BELNR, BUZEI, ZEKKN) is present. Everything after that in buildReceived is
 * valuation and is deliberately NOT applied: a receipt buildReceived lists (blank PO currency, no rate,
 * history currency) is still expected here (those are the F4 LIST reasons; the F3 diagnosis only compares
 * which receipt keys each side holds). Amounts are never fabricated: the engine groups on keys and
 * currencies only, so they stay absent. Currencies pass through as loaded (EKKO-WAERS for DOCUMENT,
 * T001-WAERS for LOCAL), validity unchecked. An event that cannot be shaped at all -- no header or item to
 * take company/currencies from, a missing identity key, or a BUDAT that is not a usable receipt posting
 * date, so no period group exists -- is left out. (buildReceived refuses the header/item/identity cases for
 * every event it reaches; a listed event missing an identity key is refused too, since validation comes
 * first.) Big tables are read in PO blocks exactly like buildReceived, so only one block of RAW rows is
 * held at a time.
 */
export async function expectedReceivedReceipts(
  db: any, load_id: string, categories: string[] = ['F'], options: { block?: number } = {},
): Promise<ReceivedReceiptRow[]> {
  const { SELECT } = (cds as any).ql;
  if (!categories.length || categories.some((category) => !['F', 'K', 'L'].includes(category))) {
    throw new Error('Received categories must be a nonempty subset of F, K and L');
  }
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: load.source, MANDT: load.client }));
  const [headers, companies] = await Promise.all([read('EKKO'), read('T001')]);
  const orders = new Map(headers.map((row: any) => [row.EBELN, row]));
  const companyCurrency = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const numbers = await distinctNumbers(db, 'EKBE', { load_id, source: load.source, MANDT: load.client, VGABE: '1' });
  const rows: ReceivedReceiptRow[] = [];
  for (const block of inBlocks(numbers, options.block ?? PO_BLOCK)) {
    const [items, events] = await Promise.all([
      db.run(SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: block } })),
      db.run(SELECT.from('jod.raw.EKBE').where({ load_id, source: load.source, MANDT: load.client, VGABE: '1', EBELN: { in: block } })),
    ]);
    const poItems = new Set(items.map((row: any) => `${row.EBELN}\0${row.EBELP}`));
    for (const event of events) {
      if (!presentIdentity(event.EBELN)) continue;
      const order = orders.get(event.EBELN) as any;
      if (!order) continue;
      if (!categories.includes(order.BSTYP)) continue;
      if (!presentIdentity(event.EBELP) || !poItems.has(`${event.EBELN}\0${event.EBELP}`)) continue;
      if (!presentIdentity(event.GJAHR) || !presentIdentity(event.BELNR)
        || !presentIdentity(event.BUZEI) || !presentIdentity(event.ZEKKN)) continue;
      const checked = dateProblem(event.BUDAT, { company_code: order.BUKRS ? String(order.BUKRS) : undefined,
        table_name: 'EKBE', field_name: 'BUDAT', document: event.EBELN ? String(event.EBELN) : undefined,
        item: event.EBELP ? String(event.EBELP) : undefined });
      if (checked.kind !== 'ok') continue; // no usable BUDAT, so no period group: the receipt cannot be placed for the diff
      const postingDate = checked.iso;
      rows.push({
        company_code: String(order.BUKRS ?? ''),
        document_key: event.EBELN,
        line_key: event.EBELP,
        year_key: event.GJAHR,
        receipt_key: event.BELNR,
        receipt_line: event.BUZEI,
        account_assignment: event.ZEKKN,
        posting_date: postingDate,
        currency_document: String(order.WAERS ?? ''),
        currency_local: String(companyCurrency.get(order.BUKRS) ?? ''),
      });
    }
  }
  return rows;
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
