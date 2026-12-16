import { parseDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

export interface ReceivedEventInput {
  quantity: string;
  net_price: string;
  price_unit: string;
  currency_document: string;
  currency_local: string;
  currency_decimals: Record<string, number>;
  shkzg: 'S' | 'H';
  /** EKKO-WKURS. Required for foreign currency; positive is direct, negative indirect. */
  exchange_rate?: string;
  /** TCURF factors valid for the PO date and rate type M. */
  from_factor?: string;
  to_factor?: string;
}

export interface ReceivedEvent {
  amount_document: string;
  currency_document: string;
  amount_local: string;
  currency_local: string;
}

function eventAmount(value: Decimal, places: number): string {
  // The reference receipt boundary normalizes signed zero to Decimal(0) before formatting.
  return value.coefficient === 0n ? '0' : toFixedDecimal(value, places);
}

function fail(reason: string): never {
  throw new Error(`Received input rejected: ${reason}`);
}

function precision(currency: string, decimals: Record<string, number>): number {
  const places = decimals[currency];
  if (!Number.isInteger(places) || places < 0 || places > 9) fail('currency precision required');
  return places;
}

function multiply(...values: Decimal[]): Decimal {
  return values.reduce((result, value) => ({
    coefficient: result.coefficient * value.coefficient,
    scale: result.scale + value.scale,
  }), { coefficient: 1n, scale: 0 });
}

function roundRatioHalfUp(numerator: Decimal, denominator: Decimal, places: number): Decimal {
  if (denominator.coefficient === 0n) fail('nonzero divisor required');
  const scaled = numerator.coefficient * 10n ** BigInt(denominator.scale + places);
  const divisor = denominator.coefficient * 10n ** BigInt(numerator.scale);
  const negative = (scaled < 0n) !== (divisor < 0n);
  const a = scaled < 0n ? -scaled : scaled;
  const b = divisor < 0n ? -divisor : divisor;
  let coefficient = a / b;
  if ((a % b) * 2n >= b) coefficient += 1n;
  return { coefficient: negative ? -coefficient : coefficient, scale: places };
}

function amount(value: string, places: number, label: string, allowNegative = false): Decimal {
  let parsed: Decimal;
  try {
    parsed = parseDecimal(value);
    // Validate that source currency values have no excess fractional precision.
    toFixedDecimal(parsed, places);
  } catch {
    return fail(`valid ${label} required`);
  }
  if (!allowNegative && parsed.coefficient < 0n) fail(`nonnegative ${label} required`);
  return parsed;
}

function rawAmount(value: string, label: string): Decimal {
  try {
    const parsed = parseDecimal(value);
    if (parsed.coefficient < 0n) fail(`nonnegative ${label} required`);
    return parsed;
  } catch {
    return fail(`valid ${label} required`);
  }
}

interface DocumentParts { quantity: Decimal; price: Decimal; priceUnit: Decimal }

function documentParts(input: { quantity: string; net_price: string; price_unit: string }): DocumentParts {
  const quantity = amount(input.quantity, 12, 'BPMNG quantity');
  const price = rawAmount(input.net_price, 'NETPR price');
  const priceUnit = amount(input.price_unit, 12, 'PEINH price unit');
  if (priceUnit.coefficient <= 0n) fail('positive PEINH price unit required');
  return { quantity, price, priceUnit };
}

function documentValue(parts: DocumentParts, places: number): Decimal {
  return roundRatioHalfUp(multiply(parts.quantity, parts.price), parts.priceUnit, places);
}

const signed = (value: Decimal, shkzg: 'S' | 'H'): Decimal =>
  ({ coefficient: shkzg === 'H' ? -value.coefficient : value.coefficient, scale: value.scale });

export interface ReceivedDocumentInput {
  quantity: string;
  net_price: string;
  price_unit: string;
  /** EKKO-WAERS, or null when the PO has no currency at all. */
  currency_document: string | null;
  currency_decimals: Record<string, number>;
  shkzg: 'S' | 'H';
}

/**
 * The document leg of a receipt event, with the same input validation and the same half-up rounding as
 * calculateReceivedEvent (A39's first rounding, before any conversion) -- shared with the LIST paths so a
 * listed receipt's amount is never rounded by a second copy of the rule. Returns null when the PO has no
 * currency: BPMNG, NETPR, PEINH and SHKZG are still validated (a malformed input STOPs the build), but no
 * amount can be rounded without a currency.
 */
export function calculateReceivedDocument(input: ReceivedDocumentInput): string | null {
  if (input.shkzg !== 'S' && input.shkzg !== 'H') fail('known debit/credit indicator required');
  const parts = documentParts(input);
  if (input.currency_document === null) return null;
  if (!/^[A-Z]{3}$/.test(input.currency_document)) fail('document currency required');
  const places = precision(input.currency_document, input.currency_decimals);
  return eventAmount(signed(documentValue(parts, places), input.shkzg), places);
}

/** A39: value one goods-receipt event at the current PO price; SHKZG H subtracts. */
export function calculateReceivedEvent(input: ReceivedEventInput): ReceivedEvent {
  if (!input || !/^[A-Z]{3}$/.test(input.currency_document) || !/^[A-Z]{3}$/.test(input.currency_local)) {
    fail('document and local currencies required');
  }
  if (input.shkzg !== 'S' && input.shkzg !== 'H') fail('known debit/credit indicator required');
  const documentPlaces = precision(input.currency_document, input.currency_decimals);
  const localPlaces = precision(input.currency_local, input.currency_decimals);
  const parts = documentParts(input);
  const document = documentValue(parts, documentPlaces);
  let local: Decimal;
  if (input.currency_document === input.currency_local) {
    // The PO collector bypasses conversion when the currencies match, even when WKURS is set.
    local = document;
  } else {
    if (input.exchange_rate === undefined || input.from_factor === undefined || input.to_factor === undefined) {
      fail('PO exchange rate and TCURF factors required; no fallback rate');
    }
    const rate = amount(input.exchange_rate, 12, 'PO exchange rate', true);
    const fromFactor = amount(input.from_factor, 12, 'from factor');
    const toFactor = amount(input.to_factor, 12, 'to factor');
    if (rate.coefficient === 0n || fromFactor.coefficient <= 0n || toFactor.coefficient <= 0n) {
      fail('nonzero PO rate and positive factors required');
    }
    const localNumerator = rate.coefficient > 0n
      ? multiply(document, rate, toFactor)
      : multiply(document, toFactor);
    const localDenominator = rate.coefficient > 0n
      ? fromFactor
      : multiply({ coefficient: -rate.coefficient, scale: rate.scale }, fromFactor);
    local = roundRatioHalfUp(localNumerator, localDenominator, localPlaces);
  }

  return {
    amount_document: eventAmount(signed(document, input.shkzg), documentPlaces),
    currency_document: input.currency_document,
    amount_local: eventAmount(signed(local, input.shkzg), localPlaces),
    currency_local: input.currency_local,
  };
}
