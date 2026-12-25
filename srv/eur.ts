// What every report does to show EUR (decisions 37 and 38, docs/measures/group-currency.md): which amount of a line
// is converted, the three EUR amounts of a line with the rates used and the gaps, the status per rate type, and the
// checks E1 to E5. The rate itself is `group-currency.ts`. A report calls these; none has a rule of its own.
//
// Nothing here logs or returns an order, document or line amount with a failure.
import cds from '@sap/cds';
import { RATE_TYPES, EUR, toEur, rateBook, type RateBook, type RateType, type TcurfRow, type TcurrRow, type TcurvRow } from './group-currency.ts';
import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';

/** `sap`: books amount for companies with books in EUR, document currency for the others. `company`: books for all. */
export type SourceRule = 'sap' | 'company';
export const SOURCE_RULE: SourceRule = 'sap';

/** Both amounts of a line, as the report stores them: real decimals, signed. */
export interface LineAmounts { local: string; currency_local: string; document: string; currency_document: string }
export interface Money { amount: string; currency: string }

/** The one answer to "which amount is converted". To be confirmed by Finance. */
export function eurSource(line: LineAmounts, rule: SourceRule = SOURCE_RULE): Money {
  return rule === 'company' || line.currency_local === EUR
    ? { amount: line.local, currency: line.currency_local }
    : { amount: line.document, currency: line.currency_document };
}

export type EurColumns = { eur_eurx: string | null; eur_m: string | null; eur_p: string | null };
export const COLUMN: Record<RateType, keyof EurColumns> = { EURX: 'eur_eurx', M: 'eur_m', P: 'eur_p' };
/** Why a line has no amount of a rate type. */
export type EurReasons = { eur_eurx_reason: string | null; eur_m_reason: string | null; eur_p_reason: string | null };

export interface RateDate { date: string; source: 'translation' | 'posting' | 'order' | 'key' | 'receipt' }

/** SAP's translation date (BKPF-WWERT) of an accounting document; the posting date when it is not there. */
export function translationDate(wwert: unknown, posting_date: string): RateDate {
  const text = String(wwert ?? '');
  const iso = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  const day = /^\d{8}$/.test(text) ? new Date(`${iso}T00:00:00Z`) : null;
  return day && !Number.isNaN(day.valueOf()) && day.toISOString().slice(0, 10) === iso
    ? { date: iso, source: 'translation' } : { date: posting_date, source: 'posting' };
}

export interface RateRows { rates: TcurrRow[]; factors: TcurfRow[]; types: TcurvRow[] }

/** The rates of a load to and from EUR, or null when it holds none: then no EUR figure is built from that load. */
export async function loadRates(db: any, load_id: string): Promise<RateRows | null> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const at = { load_id, MANDT: load.client };
  const rows = async (table: string, more: object) => [
    ...await db.run(SELECT.from(`jod.raw.${table}`).where({ ...at, ...more })),
  ];
  const rates = [...await rows('TCURR', { TCURR: EUR }), ...await rows('TCURR', { FCURR: EUR })];
  if (!rates.length) return null;
  const factors = [...await rows('TCURF', { TCURR: EUR }), ...await rows('TCURF', { FCURR: EUR })];
  return { rates, factors, types: await rows('TCURV', {}) };
}

export interface EurLine {
  company_code: string; source: Money; rateDate: string;
  /** The line's amount in its other currency, company or document, where the report holds both. */
  other?: string | null;
  /** Other amounts of the same line, in the same currency: it has no rate when one of them is too long in EUR. */
  alongside?: readonly string[];
}
export interface EurRateUsed {
  load_id: string; measure: string; rate_type: RateType; currency: string; rate_date: string; used_type: string;
  direction: string; valid_from: string; rate: string; factor_from: string; factor_to: string; old: boolean;
  factors_differ: boolean;
}
export interface EurGap {
  load_id: string; measure: string; rate_type: RateType; company_code: string; month: string; currency: string;
  reason: string; first_rate: string | null; lines: number; amount: string;
}

// The longest EUR amount: 15 digits before the point. A longer one comes from an absurd rate or factor. It would not
// fit its column, and the failed insert would take the report's company currency lines with it: it has no rate.
const DIGITS = 15;
const fits = (amount: string) => amount.replace('-', '').split('.')[0].length <= DIGITS;

/** The reason of a line that shows 0.00 EUR without a rate. It is not a gap. */
export const NO_RATE_NEEDED = 'no_rate_needed';
// Exactly zero as stored. An empty or unreadable amount is not zero.
const isZero = (amount: unknown) => /^-?0+(\.0*)?$/.test(String(amount ?? ''));

/** A line of exactly zero in another currency than EUR: no rate is looked for, so it needs no date either. */
export const needsNoRate = (source: Money, other?: string | null): boolean =>
  source.currency !== EUR && isZero(source.amount) && (other === undefined || isZero(other));

const add = (total: string, amount: string) => plain(addDecimal(parseDecimal(total), parseDecimal(amount)));
const plain = (value: Decimal) => toFixedDecimal(value, value.scale);

/** What a stored line keeps of its EUR side, beside its own amounts. */
export function eurLine(build: ReturnType<typeof eurBuild>, company_code: string, line: LineAmounts, rate: RateDate) {
  const source = eurSource(line);
  return {
    // Zero needs no rate only when both amounts are zero: the one of the two that is not, if any, says so.
    ...build.line({ company_code, source, rateDate: rate.date, other: isZero(line.local) ? line.document : line.local }),
    eur_original: source.amount, eur_original_currency: source.currency, eur_date: rate.date, eur_date_source: rate.source,
  };
}

/**
 * Collects the EUR side of one measure on one load: call `line` for each stored line and write what it answers into the
 * line's columns, then store `ratesUsed` and `gaps`. The month of a gap is that of the rate date.
 */
export function eurBuild(rates: RateBook | RateRows, load_id: string, measure: string) {
  const book = 'find' in rates ? rates : rateBook(rates);
  const used = new Map<string, EurRateUsed>();
  const gaps = new Map<string, EurGap>();
  const open = (rate_type: RateType, company_code: string, month: string, source: Money, reason: string, first_rate: string | null) => {
    const key = `${rate_type}\0${company_code}\0${month}\0${source.currency}\0${reason}`;
    const gap = gaps.get(key) ?? { load_id, measure, rate_type, company_code, month, currency: source.currency,
      reason, first_rate, lines: 0, amount: '0' };
    gap.lines += 1;
    gap.amount = add(gap.amount, source.amount);
    gaps.set(key, gap);
  };
  return {
    /** A line with no date to take a rate at: it is counted in the gaps under every rate type, in its own month. */
    undated(company_code: string, source: Money, month: string, reason: string): void {
      for (const rate_type of RATE_TYPES) open(rate_type, company_code, month, source, reason, null);
    },
    line({ company_code, source, rateDate, other, alongside = [] }: EurLine): EurColumns & EurReasons {
      const columns: EurColumns & EurReasons = {
        eur_eurx: null, eur_m: null, eur_p: null, eur_eurx_reason: null, eur_m_reason: null, eur_p_reason: null,
      };
      // A line of exactly zero in another currency than EUR is 0.00 EUR: no rate is looked for, used or missed.
      if (needsNoRate(source, other)) {
        return {
          eur_eurx: '0.00', eur_m: '0.00', eur_p: '0.00',
          eur_eurx_reason: NO_RATE_NEEDED, eur_m_reason: NO_RATE_NEEDED, eur_p_reason: NO_RATE_NEEDED,
        };
      }
      for (const rate_type of RATE_TYPES) {
        const answer = book.find(rate_type, source.currency, rateDate);
        const converted = toEur(parseDecimal(source.amount), answer);
        const value = converted === null || (fits(converted)
          && alongside.every((amount) => fits(toEur(parseDecimal(amount), answer)!))) ? converted : null;
        columns[COLUMN[rate_type]] = value;
        if (answer.state === 'found' && value !== null) {
          used.set(`${rate_type}\0${source.currency}\0${rateDate}`, {
            load_id, measure, rate_type, currency: source.currency, rate_date: rateDate, used_type: answer.usedType,
            direction: answer.direction, valid_from: answer.validFrom, rate: plain(answer.rate),
            factor_from: plain(answer.factorFrom), factor_to: plain(answer.factorTo), old: answer.old,
            factors_differ: answer.factorsDiffer,
          });
        } else if (answer.state !== 'eur') {
          const reason = answer.state === 'missing' ? answer.reason : 'unreadable';
          columns[`${COLUMN[rate_type]}_reason` as keyof EurReasons] = reason;
          open(rate_type, company_code, rateDate.slice(0, 7), source, reason,
            (answer.state === 'missing' && answer.firstRate) || null);
        }
      }
      return columns;
    },
    ratesUsed: (): EurRateUsed[] => [...used.values()],
    gaps: (): EurGap[] => [...gaps.values()],
  };
}

// ----- Checks -----

export type EurCheck = 'E1' | 'E2' | 'E3' | 'E4' | 'E5';
/** Which check does not hold, for which rate type, and the company where the check is per company. No amounts. */
export interface EurFailure { check: EurCheck; rate_type: RateType; company_code: string }

export interface CheckedLine extends EurColumns { company_code: string; local: string; currency_local: string }

const same = (a: string, b: string) => compareDecimal(parseDecimal(a), parseDecimal(b)) === 0;
const failures = (check: EurCheck, rate_type: RateType, companies: Iterable<string>): EurFailure[] =>
  [...new Set(companies)].map((company_code) => ({ check, rate_type, company_code }));

const books = (line: CheckedLine): Money => ({ amount: line.local, currency: line.currency_local });

/**
 * E1: an amount already in EUR is shown unchanged, line by line. `own` is that amount: the books amount of companies
 * with books in EUR, and the document amount for intercompany and down-payment chains.
 */
export function checkEuroLines<Line extends EurColumns & { company_code: string }>(
  lines: readonly Line[], own: (line: Line) => Money,
): EurFailure[] {
  return RATE_TYPES.flatMap((type) => failures('E1', type, lines
    .filter((line) => own(line).currency === EUR)
    .filter((line) => line[COLUMN[type]] === null || !same(line[COLUMN[type]]!, own(line).amount))
    .map((line) => line.company_code)));
}
export const checkEuroCompanies = (lines: readonly CheckedLine[]): EurFailure[] => checkEuroLines(lines, books);

/**
 * E2: every line has a EUR amount or is counted in the gaps, company by company; a line that needs no rate shows 0.00.
 */
export function checkGaps(
  lines: ReadonlyArray<EurColumns & Partial<EurReasons> & { company_code: string }>, gaps: readonly EurGap[],
): EurFailure[] {
  return RATE_TYPES.flatMap((type) => {
    const open = new Map<string, number>();
    for (const line of lines) if (line[COLUMN[type]] === null) open.set(line.company_code, (open.get(line.company_code) ?? 0) + 1);
    for (const line of lines) {
      if (line[`${COLUMN[type]}_reason` as keyof EurReasons] === NO_RATE_NEEDED && !isZero(line[COLUMN[type]])) {
        open.set(line.company_code, NaN); // never balanced by a gap
      }
    }
    for (const gap of gaps) if (gap.rate_type === type) open.set(gap.company_code, (open.get(gap.company_code) ?? 0) - gap.lines);
    return failures('E2', type, [...open].filter(([, left]) => left !== 0).map(([company]) => company));
  });
}

export interface EurGroup { key: string; company_code: string; rate_type: RateType; amount: string; missing: number }

/** E3: every stored group is exactly the sum of its lines, with the same count of lines without a rate. */
export function checkGroups<Line extends EurColumns & { company_code: string }>(
  lines: readonly Line[], keyOf: (line: Line) => string, groups: readonly EurGroup[],
): EurFailure[] {
  return RATE_TYPES.flatMap((type) => {
    const sums = new Map<string, { company_code: string; amount: string; missing: number }>();
    for (const line of lines) {
      const key = keyOf(line);
      const sum = sums.get(key) ?? { company_code: line.company_code, amount: '0', missing: 0 };
      const value = line[COLUMN[type]];
      if (value === null) sum.missing += 1; else sum.amount = add(sum.amount, value);
      sums.set(key, sum);
    }
    const wrong: string[] = [];
    for (const group of groups.filter((entry) => entry.rate_type === type)) {
      const sum = sums.get(group.key);
      if (!sum || sum.missing !== group.missing || !same(sum.amount, group.amount)) wrong.push(group.company_code);
      sums.delete(group.key);
    }
    // A sum of lines with no stored group is as wrong as a group with no lines.
    for (const sum of sums.values()) wrong.push(sum.company_code);
    return failures('E3', type, wrong);
  });
}

/**
 * The source amounts of one company, currency and rate date, summed by a query of their own, beside the stored EUR sum
 * of those lines and the number of lines that have a EUR amount.
 */
export interface SourceSum {
  company_code: string; currency: string; rateDate: string; source: string; lines: number;
  /** Of those lines, the ones with both amounts zero in another currency than EUR, counted by the query itself. */
  zeros?: number;
  /** `zeros`: the stored lines that say they need no rate. */
  eur: Record<RateType, { amount: string; lines: number; zeros?: number }>;
}

/**
 * E4: the independent recalculation. It finds the rate in the raw rows itself and converts each summed source amount;
 * it must not call `group-currency.ts`, so that a wrong direction or swapped factors there are seen here. The stored
 * sum may differ by at most 0.005 EUR for each line, the rounding of the lines. Lines of exactly zero need no rate:
 * they are left out of the search for one, and their number must be that of the lines stored as such.
 */
export function checkRecalculation(sums: readonly SourceSum[], tables: RateTables): EurFailure[] {
  // The rows are grouped once: a load has many thousands of rates and a report many thousands of sums.
  const held: Grouped = { rates: grouped(tables.rates), factors: grouped(tables.factors), types: tables.types };
  const wrong: EurFailure[] = [];
  for (const sum of sums) {
    for (const type of RATE_TYPES) {
      const stored = sum.eur[type];
      const zeros = sum.zeros ?? 0;
      // Only zero lines: nothing to search a rate for.
      const worked = zeros === sum.lines ? 0 : sum.currency === EUR ? Number(sum.source)
        : sum.rateDate ? recalculated(held, type, sum) : null;
      const again = worked === null || Math.abs(worked) < 10 ** DIGITS ? worked : null;
      // One currency and date has one rate: all of its other lines have an amount, or none. Floating point is enough
      // here, because the allowance is half a cent a line.
      const holds = (stored.zeros ?? 0) === zeros && (again === null
        ? stored.lines === zeros && Math.abs(Number(stored.amount)) <= 1e-6
        : stored.lines === sum.lines && Math.abs(again - Number(stored.amount)) <= 0.005 * stored.lines + 1e-6);
      if (!holds) {
        wrong.push({ check: 'E4', rate_type: type, company_code: sum.company_code });
      }
    }
  }
  return wrong;
}

interface RateTables { rates: readonly TcurrRow[]; factors: readonly TcurfRow[]; types: readonly TcurvRow[] }
interface RateKey { KURST: string; FCURR: string; TCURR: string; GDATU: string }

// Whether a stored (inverted) date is a day of the calendar.
function storedDay(stored: string): boolean {
  if (!/^\d{8}$/.test(stored)) return false;
  const digits = String(99_999_999 - Number(stored)).padStart(8, '0');
  const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
  const day = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(day.valueOf()) && day.toISOString().slice(0, 10) === iso;
}

// The rows of each type and pair, newest first. A series with a date that is no day, or with two rows of one date,
// cannot be trusted: it gives no rate to anything that needs it.
function grouped<Row extends RateKey>(rows: readonly Row[]) {
  const series = new Map<string, { rows: Row[]; doubtful: boolean }>();
  for (const row of rows) {
    const key = `${row.KURST}\0${row.FCURR}\0${row.TCURR}`;
    let held = series.get(key);
    if (!held) series.set(key, held = { rows: [], doubtful: false });
    if (!storedDay(row.GDATU)) held.doubtful = true;
    held.rows.push(row);
  }
  for (const held of series.values()) {
    held.rows.sort((a, b) => Number(a.GDATU) - Number(b.GDATU));
    if (new Set(held.rows.map((row) => row.GDATU)).size !== held.rows.length) held.doubtful = true;
  }
  return (kind: string, from: string, to: string) => series.get(`${kind}\0${from}\0${to}`) ?? { rows: [], doubtful: false };
}

interface Grouped {
  rates: ReturnType<typeof grouped<TcurrRow>>; factors: ReturnType<typeof grouped<TcurfRow>>; types: readonly TcurvRow[];
}

// Rules 4 to 8 of the sheet, written a second time on purpose, on the stored (inverted) dates themselves: a smaller
// stored date is a later day, so "on or before" is "at least the date's own inverted number".
function recalculated(tables: Grouped, type: RateType, sum: SourceSum): number | null {
  const inverted = (iso: string) => 99_999_999 - Number(iso.replaceAll('-', ''));
  const asked = inverted(sum.rateDate);
  let doubtful = false;
  const newest = <Row extends RateKey>(of: (kind: string, from: string, to: string) => { rows: Row[]; doubtful: boolean },
    kind: string, from: string, to: string): Row | undefined => {
    const series = of(kind, from, to);
    if (series.doubtful) doubtful = true;
    return series.rows.find((row) => Number(row.GDATU) >= asked);
  };
  const setting = newest(tables.factors, type, sum.currency, EUR);
  let used: string = type;
  const other = String(setting?.ABWCT ?? '').trim();
  if (setting && other && other !== type) {
    const text = String(setting.ABWGA ?? '').trim();
    const empty = ['', '00000000', '99999999'].includes(text);
    if (!empty && !storedDay(text)) return null;
    if (asked <= Number(empty ? setting.GDATU : text)) used = other;
  }
  const limit = new Date(Date.parse(`${sum.rateDate}T00:00:00Z`) - 366 * 86_400_000).toISOString().slice(0, 10);
  const young = (row: TcurrRow | undefined) => (row && Number(row.GDATU) <= inverted(limit) ? row : undefined);
  let forward = true;
  let rate = young(newest(tables.rates, used, sum.currency, EUR));
  if (!rate && tables.types.some((row) => row.KURST === used && row.XINVR === 'X')) {
    rate = young(newest(tables.rates, used, EUR, sum.currency));
    forward = false;
  }
  const factors = newest(tables.factors, used, forward ? sum.currency : EUR, forward ? EUR : sum.currency);
  if (doubtful || !rate || !Number(rate.UKURS)) return null;
  const held = factors && Number(factors.FFACT) > 0 && Number(factors.TFACT) > 0 ? factors : rate;
  const [from, to] = [Number(held.FFACT), Number(held.TFACT)];
  if (!(from > 0) || !(to > 0)) return null;
  const value = Number(rate.UKURS);
  // What one unit of the row's first currency is worth in its second.
  const worth = value > 0 ? value * to / from : to / (-value * from);
  return Number(sum.source) * (forward ? worth : 1 / worth);
}

/** E5: the total over the companies is the sum of the company totals, and none of them is left out. */
export function checkTotal(rate_type: RateType, total: string, companies: ReadonlyMap<string, string>): EurFailure[] {
  const sum = [...companies.values()].reduce(add, '0');
  return same(sum, total) ? [] : [{ check: 'E5', rate_type, company_code: '' }];
}

export interface EurState { rate_type: RateType; state: 'ready' | 'incomplete' | 'failed'; reason: string }

/** One status per rate type: a failed check holds EUR back; otherwise a gap makes it incomplete. */
export function eurStatus(gaps: readonly EurGap[], failed: readonly EurFailure[]): EurState[] {
  return RATE_TYPES.map((rate_type) => {
    const checks = [...new Set(failed.filter((entry) => entry.rate_type === rate_type).map((entry) => entry.check))].sort();
    if (checks.length) return { rate_type, state: 'failed', reason: `check ${checks.join(', ')}` };
    const lines = gaps.filter((gap) => gap.rate_type === rate_type).reduce((count, gap) => count + gap.lines, 0);
    return lines ? { rate_type, state: 'incomplete', reason: `${lines} lines without a rate` } : { rate_type, state: 'ready', reason: '' };
  });
}
