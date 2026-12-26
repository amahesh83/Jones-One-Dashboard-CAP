export interface Decimal {
  coefficient: bigint;
  scale: number;
}

const MAX_DIGITS = 64;
const MAX_SCALE = 64;
const MAX_TEXT_LENGTH = MAX_DIGITS + 3;

function validate(value: Decimal): void {
  if (!Number.isInteger(value.scale) || value.scale < 0 || value.scale > MAX_SCALE ||
    value.coefficient.toString().replace('-', '').length > MAX_DIGITS) {
    throw new Error('Decimal exceeds supported precision');
  }
}

function power10(power: number): bigint {
  if (!Number.isInteger(power) || power < 0 || power > MAX_SCALE) {
    throw new Error('Decimal scale is out of range');
  }
  return 10n ** BigInt(power);
}

function atScale(value: Decimal, scale: number): bigint {
  validate(value);
  return value.coefficient * power10(scale - value.scale);
}

export function parseDecimal(value: string): Decimal {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH || !/^[+-]?\d+(?:\.\d+)?$/.test(value)) {
    throw new Error('Amount must be finite plain decimal text');
  }
  const negative = value.startsWith('-');
  const unsigned = value.replace(/^[+-]/, '');
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  const coefficient = BigInt(digits) * (negative ? -1n : 1n);
  const result = { coefficient, scale: fraction.length };
  validate(result);
  return result;
}

const MAX_SCIENTIFIC_LENGTH = MAX_TEXT_LENGTH + 16;

function invalidDecimal(): never {
  throw new Error('Amount must be finite decimal text');
}

/**
 * A database amount in plain or scientific decimal text (HANA answers some SUM results as `9.99e+9`), parsed exactly
 * by shifting the digit text, never through floating point. Plain decimal text keeps parseDecimal's rules.
 */
export function parseDecimalLoose(value: string): Decimal {
  if (typeof value !== 'string' || value.length > MAX_SCIENTIFIC_LENGTH) invalidDecimal();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);
  if (!match) invalidDecimal();
  const [, sign, whole, fraction = '', exponentText] = match;
  if (exponentText === undefined) return parseDecimal(value);
  const exponentDigits = exponentText.replace(/^[+-]/, '').replace(/^0+(?=\d)/, '');
  if (exponentDigits.length > 3) invalidDecimal();
  let exponent = 0;
  for (const digit of exponentDigits) exponent = exponent * 10 + digit.charCodeAt(0) - 48;
  if (exponentText.startsWith('-')) exponent = -exponent;
  if (Math.abs(exponent) > MAX_DIGITS + MAX_SCALE) invalidDecimal();
  let digits = `${whole}${fraction}`;
  let scale = fraction.length - exponent;
  if (scale < 0) {
    digits += '0'.repeat(-scale);
    scale = 0;
  }
  const unsigned = scale === 0 ? digits
    : digits.length <= scale ? `0.${'0'.repeat(scale - digits.length)}${digits}`
    : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return parseDecimal(`${sign}${unsigned}`);
}

export function addDecimal(left: Decimal, right: Decimal): Decimal {
  const scale = Math.max(left.scale, right.scale);
  const result = { coefficient: atScale(left, scale) + atScale(right, scale), scale };
  validate(result);
  return result;
}

export function subtractDecimal(left: Decimal, right: Decimal): Decimal {
  return addDecimal(left, { coefficient: -right.coefficient, scale: right.scale });
}

export function compareDecimal(left: Decimal, right: Decimal): number {
  const scale = Math.max(left.scale, right.scale);
  const a = atScale(left, scale);
  const b = atScale(right, scale);
  return a < b ? -1 : a > b ? 1 : 0;
}

export function shiftDecimal(value: Decimal, exponent: number): Decimal {
  validate(value);
  if (!Number.isInteger(exponent) || Math.abs(exponent) > MAX_SCALE) {
    throw new Error('Decimal shift is out of range');
  }
  const result = exponent >= 0
    ? { coefficient: value.coefficient * power10(exponent), scale: value.scale }
    : { coefficient: value.coefficient, scale: value.scale - exponent };
  validate(result);
  return result;
}

export function roundHalfUp(value: Decimal, places: number): Decimal {
  validate(value);
  if (!Number.isInteger(places) || places < 0 || places > MAX_SCALE) {
    throw new Error('Decimal scale is out of range');
  }
  if (value.scale <= places) {
    const result = { coefficient: atScale(value, places), scale: places };
    validate(result);
    toFixedDecimal(result, places);
    return result;
  }
  const divisor = power10(value.scale - places);
  const remainder = value.coefficient % divisor;
  let coefficient = value.coefficient / divisor;
  if ((remainder < 0n ? -remainder : remainder) * 2n >= divisor) {
    coefficient += value.coefficient < 0n ? -1n : 1n;
  }
  const result = { coefficient, scale: places };
  validate(result);
  toFixedDecimal(result, places);
  return result;
}

export function toFixedDecimal(value: Decimal, places: number): string {
  validate(value);
  if (!Number.isInteger(places) || places < 0 || places > MAX_SCALE) {
    throw new Error('Decimal scale is out of range');
  }
  let coefficient = atScale(value, Math.max(value.scale, places));
  const negative = coefficient < 0n;
  if (negative) coefficient = -coefficient;
  if (value.scale > places) {
    const divisor = power10(value.scale - places);
    if (coefficient % divisor !== 0n) throw new Error('Amount exceeds declared precision');
    coefficient /= divisor;
  }
  const digits = coefficient.toString().padStart(places + 1, '0');
  const formatted = places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  const result = `${negative && coefficient !== 0n ? '-' : ''}${formatted}`;
  parseDecimal(result);
  return result;
}
