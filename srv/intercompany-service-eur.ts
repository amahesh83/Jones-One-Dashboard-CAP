// The group currency EUR side of the intercompany answers (decisions 37 and 38, specification 5.2 and 6). The amounts
// are the stored ones of each line under the administrator's rate type, added up beside the document currency figures,
// which stay and which alone decide "Agrees" and "Differs". A line without a rate is never counted as zero: the figure
// says it is incomplete and tells what was not converted, in its own currency.
import cds from '@sap/cds';
import { asText, eurCell, ratesNote } from './eur-figures.ts';
import { checkRateType, eurAsked, eurState, rateType } from './eur-read.ts';
import { COLUMN } from './eur.ts';
import { formatAmount } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';

const MEASURE = 'intercompany';
const DATE_RULE = 'translation date';

type Text = (value: unknown, currency: string) => string | null;
export type EurView = NonNullable<Awaited<ReturnType<typeof eurView>>>;

const missing = (value: unknown): boolean => value === null || value === undefined;
const euros = (value: unknown): string | null => (missing(value) ? null : formatAmount(asText(value), 'EUR', { EUR: 2 }));
const dayKey = (currency: string, date: unknown): string => `${currency}|${String(date ?? '').slice(0, 10)}`;

/** Null when EUR was not asked for. Refuses a changed rate type, and a version whose EUR figures are not there. */
export async function eurView(db: any, data: any, live: { version: number; load_id: string }, text: Text) {
  if (!eurAsked(data.currency_view)) return null;
  const rate_type = await rateType(db);
  checkRateType(data.expected_rate_type, rate_type);
  const eur_status = await eurState(db, MEASURE, live.version, rate_type);
  const column = COLUMN[rate_type];
  const rates: any[] = await db.run((cds as any).ql.SELECT.from('jod.core.EurRatesUsed')
    .where({ load_id: live.load_id, measure: MEASURE, rate_type }));
  const byDay = new Map(rates.map((rate) => [dayKey(rate.currency, rate.rate_date), rate]));

  // What could not be converted, by currency and reason, over all the lines given.
  const notConverted = (lines: any[]) => {
    const groups = new Map<string, { currency: string; reason: string; amount: string; lines: number }>();
    for (const line of lines.filter((found) => missing(found[column]))) {
      const reason = line[`${column}_reason`] ?? '';
      const key = `${line.currency_code}|${reason}`;
      const held = groups.get(key) ?? { currency: line.currency_code, reason, amount: '0', lines: 0 };
      const sum = addDecimal(parseDecimal(held.amount), parseDecimal(asText(line.amount)));
      groups.set(key, { ...held, amount: toFixedDecimal(sum, sum.scale), lines: held.lines + 1 });
    }
    return [...groups.keys()].sort().map((key) => groups.get(key)!)
      .map((held) => ({ company_code: '', ...held, amount: text(held.amount, held.currency) }));
  };

  return {
    /** The figure of a set of lines: the converted part, which is a total only when the state is `ready`. */
    part: (lines: any[]) => ({
      ...eurCell(lines.map((line) => ({
        company_code: line.company_code, total: missing(line[column]) ? '0' : asText(line[column]), lines: 1,
        converted: missing(line[column]) ? 0 : 1,
      }))),
      not_converted: notConverted(lines),
    }),
    /** What an answer says about its EUR figures: the type, and the rates really used for these lines. */
    head(lines: any[]) {
      const days = new Set(lines.filter((line) => !missing(line[column])).map((line) => dayKey(line.currency_code, line.eur_date)));
      const posting = lines.filter((line) => line.eur_date_source === 'posting').length;
      return {
        rate_type, eur_status, date_rule: DATE_RULE, posting_date_lines: posting,
        ...ratesNote(rates.filter((rate) => days.has(dayKey(rate.currency, rate.rate_date))), rate_type),
      };
    },
    /** The EUR fields of one line, named as in the `...Eur` views. No rate is shown for an amount already in EUR. */
    line(line: any) {
      const rate = missing(line[column]) ? undefined : byDay.get(dayKey(line.currency_code, line.eur_date));
      return {
        amount_eur: euros(line[column]), missing_reason: line[`${column}_reason`] ?? null,
        rate: rate?.rate ?? null, rate_valid_from: rate?.valid_from ?? null, rate_type_used: rate?.used_type ?? null,
        rate_direction: rate?.direction ?? null, rate_factor_from: rate?.factor_from ?? null, rate_factor_to: rate?.factor_to ?? null,
      };
    },
  };
}
