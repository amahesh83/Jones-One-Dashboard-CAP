// SQLite serves tests and local development only. It keeps an amount as a float, which is exact to
// 15 significant digits and no further. So here an amount with more digits is refused, never
// rounded, and amounts are read back to those 15 digits. Storage stays numeric, so filters, sorting,
// views and joins behave as on HANA. HANA, which production uses, never loads this file.
import SQLite from '@cap-js/sqlite';

const DIGITS = 15;

// Accepted: plain digits with at most 15 that matter, at most 15 before the point (a longer whole
// number is not safe even when it ends in zeros) and at most 14 after it (all that is read back).
function exactAmount(value, scale) {
  if (value === null) return value;
  scale ??= -1;
  const parts = /^(-?)(\d*)(?:\.(\d*))?$/.exec(String(value));
  if (!parts || (!parts[2] && !parts[3])) {
    throw new Error(`SQLite cannot hold this amount exactly: it takes plain numbers of up to ${DIGITS} digits`);
  }
  const whole = parts[2].replace(/^0+/, '');
  const fraction = parts[3] ?? '';
  const places = fraction.replace(/0+$/, '');
  const significant = (whole + places).replace(/^0+|0+$/g, '');
  if ((scale >= 0 && fraction.length > scale) || whole.length > DIGITS || places.length >= DIGITS
    || significant.length > DIGITS) {
    throw new Error(`SQLite cannot hold this amount exactly: it takes plain numbers of up to ${DIGITS} digits`);
  }
  return value;
}

// The float printed to 15 significant digits, padded to the column's scale.
function read(x, { scale }) {
  const room = `max(0, ${DIGITS} - length(CAST(CAST(abs(${x}) AS INTEGER) AS TEXT)))`;
  let shown;
  if (scale === 0) {
    shown = `format('%.0f', ${x})`;
  } else if (scale) {
    const places = `min(${scale}, ${room})`;
    shown = `format('%.*f', ${places}, ${x}) || CASE WHEN ${places} = 0 THEN '.' ELSE '' END `
      + `|| substr('${'0'.repeat(scale)}', 1, ${scale} - ${places})`;
  } else {
    shown = `CASE WHEN ${room} = 0 THEN format('%.0f', ${x}) `
      + `ELSE rtrim(rtrim(format('%.*f', ${room}, ${x}), '0'), '.') END`;
  }
  return `CASE WHEN ${x} IS NULL THEN NULL ELSE ${shown} END`;
}

// A stored amount as a whole number of 1e-14, taken from the same 15 digits that are read back.
function units(x) {
  const [mantissa, exponent] = Number(x).toExponential(DIGITS - 1).split('e');
  const digits = BigInt(mantissa.replace('.', ''));
  return exponent < 0 ? digits / 10n ** BigInt(-exponent) : digits * 10n ** BigInt(exponent);
}

// Replaces SQLite's sum, which adds floats and can be wrong in the last digit. The total is exact,
// or refused like any other amount.
const exactSum = {
  start: null,
  step: (total, x) => (x === null ? total : (total ?? 0n) + units(x)),
  result: (total) => {
    if (total === null) return null;
    const text = String(total < 0n ? -total : total).padStart(DIGITS, '0');
    return Number(exactAmount(`${total < 0n ? '-' : ''}${text.slice(0, 1 - DIGITS)}.${text.slice(1 - DIGITS)}`));
  },
};

class ExactCQN2SQL extends SQLite.CQN2SQL {
  static InputConverters = {
    ...super.InputConverters,
    Decimal: (x, element) => `exact_amount(${x}, ${element.scale ?? -1})`,
  };

  static OutputConverters = { ...super.OutputConverters, Decimal: read };
}

export default class ExactSQLite extends SQLite {
  static CQN2SQL = ExactCQN2SQL;

  get factory() {
    const factory = super.factory;
    return {
      ...factory,
      create: async (tenant) => {
        const connection = await factory.create(tenant);
        connection.function('exact_amount', { deterministic: true }, exactAmount);
        connection.aggregate('sum', exactSum);
        return connection;
      },
    };
  }
}
