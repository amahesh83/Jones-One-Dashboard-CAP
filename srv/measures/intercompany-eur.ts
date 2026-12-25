// The EUR side of an intercompany line under each rate type (decisions 37 and 38, docs/measures/group-currency.md, rule
// 2): the document currency amount of every company, so that both sides of a pair start from the same amount, at the
// translation date of the line's own document.
import type { eurBuild } from '../eur.ts';
import { EUR } from '../group-currency.ts';
import { parseDecimal } from './decimal.ts';
import type { Line } from './intercompany.ts';

type Priced = Pick<Line, 'company' | 'month' | 'amount' | 'currency' | 'local_amount' | 'rate_date' | 'posting_date'>;

const zero = (amount: string) => parseDecimal(amount).coefficient === 0n;
const all = (amount: string | null, reason: string | null) => ({
  eur_eurx: amount, eur_m: amount, eur_p: amount, eur_eurx_reason: reason, eur_m_reason: reason, eur_p_reason: reason,
});

export function intercompanyEur(build: ReturnType<typeof eurBuild>, line: Priced) {
  const date = line.rate_date || line.posting_date; // no translation date: the posting date, and the line says so
  const dated = { eur_date: date || null, eur_date_source: !date ? 'no_payment' : line.rate_date ? 'translation' : 'posting' };
  const source = { amount: line.amount, currency: line.currency };
  // Nothing in either amount needs no rate, so no date either. The company amount is only looked at, never converted.
  const nothing = line.currency !== EUR && zero(line.amount) && zero(line.local_amount);
  if (date || nothing) {
    return { ...build.line({ company_code: line.company, source, rateDate: date, other: line.local_amount }), ...dated };
  }
  // A paid line whose payment document is not in the load has no date, so no rate. A euro amount needs none.
  if (line.currency === EUR) return { ...all(line.amount, null), ...dated };
  build.undated(line.company, source, line.month, 'no_payment');
  return { ...all(null, 'no_payment'), ...dated };
}
