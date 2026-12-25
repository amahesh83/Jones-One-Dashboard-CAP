import cds from '@sap/cds';
import { parseDecimal, addDecimal, toFixedDecimal } from './measures/decimal.ts';
import { buildInvoiced } from './core-invoiced.ts';
import { asText } from './eur-figures.ts';
import { COLUMN, loadRates } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { resolveFiscalPeriod, type CompanyFiscalCalendar, type FiscalPeriodKey } from './measures/fiscal-periods.ts';

const identity = (row: any) => JSON.stringify([row.company_code, row.document_key, row.line_key]);
const asDate = (value: unknown): string => value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
export const fiscalAssignmentKey = (company_code: string, document_key: string, line_key: string): string =>
  JSON.stringify([company_code, document_key, line_key]);

export async function buildFiscalPeriods(
  db: any, load_id: string, calendars: CompanyFiscalCalendar[], assignments: Record<string, FiscalPeriodKey> = {},
): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!Array.isArray(calendars) || !calendars.length) throw new Error('Company fiscal calendars are required');
  if (calendars.some((calendar) => typeof calendar.fiscalYearVariant !== 'string' || !calendar.fiscalYearVariant.trim() || calendar.fiscalYearVariant.length > 12)) {
    throw new Error('Fiscal-year variant identifier must contain 1 through 12 characters');
  }
  const byCompany = new Map<string, CompanyFiscalCalendar>(calendars.map((calendar) => [calendar.companyCode, calendar]));
  if (byCompany.size !== calendars.length) throw new Error('Only one fiscal calendar may be supplied per company');
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  if (!rows.length) throw new Error('No Invoiced CORE lines are available for fiscal periods');
  const companyCodes = new Set<string>(rows.map((row: any) => row.company_code));
  if ([...companyCodes].some((code) => !byCompany.has(code)) || calendars.some((calendar) => !companyCodes.has(calendar.companyCode))) {
    throw new Error('Fiscal calendars must cover exactly the companies in the Invoiced load');
  }
  const validKeys = new Set(rows.map(identity));
  if (Object.keys(assignments).some((key) => !validKeys.has(key))) throw new Error('Fiscal assignment does not match an Invoiced line');
  const periods: any[] = [];
  const totals = new Map<string, any>();
  // Group currency EUR (decision 37): the EUR of each Invoiced line, added up into its period. A load without rates has none.
  const rated = Boolean(await loadRates(db, load_id));
  const eurTotals = new Map<string, any>();
  for (const calendar of calendars) for (const period of calendar.periods) periods.push({
    load_id, company_code: calendar.companyCode, fiscal_year: period.fiscalYear, fiscal_period: period.period,
    fiscal_year_variant: calendar.fiscalYearVariant, start_date: period.startDate, end_date: period.endDate, special: period.special,
  });
  for (const row of rows) {
    const calendar = byCompany.get(row.company_code)!;
    const key = identity(row);
    const period = assignments[key]
      ? resolveFiscalPeriod(calendar, { fiscalYear: assignments[key].fiscalYear, period: assignments[key].period })
      : resolveFiscalPeriod(calendar, { postingDate: asDate(row.posting_date) });
    if (!period) throw new Error(`No configured fiscal period for ${row.company_code} ${row.document_key}/${row.line_key}`);
    for (const [basis, amount, currency] of [
      ['DOCUMENT', row.net_document, row.currency_document], ['LOCAL', row.net_local, row.currency_local],
    ]) {
      const group = [row.company_code, period.fiscalYear, period.period, basis, currency, row.origin].join('\0');
      const total = totals.get(group) ?? { load_id, company_code: row.company_code, fiscal_year: period.fiscalYear,
        fiscal_period: period.period, basis, currency, origin: row.origin, total: '0', lines: 0 };
      total.total = toFixedDecimal(addDecimal(parseDecimal(total.total), parseDecimal(String(amount))), 6);
      total.lines += 1;
      totals.set(group, total);
    }
    for (const rate_type of rated ? RATE_TYPES : []) {
      const group = [row.company_code, period.fiscalYear, period.period, rate_type, row.origin].join('\0');
      const total = eurTotals.get(group) ?? { load_id, company_code: row.company_code, fiscal_year: period.fiscalYear,
        fiscal_period: period.period, rate_type, origin: row.origin, amount: null, lines: 0, lines_without_rate: 0 };
      const value = row[COLUMN[rate_type]];
      total.lines += 1;
      if (value === null) total.lines_without_rate += 1;
      else total.amount = toFixedDecimal(addDecimal(parseDecimal(total.amount ?? '0'), parseDecimal(asText(value))), 6);
      eurTotals.set(group, total);
    }
  }
  const [existing] = await db.run(SELECT.from('jod.core.FiscalPeriodCalendar').where({ load_id }));
  if (existing) throw new Error('Fiscal periods have already been built for this load');
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.core.FiscalPeriodCalendar').entries(periods));
    await tx.run(INSERT.into('jod.core.FiscalPeriodTotals').entries([...totals.values()]));
    if (eurTotals.size) await tx.run(INSERT.into('jod.core.FiscalPeriodTotalsEur').entries([...eurTotals.values()]));
  });
}

/** Fiscal year variants whose periods are the calendar months (1 to 12) plus special periods 13 to 16. K4 is SAP's standard one (recalled, to be confirmed on the first run). */
export const CALENDAR_VARIANTS = ['K4'];

const pad = (n: number): string => String(n).padStart(2, '0');
const lastDay = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The twelve calendar months of `year` as periods 1 to 12, and the four special periods (no dates of their own). */
export function calendarMonthPeriods(year: string): CompanyFiscalCalendar['periods'] {
  const y = Number(year);
  return [
    ...Array.from({ length: 12 }, (_, i) => ({ fiscalYear: year, period: i + 1, startDate: `${year}-${pad(i + 1)}-01`,
      endDate: `${year}-${pad(i + 1)}-${pad(lastDay(y, i + 1))}`, special: false })),
    ...[13, 14, 15, 16].map((period) => ({ fiscalYear: year, period, startDate: null, endDate: null, special: true })),
  ];
}

/**
 * Fiscal periods from a load: each company's fiscal year variant (T001 PERIV) must be a calendar-month variant, otherwise the build is
 * refused naming the company and the variant (the other variants need their period table, which is not loaded). Lines go to the period of
 * their posting date; special periods stay empty because the posting period of a document is not loaded either.
 */
export async function buildFiscalPeriodsFromLoad(db: any, load_id: string, variants: string[] = CALENDAR_VARIANTS): Promise<void> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const lines = await db.run(SELECT.from('jod.core.InvoiceLines').columns('company_code', 'posting_date').where({ load_id }));
  if (!lines.length) await buildInvoiced(db, load_id);
  const rows = lines.length ? lines : await db.run(SELECT.from('jod.core.InvoiceLines').columns('company_code', 'posting_date').where({ load_id }));
  if (!rows.length) throw new Error('No Invoiced CORE lines are available for fiscal periods');
  const masters = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client }));
  const variantOf = new Map<string, string>(masters.map((row: any) => [row.BUKRS, String(row.PERIV ?? '').trim()]));
  const years = new Map<string, Set<string>>();
  for (const row of rows) years.set(row.company_code, (years.get(row.company_code) ?? new Set()).add(asDate(row.posting_date).slice(0, 4)));
  const refused: string[] = [];
  const calendars: CompanyFiscalCalendar[] = [];
  for (const company of [...years.keys()].sort()) {
    const variant = variantOf.get(company) ?? '';
    if (!variants.includes(variant)) { refused.push(`${company} (${variant ? `variant ${variant}` : 'no fiscal year variant'})`); continue; }
    calendars.push({ companyCode: company, fiscalYearVariant: variant,
      periods: [...years.get(company)!].sort().flatMap((year) => calendarMonthPeriods(year)) });
  }
  if (refused.length) throw new Error(`Fiscal periods: not a calendar-month variant (${variants.join(', ')}) for ${refused.join(', ')}; that variant needs its period table`);
  await buildFiscalPeriods(db, load_id, calendars);
}
