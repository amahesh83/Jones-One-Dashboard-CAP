// Group currency EUR: which SAP rate converts an amount, and the conversion itself (decision 37, rules 3 to 9 of
// docs/measures/group-currency.md). Pure: no service, table, setting or screen.
//
// Rows carry SAP's own field names (TCURR, TCURF, TCURV), so that a factor cannot be taken for its opposite. Nothing
// is assumed: no rate of 1, no factor of 1, and no rate type that SAP's own setting does not point to.
import { toFixedDecimal, type Decimal, parseDecimal } from './measures/decimal.ts';

export const RATE_TYPES = ['EURX', 'M', 'P'] as const;
export type RateType = typeof RATE_TYPES[number];
export const EUR = 'EUR';
/** A rate older than this is used with a warning; one older than `TOO_OLD_DAYS` is not used. To be confirmed by Finance. */
export const OLD_DAYS = 31;
export const TOO_OLD_DAYS = 366;

export interface TcurrRow {
  KURST: string; FCURR: string; TCURR: string; GDATU: string; UKURS: unknown; FFACT?: unknown; TFACT?: unknown;
}
export interface TcurfRow {
  KURST: string; FCURR: string; TCURR: string; GDATU: string; FFACT: unknown; TFACT: unknown;
  ABWCT?: string | null; ABWGA?: string | null;
}
export interface TcurvRow { KURST: string; XINVR?: string | null }

export type MissingReason =
  | 'no_rate'
  | 'rate_too_old'
  | 'first_rate_later'
  | 'only_from_eur'
  | 'no_factors'
  | 'rate_zero'
  | 'unreadable';

export type RateAnswer =
  | { state: 'eur' }
  | { state: 'missing'; usedType: string; reason: MissingReason; firstRate?: string }
  | {
    state: 'found';
    usedType: string;
    /** `opposite`: the row is from EUR to the currency. */
    direction: 'wanted' | 'opposite';
    rate: Decimal;
    factorFrom: Decimal;
    factorTo: Decimal;
    validFrom: string;
    old: boolean;
    /** TCURF and the rate row both hold factors and they differ: TCURF is used, and the administrator is told. */
    factorsDiffer: boolean;
  };

export interface RateBook {
  find(type: RateType, currency: string, date: string): RateAnswer;
}

const blank = (value: unknown) => value === null || value === undefined || String(value).trim() === '';
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

function isoOf(digits: string): string | null {
  const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

/** SAP stores a valid-from date inverted: 99999999 minus the date. */
function validFrom(stored: unknown): string | null {
  const text = String(stored ?? '');
  return /^\d{8}$/.test(text) ? isoOf(String(99_999_999 - Number(text)).padStart(8, '0')) : null;
}

function decimal(value: unknown): Decimal | null {
  if (blank(value)) return null;
  try {
    return parseDecimal(String(value).trim());
  } catch {
    return null;
  }
}

/**
 * The rows of one type and pair, newest first. `unreadable` when a date cannot be read (an older row must not win), or
 * when two rows have the same date (rows of two loads or clients: neither may be picked).
 */
interface Series<Row> { rows: Array<{ from: string; row: Row }>; unreadable: boolean }

function index<Row extends { KURST: string; FCURR: string; TCURR: string; GDATU: string }>(rows: readonly Row[]) {
  const series = new Map<string, Series<Row>>();
  for (const row of rows) {
    const key = `${row.KURST}\0${row.FCURR}\0${row.TCURR}`;
    let held = series.get(key);
    if (!held) series.set(key, held = { rows: [], unreadable: false });
    const from = validFrom(row.GDATU);
    if (from === null) held.unreadable = true;
    else held.rows.push({ from, row });
  }
  for (const held of series.values()) {
    held.rows.sort((a, b) => (a.from < b.from ? 1 : a.from > b.from ? -1 : 0));
    if (held.rows.some((entry, at) => at > 0 && entry.from === held.rows[at - 1].from)) held.unreadable = true;
  }
  return (type: string, from: string, to: string): Series<Row> =>
    series.get(`${type}\0${from}\0${to}`) ?? { rows: [], unreadable: false };
}

const on = <Row>(series: Series<Row>, date: string) => series.rows.find((entry) => entry.from <= date);

/** The rate rows, indexed once for a whole build. `date` is `YYYY-MM-DD`. */
export function rateBook(tables: {
  rates: readonly TcurrRow[]; factors: readonly TcurfRow[]; types: readonly TcurvRow[];
}): RateBook {
  const ratesOf = index(tables.rates);
  const factorsOf = index(tables.factors);
  const inverted = new Set(tables.types.filter((row) => row.XINVR === 'X').map((row) => row.KURST));

  // Rule 4: SAP's own setting may point the pair to another type from a date on. Followed once.
  function typeUsed(type: RateType, currency: string, date: string): string | null {
    const series = factorsOf(type, currency, EUR);
    const setting = on(series, date);
    if (series.unreadable) return null;
    const other = String(setting?.row.ABWCT ?? '').trim();
    if (!setting || !other || other === type) return type;
    // Empty, or SAP's empty date as stored (also inverted): from the date of the TCURF row.
    const stored = String(setting.row.ABWGA ?? '').trim();
    const since = ['', '00000000', '99999999'].includes(stored) ? setting.from : validFrom(stored);
    if (since === null) return null;
    return date >= since ? other : type;
  }

  // Why no row could be taken, from the directions that may be used.
  function reason(usable: Array<Series<TcurrRow>>, opposite: Series<TcurrRow> | null, usedType: string, date: string): RateAnswer {
    if (usable.some((series) => on(series, date))) return { state: 'missing', usedType, reason: 'rate_too_old' };
    const later = usable.flatMap((series) => series.rows.map((entry) => entry.from)).sort();
    if (later.length) return { state: 'missing', usedType, reason: 'first_rate_later', firstRate: later[0] };
    if (opposite && on(opposite, date)) return { state: 'missing', usedType, reason: 'only_from_eur' };
    return { state: 'missing', usedType, reason: 'no_rate' };
  }

  return {
    find(type, currency, date) {
      // A wrong date is a fault of the caller, not a missing rate: saying "too old" would name a false reason.
      if (typeof date !== 'string' || isoOf(date.replaceAll('-', '')) !== date) throw new Error(`Not a date (YYYY-MM-DD): ${date}`);
      if (currency === EUR) return { state: 'eur' };
      const usedType = typeUsed(type, currency, date);
      if (usedType === null) return { state: 'missing', usedType: type, reason: 'unreadable' };
      const unreadable = (): RateAnswer => ({ state: 'missing', usedType, reason: 'unreadable' });
      const wanted = ratesOf(usedType, currency, EUR);
      const opposite = ratesOf(usedType, EUR, currency);
      const young = (series: Series<TcurrRow>) => {
        const entry = on(series, date);
        return entry && dayNumber(date) - dayNumber(entry.from) <= TOO_OLD_DAYS ? entry : undefined;
      };
      let direction: 'wanted' | 'opposite' = 'wanted';
      if (wanted.unreadable) return unreadable();
      let entry = young(wanted);
      if (!entry && inverted.has(usedType)) {
        if (opposite.unreadable) return unreadable();
        entry = young(opposite);
        direction = 'opposite';
      }
      if (!entry) {
        return inverted.has(usedType)
          ? reason([wanted, opposite], null, usedType, date)
          : reason([wanted], opposite, usedType, date);
      }

      const rate = decimal(entry.row.UKURS);
      if (!rate) return unreadable();
      if (rate.coefficient === 0n) return { state: 'missing', usedType, reason: 'rate_zero' };
      const pair: [string, string] = direction === 'wanted' ? [currency, EUR] : [EUR, currency];
      const series = factorsOf(usedType, ...pair);
      if (series.unreadable) return unreadable();
      const own = factorPair(on(series, date)?.row);
      const onRate = factorPair(entry.row);
      const factors = own ?? onRate;
      if (!factors) return { state: 'missing', usedType, reason: 'no_factors' };
      return {
        state: 'found', usedType, direction, rate, factorFrom: factors[0], factorTo: factors[1], validFrom: entry.from,
        old: dayNumber(date) - dayNumber(entry.from) > OLD_DAYS,
        factorsDiffer: !!own && !!onRate && (!sameValue(own[0], onRate[0]) || !sameValue(own[1], onRate[1])),
      };
    },
  };
}

// Both factors above zero, or none.
function factorPair(row: { FFACT?: unknown; TFACT?: unknown } | undefined): [Decimal, Decimal] | null {
  const from = decimal(row?.FFACT);
  const to = decimal(row?.TFACT);
  return from && to && from.coefficient > 0n && to.coefficient > 0n ? [from, to] : null;
}

const power = (scale: number) => 10n ** BigInt(scale);
const sameValue = (a: Decimal, b: Decimal) => a.coefficient * power(b.scale) === b.coefficient * power(a.scale);

/**
 * The EUR amount of an amount already at its currency's real decimals (TCURX), signed. One exact fraction, rounded once
 * to 2 decimals, half away from zero. `null` when no rate was found: never zero.
 */
export function toEur(amount: Decimal, answer: RateAnswer): string | null {
  if (answer.state === 'missing') return null;
  let numerator = amount.coefficient;
  let denominator = power(amount.scale);
  if (answer.state === 'found') {
    const { rate, factorFrom, factorTo, direction } = answer;
    const size: Decimal = { coefficient: rate.coefficient < 0n ? -rate.coefficient : rate.coefficient, scale: rate.scale };
    // A rate below zero is SAP's indirect quotation: it divides where a rate above zero multiplies. In the opposite
    // direction the two change places, and so do the factors.
    const multiplies = (rate.coefficient > 0n) === (direction === 'wanted');
    const [over, under] = direction === 'wanted' ? [factorTo, factorFrom] : [factorFrom, factorTo];
    numerator *= over.coefficient * power(under.scale) * (multiplies ? size.coefficient : power(size.scale));
    denominator *= under.coefficient * power(over.scale) * (multiplies ? power(size.scale) : size.coefficient);
  }
  const scaled = (numerator < 0n ? -numerator : numerator) * 100n;
  const rounded = scaled / denominator + (scaled % denominator * 2n >= denominator ? 1n : 0n);
  return toFixedDecimal({ coefficient: numerator < 0n ? -rounded : rounded, scale: 2 }, 2);
}
