// Invoiced totals in group currency EUR: the summary, the headline and the months, with the same companies, dates,
// version and readiness as in company currency. EUR rows carry the basis `EUR`.
import { eurTotals } from './currency-totals.ts';
import cds from '@sap/cds';
import { asText, eurCell, eurFigures, eurGroups, type EurRow } from './eur-figures.ts';
import { checkRateType, eurState, rateType } from './eur-read.ts';
import { COLUMN } from './eur.ts';
import { classifySupplier, SUPPLIER_CLASSES } from './measures/supplier-classes.ts';
import { migrationEntriesEur } from './migration-entries.ts';
import { chosenDays, money } from './summary.ts';

const VIEW = 'jod.mart.InvoiceLinesEur';
const DATE_RULE = 'translation date';
// As in company currency, a line of unknown origin is never in a total: it is counted in `notes`.
export const ORIGINS = ['PO', 'NON_PO'];
export const known = (row: EurRow) => ORIGINS.includes(String(row.origin));
const EUR_ROW = { basis: 'EUR', currency: 'EUR' };
const nothing = (rate_type: string) => ({
  rate_type, used_types: [], from_eur: [], oldest_rate: null, posting_date_lines: 0, not_converted: [],
});

async function select(db: any, companies: string[], data: any, monthOf?: string) {
  const { live, answer, where, outside, partial } = await chosenDays(db, companies, data.date_from, data.date_to);
  const rate_type = await rateType(db);
  checkRateType(data.expected_rate_type, rate_type);
  await eurState(db, 'invoiced', live.version, rate_type);
  // A range with no published day in it selects nothing.
  const { rows, note } = outside ? { rows: [] as EurRow[], note: nothing(rate_type) } : await eurFigures(db, {
    view: VIEW, measure: 'invoiced', load_id: live.load_id, rate_type, by: ['origin'], monthOf, where,
    counted: { origin: { in: ORIGINS } },
  });
  const counted = rows.filter(known);
  const eur = {
    ...note, date_rule: DATE_RULE, ...eurCell(counted),
    companies: [...eurGroups(counted, (row) => row.company_code)]
      .map(([company_code, group]) => ({ company_code, ...eurCell(group) })),
  };
  const readiness = outside ? 'wrong-period' : partial ? 'partial' : rows.length ? 'ready' : 'no-data';
  const { version, ...chosen } = where;
  const migration_entries = outside ? []
    : await migrationEntriesEur(db, { ...chosen, load_id: live.load_id }, rate_type);
  return { answer: { ...answer, readiness, migration_entries }, rows, counted, eur };
}

export async function invoicedEurSummary(db: any, companies: string[], data: any) {
  const { answer, rows, eur } = await select(db, companies, data);
  const totals = rows.map((row) => ({ company_code: row.company_code, ...EUR_ROW, origin: row.origin, ...eurCell([row]) }));
  return { ...answer, totals, currency_totals: eurTotals(eur), eur };
}

export async function invoicedEurHeadline(db: any, companies: string[], data: any) {
  const { answer, rows, counted, eur } = await select(db, companies, data);
  const totals = [...eurGroups(counted, (row) => row.company_code)]
    .map(([company_code, group]) => ({ company_code, ...EUR_ROW, ...eurCell(group) }));
  const notes = rows.filter((row) => !known(row))
    .map((row) => ({ company_code: row.company_code, ...EUR_ROW, origin: String(row.origin ?? ''), lines: row.lines }));
  return { ...answer, totals, notes, currency_totals: eurTotals(eur), eur };
}

export async function invoicedEurMonthly(db: any, companies: string[], data: any) {
  const { answer, rows, counted, eur } = await select(db, companies, data, 'posting_date');
  const byMonth = eurGroups([...counted].sort((a, b) => `${a.month}${a.company_code}`.localeCompare(`${b.month}${b.company_code}`)),
    (row) => `${row.month} ${row.company_code}`);
  const months = [...byMonth.values()].map((group) => {
    const { month, company_code } = group[0] as EurRow & { month: string };
    return { month, ...monthDays(month, data.date_from, data.date_to), company_code, ...EUR_ROW, ...eurCell(group) };
  });
  // One figure for each month over the chosen companies.
  const whole = [...eurGroups(counted, (row) => row.month!)].sort(([a], [b]) => a.localeCompare(b))
    .map(([month, group]) => ({ month, ...eurCell(group) }));
  const notes = rows.filter((row) => !known(row)).map((row) => ({
    month: row.month, company_code: row.company_code, ...EUR_ROW, origin: String(row.origin ?? ''), lines: row.lines,
  }));
  const month_totals = whole.map(({ month, total, lines }) => ({ month, ...EUR_ROW, total, lines }));
  return { ...answer, months, month_totals, notes, eur: { ...eur, months: whole } };
}

/**
 * Invoiced by supplier class. `lines` chooses the stored lines of the live version, as the company currency figures do:
 * all of them, of known origin or not. The database adds each supplier's lines; a class is the sum of its suppliers.
 */
export async function invoicedEurSupplierSpend(
  db: any, live: any, lines: Record<string, unknown>, expected_rate_type: unknown,
) {
  const { SELECT } = (cds as any).ql;
  const rate_type = await rateType(db);
  checkRateType(expected_rate_type, rate_type);
  await eurState(db, 'invoiced', live.version, rate_type);
  const { load_id, ...chosen } = lines;
  const { note } = await eurFigures(db, {
    view: VIEW, measure: 'invoiced', load_id: live.load_id, rate_type, where: { ...chosen, version: live.version },
  });
  const column = COLUMN[rate_type];
  const found = await db.run(SELECT.from('jod.core.InvoiceLines').where(lines)
    .columns('company_code', 'supplier_key', { func: 'sum', args: [{ ref: [column] }], as: 'total', cast: money },
      { func: 'count', args: [{ val: 1 }], as: 'lines' }, { func: 'count', args: [{ ref: [column] }], as: 'converted' })
    .groupBy('company_code', 'supplier_key')
    .orderBy('company_code', 'supplier_key'));
  const rows: EurRow[] = found.map((row: any) => ({
    company_code: row.company_code, total: asText(row.total), lines: Number(row.lines), converted: Number(row.converted),
    bucket: classifySupplier(row.supplier_key ?? null),
  }));
  const companies = [...eurGroups(rows, (row) => row.company_code)]
    .map(([company_code, group]) => ({ company_code, group, ...eurCell(group) }));
  const groups = companies.map(({ company_code, group, state, total, lines_without_rate }) => ({
    company_code, ...EUR_ROW, invoiced: total, state, lines_without_rate,
    buckets: SUPPLIER_CLASSES.map((bucket) => {
      const cell = eurCell(group.filter((row) => row.bucket === bucket));
      // A class with no lines is zero; one whose lines have no rate has no amount.
      return { bucket, amount: cell.lines ? cell.total : '0.00', lines_without_rate: cell.lines_without_rate };
    }),
  }));
  const eur = {
    ...note, date_rule: DATE_RULE, ...eurCell(rows),
    companies: companies.map(({ group, ...company }) => company),
  };
  return { version: live.version, not_published: live.missing, no_activity: live.noActivity, groups, eur };
}

/** The first and last day of a month, cut to the dates asked for: the Invoiced rows of a month row. */
export function monthDays(month: string, date_from?: string, date_to?: string) {
  const [year, number] = month.split('-').map(Number);
  const first = `${month}-01`;
  const last = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  return {
    date_from: date_from && date_from > first ? date_from : first,
    date_to: date_to && date_to < last ? date_to : last,
  };
}
