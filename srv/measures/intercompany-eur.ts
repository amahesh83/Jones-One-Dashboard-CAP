// The EUR amount of an intercompany line under each rate type (decision 37; docs/measures/group-currency.md, rule 2):
// the document currency amount of every company, at the translation date of the line's own document.
import { toEur, type RateBook, type RateType } from '../group-currency.ts';
import { parseDecimal } from './decimal.ts';
import type { Line } from './intercompany.ts';

export function eurColumns(line: Pick<Line, 'amount' | 'currency' | 'rate_date' | 'posting_date'>, book: RateBook) {
  const date = line.rate_date || line.posting_date; // no translation date: the posting date, and the line says so
  const under = (type: RateType) => toEur(parseDecimal(line.amount), book.find(type, line.currency, date)); // null: no rate
  return {
    eur_eurx: under('EURX'), eur_m: under('M'), eur_p: under('P'),
    eur_date: date, eur_date_source: line.rate_date ? 'translation' : 'posting',
  };
}
