import cds from '@sap/cds';
import { parseDecimal, addDecimal, toFixedDecimal } from './measures/decimal.ts';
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
  }
  const [existing] = await db.run(SELECT.from('jod.core.FiscalPeriodCalendar').where({ load_id }));
  if (existing) throw new Error('Fiscal periods have already been built for this load');
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.core.FiscalPeriodCalendar').entries(periods));
    await tx.run(INSERT.into('jod.core.FiscalPeriodTotals').entries([...totals.values()]));
  });
}
