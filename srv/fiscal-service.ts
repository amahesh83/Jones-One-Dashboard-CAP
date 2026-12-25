import cds from '@sap/cds';
import { asText, eurCell, eurFigures, eurGroups, type EurRow } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { known, ORIGINS } from './invoiced-eur.ts';
import { exportRows } from './export.ts';
import { recordQuery } from './audit.ts';
import { chosenCompanies, refuse } from './scope.ts';
import { scopeReads } from './scoped-service.ts';
import { compareFiscalPeriodAmounts, fiscalPeriodComparisons, type CompanyFiscalCalendar, type FiscalPeriodKey } from './measures/fiscal-periods.ts';
import { formatAmount } from './invoiced.ts';
import { checkVersion, liveVersion, money } from './summary.ts';

export function fiscalPeriodWhere(keys: Array<{ company_code: string; period: FiscalPeriodKey }>): any[] {
  const byPeriod = new Map<string, { period: FiscalPeriodKey; companies: Set<string> }>();
  for (const { company_code, period } of keys) {
    const key = `${period.fiscalYear}/${period.period}`;
    const group = byPeriod.get(key) ?? { period, companies: new Set<string>() };
    group.companies.add(company_code);
    byPeriod.set(key, group);
  }
  return [...byPeriod.values()].map(({ period, companies }, index) => {
    const pair = [{ ref: ['fiscal_year'] }, '=', { val: period.fiscalYear }, 'and',
      { ref: ['fiscal_period'] }, '=', { val: period.period }, 'and',
      { ref: ['company_code'] }, 'in', { list: [...companies].map((company) => ({ val: company })) }];
    return index ? ['or', { xpr: pair }] : [{ xpr: pair }];
  }).flat();
}

async function compare(db: any, user: any, data: any) {
  const { SELECT } = (cds as any).ql;
  if (!/^\d{4}$/.test(String(data.fiscal_year)) || Number(data.fiscal_year) < 1 || !Number.isInteger(data.fiscal_period) || data.fiscal_period < 1 || data.fiscal_period > 16) {
    refuse(400, 'Choose a four-digit fiscal year and period 1 through 16');
  }
  if (!['DOCUMENT', 'LOCAL'].includes(data.basis)) refuse(400, 'basis must be DOCUMENT or LOCAL');
  if (!Number.isInteger(data.expected_version) || data.expected_version < 1) refuse(400, 'expected_version is required: the version shown on screen');
  const companies = await chosenCompanies(db, user.id, data.companies);
  const live = await liveVersion(db, companies, 'fiscal-periods');
  checkVersion(live, data.expected_version);
  const previousYear = String(Number(data.fiscal_year) - 1).padStart(4, '0');
  const calendars = await db.run(SELECT.from('jod.core.FiscalPeriodCalendar')
    .where({ load_id: live.load_id, company_code: { in: live.published }, fiscal_year: { in: [data.fiscal_year, previousYear] } })
    .limit(5001));
  if (calendars.length > 5000) refuse(422, 'Narrow the company selection: too many fiscal calendar definitions', 'TooManyRows');
  const byCompany = new Map<string, CompanyFiscalCalendar>();
  for (const row of calendars) {
    const calendar = byCompany.get(row.company_code) ?? {
      companyCode: row.company_code, fiscalYearVariant: row.fiscal_year_variant, periods: [] as CompanyFiscalCalendar['periods'],
    };
    calendar.periods.push({ fiscalYear: row.fiscal_year, period: row.fiscal_period,
      startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
      endDate: row.end_date ? String(row.end_date).slice(0, 10) : null, special: row.special });
    byCompany.set(row.company_code, calendar);
  }
  const selected = { fiscalYear: data.fiscal_year, period: data.fiscal_period };
  const needed = new Map<string, { company_code: string; period: FiscalPeriodKey }>();
  for (const company of live.published) {
    const calendar = byCompany.get(company);
    if (!calendar) refuse(400, `Selected fiscal period is not configured for ${company}`);
    if (!calendar.periods.some((period) => period.fiscalYear === selected.fiscalYear && period.period === selected.period)) {
      refuse(400, `Selected fiscal period is not configured for ${company}`);
    }
    needed.set(`${company}/${selected.fiscalYear}/${selected.period}`, { company_code: company, period: selected });
    const comparison = fiscalPeriodComparisons(calendar, selected);
    for (const period of [comparison.previousPeriod, comparison.samePeriodPreviousYear]) {
      if (period) needed.set(`${company}/${period.fiscalYear}/${period.period}`, { company_code: company, period });
    }
  }
  const keys = [...needed.values()];
  const periodWhere = fiscalPeriodWhere(keys);
  const rows = await db.run(SELECT.from('jod.core.FiscalPeriodTotals').where([
    { ref: ['load_id'] }, '=', { val: live.load_id }, 'and',
    { ref: ['basis'] }, '=', { val: data.basis }, 'and', { xpr: periodWhere },
  ]).limit(100001));
  if (rows.length > 100000) refuse(422, 'Narrow the company selection: too many fiscal-period totals', 'TooManyRows');
  const series = new Map<string, any>();
  for (const row of rows) {
    const key = [row.company_code, row.origin, row.currency].join('\0');
    const group = series.get(key) ?? { company_code: row.company_code, origin: row.origin, currency: row.currency, amounts: new Map() };
    group.amounts.set(`${row.fiscal_year}-${String(row.fiscal_period).padStart(3, '0')}`, String(row.total));
    series.set(key, group);
  }
  const key = `${selected.fiscalYear}-${String(selected.period).padStart(3, '0')}`;
  const withCurrent = new Set([...series.values()].filter((group) => group.amounts.has(key)).map((group) => group.company_code));
  if (live.published.some((company) => !withCurrent.has(company))) refuse(424, 'Current fiscal-period data is unavailable for this selection', 'PeriodDataUnavailable');
  const groups = [];
  for (const group of series.values()) {
    if (!group.amounts.has(key)) continue;
    const calendar = byCompany.get(group.company_code);
    if (!calendar) throw new Error(`Published fiscal calendar is missing for ${group.company_code}`);
    let comparison;
    try { comparison = compareFiscalPeriodAmounts(calendar, selected, { currency: group.currency, amounts: group.amounts }); }
    catch (error) { refuse(400, (error as Error).message); }
    groups.push({ company_code: group.company_code, fiscal_year: selected.fiscalYear, fiscal_period: selected.period,
      basis: data.basis, currency: group.currency, origin: group.origin, total: group.amounts.get(key),
      previous_period_amount: comparison!.previousPeriodAmount, previous_period_change: comparison!.previousPeriodChange,
      prior_year_amount: comparison!.samePeriodPreviousYearAmount, prior_year_change: comparison!.samePeriodPreviousYearChange });
  }
  await recordQuery(db, user.id, 'FiscalPeriodService.compare', JSON.stringify(data));
  return { version: live.version, not_published: live.missing, groups };
}

// The same history in group currency EUR (decision 37): one row for each period and origin over the chosen companies,
// because in EUR they may be added. A row with lines without a rate is not a total.
async function trendEur(db: any, live: any, expected_rate_type: unknown) {
  const { SELECT } = (cds as any).ql;
  const rate_type = await rateType(db);
  checkRateType(expected_rate_type, rate_type);
  await eurState(db, 'fiscal-periods', live.version, rate_type);
  const keys = ['fiscal_year', 'fiscal_period', 'origin'];
  const added = (name: string) => ({ func: 'sum', args: [{ ref: [name] }], as: name });
  const sums = await db.run(SELECT.from('jod.mart.FiscalPeriodTotalsEur')
    .where({ version: live.version, company_code: { in: live.published }, rate_type })
    .columns('company_code', ...keys, { func: 'sum', args: [{ ref: ['amount_eur'] }], as: 'total', cast: money },
      added('lines'), added('lines_without_rate'))
    .groupBy('company_code', ...keys)
    .orderBy(...keys, 'company_code'));
  const found: EurRow[] = sums.map((row: any) => ({
    ...row, total: asText(row.total), lines: Number(row.lines), converted: Number(row.lines) - Number(row.lines_without_rate),
  }));
  const { note } = await eurFigures(db, {
    view: 'jod.core.InvoiceLines', stored: true, measure: 'invoiced', load_id: live.load_id, rate_type,
    where: { load_id: live.load_id, company_code: { in: live.published } }, counted: { origin: { in: ORIGINS } },
  });
  // As in Invoiced, a line of unknown origin keeps its own row and is never in a total, nor in what is said beside it.
  const counted = found.filter(known);
  const rows = [...eurGroups(found, (row) => `${row.fiscal_year} ${row.fiscal_period} ${row.origin}`).values()]
    .map((group) => ({
      fiscal_year: group[0].fiscal_year, fiscal_period: group[0].fiscal_period, basis: 'EUR', currency: 'EUR',
      origin: group[0].origin, ...eurCell(group),
    }));
  const companies = [...eurGroups([...counted].sort((a, b) => a.company_code.localeCompare(b.company_code)),
    (row) => row.company_code)].map(([company_code, group]) => ({ company_code, ...eurCell(group) }));
  const eur = { ...note, date_rule: 'translation date', ...eurCell(counted), companies };
  return { version: live.version, not_published: live.missing, no_activity: live.noActivity, rows, eur };
}

async function trend(db: any, user: any, data: any) {
  const { SELECT } = (cds as any).ql;
  const companies = await chosenCompanies(db, user.id, data.companies);
  const live = await liveVersion(db, companies, 'fiscal-periods');
  checkVersion(live, data.expected_version);
  if (eurAsked(data.currency_view)) {
    const answer = await trendEur(db, live, data.expected_rate_type);
    await recordQuery(db, user.id, 'FiscalPeriodService.trend', JSON.stringify(data));
    return answer;
  }
  // Added up in the database. The answer grows with periods, currencies and origins, not with lines or companies.
  const keys = ['fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];
  const sums = await db.run(SELECT.from('jod.mart.FiscalPeriodTotals')
    .where({ version: live.version, company_code: { in: live.published } })
    .columns(...keys, { func: 'sum', args: [{ ref: ['total'] }], as: 'total', cast: money },
      { func: 'sum', args: [{ ref: ['lines'] }], as: 'lines' })
    .groupBy(...keys)
    .orderBy(...keys));
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id: live.load_id }));
  const decimals = Object.fromEntries(tcurx.map((r: any) => [r.CURRKEY, Number(r.CURRDEC)]));
  const rows = sums.map((row: any) => ({
    fiscal_year: row.fiscal_year, fiscal_period: row.fiscal_period, basis: row.basis, currency: row.currency,
    origin: row.origin, total: formatAmount(String(row.total), row.currency, decimals), lines: Number(row.lines),
  }));
  await recordQuery(db, user.id, 'FiscalPeriodService.trend', JSON.stringify(data));
  return { version: live.version, not_published: live.missing, no_activity: live.noActivity, rows };
}

export default class FiscalPeriodService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    scopeReads(this, 'fiscal-periods', 'Periods');
    (this as any).on('compare', (req: any) => compare((cds as any).db, req.user, req.data));
    (this as any).on('trend', (req: any) => trend((cds as any).db, req.user, req.data));
    (this as any).on('exportPeriods', (req: any) => exportRows((cds as any).db, req.user, req.data, 'FiscalPeriodService.Periods', this as any));
    (this as any).on('exportPeriodsEur', (req: any) => exportRows((cds as any).db, req.user, req.data,
      'FiscalPeriodService.PeriodsEur', this as any));
    return super.init();
  }
}
