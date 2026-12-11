import { parseDecimal, subtractDecimal, toFixedDecimal } from './decimal.ts';

export interface FiscalPeriodDefinition {
  fiscalYear: string;
  period: number;
  startDate: string | null;
  endDate: string | null;
  special: boolean;
}

export interface CompanyFiscalCalendar {
  companyCode: string;
  fiscalYearVariant: string;
  periods: FiscalPeriodDefinition[];
}

export interface FiscalPeriodKey {
  fiscalYear: string;
  period: number;
}

export interface FiscalPeriodComparisons {
  previousPeriod: FiscalPeriodKey | null;
  samePeriodPreviousYear: FiscalPeriodKey | null;
}

export interface PeriodComparison {
  currency: string;
  previousPeriodAmount: string | null;
  previousPeriodChange: string | null;
  samePeriodPreviousYearAmount: string | null;
  samePeriodPreviousYearChange: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR = /^\d{4}$/;

function dateValue(value: string): number {
  if (!DATE.test(value)) throw new Error('Fiscal period dates must use YYYY-MM-DD');
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error('Fiscal period date is invalid');
  }
  return time;
}

function validateCalendar(calendar: CompanyFiscalCalendar): void {
  if (!calendar.companyCode.trim() || !calendar.fiscalYearVariant.trim()) {
    throw new Error('Company code and fiscal year variant are required');
  }
  const seen = new Set<string>();
  const dated: Array<{ start: number; end: number }> = [];
  for (const period of calendar.periods) {
    if (!YEAR.test(period.fiscalYear) || !Number.isInteger(period.period) || period.period < 1 || period.period > 16) {
      throw new Error('Fiscal periods require a four-digit year and period 1 through 16');
    }
    if (period.special !== (period.period > 12)) {
      throw new Error('Periods 13 through 16 must be special periods');
    }
    const key = periodKey(period);
    if (seen.has(key)) throw new Error(`Duplicate fiscal period ${key}`);
    seen.add(key);
    if (period.special) {
      if (period.startDate !== null || period.endDate !== null) {
        throw new Error('Special periods require explicit fiscal-year and period keys, not date boundaries');
      }
      continue;
    }
    if (period.startDate === null || period.endDate === null) {
      throw new Error('Ordinary fiscal periods require inclusive start and end dates');
    }
    const start = dateValue(period.startDate);
    const end = dateValue(period.endDate);
    if (start > end) throw new Error('Fiscal period start date must not follow its end date');
    dated.push({ start, end });
  }
  dated.sort((left, right) => left.start - right.start);
  for (let index = 1; index < dated.length; index += 1) {
    if (dated[index - 1].end >= dated[index].start) throw new Error('Fiscal period date boundaries must not overlap');
  }
}

function periodKey(period: FiscalPeriodKey): string {
  return `${period.fiscalYear}-${String(period.period).padStart(3, '0')}`;
}

function sameKey(left: FiscalPeriodKey, right: FiscalPeriodKey): boolean {
  return left.fiscalYear === right.fiscalYear && left.period === right.period;
}

export function resolveFiscalPeriod(
  calendar: CompanyFiscalCalendar,
  input: { postingDate?: string; fiscalYear?: string; period?: number },
): FiscalPeriodKey | null {
  validateCalendar(calendar);
  if (input.fiscalYear !== undefined || input.period !== undefined) {
    if (input.fiscalYear === undefined || input.period === undefined) {
      throw new Error('Fiscal year and period must be supplied together');
    }
    const requested = { fiscalYear: input.fiscalYear, period: input.period };
    return calendar.periods.some((period) => sameKey(period, requested)) ? requested : null;
  }
  if (input.postingDate === undefined) throw new Error('A posting date or explicit fiscal year and period is required');
  const date = dateValue(input.postingDate);
  const match = calendar.periods.find((period) => !period.special && period.startDate !== null && period.endDate !== null &&
    date >= dateValue(period.startDate) && date <= dateValue(period.endDate));
  return match === undefined ? null : { fiscalYear: match.fiscalYear, period: match.period };
}

export function fiscalPeriodComparisons(
  calendar: CompanyFiscalCalendar,
  selected: FiscalPeriodKey,
): FiscalPeriodComparisons {
  validateCalendar(calendar);
  if (!calendar.periods.some((period) => sameKey(period, selected))) {
    throw new Error('Selected fiscal period is absent from this company calendar');
  }
  let previousPeriod: FiscalPeriodKey | null = null;
  if (selected.period > 1) {
    const priorNumber = selected.period - 1;
    if (calendar.periods.some((period) => period.fiscalYear === selected.fiscalYear && period.period === priorNumber)) {
      previousPeriod = { fiscalYear: selected.fiscalYear, period: priorNumber };
    }
  } else {
    const previousYear = String(Number(selected.fiscalYear) - 1).padStart(4, '0');
    const finalPriorPeriod = calendar.periods
      .filter((period) => period.fiscalYear === previousYear)
      .reduce<FiscalPeriodDefinition | undefined>(
        (last, period) => last === undefined || period.period > last.period ? period : last,
        undefined,
      );
    if (finalPriorPeriod !== undefined) {
      previousPeriod = { fiscalYear: previousYear, period: finalPriorPeriod.period };
    }
  }
  const priorYear = calendar.periods.find((period) => Number(period.fiscalYear) === Number(selected.fiscalYear) - 1 &&
    period.period === selected.period);
  return {
    previousPeriod,
    samePeriodPreviousYear: priorYear === undefined ? null : { fiscalYear: priorYear.fiscalYear, period: priorYear.period },
  };
}

export function compareFiscalPeriodAmounts(
  calendar: CompanyFiscalCalendar,
  selected: FiscalPeriodKey,
  series: { currency: string; amounts: ReadonlyMap<string, string> },
): PeriodComparison {
  if (!series.currency.trim()) throw new Error('A currency is required for a comparison series');
  const comparisons = fiscalPeriodComparisons(calendar, selected);
  const currentText = series.amounts.get(periodKey(selected));
  if (currentText === undefined) throw new Error('Current fiscal period amount is unavailable');
  const current = parseDecimal(currentText);
  const getComparison = (period: FiscalPeriodKey | null): { amount: string | null; change: string | null } => {
    if (period === null) return { amount: null, change: null };
    const amount = series.amounts.get(periodKey(period));
    if (amount === undefined) return { amount: null, change: null };
    const decimal = parseDecimal(amount);
    const scale = Math.max(current.scale, decimal.scale);
    return {
      amount: toFixedDecimal(decimal, scale),
      change: toFixedDecimal(subtractDecimal(current, decimal), scale),
    };
  };
  const previous = getComparison(comparisons.previousPeriod);
  const previousYear = getComparison(comparisons.samePeriodPreviousYear);
  return {
    currency: series.currency,
    previousPeriodAmount: previous.amount,
    previousPeriodChange: previous.change,
    samePeriodPreviousYearAmount: previousYear.amount,
    samePeriodPreviousYearChange: previousYear.change,
  };
}
