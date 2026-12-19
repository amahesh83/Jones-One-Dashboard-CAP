// Group EUR reporting-currency policy core (build plan step 6.12; ADR-0028).
//
// Pure module only: no CDS service, entity, SAP call, database or screen wiring. The EUR
// group view stays off under decision 10 until the rate evidence and an owner decision exist;
// this file only records the approved policy and the fail-closed conversion arithmetic.
//
// Rate type labels and SAP field meanings are the owner's approved labels, not verified SAP
// codes (ADR-0028). Rates are supplied as explicit synthetic rows by tests or a future loader:
// there is no default rate, no 1.0 identity conversion and no backfill.
import {
  addDecimal,
  compareDecimal,
  parseDecimal,
  subtractDecimal,
  toFixedDecimal,
  type Decimal,
} from './measures/decimal.ts';

export const REPORTING_CURRENCY = 'EUR' as const;
export const REPORTING_DECIMALS = 2;
export const TOLERANCE = '0.01' as const;
export const TIE_BREAKING = 'ROUND_HALF_UP' as const;

// Measure names follow this repository's CAP measure names (docs/measures/*.md); ADR-0028's
// settings file calls open commitment "open_commitment" and commitment ageing "ageing".
export type MeasureName =
  | 'invoiced'
  | 'paid'
  | 'received'
  | 'committed'
  | 'open-commitment'
  | 'commitment-ageing';

export type RateType = 'M' | 'P/EURX';
export type DateBasis = 'posting_date' | 'po_date' | 'as_of_date';
export type DateField =
  | 'invoice_posting_date'
  | 'payment_posting_date'
  | 'receipt_posting_date'
  | 'po_date'
  | 'as_of_date';

export interface MeasurePolicy {
  readonly measure: MeasureName;
  readonly rateType: RateType;
  readonly dateBasis: DateBasis;
  readonly dateField: DateField;
  readonly precision: typeof REPORTING_DECIMALS;
  readonly tieBreaking: typeof TIE_BREAKING;
  readonly reportingCurrency: typeof REPORTING_CURRENCY;
}

export type GroupCurrencyErrorCode =
  | 'MISSING_POLICY'
  | 'MISSING_RATE'
  | 'INVALID_RATE'
  | 'RATE_NOT_FOUND'
  | 'AMBIGUOUS_RATE'
  | 'INVALID_RATE_DATE'
  | 'MISSING_DATE'
  | 'INVALID_DATE'
  | 'RATE_DATE_MISMATCH'
  | 'MISSING_RATE_DATE'
  | 'INVALID_CURRENCY'
  | 'IDENTITY_CONVERSION_NOT_ALLOWED'
  | 'MISSING_FACTOR'
  | 'INVALID_FACTOR'
  | 'INVALID_CURRENCY_DECIMALS'
  | 'MISSING_AMOUNT'
  | 'INVALID_AMOUNT'
  | 'INVALID_TOLERANCE_INPUT'
  | 'NO_LINES'
  | 'INVALID_LINE'
  | 'OUT_OF_RANGE';

export class GroupCurrencyError extends Error {
  readonly code: GroupCurrencyErrorCode;

  constructor(code: GroupCurrencyErrorCode, message: string) {
    super(message);
    this.name = 'GroupCurrencyError';
    this.code = code;
  }
}

function fail(code: GroupCurrencyErrorCode, message: string): never {
  throw new GroupCurrencyError(code, message);
}

function policyEntry(
  measure: MeasureName,
  rateType: RateType,
  dateBasis: DateBasis,
  dateField: DateField,
): MeasurePolicy {
  return Object.freeze({
    measure,
    rateType,
    dateBasis,
    dateField,
    precision: REPORTING_DECIMALS,
    tieBreaking: TIE_BREAKING,
    reportingCurrency: REPORTING_CURRENCY,
  });
}

// ADR-0028's approved policy for the six measures later shown in UI. A change needs an owner
// decision and a reviewed code change.
export const POLICY: Readonly<Record<MeasureName, MeasurePolicy>> = Object.freeze({
  invoiced: policyEntry('invoiced', 'M', 'posting_date', 'invoice_posting_date'),
  paid: policyEntry('paid', 'M', 'posting_date', 'payment_posting_date'),
  received: policyEntry('received', 'M', 'posting_date', 'receipt_posting_date'),
  committed: policyEntry('committed', 'M', 'po_date', 'po_date'),
  'open-commitment': policyEntry('open-commitment', 'P/EURX', 'as_of_date', 'as_of_date'),
  'commitment-ageing': policyEntry('commitment-ageing', 'P/EURX', 'as_of_date', 'as_of_date'),
});

export function policyFor(measure: string): MeasurePolicy {
  if (typeof measure !== 'string' || !Object.prototype.hasOwnProperty.call(POLICY, measure)) {
    fail('MISSING_POLICY', `No approved Group EUR policy for measure ${JSON.stringify(measure)}`);
  }
  return POLICY[measure as MeasureName];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) return null;
  if (value < '1900-01-01' || value > '2200-01-01') return null;
  return value;
}

function requireDate(
  value: unknown,
  missingCode: GroupCurrencyErrorCode,
  invalidCode: GroupCurrencyErrorCode,
  label: string,
): string {
  if (value === undefined || value === null || value === '') {
    fail(missingCode, `${label} is required`);
  }
  if (typeof value !== 'string') fail(invalidCode, `${label} must be YYYY-MM-DD`);
  const checked = isoDate(value);
  if (checked === null) fail(invalidCode, `${label} must be a real YYYY-MM-DD date`);
  return checked;
}

function requireCurrency(value: unknown, label: string): string {
  if (typeof value !== 'string' || !CURRENCY.test(value)) {
    fail('INVALID_CURRENCY', `${label} must be a three-letter upper-case currency code`);
  }
  return value;
}

function parseRate(value: unknown): { text: string; decimal: Decimal } {
  if (value === undefined || value === null || value === '') {
    fail('MISSING_RATE', 'Rate is required; there is no default rate');
  }
  if (typeof value !== 'string') {
    fail('INVALID_RATE', 'Rate must be exact plain decimal text, never a number');
  }
  let decimal: Decimal;
  try {
    decimal = parseDecimal(value);
  } catch {
    return fail('INVALID_RATE', 'Rate must be finite plain decimal text');
  }
  if (decimal.coefficient < 0n) {
    fail('INVALID_RATE', 'Negative rate (indirect quotation) is not implemented');
  }
  if (decimal.coefficient === 0n) fail('INVALID_RATE', 'Rate must be positive');
  return { text: value, decimal };
}

function parseFactor(value: unknown, name: 'factorFrom' | 'factorTo'): { text: string; decimal: Decimal } {
  if (value === undefined || value === null || value === '') {
    fail('MISSING_FACTOR', `${name} is required`);
  }
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      fail('INVALID_FACTOR', `${name} must be an exact positive integer or plain decimal text`);
    }
    text = String(value);
  } else if (typeof value === 'string') {
    text = value;
  } else {
    return fail('INVALID_FACTOR', `${name} must be exact positive decimal text`);
  }
  let decimal: Decimal;
  try {
    decimal = parseDecimal(text);
  } catch {
    return fail('INVALID_FACTOR', `${name} must be finite plain decimal text`);
  }
  if (decimal.coefficient <= 0n) fail('INVALID_FACTOR', `${name} must be positive`);
  return { text, decimal };
}

function requireCurrencyDecimals(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 6) {
    fail('INVALID_CURRENCY_DECIMALS', 'currencyDecimals must be an integer from 0 through 6');
  }
  return value;
}

function rateSourceOf(
  row: Record<string, unknown>,
  details: { rateType: string; fromCurrency: string; toCurrency: string; validFrom: string; validTo: string; rateText: string },
): string {
  const explicit = row.rateSource !== undefined && row.rateSource !== null ? row.rateSource : row.source;
  if (explicit !== undefined && explicit !== null) {
    if (typeof explicit !== 'string' || explicit.trim() === '' || explicit.length > 200) {
      fail('INVALID_RATE', 'Rate source must be non-empty text of at most 200 characters');
    }
    return explicit;
  }
  // Synthetic rows may omit a source label; keep a deterministic identifier of the exact row
  // used so every converted amount still records where its rate came from.
  return `synthetic:${details.rateType}:${details.fromCurrency}->${details.toCurrency}:${details.validFrom}/${details.validTo}:${details.rateText}`;
}

/**
 * An explicit synthetic rate row. `rate` is exact plain decimal text (never a JavaScript
 * number). `factorFrom` and `factorTo` are positive factors applied as
 * `amount * rate * factorFrom / factorTo`. `currencyDecimals` is the source currency's
 * declared decimal places (TCURX-style evidence, 0 through 6). An optional `rateDate` on an
 * input row, when present, must equal the policy basis date being selected.
 */
export interface RateRow {
  rateType: string;
  fromCurrency: string;
  toCurrency: string;
  validFrom: string;
  validTo: string;
  rate: string;
  factorFrom: string | number;
  factorTo: string | number;
  currencyDecimals: number;
  rateDate?: string;
  rateSource?: string;
  source?: string;
}

/** The selected rate row enriched with the policy date and measure that matched it. */
export interface SelectedRate {
  rateType: RateType;
  fromCurrency: string;
  toCurrency: 'EUR';
  validFrom: string;
  validTo: string;
  rate: string;
  factorFrom: string;
  factorTo: string;
  currencyDecimals: number;
  rateDate: string;
  rateSource: string;
  measure: MeasureName;
  policy: MeasurePolicy;
}

interface NormalizedRate {
  rateType: RateType;
  fromCurrency: string;
  toCurrency: 'EUR';
  validFrom: string;
  validTo: string;
  rateDate: string;
  rateText: string;
  rateDecimal: Decimal;
  factorFromText: string;
  factorFromDecimal: Decimal;
  factorToText: string;
  factorToDecimal: Decimal;
  currencyDecimals: number;
  rateSource: string;
}

function validateRateRow(
  row: Record<string, unknown>,
  rateDate: string,
  expected?: { measure: MeasureName; policy: MeasurePolicy },
): NormalizedRate {
  if (typeof row.rateType !== 'string' || row.rateType === '') {
    fail('INVALID_RATE', 'Rate type is required');
  }
  const rateType = row.rateType;
  if (rateType !== 'M' && rateType !== 'P/EURX') {
    fail('INVALID_RATE', `Unknown rate type ${JSON.stringify(rateType)}`);
  }
  if (row.measure !== undefined && row.measure !== null) {
    if (typeof row.measure !== 'string') fail('INVALID_RATE', 'Rate row measure must be text');
    const rowPolicy = policyFor(row.measure);
    if (rowPolicy.rateType !== rateType) {
      fail('INVALID_RATE', `Rate type ${rateType} does not match the policy for ${row.measure}`);
    }
  }
  if (expected && expected.policy.rateType !== rateType) {
    fail('INVALID_RATE', `Rate type ${rateType} does not match the policy for ${expected.measure}`);
  }

  const fromCurrency = requireCurrency(row.fromCurrency, 'fromCurrency');
  const toCurrency = requireCurrency(row.toCurrency, 'toCurrency');
  if (toCurrency !== REPORTING_CURRENCY) {
    fail('INVALID_CURRENCY', `Rate target currency must be ${REPORTING_CURRENCY}`);
  }
  if (fromCurrency === toCurrency) {
    fail(
      'IDENTITY_CONVERSION_NOT_ALLOWED',
      'EUR-to-EUR identity conversion is not allowed; an explicit non-identity rate row is required',
    );
  }

  const validFrom = requireDate(row.validFrom, 'INVALID_RATE_DATE', 'INVALID_RATE_DATE', 'Rate validFrom');
  const validTo = requireDate(row.validTo, 'INVALID_RATE_DATE', 'INVALID_RATE_DATE', 'Rate validTo');
  if (validFrom > validTo) fail('INVALID_RATE_DATE', 'Rate validity start must not follow its end');

  const checkedRateDate = requireDate(rateDate, 'MISSING_RATE_DATE', 'INVALID_DATE', 'Rate date');
  if (checkedRateDate < validFrom || checkedRateDate > validTo) {
    fail(
      'RATE_DATE_MISMATCH',
      `Rate date ${checkedRateDate} is outside the validity range ${validFrom}..${validTo}`,
    );
  }

  const rate = parseRate(row.rate);
  const factorFrom = parseFactor(row.factorFrom, 'factorFrom');
  const factorTo = parseFactor(row.factorTo, 'factorTo');
  const currencyDecimals = requireCurrencyDecimals(row.currencyDecimals);
  const rateSource = rateSourceOf(row, {
    rateType,
    fromCurrency,
    toCurrency,
    validFrom,
    validTo,
    rateText: rate.text,
  });

  return {
    rateType,
    fromCurrency,
    toCurrency: REPORTING_CURRENCY,
    validFrom,
    validTo,
    rateDate: checkedRateDate,
    rateText: rate.text,
    rateDecimal: rate.decimal,
    factorFromText: factorFrom.text,
    factorFromDecimal: factorFrom.decimal,
    factorToText: factorTo.text,
    factorToDecimal: factorTo.decimal,
    currencyDecimals,
    rateSource,
  };
}

/**
 * Pick the single rate row for a measure on its exact policy basis date. Matching uses the
 * measure's approved rate type and an inclusive validity range containing `basisDate`; there
 * is no fallback to another type, another date or 1.0. Missing, ambiguous, malformed, negative
 * or zero-factor rows are refused with a named GroupCurrencyError.
 */
export function selectRate(
  rates: readonly RateRow[] | null | undefined,
  measure: string,
  basisDate: string,
): SelectedRate {
  const policy = policyFor(measure);
  const date = requireDate(basisDate, 'MISSING_DATE', 'INVALID_DATE', 'Basis date');
  if (!Array.isArray(rates)) fail('MISSING_RATE', 'Rate rows are required');

  const matches: SelectedRate[] = [];
  for (const raw of rates) {
    if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
      fail('INVALID_RATE', 'Each rate row must be an object');
    }
    const row = raw as unknown as Record<string, unknown>;
    if (typeof row.rateType !== 'string' || row.rateType === '') {
      fail('INVALID_RATE', 'Rate type is required');
    }
    const validFrom = requireDate(row.validFrom, 'INVALID_RATE_DATE', 'INVALID_RATE_DATE', 'Rate validFrom');
    const validTo = requireDate(row.validTo, 'INVALID_RATE_DATE', 'INVALID_RATE_DATE', 'Rate validTo');
    if (validFrom > validTo) fail('INVALID_RATE_DATE', 'Rate validity start must not follow its end');
    if (row.rateType !== policy.rateType) continue;
    if (date < validFrom || date > validTo) continue;

    if (row.rateDate !== undefined && row.rateDate !== null) {
      const declaredDate = requireDate(row.rateDate, 'MISSING_RATE_DATE', 'INVALID_DATE', 'Rate row date');
      if (declaredDate !== date) {
        fail(
          'RATE_DATE_MISMATCH',
          `Rate row date ${declaredDate} does not match the policy basis date ${date}`,
        );
      }
    }

    const normalized = validateRateRow(row, date, { measure: policy.measure, policy });
    matches.push({
      rateType: normalized.rateType,
      fromCurrency: normalized.fromCurrency,
      toCurrency: normalized.toCurrency,
      validFrom: normalized.validFrom,
      validTo: normalized.validTo,
      rate: normalized.rateText,
      factorFrom: normalized.factorFromText,
      factorTo: normalized.factorToText,
      currencyDecimals: normalized.currencyDecimals,
      rateDate: normalized.rateDate,
      rateSource: normalized.rateSource,
      measure: policy.measure,
      policy,
    });
  }

  if (matches.length === 0) {
    fail('RATE_NOT_FOUND', `No ${policy.rateType} rate is valid on ${date} for ${measure}`);
  }
  if (matches.length > 1) {
    fail('AMBIGUOUS_RATE', `More than one ${policy.rateType} rate is valid on ${date} for ${measure}`);
  }
  return matches[0]!;
}

export interface ConvertedAmount {
  /** Reporting-currency amount, rounded HALF_UP to two EUR decimals. */
  amount: string;
  currency: 'EUR';
  /** The untouched source amount text. */
  sourceAmount: string;
  fromCurrency: string;
  rate: string;
  rateType: RateType;
  rateDate: string;
  rateSource: string;
  factorFrom: string;
  factorTo: string;
  currencyDecimals: number;
  precision: typeof REPORTING_DECIMALS;
  tieBreaking: typeof TIE_BREAKING;
  measure: MeasureName | null;
}

function tenPow(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0) fail('OUT_OF_RANGE', 'Decimal exponent is out of range');
  return 10n ** BigInt(exponent);
}

// Round the exact rational value `amount * rate * factorFrom / factorTo` to `places` decimal
// places, half up (ties away from zero, matching ROUND_HALF_UP and decimal.ts roundHalfUp).
// Working in bigint rational terms avoids any binary floating point and any loss from a
// repeating decimal intermediate; it agrees with ADR-0028's 80-digit working precision for
// any value that can affect a cent.
function convertExactRationalHalfUp(
  amount: Decimal,
  rate: Decimal,
  factorFrom: Decimal,
  factorTo: Decimal,
): Decimal {
  const numerator = amount.coefficient * rate.coefficient * factorFrom.coefficient * tenPow(factorTo.scale);
  const denominator = factorTo.coefficient * tenPow(amount.scale + rate.scale + factorFrom.scale);
  if (denominator <= 0n) fail('INVALID_FACTOR', 'factorTo must be positive');
  const scaled = numerator * tenPow(REPORTING_DECIMALS);
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  let quotient = absolute / denominator;
  const remainder = absolute % denominator;
  if (remainder * 2n >= denominator) quotient += 1n;
  const result: Decimal = { coefficient: negative ? -quotient : quotient, scale: REPORTING_DECIMALS };
  try {
    toFixedDecimal(result, REPORTING_DECIMALS);
  } catch {
    fail('OUT_OF_RANGE', 'Converted amount exceeds supported decimal precision');
  }
  return result;
}

/**
 * Convert one signed source line at a selected rate row:
 * `amount * rate * factorFrom / factorTo`, rounded HALF_UP to two EUR decimals. The rate row
 * must carry the applied rate date (selectRate sets it) within its validity range; there is
 * no default rate, factor or date. The returned amount keeps the applied rate type, rate
 * date, rate source and untouched source amount.
 */
export function convertLine(
  amount: string,
  rateRow: RateRow | SelectedRate | null | undefined,
): ConvertedAmount {
  if (rateRow === undefined || rateRow === null) {
    fail('MISSING_RATE', 'A selected rate row is required; there is no default rate');
  }
  if (typeof rateRow !== 'object' || Array.isArray(rateRow)) {
    fail('INVALID_RATE', 'Rate row must be an object');
  }
  const row = rateRow as unknown as Record<string, unknown>;
  if (row.rateDate === undefined || row.rateDate === null || row.rateDate === '') {
    fail('MISSING_RATE_DATE', 'Rate date is required; select the rate for the policy basis date first');
  }
  const rateDate = requireDate(row.rateDate, 'MISSING_RATE_DATE', 'INVALID_DATE', 'Rate date');
  const normalized = validateRateRow(row, rateDate);

  if (amount === undefined || amount === null || amount === '') {
    fail('MISSING_AMOUNT', 'Source amount is required');
  }
  if (typeof amount !== 'string') {
    fail('INVALID_AMOUNT', 'Source amount must be exact plain decimal text, never a number');
  }
  let source: Decimal;
  try {
    source = parseDecimal(amount);
  } catch {
    return fail('INVALID_AMOUNT', 'Source amount must be finite plain decimal text');
  }

  const converted = convertExactRationalHalfUp(
    source,
    normalized.rateDecimal,
    normalized.factorFromDecimal,
    normalized.factorToDecimal,
  );
  const formatted = toFixedDecimal(converted, REPORTING_DECIMALS);
  return {
    amount: formatted,
    currency: REPORTING_CURRENCY,
    sourceAmount: amount,
    fromCurrency: normalized.fromCurrency,
    rate: normalized.rateText,
    rateType: normalized.rateType,
    rateDate: normalized.rateDate,
    rateSource: normalized.rateSource,
    factorFrom: normalized.factorFromText,
    factorTo: normalized.factorToText,
    currencyDecimals: normalized.currencyDecimals,
    precision: REPORTING_DECIMALS,
    tieBreaking: TIE_BREAKING,
    measure: typeof row.measure === 'string' ? (row.measure as MeasureName) : null,
  };
}

export interface ConvertibleLine {
  amount: string;
  rateRow: RateRow | SelectedRate;
}

export interface ConvertedLines {
  currency: 'EUR';
  /** Sum of the individually rounded EUR line amounts, exact two-decimal text. */
  total: string;
  lineCount: number;
  precision: typeof REPORTING_DECIMALS;
  tieBreaking: typeof TIE_BREAKING;
  lines: ConvertedAmount[];
}

/**
 * Convert each line and round it individually to two EUR decimals, then sum the rounded
 * line amounts (ADR-0028 B7). The result keeps every converted line and its rate evidence.
 */
export function convertLines(lines: readonly ConvertibleLine[]): ConvertedLines {
  if (!Array.isArray(lines) || lines.length === 0) {
    fail('NO_LINES', 'At least one line is required to convert a total');
  }
  const converted: ConvertedAmount[] = [];
  let total: Decimal = parseDecimal('0');
  for (const line of lines) {
    if (line === null || line === undefined || typeof line !== 'object' || Array.isArray(line)) {
      fail('INVALID_LINE', 'Each line must be an object with amount and rateRow');
    }
    const record = line as unknown as Record<string, unknown>;
    const result = convertLine(record.amount as string, record.rateRow as RateRow | SelectedRate | null | undefined);
    converted.push(result);
    try {
      total = addDecimal(total, parseDecimal(result.amount));
    } catch {
      fail('OUT_OF_RANGE', 'Converted total exceeds supported decimal precision');
    }
  }
  return {
    currency: REPORTING_CURRENCY,
    total: toFixedDecimal(total, REPORTING_DECIMALS),
    lineCount: converted.length,
    precision: REPORTING_DECIMALS,
    tieBreaking: TIE_BREAKING,
    lines: converted,
  };
}

function toleranceAmount(value: unknown, label: string): Decimal {
  if (value === undefined || value === null || value === '') {
    fail('INVALID_TOLERANCE_INPUT', `${label} amount is required`);
  }
  if (typeof value !== 'string') {
    fail('INVALID_TOLERANCE_INPUT', `${label} amount must be exact plain decimal text, never a number`);
  }
  try {
    return parseDecimal(value);
  } catch {
    return fail('INVALID_TOLERANCE_INPUT', `${label} amount must be finite plain decimal text`);
  }
}

/**
 * B7 reconciliation tolerance: true only when the absolute difference between the two EUR
 * amounts is at most 0.01. Inputs are exact decimal strings in EUR; no wider allowance exists.
 */
export function withinTolerance(left: string, right: string): boolean {
  const a = toleranceAmount(left, 'Left');
  const b = toleranceAmount(right, 'Right');
  let difference = subtractDecimal(a, b);
  if (difference.coefficient < 0n) difference = { coefficient: -difference.coefficient, scale: difference.scale };
  return compareDecimal(difference, parseDecimal(TOLERANCE)) <= 0;
}
