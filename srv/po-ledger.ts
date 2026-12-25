// PO-line ledger from RAW: one row per PO line dated in the load's year, with its net value, what was received and
// invoiced, and the reason when a line cannot be valued. The rules are the ones in docs/test-evidence/measure-inventory.md
// ("Shared rules") and sql/10, 20, 30 (the FY2025 oracle). Every builder that works from PO lines reads this.
import cds from '@sap/cds';
import { addDecimal, compareDecimal, parseDecimal, shiftDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { calculateReceivedEvent } from './measures/received.ts';
import { knownSource } from './load-source.ts';
import { sapBlank, SAP_DATS_BLANK, tcurxCompleteForLoad } from './source-values.ts';
import { addTo } from './group.ts';
import { NO_SUPPLIER } from './measures/po-counts.ts';
import { ambiguousTcurfRecord, assertIndicator, compositeValue, dateProblem, loadYearFor, orphanClassByEkbe, parseRawAmount, rawCurrencyCode, rawCurrencyPlaces, stopped, type RawContext } from './problem-values.ts';
import { RunProblem, type ProblemRecord } from './run-problems.ts';
import { selectQuoted } from '../load/sql.ts';

/** The category a purchasing document type (EKKO BSTYP) stands for. */
export const PO_CATEGORY: Record<string, string> = { F: 'PO', K: 'CONTRACT', L: 'SCHEDULING_AGREEMENT', A: 'RFQ' };
const flag = (value: unknown): 'Y' | 'N' => (value === 'X' ? 'Y' : 'N');
const ZERO: Decimal = { coefficient: 0n, scale: 0 };
// Exact rational arithmetic for the raw history sums: they must not floor, round or cap, so the
// allocation exception can prove that every receipt and invoice leg nets exactly zero.
type Fraction = { numerator: bigint; denominator: bigint };
function wholeGcd(a: bigint, b: bigint): bigint {
  let left = a < 0n ? -a : a;
  let right = b < 0n ? -b : b;
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}
function fraction(numerator: bigint, denominator = 1n): Fraction {
  if (denominator === 0n) throw new Error('Fraction needs a nonzero denominator');
  if (numerator === 0n) return { numerator: 0n, denominator: 1n };
  const sign = denominator < 0n ? -1n : 1n;
  const divisor = wholeGcd(numerator, denominator);
  return { numerator: sign * numerator / divisor, denominator: sign * denominator / divisor };
}
const fractionOf = (value: Decimal): Fraction => fraction(value.coefficient, 10n ** BigInt(value.scale));
const fractionAdd = (left: Fraction, right: Fraction): Fraction =>
  fraction(left.numerator * right.denominator + right.numerator * left.denominator, left.denominator * right.denominator);
const fractionMultiply = (left: Fraction, right: Fraction): Fraction =>
  fraction(left.numerator * right.numerator, left.denominator * right.denominator);
const fractionDivide = (left: Fraction, right: Fraction): Fraction =>
  fraction(left.numerator * right.denominator, left.denominator * right.numerator);
/** SAP's blank DATS value, for the cohort test only: a PO with no date is never assigned to a year. */
const blankDats = (value: unknown): boolean => sapBlank(value) || String(value).trim() === SAP_DATS_BLANK;
/** PO numbers per block of item and history reads. */
export const LEDGER_BLOCK = 2000;

/**
 * TCURF stores the validity date inverted (99999999 minus the date). The non-throwing form is
 * what the ledger uses: an unreadable GDATU becomes the caller's named `malformed_value` STOP
 * with the line's company and keys (the bare sentence this replaced was caught and relabelled
 * at the one call site, invisible to the F7 guard). The exported throwing form stays for any
 * other caller and now throws that same named problem (no company/document context available).
 */
function factorDateOrNull(value: unknown): string | null {
  const text = String(value ?? '');
  if (!/^\d{8}$/.test(text)) return null;
  const checked = dateProblem(String(99_999_999 - Number(text)).padStart(8, '0'), { table_name: 'TCURF', field_name: 'GDATU' });
  return checked.kind === 'ok' ? checked.iso : null;
}

export function factorDate(value: string): string {
  const valid = factorDateOrNull(value);
  if (valid === null) {
    throw new RunProblem('malformed_value', [{ table_name: 'TCURF', field_name: 'GDATU', value: String(value ?? '') }]);
  }
  return valid;
}

export interface LedgerLine {
  company_code: string; document_key: string; line_key: string; document_date: string; document_category: string;
  item_state: string; return_item: 'Y' | 'N'; vendor: string; loekz: string;
  net_document: string; currency_document: string; net_local: string; currency_local: string;
  /** Only for deleted lines: what was received or invoiced before deletion, never more than the net. Blank otherwise. */
  consumed_document: string; consumed_local: string;
  delivery_completed: 'Y' | 'N'; final_invoice: 'Y' | 'N'; invoice_expected: 'Y' | 'N';
  received_document: string; received_local: string; invoiced_document: string; invoiced_local: string;
  /**
   * 'Y' only for a DELETED line whose fully valued history has at least one receipt and at least one
   * invoice event and whose RAW receipt and invoice legs (document and local) all sum to exactly zero.
   * 'N' when history exists but any raw leg is nonzero (even if it displays as zero), a leg is missing
   * or the history was listed. Blank otherwise.
   */
  history_settled: 'Y' | 'N' | '';
}
/**
 * One side (DOCUMENT or LOCAL) of a listed line's amount, when it is known without guessing.
 * `net` is the unsigned PO net; `committed` and `open` are the line's exact contributions to the
 * controls that count it (return items turned, deleted lines at consumed value, open amounts
 * limited as the measure limits them). A contribution that cannot be worked out is absent, never
 * guessed: the control then refuses instead of reconciling with a wrong number.
 */
export interface LedgerExclusionAmount {
  currency: string;
  net: string;
  committed?: string;
  open?: string;
  received?: string;
  invoiced?: string;
}
export interface LedgerExclusion {
  company_code: string; document_key: string; line_key: string; reason: string;
  /** Month of the PO date (YYYY-MM). Absent when the PO date is blank: the period is unknown, never guessed. */
  period?: string;
  category?: string;
  state?: string;
  return_item?: 'Y' | 'N';
  /** For zero_value_split: the EKKN field that held the chosen split weight (MENGE, VPROZ or NETWR). */
  account_field?: string;
  /** For an account-line exception (unassigned_account_line): the EKKN account line (ZEKKN). */
  account_line?: string;
  /** What the line would add to the DOCUMENT/LOCAL controls, when that can be worked out exactly. */
  document?: LedgerExclusionAmount;
  local?: LedgerExclusionAmount;
}
export interface Ledger {
  lines: LedgerLine[];
  excluded: LedgerExclusion[];
  /**
   * Window orphans listed (F7, DQ-18): EKPO/EKKN/EKET children whose parent PO is not in this load
   * but whose EKBE evidence is only in another year, so the parent sits outside the load window.
   * Complete records (never capped), carried beside `excluded` because they have no company,
   * currency or period and so no control contribution; the ledger-based builds persist them as
   * `orphan_item` RunProblems (keyed by run) and DataNotes (keyed by load) like the exclusions.
   */
  orphanRecords: ProblemRecord[];
}

/**
 * Builds the ledger for the PO cohort of `year` (PO date in the year; every PO of the load when no year is given; a PO
 * with a blank date is always listed, never assigned to a year). Lines that cannot be valued are listed with a reason and
 * never silently dropped: unknown category, blank PO currency, negative net, no PO rate for a foreign-currency line,
 * blank mandatory date, or history in another currency.
 */
export async function poLedger(db: any, load_id: string, year?: string, options: { block?: number } = {}): Promise<Ledger> {
  const { lines, excluded, orphanRecords } = await build(db, load_id, year, options);
  return { lines, excluded, orphanRecords };
}

export interface LineKey { document_key: string; line_key: string }
/** The most history rows read for one request; above it no line is answered. */
export const LINE_HISTORY_LIMIT = 10_000;
export interface LineLedger {
  lines: LedgerLine[];
  excluded: LedgerExclusion[];
  /** Asked for and not answered: the load does not hold the line, or the rules above refuse it. */
  refused: LineKey[];
  /** More history rows than the limit: nothing is answered, because a part of a sum is never given. */
  tooMuchHistory: boolean;
}

/**
 * The ledger for named order lines only (the drill-down pilot): the same rules, reading only those items and their
 * history. The checks that need the whole load (orphan rows) are left to the builds, and a line the rules would stop
 * a build for is refused on its own, so that it does not take the other lines with it.
 */
export async function poLedgerLines(db: any, load_id: string, wanted: LineKey[],
  options: { historyLimit?: number } = {}): Promise<LineLedger> {
  const only = [...new Map(wanted.map((key) => [`${key.document_key}\0${key.line_key}`, key])).values()];
  // Each line is one term of the query; a page asks for at most 100.
  if (only.length > 500) throw new Error('PO ledger: too many lines asked for at once');
  if (!only.length) return { lines: [], excluded: [], refused: [], tooMuchHistory: false };
  const { lines, excluded, refused, tooMuchHistory } = await build(db, load_id, undefined, { ...options, only });
  return { lines, excluded, refused, tooMuchHistory };
}

async function build(db: any, load_id: string, year: string | undefined,
  options: { block?: number; only?: LineKey[]; historyLimit?: number }): Promise<Ledger & LineLedger> {
  const { only } = options;
  const { SELECT } = (cds as any).ql;
  if (year !== undefined && !/^\d{4}$/.test(year)) throw new Error('PO ledger needs a four-digit year');
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const block = options.block ?? LEDGER_BLOCK;
  if (!Number.isInteger(block) || block < 1) throw new Error('PO ledger block size must be a positive whole number');
  const read = (table: string, more: object = {}) =>
    db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: load.source, MANDT: load.client, ...more }));
  // The small tables are read whole. The big ones (items, history) are read in blocks of PO numbers, so memory holds one block of
  // raw rows plus the finished lines, never the whole of EKPO and EKBE (the jod-srv agent has 512 MB).
  const [headers, companies, factors, currencies] = await Promise.all([
    read('EKKO', only ? { EBELN: { in: [...new Set(only.map((key) => key.document_key))] } } : {}), read('T001'), read('TCURF'),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: load.source })),
  ]);
  // Window orphans (F7, DQ-18): an EKPO item, EKKN account line or EKET schedule line whose parent is nowhere in this
  // load. The EKBE evidence for the same PO decides (§11.2 F7): history in the load's year (`LoadHeader`
  // year) means the parent belongs to this window and the load is broken (STOP, capped 20 + total);
  // only other-year history means the parent sits in an earlier slice (LIST, complete records in
  // `orphanRecords`); no history proves nothing (STOP). Orphan keys are counted inside the database
  // (NOT EXISTS), then only the orphan keys and their EKBE years are read.
  if (!/^[0-9a-f-]{36}$/.test(load_id) || !/^\d{3}$/.test(String(load.client)) || !knownSource(load.source)) throw new Error('PO ledger load key is not plain');
  const loadYear = await loadYearFor(db, load_id);
  const orphanKeys = async (child: string, parent: string, aliases: string[] = []): Promise<Array<Record<string, string>>> => {
    const extra = aliases.map((alias) => `, i.${alias} AS "${alias}"`).join('');
    // EKPO (the parent of EKKN/EKET) is keyed by EBELN+EBELP; EKKO (EKPO's parent) by EBELN alone.
    const parentKey = parent === 'EKPO' ? ' AND p.EBELP = i.EBELP' : '';
    const rows = await selectQuoted(db,
      `SELECT i.EBELN AS "EBELN", i.EBELP AS "EBELP"${extra} FROM jod_raw_${child} i ` +
      `WHERE i.load_id = '${load_id}' AND i.source = '${load.source}' AND i.MANDT = '${load.client}' ` +
      `AND NOT EXISTS (SELECT 1 FROM jod_raw_${parent} p WHERE p.load_id = i.load_id AND p.source = i.source AND p.MANDT = i.MANDT AND p.EBELN = i.EBELN${parentKey})`,
      ['EBELN', 'EBELP', ...aliases]);
    return rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, String(v ?? '')])));
  };
  const orphanRecords: ProblemRecord[] = [];
  const orphanStops: ProblemRecord[] = [];
  const classifyOrphans = async (table: string, rows: Array<Record<string, string>>): Promise<void> => {
    if (!rows.length) return;
    const yearsByPo = new Map<string, string[]>();
    const poNumbers = [...new Set(rows.map((row) => row.EBELN))];
    for (let at = 0; at < poNumbers.length; at += 500) {
      const history = await db.run(SELECT.from('jod.raw.EKBE').columns('EBELN', 'GJAHR')
        .where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: poNumbers.slice(at, at + 500) } }));
      for (const row of history) addTo(yearsByPo, String(row.EBELN), String(row.GJAHR));
    }
    for (const row of rows) {
      // Only a well-formed year is EKBE evidence: a blank/malformed year proves no other-year slice.
      const years = (yearsByPo.get(row.EBELN) ?? []).filter((year) => /^\d{4}$/.test(year));
      const inLoadYear = loadYear !== null && years.includes(loadYear);
      const evidence = compositeValue({
        ...(table === 'EKET' ? { etenr: row.ETENR ?? '' } : {}),
        ...(table === 'EKKN' ? { zekkn: row.ZEKKN ?? '' } : {}),
        ekbe_in_load_year: inLoadYear && loadYear ? loadYear : null, ekbe_any: years.length ? 'yes' : 'no',
      });
      const record: ProblemRecord = {
        table_name: table, field_name: 'EBELN', document: row.EBELN,
        item: table === 'EKKN' ? `${row.EBELP}-${row.ZEKKN}` : row.EBELP, value: evidence,
      };
      // No load year to judge by (missing LoadHeader): every orphan STOPs, whatever the evidence.
      if (loadYear === null || orphanClassByEkbe(inLoadYear, years.length > 0) === 'stop') orphanStops.push(record);
      else orphanRecords.push(record);
    }
  };
  if (!only) {
    await classifyOrphans('EKPO', await orphanKeys('EKPO', 'EKKO'));
    await classifyOrphans('EKKN', await orphanKeys('EKKN', 'EKPO', ['ZEKKN']));
    await classifyOrphans('EKET', await orphanKeys('EKET', 'EKPO', ['ETENR']));
    if (orphanStops.length) throw stopped('orphan_item', orphanStops);
  }
  // TCURX on QAS holds rows that are not currencies in use (keys like '11'..'14' with 11..14 places). Only a currency this ledger
  // really values has to have usable places, so the check runs when a currency is looked up, never on the whole table
  // (the first full run on jod-dev refused every PO measure because of those rows). The shared helper
  // (srv/source-values.ts) also owns the missing-currency default: 2 only for a valid code from a load
  // whose TCURX extract is known complete.
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const places: Record<string, unknown> = {};
  for (const row of currencies) places[String(row.CURRKEY)] = row.CURRDEC;
  // A blank PO currency is listed as 'blank PO currency', never valued, so its places are never used;
  // the 2 here only keeps that listing flow identical to the pre-F1 copy. A used currency goes through
  // rawCurrencyPlaces (F7): an incomplete TCURX extract is `reference_table_incomplete`, an unusable
  // CURRDEC a `malformed_value` -- both named STOPs, never the helper's bare sentences.
  const decimals = (currency: string, ctx: RawContext): number => sapBlank(currency) ? 2
    : rawCurrencyPlaces(currency, places, tcurxComplete, { ...ctx, table_name: 'TCURX', field_name: 'CURRDEC' });
  // SAP stores amounts with two decimals; the external amount is the stored one shifted by the currency's places.
  // A blank or malformed stored amount is a named STOP (DQ-9/16): parseRawAmount with the caller's context.
  const external = (stored: unknown, currency: string, ctx: RawContext): Decimal =>
    shiftDecimal(parseRawAmount(stored, ctx), 2 - decimals(currency, ctx));
  const currencyCtx = (currency: unknown): { currency_document?: string } =>
    (/^[A-Z]{3}$/.test(String(currency ?? '')) ? { currency_document: String(currency) } : {});
  const companyCurrency = new Map<string, string>(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const byPair = new Map<string, any[]>();
  for (const factor of factors) {
    const key = `${factor.KURST}\0${factor.FCURR}\0${factor.TCURR}`;
    addTo(byPair, key, factor);
  }
  const orders = new Map<string, any>(headers.map((row: any) => [row.EBELN, row]));
  // Every header's date is validated before the year filter: a present but malformed mandatory date
  // must refuse, never be silently skipped because its year prefix does not match the requested year
  // (ruling 2). A blank date stays blank (no year, period unknown).
  const poDates = new Map<string, string | null>();
  const unreadable = new Set<string>();
  for (const order of orders.values()) {
    // Wired through dateProblem (F7 review): a present but malformed BEDAT is the named
    // malformed_value STOP with the header's company and PO number, never the bare helper
    // sentence the direct call used to escape with. Blank (incl. 00000000) stays null.
    const checked = dateProblem(order.BEDAT, {
      company_code: order.BUKRS ? String(order.BUKRS) : undefined,
      table_name: 'EKKO', field_name: 'BEDAT',
      document: order.EBELN ? String(order.EBELN) : undefined,
    });
    if (checked.kind === 'invalid') {
      if (!only) throw checked.problem;
      unreadable.add(String(order.EBELN));
      continue;
    }
    poDates.set(String(order.EBELN), checked.kind === 'ok' ? checked.iso : null);
  }

  const lines: LedgerLine[] = [];
  const excluded: LedgerExclusion[] = [];
  // Ambiguous TCURF rates (DQ-21): collected per affected line, thrown capped (20 + total) after the cohort.
  const ambiguousRecords: ProblemRecord[] = [];
  const refused: LineKey[] = [];
  if (only) return ownLines(only);
  // The cohort: the POs dated in the year (every PO when no year is given). A PO with a blank (or 00000000) date is
  // always in the cohort: it is listed as 'blank mandatory date' once per pass, never assigned to a year, and never
  // duplicated (each PO header enters this map once). PO-number order, cut into blocks.
  const cohort = [...orders.values()].filter((order: any) => blankDats(order.BEDAT) || year === undefined || String(order.BEDAT).startsWith(year))
    .map((order: any) => String(order.EBELN)).sort();
  for (let at = 0; at < cohort.length; at += block) {
    const numbers = cohort.slice(at, at + block);
    const [items, events] = await Promise.all([
      db.run(SELECT.from('jod.raw.EKPO').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: numbers } })),
      db.run(SELECT.from('jod.raw.EKBE').where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: numbers }, VGABE: { in: ['1', '2'] } })),
    ]);
    ledgerBlock(items, events);
  }
  if (ambiguousRecords.length) throw stopped('ambiguous_rate', ambiguousRecords);
  return { lines, excluded, orphanRecords, refused, tooMuchHistory: false };

  async function ownLines(keys: LineKey[]): Promise<Ledger & LineLedger> {
    const named = keys.flatMap((key, i) => {
      const term = { xpr: [{ ref: ['EBELN'] }, '=', { val: key.document_key }, 'and', { ref: ['EBELP'] }, '=', { val: key.line_key }] };
      return i ? ['or', term] : [term];
    });
    // The order numbers too: the pairs alone are matched against every row of the table.
    const numbers = [...new Set(keys.map((key) => key.document_key))];
    const of = (table: string) => SELECT.from(`jod.raw.${table}`)
      .where({ load_id, source: load.source, MANDT: load.client, EBELN: { in: numbers } }).where([{ xpr: named }]);
    // Counted before it is read: history is never cut.
    const [counted] = await db.run(of('EKBE').columns('count(*) as total').where({ VGABE: { in: ['1', '2'] } }));
    if (Number(counted.total) > (options.historyLimit ?? LINE_HISTORY_LIMIT)) {
      return { lines, excluded, orphanRecords, refused, tooMuchHistory: true };
    }
    const [items, events] = await Promise.all([db.run(of('EKPO')), db.run(of('EKBE').where({ VGABE: { in: ['1', '2'] } }))]);
    for (const { document_key, line_key } of keys) {
      const same = (row: any) => row.EBELN === document_key && row.EBELP === line_key;
      const item = items.find(same);
      if (!item || !orders.has(document_key) || unreadable.has(document_key)) {
        refused.push({ document_key, line_key });
        continue;
      }
      const before = [lines.length, excluded.length];
      try {
        ledgerBlock([item], events.filter(same));
      } catch {
        // ledgerBlock reads no table, so whatever it threw is about this line.
        lines.length = before[0];
        excluded.length = before[1];
        refused.push({ document_key, line_key });
      }
    }
    return { lines, excluded, orphanRecords, refused, tooMuchHistory: false };
  }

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
    // A PO with no currency at all (4 such POs on QAS FY2025) cannot be valued: it is listed as 'blank PO currency',
    // which takes precedence over 'no PO rate' so the cause is not hidden. A currency that is present but malformed,
    // or a company without a usable currency, still stops the load.
    const blankCurrency = sapBlank(order.WAERS);
    // Company currency is configuration (F7 review): missing or blank is the named
    // company_currency_missing STOP, a present but malformed code (company or PO) is
    // malformed_value — both naming the company, table/field, PO and line and the raw code.
    // A blank PO currency stays listed below ('blank PO currency'), never valued.
    if (local == null || sapBlank(local)) {
      throw new RunProblem('company_currency_missing', [{
        company_code: String(order.BUKRS), table_name: 'T001', field_name: 'WAERS',
        document: String(item.EBELN), item: String(item.EBELP),
      }]);
    }
    // Validation only: the validated text is `local`/`order.WAERS` themselves below.
    rawCurrencyCode(local, {
      company_code: String(order.BUKRS), table_name: 'T001', field_name: 'WAERS',
      document: String(item.EBELN), item: String(item.EBELP),
    });
    if (!blankCurrency) {
      rawCurrencyCode(order.WAERS, {
        company_code: String(order.BUKRS), table_name: 'EKKO', field_name: 'WAERS',
        document: String(item.EBELN), item: String(item.EBELP),
      });
    }
    const category = PO_CATEGORY[order.BSTYP] ?? 'UNKNOWN';
    assertIndicator(item.LOEKZ, ['', 'L', 'S'], { company_code: String(order.BUKRS), table_name: 'EKPO',
      field_name: 'LOEKZ', document: String(item.EBELN), item: String(item.EBELP) });
    const deletion = item.LOEKZ ?? '';
    const state = deletion === 'L' ? 'DELETED' : order.MEMORY === 'X' ? 'HELD' : deletion === 'S' ? 'BLOCKED' : order.FRGRL === 'X' ? 'UNRELEASED' : 'ACTIVE';
    const returned = item.RETPO === 'X';
    // The measure's own invoice-expected flag (openCommitment.ts openFor): 'Y' only for REPOS X, so a blank
    // REPOS is 'N' (not expected) exactly as in the measure, never read as "not N".
    const invoiceExpected = flag(item.REPOS);
    const documentPlaces = decimals(order.WAERS, { company_code: String(order.BUKRS), table_name: 'EKKO',
      field_name: 'WAERS', document: String(item.EBELN), item: String(item.EBELP) });
    const localPlaces = decimals(local, { company_code: String(order.BUKRS), table_name: 'T001',
      field_name: 'WAERS', document: String(item.EBELN), item: String(item.EBELP) });
    const fix = (value: Decimal, places: number) => toFixedDecimal(value, places);
    // A blank (or 00000000) PO date is listed, never forced into a year or a sentinel date: it belongs to no period.
    const poDate = poDates.get(item.EBELN)!;
    const period = poDate?.slice(0, 7) ?? undefined;
    const net = external(item.NETWR, order.WAERS, { company_code: String(order.BUKRS), table_name: 'EKPO',
      field_name: 'NETWR', document: String(item.EBELN), item: String(item.EBELP), ...currencyCtx(order.WAERS) });
    // What the line would add to the DOCUMENT control: its own net, whenever the PO currency is a
    // usable code (a negative net is exact too: the controls need its signed value). The LOCAL amount
    // is exact only when the line needs no rate (same currency, or a zero net), or when the PO's rate
    // is known; otherwise it stays unknown rather than guessed.
    const documentAmount = (): Decimal | undefined =>
      (!blankCurrency && /^[A-Z]{3}$/.test(order.WAERS) ? net : undefined);
    const localAmount = (document: Decimal | undefined, knownRate: boolean): Decimal | undefined => {
      if (document === undefined) return undefined;
      if (document.coefficient === 0n) return ZERO;
      if (order.WAERS === local) return document;
      if (!knownRate) return undefined;
      // The rate is applied to the magnitude and the sign kept: a negative net stays exact, never a guessed sign.
      const negative = document.coefficient < 0n;
      const magnitude = negative ? { coefficient: -document.coefficient, scale: document.scale } : document;
      try {
        const converted = parseDecimal(value(toFixedDecimal(magnitude, Math.max(magnitude.scale, documentPlaces)), '1', '1', 'S').amount_local);
        return negative ? { coefficient: -converted.coefficient, scale: converted.scale } : converted;
      } catch { return undefined; }
    };
    // The history of this line: with none its received and invoiced totals are exactly zero, so the
    // progress and open controls can be reconciled. With history they are known only when the line
    // was fully valued, and the listed path never claims a partial total.
    const noHistory = (history.get(`${item.EBELN}\0${item.EBELP}`) ?? []).length === 0;
    const turnSign = returned ? -1n : 1n;
    // The open amount, by the measure's own rule (openCommitment.ts openFor): deleted, finally invoiced or
    // not-expected lines are zero; otherwise what is not yet delivered/invoiced, never below zero.
    const openAmount = (amount: Decimal): Decimal => {
      if (state === 'DELETED' || item.EREKZ === 'X' || invoiceExpected === 'N') return ZERO;
      const limit = item.ELIKZ === 'X' ? ZERO : amount; // no history: received is exactly zero
      return limit.coefficient < 0n ? ZERO : limit;
    };
    // One side of a listed line: the unsigned net, and the exact contributions to the controls that
    // count it. A contribution that cannot be exact is absent; a group with any such row refuses.
    const amountOf = (value: Decimal, currency: string, places: number): LedgerExclusionAmount => {
      const signed = { coefficient: value.coefficient * turnSign, scale: value.scale };
      // Committed counts a deleted line at consumed value (zero when it has no history), others signed.
      const committed = state === 'DELETED' ? (noHistory ? '0' : undefined) : toFixedDecimal(signed, places);
      // Open counts the open amount, and only when its limit and history are exact (no history here).
      const openDec = openAmount(value);
      // A zero contribution is written at the currency's places, exactly as the measure fixes its totals.
      const open = state === 'DELETED' || item.EREKZ === 'X' || invoiceExpected === 'N'
        ? toFixedDecimal(ZERO, places)
        : noHistory ? toFixedDecimal({ coefficient: openDec.coefficient * turnSign, scale: openDec.scale }, places) : undefined;
      return { currency, net: fix(value, places),
        ...(committed !== undefined ? { committed } : {}),
        ...(open !== undefined ? { open } : {}),
        ...(noHistory ? { received: '0', invoiced: '0' } : {}) };
    };
    // One listed line. `null` means "explicitly unknown"; `undefined` means "work it out from what is known".
    const list = (reason: string, document: Decimal | null | undefined = undefined, localKnown: Decimal | null | undefined = undefined, knownRate = true): void => {
      const doc = document === undefined ? documentAmount() : document;
      const loc = localKnown === undefined ? localAmount(doc ?? undefined, knownRate) : localKnown;
      excluded.push({ ...identity, reason, ...(period ? { period } : {}), category, state, return_item: returned ? 'Y' : 'N',
        ...(doc !== null && doc !== undefined ? { document: amountOf(doc, order.WAERS, documentPlaces) } : {}),
        ...(loc !== null && loc !== undefined ? { local: amountOf(loc, local, localPlaces) } : {}) });
    };
    if (poDate === null) {
      const document = documentAmount();
      list('blank mandatory date', document, document !== undefined && (order.WAERS === local || document.coefficient === 0n)
        ? (document.coefficient === 0n ? ZERO : document) : null, false);
      continue;
    }

    // The PO's own rate: the newest rate-type-M factor valid on the PO date. Not found: the line is listed, never guessed.
    let rate: { exchange_rate: string; from_factor: string; to_factor: string } | null = null;
    if (order.WAERS !== local) {
      const matching = (byPair.get(`M\0${order.WAERS}\0${local}`) ?? [])
        .map((factor: any) => {
          const valid = factorDateOrNull(factor.GDATU);
          if (valid === null) {
            throw new RunProblem('malformed_value', [{ company_code: String(order.BUKRS), table_name: 'TCURF',
              field_name: 'GDATU', document: String(item.EBELN), item: String(item.EBELP), value: String(factor.GDATU ?? '') }]);
          }
          return { factor, valid };
        })
        .filter(({ valid }) => valid <= poDate).sort((a, b) => b.valid.localeCompare(a.valid));
      const rateValue = Number(order.WKURS);
      if (matching.length > 1 && matching[0].valid === matching[1].valid) {
        // Ambiguous rate (DQ-21): name every colliding line this build in the thrown STOP (capped 20 + total).
        ambiguousRecords.push(ambiguousTcurfRecord({ company_code: String(order.BUKRS), table_name: 'TCURF',
          field_name: 'GDATU', document: String(item.EBELN), item: String(item.EBELP) },
          `${order.WAERS}/${local}`, matching[0].valid,
          matching.filter((entry) => entry.valid === matching[0].valid).map((entry) => entry.factor)));
      } else if (matching.length && order.WKURS != null && rateValue !== 0) {
        rate = { exchange_rate: String(order.WKURS), from_factor: String(matching[0].factor.FFACT), to_factor: String(matching[0].factor.TFACT) };
      }
    }
    // One amount (or quantity at a price), valued in both currencies the same way a receipt is.
    const value = (quantity: string, price: string, unit: string, sign: 'S' | 'H') => calculateReceivedEvent({
      quantity, net_price: price, price_unit: unit, currency_document: order.WAERS, currency_local: local,
      currency_decimals: { [order.WAERS]: documentPlaces, [local]: localPlaces }, shkzg: sign, ...(rate ?? {}),
    });

    let reason = '';
    let netDocument = ZERO; let netLocal = ZERO; let valuedNet = false;
    if (category === 'UNKNOWN') reason = 'unknown category';    else if (blankCurrency) reason = 'blank PO currency';
    else if (net.coefficient < 0n) reason = 'negative net';
    else if (order.WAERS !== local && !rate) reason = 'no PO rate';
    else {
      const valued = value(toFixedDecimal(net, Math.max(net.scale, documentPlaces)), '1', '1', 'S');
      netDocument = parseDecimal(valued.amount_document); netLocal = parseDecimal(valued.amount_local);
      valuedNet = true;
    }

    let receivedDocument = ZERO; let receivedLocal = ZERO; let invoicedDocument = ZERO; let invoicedLocal = ZERO;
    let historyEvents = 0; let receiptEvents = 0; let invoiceEvents = 0;
    let rawReceivedDocument = fraction(0n); let rawReceivedLocal = fraction(0n);
    let rawInvoicedDocument = fraction(0n); let rawInvoicedLocal = fraction(0n);
    if (!reason) {
      const price = shiftDecimal(parseRawAmount(item.NETPR, { company_code: String(order.BUKRS), table_name: 'EKPO',
        field_name: 'NETPR', document: String(item.EBELN), item: String(item.EBELP), ...currencyCtx(order.WAERS) }), 2 - documentPlaces);
      for (const event of history.get(`${item.EBELN}\0${item.EBELP}`) ?? []) {
        assertIndicator(event.SHKZG, ['S', 'H'], { company_code: String(order.BUKRS), table_name: 'EKBE',
          field_name: 'SHKZG', document: String(item.EBELN), item: String(item.EBELP) });
        const sign = event.SHKZG === 'H' ? -1n : 1n;
        // History in another currency than the line's: the whole line is listed (oracle rule), not partly valued.
        if (event.HSWAE !== local || (event.VGABE === '2' && event.WAERS !== order.WAERS)) { reason = 'history currency'; break; }
        historyEvents += 1;
        if (event.VGABE === '1') {
          receiptEvents += 1;
          const valued = value(String(event.BPMNG), toFixedDecimal(price, Math.max(price.scale, documentPlaces)), String(item.PEINH), event.SHKZG);
          receivedDocument = addDecimal(receivedDocument, parseDecimal(valued.amount_document));
          receivedLocal = addDecimal(receivedLocal, parseDecimal(valued.amount_local));
          // RAW receipt leg: quantity x price / price unit without rounding, signed by SHKZG, plus its
          // unrounded local conversion with the PO rate and factors.
          const quantity = parseDecimal(String(event.BPMNG));
          const priceUnit = parseDecimal(String(item.PEINH));
          const eventSign = event.SHKZG === 'H' ? -1n : 1n;
          const rawDocument = fractionDivide(fractionMultiply(fractionOf(quantity), fractionOf(price)), fractionOf(priceUnit));
          const signedRawDocument = fraction(rawDocument.numerator * eventSign, rawDocument.denominator);
          rawReceivedDocument = fractionAdd(rawReceivedDocument, signedRawDocument);
          if (order.WAERS === local) {
            rawReceivedLocal = fractionAdd(rawReceivedLocal, signedRawDocument);
          } else {
            const exchange = parseDecimal(rate!.exchange_rate);
            const fromFactor = parseDecimal(rate!.from_factor);
            const toFactor = parseDecimal(rate!.to_factor);
            const conversion = exchange.coefficient > 0n
              ? fractionDivide(fractionMultiply(fractionOf(exchange), fractionOf(toFactor)), fractionOf(fromFactor))
              : fractionDivide(fractionOf(toFactor), fractionMultiply(
                fractionOf({ coefficient: -exchange.coefficient, scale: exchange.scale }), fractionOf(fromFactor)));
            rawReceivedLocal = fractionAdd(rawReceivedLocal, fractionMultiply(signedRawDocument, conversion));
          }
        } else {
          invoiceEvents += 1;
          const document = external(event.WRBTR, event.WAERS, { company_code: String(order.BUKRS), table_name: 'EKBE',
            field_name: 'WRBTR', document: String(item.EBELN), item: String(item.EBELP), ...currencyCtx(event.WAERS) });
          const localAmount = external(event.DMBTR, event.HSWAE, { company_code: String(order.BUKRS), table_name: 'EKBE',
            field_name: 'DMBTR', document: String(item.EBELN), item: String(item.EBELP), ...currencyCtx(event.HSWAE) });
          invoicedDocument = addDecimal(invoicedDocument, { coefficient: document.coefficient * sign, scale: document.scale });
          invoicedLocal = addDecimal(invoicedLocal, { coefficient: localAmount.coefficient * sign, scale: localAmount.scale });
          // RAW invoice leg: the stored WRBTR and DMBTR amounts signed by SHKZG, before any floor or cap.
          rawInvoicedDocument = fractionAdd(rawInvoicedDocument, fractionOf({ coefficient: document.coefficient * sign, scale: document.scale }));
          rawInvoicedLocal = fractionAdd(rawInvoicedLocal, fractionOf({ coefficient: localAmount.coefficient * sign, scale: localAmount.scale }));
        }
      }
    }
    if (reason) {
      // Only a net that was really valued is claimed (a history-currency line); otherwise the document net is
      // exact but the local one only when no rate is needed. The history totals are partial, so never claimed.
      list(reason, valuedNet ? netDocument : undefined, valuedNet ? netLocal : undefined,
        valuedNet || order.WAERS === local || rate !== null);
      continue;
    }
    // Return items turn the history sign; every history total is floored at zero.
    const turn = returned ? -1n : 1n;
    const floored = (value: Decimal): Decimal => {
      const turned = { coefficient: value.coefficient * turn, scale: value.scale };
      return turned.coefficient < 0n ? ZERO : turned;
    };
    const [received, receivedLoc, invoiced, invoicedLoc] = [floored(receivedDocument), floored(receivedLocal), floored(invoicedDocument), floored(invoicedLocal)];
    const larger = (a: Decimal, b: Decimal) => (compareDecimal(a, b) >= 0 ? a : b);
    const smaller = (a: Decimal, b: Decimal) => (compareDecimal(a, b) <= 0 ? a : b);
    const consumedDocument = smaller(larger(received, invoiced), netDocument);
    const consumedLocal = smaller(larger(receivedLoc, invoicedLoc), netLocal);
    const rawZero = rawReceivedDocument.numerator === 0n && rawReceivedLocal.numerator === 0n
      && rawInvoicedDocument.numerator === 0n && rawInvoicedLocal.numerator === 0n;
    const historySettled: LedgerLine['history_settled'] = historyEvents === 0 ? ''
      : !rawZero || receiptEvents === 0 || invoiceEvents === 0 ? 'N'
      : state === 'DELETED' ? 'Y' : '';
    lines.push({
      ...identity, document_date: poDate, document_category: category, item_state: state, return_item: returned ? 'Y' : 'N',
      vendor: sapBlank(order.LIFNR) ? NO_SUPPLIER : String(order.LIFNR), loekz: deletion,
      net_document: fix(netDocument, documentPlaces), currency_document: order.WAERS, net_local: fix(netLocal, localPlaces), currency_local: local,
      consumed_document: state === 'DELETED' ? fix(consumedDocument, documentPlaces) : '', consumed_local: state === 'DELETED' ? fix(consumedLocal, localPlaces) : '',
      delivery_completed: flag(item.ELIKZ), final_invoice: flag(item.EREKZ), invoice_expected: invoiceExpected,
      received_document: fix(received, documentPlaces), received_local: fix(receivedLoc, localPlaces),
      invoiced_document: fix(invoiced, documentPlaces), invoiced_local: fix(invoicedLoc, localPlaces),
      history_settled: historySettled,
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

// Diagnosis over a cohort's POs: the distinct company / currency pairs that are unusable, with PO counts.
// Codes only (company code, currency key, how it fails), never a PO number or an amount. Kept exported
// for tests/diagnosis; the ledger refusal itself is the named STOP in ledgerBlock above (F7 review).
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
