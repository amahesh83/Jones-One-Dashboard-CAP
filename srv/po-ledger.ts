// PO-line ledger from RAW: one row per PO line dated in the load's year, with its net value, what was received and
// invoiced, and the reason when a line cannot be valued. The rules are the ones in docs/test-evidence/measure-inventory.md
// ("Shared rules") and sql/10, 20, 30 (the FY2025 oracle). Every builder that works from PO lines reads this.
import cds from '@sap/cds';
import { addDecimal, compareDecimal, parseDecimal, shiftDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { calculateReceivedEvent } from './measures/received.ts';
import { knownSource } from './load-source.ts';
import { currencyPlaces, sapBlank, tcurxCompleteForLoad } from './source-values.ts';
import { addTo } from './group.ts';
import { selectCount } from '../load/sql.ts';

const CATEGORIES: Record<string, string> = { F: 'PO', K: 'CONTRACT', L: 'SCHEDULING_AGREEMENT', A: 'RFQ' };
const flag = (value: unknown): 'Y' | 'N' => (value === 'X' ? 'Y' : 'N');
const iso = (value: string): string => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
const ZERO: Decimal = { coefficient: 0n, scale: 0 };
/** PO numbers per block of item and history reads. */
export const LEDGER_BLOCK = 2000;

/** TCURF stores the validity date inverted (99999999 minus the date). */
export function factorDate(value: string): string {
  if (!/^\d{8}$/.test(value)) throw new Error('TCURF date is invalid');
  const inverted = String(99_999_999 - Number(value)).padStart(8, '0');
  const result = iso(inverted);
  if (Number.isNaN(Date.parse(`${result}T00:00:00Z`)) || new Date(`${result}T00:00:00Z`).toISOString().slice(0, 10) !== result) {
    throw new Error('TCURF date is invalid');
  }
  return result;
}

export interface LedgerLine {
  company_code: string; document_key: string; line_key: string; document_date: string; document_category: string;
  item_state: string; return_item: 'Y' | 'N'; vendor: string; loekz: string;
  net_document: string; currency_document: string; net_local: string; currency_local: string;
  /** Only for deleted lines: what was received or invoiced before deletion, never more than the net. Blank otherwise. */
  consumed_document: string; consumed_local: string;
  delivery_completed: 'Y' | 'N'; final_invoice: 'Y' | 'N'; invoice_expected: 'Y' | 'N';
  received_document: string; received_local: string; invoiced_document: string; invoiced_local: string;
}
export interface LedgerExclusion { company_code: string; document_key: string; line_key: string; reason: string }
export interface Ledger { lines: LedgerLine[]; excluded: LedgerExclusion[] }

/**
 * Builds the ledger for the PO cohort of `year` (PO date in the year; every PO of the load when no year is given). Lines that cannot be valued are listed with a
 * reason and never silently dropped: unknown category, negative net, no PO rate for a foreign-currency line, or
 * history in another currency.
 */
export async function poLedger(db: any, load_id: string, year?: string, options: { block?: number } = {}): Promise<Ledger> {
  const { SELECT } = (cds as any).ql;
  if (year !== undefined && !/^\d{4}$/.test(year)) throw new Error('PO ledger needs a four-digit year');
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const block = options.block ?? LEDGER_BLOCK;
  if (!Number.isInteger(block) || block < 1) throw new Error('PO ledger block size must be a positive whole number');
  const read = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: load.source, MANDT: load.client }));
  // The small tables are read whole. The big ones (items, history) are read in blocks of PO numbers, so memory holds one block of
  // raw rows plus the finished lines, never the whole of EKPO and EKBE (the jod-srv agent has 512 MB).
  const [headers, companies, factors, currencies] = await Promise.all([
    read('EKKO'), read('T001'), read('TCURF'),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
  ]);
  // An item without a header anywhere in the load is a broken load, whatever its year: counted inside the database, not read.
  if (!/^[0-9a-f-]{36}$/.test(load_id) || !/^\d{3}$/.test(String(load.client)) || !knownSource(load.source)) throw new Error('PO ledger load key is not plain');
  const orphans = await selectCount(db,
    `SELECT COUNT(*) AS n FROM jod_raw_EKPO i WHERE i.load_id = '${load_id}' AND i.source = '${load.source}' AND i.MANDT = '${load.client}' ` +
    `AND NOT EXISTS (SELECT 1 FROM jod_raw_EKKO h WHERE h.load_id = i.load_id AND h.source = i.source AND h.MANDT = i.MANDT AND h.EBELN = i.EBELN)`);
  if (orphans) throw new Error('PO ledger item has no header');
  // TCURX on QAS holds rows that are not currencies in use (keys like '11'..'14' with 11..14 places). Only a currency this ledger
  // really values has to have usable places, so the check runs when a currency is looked up, never on the whole table
  // (the first full run on jod-dev refused every PO measure because of those rows). The shared helper
  // (srv/source-values.ts) also owns the missing-currency default: 2 only for a valid code from a load
  // whose TCURX extract is known complete.
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const places: Record<string, unknown> = {};
  for (const row of currencies) places[String(row.CURRKEY)] = row.CURRDEC;
  // A blank PO currency is listed below ('no PO rate'), never valued, so its places are never used;
  // the 2 here only keeps that listing flow identical to the pre-F1 copy (blank-currency handling proper is F5).
  const decimals = (currency: string): number => sapBlank(currency) ? 2 : currencyPlaces(currency, places, tcurxComplete);
  // SAP stores amounts with two decimals; the external amount is the stored one shifted by the currency's places.
  const external = (stored: unknown, currency: string): Decimal => shiftDecimal(parseDecimal(String(stored)), 2 - decimals(currency));
  const companyCurrency = new Map<string, string>(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const byPair = new Map<string, any[]>();
  for (const factor of factors) {
    const key = `${factor.KURST}\0${factor.FCURR}\0${factor.TCURR}`;
    addTo(byPair, key, factor);
  }
  const orders = new Map<string, any>(headers.map((row: any) => [row.EBELN, row]));

  const lines: LedgerLine[] = [];
  const excluded: LedgerExclusion[] = [];
  // The cohort: the POs dated in the year (every PO when no year is given), in PO-number order, cut into blocks.
  const cohort = [...orders.values()].filter((order: any) => year === undefined || String(order.BEDAT ?? '').startsWith(year))
    .map((order: any) => String(order.EBELN)).sort();
  for (let at = 0; at < cohort.length; at += block) {
    const numbers = cohort.slice(at, at + block);
    const [items, events] = await Promise.all([
      db.run(SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: numbers } })),
      db.run(SELECT.from('jod.raw.EKBE').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: numbers }, VGABE: { in: ['1', '2'] } })),
    ]);
    ledgerBlock(items, events);
  }
  return { lines, excluded };

  function ledgerBlock(items: any[], events: any[]): void {
  const history = new Map<string, any[]>();
  for (const event of events) {
    const key = `${event.EBELN}\0${event.EBELP}`;
    addTo(history, key, event);
  }
  for (const item of items) {
    const order = orders.get(item.EBELN)!;
    const identity = { company_code: order.BUKRS, document_key: item.EBELN, line_key: item.EBELP };
    const local = companyCurrency.get(order.BUKRS);
    // A PO with no currency at all (4 such POs on QAS FY2025) cannot be valued: it falls through to the 'no PO rate' listing below,
    // as the oracle does. A currency that is present but malformed, or a company without a usable currency, still stops the load.
    const blankCurrency = sapBlank(order.WAERS);
    if (!local || !/^[A-Z]{3}$/.test(local) || (!blankCurrency && !/^[A-Z]{3}$/.test(order.WAERS))) {
      throw new Error(`PO ledger company or PO currency is missing: ${currencyOffenders(cohort.map((number) => orders.get(number)), companyCurrency)}`);
    }
    const category = CATEGORIES[order.BSTYP] ?? 'UNKNOWN';
    const deletion = item.LOEKZ ?? '';
    if (!['', 'L', 'S'].includes(deletion)) throw new Error('Unknown LOEKZ deletion indicator');
    const state = deletion === 'L' ? 'DELETED' : order.MEMORY === 'X' ? 'HELD' : deletion === 'S' ? 'BLOCKED' : order.FRGRL === 'X' ? 'UNRELEASED' : 'ACTIVE';
    const returned = item.RETPO === 'X';
    const documentPlaces = decimals(order.WAERS);
    const localPlaces = decimals(local);
    const poDate = iso(String(order.BEDAT));

    // The PO's own rate: the newest rate-type-M factor valid on the PO date. Not found: the line is listed, never guessed.
    let rate: { exchange_rate: string; from_factor: string; to_factor: string } | null = null;
    if (order.WAERS !== local) {
      const matching = (byPair.get(`M\0${order.WAERS}\0${local}`) ?? [])
        .map((factor: any) => ({ factor, valid: factorDate(String(factor.GDATU)) }))
        .filter(({ valid }) => valid <= poDate).sort((a, b) => b.valid.localeCompare(a.valid));
      if (matching.length > 1 && matching[0].valid === matching[1].valid) throw new Error('PO ledger has ambiguous TCURF factors');
      const rateValue = Number(order.WKURS);
      if (matching.length && order.WKURS != null && rateValue !== 0) {
        rate = { exchange_rate: String(order.WKURS), from_factor: String(matching[0].factor.FFACT), to_factor: String(matching[0].factor.TFACT) };
      }
    }
    // One amount (or quantity at a price), valued in both currencies the same way a receipt is.
    const value = (quantity: string, price: string, unit: string, sign: 'S' | 'H') => calculateReceivedEvent({
      quantity, net_price: price, price_unit: unit, currency_document: order.WAERS, currency_local: local,
      currency_decimals: { [order.WAERS]: documentPlaces, [local]: localPlaces }, shkzg: sign, ...(rate ?? {}),
    });

    const net = external(item.NETWR, order.WAERS);
    let reason = '';
    let netDocument = ZERO; let netLocal = ZERO;
    if (category === 'UNKNOWN') reason = 'unknown category';
    else if (net.coefficient < 0n) reason = 'negative net';
    else if (order.WAERS !== local && !rate) reason = 'no PO rate';
    else {
      const valued = value(toFixedDecimal(net, Math.max(net.scale, documentPlaces)), '1', '1', 'S');
      netDocument = parseDecimal(valued.amount_document); netLocal = parseDecimal(valued.amount_local);
    }

    let receivedDocument = ZERO; let receivedLocal = ZERO; let invoicedDocument = ZERO; let invoicedLocal = ZERO;
    if (!reason) {
      const price = shiftDecimal(parseDecimal(String(item.NETPR)), 2 - documentPlaces);
      for (const event of history.get(`${item.EBELN}\0${item.EBELP}`) ?? []) {
        if (!['S', 'H'].includes(event.SHKZG)) throw new Error('PO ledger debit/credit indicator is invalid');
        const sign = event.SHKZG === 'H' ? -1n : 1n;
        // History in another currency than the line's: the whole line is listed (oracle rule), not partly valued.
        if (event.HSWAE !== local || (event.VGABE === '2' && event.WAERS !== order.WAERS)) { reason = 'history currency'; break; }
        if (event.VGABE === '1') {
          const valued = value(String(event.BPMNG), toFixedDecimal(price, Math.max(price.scale, documentPlaces)), String(item.PEINH), event.SHKZG);
          receivedDocument = addDecimal(receivedDocument, parseDecimal(valued.amount_document));
          receivedLocal = addDecimal(receivedLocal, parseDecimal(valued.amount_local));
        } else {
          const document = external(event.WRBTR, event.WAERS); const localAmount = external(event.DMBTR, event.HSWAE);
          invoicedDocument = addDecimal(invoicedDocument, { coefficient: document.coefficient * sign, scale: document.scale });
          invoicedLocal = addDecimal(invoicedLocal, { coefficient: localAmount.coefficient * sign, scale: localAmount.scale });
        }
      }
    }
    if (reason) { excluded.push({ ...identity, reason }); continue; }

    // Return items turn the history sign; every history total is floored at zero.
    const turn = returned ? -1n : 1n;
    const floored = (value: Decimal): Decimal => {
      const turned = { coefficient: value.coefficient * turn, scale: value.scale };
      return turned.coefficient < 0n ? ZERO : turned;
    };
    const [received, receivedLoc, invoiced, invoicedLoc] = [floored(receivedDocument), floored(receivedLocal), floored(invoicedDocument), floored(invoicedLocal)];
    const larger = (a: Decimal, b: Decimal) => (compareDecimal(a, b) >= 0 ? a : b);
    const smaller = (a: Decimal, b: Decimal) => (compareDecimal(a, b) <= 0 ? a : b);
    const fix = (value: Decimal, places: number) => toFixedDecimal(value, places);
    const consumedDocument = smaller(larger(received, invoiced), netDocument);
    const consumedLocal = smaller(larger(receivedLoc, invoicedLoc), netLocal);
    lines.push({
      ...identity, document_date: poDate, document_category: category, item_state: state, return_item: returned ? 'Y' : 'N',
      vendor: order.LIFNR ?? '', loekz: deletion,
      net_document: fix(netDocument, documentPlaces), currency_document: order.WAERS, net_local: fix(netLocal, localPlaces), currency_local: local,
      consumed_document: state === 'DELETED' ? fix(consumedDocument, documentPlaces) : '', consumed_local: state === 'DELETED' ? fix(consumedLocal, localPlaces) : '',
      delivery_completed: flag(item.ELIKZ), final_invoice: flag(item.EREKZ), invoice_expected: flag(item.REPOS),
      received_document: fix(received, documentPlaces), received_local: fix(receivedLoc, localPlaces),
      invoiced_document: fix(invoiced, documentPlaces), invoiced_local: fix(invoicedLoc, localPlaces),
    });
  }
  }
}

/** The ledger's exclusions as stored rows: one per company and reason, with how many lines. */
export function ledgerNotes(load_id: string, measure: string, excluded: LedgerExclusion[]): Record<string, unknown>[] {
  const counts = new Map<string, { company_code: string; reason: string; items: number }>();
  for (const line of excluded) {
    const key = `${line.company_code}\0${line.reason}`;
    const found = counts.get(key) ?? { company_code: line.company_code, reason: line.reason, items: 0 };
    found.items += 1;
    counts.set(key, found);
  }
  return [...counts.values()].map((note) => ({ load_id, measure, ...note }));
}

// Diagnosis for the refusal above: the distinct company / currency pairs that are unusable among the cohort's POs, with PO counts.
// Codes only (company code, currency key, how it fails), never a PO number or an amount.
export function currencyOffenders(orders: any[], companyCurrency: Map<string, string>, limit = 8): string {
  const found = new Map<string, number>();
  for (const order of orders) {
    const local = companyCurrency.get(order.BUKRS);
    const problems = [
      ...(local === undefined ? ['company not in T001'] : /^[A-Z]{3}$/.test(local) ? [] : [`company currency ${JSON.stringify(local)}`]),
      ...(order.WAERS == null || String(order.WAERS).trim() === '' || /^[A-Z]{3}$/.test(String(order.WAERS)) ? [] : [`PO currency ${JSON.stringify(order.WAERS)}`]),
    ];
    if (problems.length) {
      const key = `${JSON.stringify(String(order.BUKRS ?? ''))}: ${problems.join(', ')}`;
      found.set(key, (found.get(key) ?? 0) + 1);
    }
  }
  const list = [...found].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!list.length) return 'none found in the cohort';
  return `${list.slice(0, limit).map(([key, count]) => `${key} (${count} POs)`).join('; ')}${list.length > limit ? `; and ${list.length - limit} more` : ''}`;
}
