// The EUR figures of a selection from a `...Eur` view, for every report that shows totals (decisions 37 and 38): the
// sums per group, what could not be converted, and which rates were really used. The database adds the lines; only its
// group sums are added here, in exact decimals. A figure with no converted line has no amount, never zero.
import cds from '@sap/cds';
import { COLUMN, NO_RATE_NEEDED } from './eur.ts';
import type { RateType } from './group-currency.ts';
import { formatAmount } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { money } from './summary.ts';

export interface EurSelection {
  /** The view ending in `Eur`, and the version, companies and dates chosen from it. */
  view: string; where: Record<string, unknown>;
  measure: string; load_id: string; rate_type: RateType;
  /** Further columns to group by, and the date column whose calendar month splits the sums. */
  by?: string[]; monthOf?: string;
  /** `view` is a table of stored lines with one EUR column for each rate type, not a `...Eur` view. */
  stored?: boolean;
  /**
   * The lines that are in the figures, where the rows also answer for lines that are not. What is said beside a figure
   * (not converted, rates used, posting dates) is said about these only.
   */
  counted?: Record<string, unknown>;
}

// The names the figures are read from, in a `...Eur` view or in a table of stored lines.
function columnsOf(at: EurSelection) {
  if (!at.stored) {
    return { amount: 'amount_eur', original: 'original_amount', currency: 'original_currency', reason: 'missing_reason' };
  }
  const amount = COLUMN[at.rate_type];
  return { amount, original: 'eur_original', currency: 'eur_original_currency', reason: `${amount}_reason` };
}

/** One group of lines as the database added it. */
export interface EurRow { company_code: string; month?: string; total: string; lines: number; converted: number; [key: string]: unknown }

export interface EurCell {
  state: 'ready' | 'incomplete' | 'none';
  /** The converted part, in EUR; absent when no line could be converted. Not a total unless `state` is `ready`. */
  total: string | null;
  lines: number;
  lines_without_rate: number;
}

export const asText = (value: unknown): string => (value === null || value === undefined ? '0'
  : typeof value === 'number' ? value.toFixed(6) : String(value));
const sum = (values: string[]): string => {
  const added = values.map(parseDecimal).reduce(addDecimal, parseDecimal('0'));
  return toFixedDecimal(added, added.scale);
};

/** What a set of groups adds up to. No group at all is complete and has no amount. */
export function eurCell(rows: readonly EurRow[]): EurCell {
  const lines = rows.reduce((count, row) => count + row.lines, 0);
  const converted = rows.reduce((count, row) => count + row.converted, 0);
  return {
    state: converted === lines ? 'ready' : converted ? 'incomplete' : 'none',
    total: converted ? formatAmount(sum(rows.map((row) => row.total)), 'EUR', { EUR: 2 }) : null,
    lines,
    lines_without_rate: lines - converted,
  };
}

/** The groups under each key, in the order the keys first appear. */
export function eurGroups(rows: readonly EurRow[], key: (row: EurRow) => string): Map<string, EurRow[]> {
  const groups = new Map<string, EurRow[]>();
  for (const row of rows) {
    const held = groups.get(key(row));
    if (held) held.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** What a set of rates says: the other types really used, what came from a rate from EUR, and the oldest rate. */
export function ratesNote(taken: any[], rate_type: RateType) {
  const currencies = (rates: any[]) => [...new Set<string>(rates.map((rate) => rate.currency))].sort();
  const others = [...new Set<string>(taken.map((rate: any) => rate.used_type))].filter((type) => type !== rate_type).sort();
  return {
    used_types: others.map((type) => ({ rate_type: type, currencies: currencies(taken.filter((rate: any) => rate.used_type === type)) })),
    from_eur: currencies(taken.filter((rate: any) => rate.direction === 'opposite')),
    oldest_rate: taken.map((rate: any) => String(rate.valid_from).slice(0, 10)).sort()[0] ?? null,
  };
}

export async function eurFigures(db: any, at: EurSelection) {
  const { SELECT } = (cds as any).ql;
  const column = columnsOf(at);
  const where = at.stored ? at.where : { ...at.where, rate_type: at.rate_type };
  const inFigures = { ...where, ...at.counted };
  const by = at.by ?? [];
  const count = (column: unknown, as: string) => ({ func: 'count', args: [column], as });
  const adds = (name: string, as: string) => ({ func: 'sum', args: [{ ref: [name] }], as, cast: money });
  const part = (name: 'year' | 'month') => ({ func: name, args: [{ ref: [at.monthOf] }], as: `posted_${name}` });
  const found = await db.run(SELECT.from(at.view).where(where)
    .columns('company_code', ...by, ...(at.monthOf ? [part('year'), part('month')] : []),
      adds(column.amount, 'total'), count({ val: 1 }, 'lines'), count({ ref: [column.amount] }, 'converted'))
    .groupBy('company_code', ...by, ...(at.monthOf ? [`year(${at.monthOf})`, `month(${at.monthOf})`] : []))
    .orderBy('company_code', ...by));
  const rows: EurRow[] = found.map((row: any) => ({
    ...row, total: asText(row.total), lines: Number(row.lines), converted: Number(row.converted),
    ...(at.monthOf ? { month: `${row.posted_year}-${String(row.posted_month).padStart(2, '0')}` } : {}),
  }));

  // What could not be converted, in its own currency: for each company, and for all of them (company_code '').
  const open = await db.run(SELECT.from(at.view).where({ ...inFigures, [column.amount]: null })
    .columns('company_code', { ref: [column.currency], as: 'original_currency' }, { ref: [column.reason], as: 'missing_reason' },
      adds(column.original, 'amount'), count({ val: 1 }, 'lines'))
    .groupBy('company_code', column.currency, column.reason)
    .orderBy('company_code', column.currency, column.reason));
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: at.load_id }));
  const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const overall = new Map<string, { currency: string; reason: string; amounts: string[]; lines: number }>();
  for (const row of open) {
    const key = `${row.original_currency}\0${row.missing_reason}`;
    const held = overall.get(key) ?? { currency: row.original_currency, reason: row.missing_reason, amounts: [] as string[], lines: 0 };
    held.amounts.push(asText(row.amount));
    held.lines += Number(row.lines);
    overall.set(key, held);
  }
  const not_converted = [
    ...open.map((row: any) => ({ company_code: row.company_code, currency: row.original_currency,
      amount: formatAmount(asText(row.amount), row.original_currency, decimals), lines: Number(row.lines), reason: row.missing_reason })),
    ...[...overall.values()].sort((a, b) => `${a.currency}${a.reason}`.localeCompare(`${b.currency}${b.reason}`))
      .map((held) => ({ company_code: '', currency: held.currency,
        amount: formatAmount(sum(held.amounts), held.currency, decimals), lines: held.lines, reason: held.reason })),
  ];

  // The rates behind the selected lines: one rate for each currency and date.
  // A line that needs no rate is not one of the lines a rate or its date is said about.
  const rated = { ...inFigures, ...(at.stored ? { [column.reason]: { '!=': NO_RATE_NEEDED } }
    : { eur_status: { '!=': NO_RATE_NEEDED } }) };
  const days = await db.run(SELECT.from(at.view).where(rated)
    .columns({ ref: [column.currency], as: 'original_currency' }, 'eur_date', count({ ref: [column.amount] }, 'converted'))
    .groupBy(column.currency, 'eur_date'));
  const wanted = new Set(days.map((row: any) => `${row.original_currency}\0${String(row.eur_date).slice(0, 10)}`));
  const taken = (await db.run(SELECT.from('jod.core.EurRatesUsed')
    .where({ load_id: at.load_id, measure: at.measure, rate_type: at.rate_type })))
    .filter((rate: any) => wanted.has(`${rate.currency}\0${String(rate.rate_date).slice(0, 10)}`));
  const [posting] = await db.run(SELECT.from(at.view).where({ ...rated, eur_date_source: 'posting' })
    .columns(count({ val: 1 }, 'lines')));

  return {
    rows,
    note: {
      rate_type: at.rate_type,
      ...ratesNote(taken, at.rate_type),
      posting_date_lines: Number(posting.lines),
      not_converted,
    },
  };
}
