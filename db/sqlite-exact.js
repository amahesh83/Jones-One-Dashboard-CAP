// SQLite serves tests and local development only. It has no exact decimal type: the REAL column
// CAP gives an amount rounds it. Here decimals are stored as text and read back digit for digit.
// HANA, which production uses, has exact decimals and never loads this file.
import SQLite from '@cap-js/sqlite';

// What CAP returned before, from the stored text: padded to the column's scale, never rounded.
// A value computed in SQL (a sum) is still a float and is formatted as CAP does.
function read(expr, element) {
  const { scale } = element;
  const computed = scale
    ? `format('%.${scale}f', ${expr})`
    : `rtrim(rtrim(format('%.999f', ${expr}), '0'), '.')`;
  const zeros = `'${'0'.repeat(scale || 0)}'`;
  const stored = scale
    ? `CASE WHEN instr(${expr}, '.') = 0 THEN ${expr} || '.' || ${zeros} `
      + `ELSE ${expr} || substr(${zeros}, 1, max(0, ${scale} - length(${expr}) + instr(${expr}, '.'))) END`
    : expr;
  return `CASE WHEN ${expr} IS NULL THEN NULL WHEN typeof(${expr}) = 'text' THEN ${stored} ELSE ${computed} END`;
}

class ExactCQN2SQL extends SQLite.CQN2SQL {
  static OutputConverters = { ...super.OutputConverters, Decimal: read };

  // Filters and sorting must still compare amounts as numbers, not as text.
  asNumbers(render) {
    const before = this.numbers;
    this.numbers = true;
    try {
      return render();
    } finally {
      this.numbers = before;
    }
  }

  where(xpr) {
    return this.asNumbers(() => super.where(xpr));
  }

  having(xpr) {
    return this.asNumbers(() => super.having(xpr));
  }

  orderBy(orderBy, localized) {
    return this.asNumbers(() => super.orderBy(orderBy, localized));
  }

  ref(x) {
    const sql = super.ref(x);
    return this.numbers && x.element?.type === 'cds.Decimal' ? `CAST(${sql} AS REAL)` : sql;
  }
}

export default class ExactSQLite extends SQLite {
  static CQN2SQL = ExactCQN2SQL;

  onPlainSQL({ query, data }, next) {
    // A column type whose name contains TEXT keeps exactly the text it is given.
    const sql = typeof query === 'string' && query.startsWith('CREATE TABLE')
      ? query.replace(/\b(?:REAL_)?DECIMAL\(/g, 'DECIMAL_TEXT(')
      : query;
    return super.onPlainSQL({ query: sql, data }, next);
  }
}
