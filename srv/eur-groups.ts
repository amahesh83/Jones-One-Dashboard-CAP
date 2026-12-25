// The EUR groups a screen reads where its lines are summed at build (decisions 37 and 38): one row for each key and rate
// type, added in exact decimals, and checked at staging against the database's own sum of the stored lines (E3).
import cds from '@sap/cds';
import { COLUMN, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { sameAmount } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { money } from './summary.ts';

/** `lines` name the keys, `columns` are their EUR columns in the same order; `total` names the amount column. */
export function eurLineGroups(lines: readonly object[], columns: readonly object[], keys: readonly string[],
  load_id: string, total: string): object[] {
  const groups = new Map<string, any>();
  for (const [at, line] of (lines as readonly Record<string, unknown>[]).entries()) for (const rate_type of RATE_TYPES) {
    const named = Object.fromEntries(keys.map((key) => [key, line[key]]));
    const key = JSON.stringify([named, rate_type]);
    let group = groups.get(key);
    if (!group) {
      groups.set(key, group = { load_id, ...named, rate_type, [total]: null, lines: 0, lines_without_rate: 0 });
    }
    const value = (columns[at] as Record<string, string | null>)[COLUMN[rate_type]];
    group.lines += 1;
    if (value === null) group.lines_without_rate += 1;
    else group[total] = toFixedDecimal(addDecimal(parseDecimal(group[total] ?? '0'), parseDecimal(value)), 6);
  }
  return [...groups.values()];
}

/** The stored groups against the database's own sum of the lines: the companies that differ, by rate type. */
export async function eurGroupFailures(db: any, at: {
  load_id: string; lines: string; groups: string; keys: readonly string[]; total: string;
}): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const where = { load_id: at.load_id };
  const sums = await db.run(SELECT.from(at.lines).where(where)
    .columns(...at.keys, { func: 'count', args: [{ val: 1 }], as: 'lines' }, ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy(...at.keys));
  const groups = await db.run(SELECT.from(at.groups).where(where));
  const keyOf = (row: any) => JSON.stringify(at.keys.map((key) => row[key]));
  const text = (value: unknown) => (value === null || value === undefined ? '0'
    : typeof value === 'number' ? value.toFixed(6) : String(value));
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const lines = new Map<string, any>(sums.map((row: any) => [keyOf(row), row]));
    const wrong = new Set<string>();
    for (const group of groups.filter((row: any) => row.rate_type === rate_type)) {
      const sum = lines.get(keyOf(group));
      lines.delete(keyOf(group));
      const count = Number(sum?.lines ?? 0);
      const without = count - Number(sum?.[`count_${rate_type}`] ?? 0);
      if (Number(group.lines) !== count || Number(group.lines_without_rate) !== without ||
        !sameAmount(text(sum?.[`sum_${rate_type}`]), text(group[at.total]))) wrong.add(group.company_code);
    }
    // Lines with no stored group are as wrong as a group with no lines.
    for (const sum of lines.values()) wrong.add(sum.company_code);
    failed.push(...[...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
  }
  return failed;
}
