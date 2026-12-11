// SQLite serves tests and local development only. It keeps an amount as a float, which is exact to
// 15 significant digits and no further. So here an amount with more digits is refused, never
// rounded, and amounts are read back to those 15 digits. Storage stays numeric, so filters, sorting,
// views and joins behave as on HANA. HANA, which production uses, never loads this file.
import SQLite from '@cap-js/sqlite';

const DIGITS = 15;

function exactAmount(value) {
  if (value !== null) {
    const digits = String(value).replace(/[-.]/g, '').replace(/^0+|0+$/g, '');
    if (!/^\d*$/.test(digits) || digits.length > DIGITS) {
      throw new Error(`SQLite cannot hold an amount of more than ${DIGITS} digits exactly`);
    }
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

class ExactCQN2SQL extends SQLite.CQN2SQL {
  static InputConverters = { ...super.InputConverters, Decimal: (x) => `exact_amount(${x})` };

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
        return connection;
      },
    };
  }
}
