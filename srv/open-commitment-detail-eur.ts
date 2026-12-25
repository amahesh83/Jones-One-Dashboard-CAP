// The drill-down below an Open Commitment total in group currency EUR (decisions 37 and 38). The figure is a company and
// a category, whatever the currencies of its lines. Each line's open amount is the stored one; its ordered, received and
// invoiced amounts are converted here at the same recorded rate, that of the key date.
import cds from '@sap/cds';
import { COLUMN, eurSource, type LineAmounts } from './eur.ts';
import { EUR, toEur, type RateAnswer, type RateType } from './group-currency.ts';
import { formatAmount } from './invoiced.ts';
import { parseDecimal } from './measures/decimal.ts';
import { money } from './summary.ts';

export const EUR_LINES = 'jod.core.CommitmentAgeingLines';
const MEASURE = 'commitment-ageing';

export const eurText = (value: unknown): string | null =>
  (value === null || value === undefined ? null : formatAmount(String(value), EUR, { EUR: 2 }));

// The same text whatever places the database answers with.
const shortest = (value: unknown): string => String(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');

/** Count, converted count and converted sum of a query over the stored lines. */
export async function eurSum(db: any, query: any, rate_type: RateType): Promise<{ lines: number; without: number; total: string | null }> {
  const column = COLUMN[rate_type];
  const [sum] = await db.run(query.columns({ func: 'count', args: [{ val: 1 }], as: 'lines' },
    { func: 'count', args: [{ ref: [column] }], as: 'converted' },
    { func: 'sum', args: [{ ref: [column] }], as: 'total', cast: money }));
  const lines = Number(sum.lines);
  const converted = Number(sum.converted);
  // Of no line the figure is zero; of lines that all lack a rate there is none.
  return { lines, without: lines - converted, total: converted ? eurText(sum.total) : lines ? null : eurText('0') };
}

/** The published EUR figure of the company and category; `null` when it has no open line. */
export async function eurParent(db: any, load_id: string, company_code: string, category: string, rate_type: RateType) {
  const [group] = await db.run((cds as any).ql.SELECT.from('jod.core.OpenCommitmentGroupsEur')
    .where({ load_id, company_code, category, rate_type }));
  return group ?? null;
}

/** What a stored line says in EUR: the rate it was converted at, and a converter for its other amounts. */
export async function eurRates(db: any, load_id: string, rate_type: RateType, lines: any[]) {
  const used = lines.length ? await db.run((cds as any).ql.SELECT.from('jod.core.EurRatesUsed').where({
    load_id, measure: MEASURE, rate_type, rate_date: { in: [...new Set(lines.map((line) => line.eur_date))] },
  })) : [];
  const rates = new Map<string, any>(used.map((row: any) => [`${row.currency} ${row.rate_date}`, row]));
  return (line: any) => {
    const rate = rates.get(`${line.eur_original_currency} ${line.eur_date}`);
    const answer: RateAnswer | null = line.eur_original_currency === EUR ? { state: 'eur' } : !rate ? null : {
      state: 'found', usedType: rate.used_type, direction: rate.direction, rate: parseDecimal(String(rate.rate)),
      factorFrom: parseDecimal(String(rate.factor_from)), factorTo: parseDecimal(String(rate.factor_to)),
      validFrom: rate.valid_from, old: rate.old, factorsDiffer: rate.factors_differ,
    };
    // An amount in the line's own source currency, or EUR; any other currency has no recorded rate here.
    const convert = (amount: unknown, currency: unknown): string | null => {
      if (amount === null || amount === undefined) return null;
      if (currency === EUR) return toEur(parseDecimal(String(amount)), { state: 'eur' });
      return answer && currency === line.eur_original_currency ? toEur(parseDecimal(String(amount)), answer) : null;
    };
    return {
      convert,
      about: {
        original_currency: line.eur_original_currency,
        rate: rate ? shortest(rate.rate) : null, rate_valid_from: rate?.valid_from ?? null,
        rate_type_used: rate?.used_type ?? null, rate_direction: rate?.direction ?? null,
        rate_factor_from: rate ? shortest(rate.factor_from) : null, rate_factor_to: rate ? shortest(rate.factor_to) : null,
      },
      open: eurText(line[COLUMN[rate_type]]),
    };
  };
}

/** The amounts of one line in EUR; `ledger` is the line as worked out, when there is one. */
export function eurAmountsOf(row: any, ledger: any, rate: ReturnType<Awaited<ReturnType<typeof eurRates>>>,
  original: (value: unknown, currency: string) => string): Record<string, unknown> {
  const of = (local: unknown, document: unknown): string | null => {
    const source = eurSource({ local, document, currency_local: row.currency_local,
      currency_document: row.currency_document } as LineAmounts);
    return rate.convert(source.amount, source.currency);
  };
  const open = eurSource({ local: row.open_local, document: row.open_document, currency_local: row.currency_local,
    currency_document: row.currency_document } as LineAmounts);
  return {
    currency: EUR, open: rate.open, original_open: original(open.amount, open.currency), ...rate.about,
    ordered: ledger ? of(ledger.net_local, ledger.net_document) : null,
    received: ledger ? of(ledger.received_local, ledger.received_document) : null,
    invoiced: ledger ? of(ledger.invoiced_local, ledger.invoiced_document) : null,
    row_check: ledger ? true : null,
  };
}
