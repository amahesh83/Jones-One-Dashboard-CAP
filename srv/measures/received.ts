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

/** A39: value one goods-receipt event at the current PO price; SHKZG H subtracts. */
export function calculateReceivedEvent(input: ReceivedEventInput): ReceivedEvent {
  if (!input || !/^[A-Z]{3}$/.test(input.currency_document) || !/^[A-Z]{3}$/.test(input.currency_local)) {
    fail('document and local currencies required');
  }
  if (input.shkzg !== 'S' && input.shkzg !== 'H') fail('known debit/credit indicator required');
  const documentPlaces = precision(input.currency_document, input.currency_decimals);
  const localPlaces = precision(input.currency_local, input.currency_decimals);
  const quantity = amount(input.quantity, 12, 'BPMNG quantity');
  const price = rawAmount(input.net_price, 'NETPR price');
  const priceUnit = amount(input.price_unit, 12, 'PEINH price unit');
  if (priceUnit.coefficient <= 0n) fail('positive PEINH price unit required');

  const document = roundRatioHalfUp(multiply(quantity, price), priceUnit, documentPlaces);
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

  const sign = input.shkzg === 'H' ? -1n : 1n;
  return {
    amount_document: eventAmount({ coefficient: document.coefficient * sign, scale: document.scale }, documentPlaces),
    currency_document: input.currency_document,
    amount_local: eventAmount({ coefficient: local.coefficient * sign, scale: local.scale }, localPlaces),
    currency_local: input.currency_local,
  };
}
