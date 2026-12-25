// Group currency EUR for Paid (decisions 37 and 38): each payment line at the translation date of the document that
// paid, reversed or cleared it, or at the date of that event when the document has none. The EUR amounts stand on the
// LOCAL row of a line, beside both of its amounts.
import { eurTotals } from './currency-totals.ts';
import cds from '@sap/cds';
import { eurCell, eurFigures, eurGroups, type EurRow } from './eur-figures.ts';
import { checkRateType, eurState, rateType } from './eur-read.ts';
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates, translationDate, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { sameAmount } from './invoiced.ts';
import { monthDays } from './invoiced-eur.ts';
import { money } from './summary.ts';
import type { PaidDetail } from './measures/paid.ts';

const MEASURE = 'paid';

type Identity = Pick<PaidDetail, 'company_code' | 'source_year' | 'payment_key' | 'line_key' | 'event_key'>;
export const paidLineKey = (line: Identity): string =>
  JSON.stringify([line.company_code, line.source_year, line.payment_key, line.line_key, line.event_key]);

/** The day of a line's event, and the translation date (BKPF-WWERT) of its document when that is in the load. */
export interface Translated { wwert?: unknown; date: string }

/** The further columns of the LOCAL rows among `items`; none when the load holds no rates. */
export async function paidEur(db: any, load_id: string, items: PaidDetail[], translated: Map<string, Translated>) {
  const columns = new Map<PaidDetail, object>();
  const rates = await loadRates(db, load_id);
  if (!rates) return { columns, used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  const documents = new Map(items.filter((item) => item.basis === 'DOCUMENT').map((item) => [paidLineKey(item), item]));
  for (const item of items.filter((row) => row.basis === 'LOCAL')) {
    const key = paidLineKey(item);
    const document = documents.get(key)!;
    const event = translated.get(key)!;
    columns.set(item, {
      currency_local: item.currency, currency_document: document.currency, amount_document: document.amount,
      ...eurLine(eur, item.company_code, {
        local: item.amount, currency_local: item.currency, document: document.amount, currency_document: document.currency,
      }, translationDate(event.wwert, event.date)),
    });
  }
  return { columns, used: eur.ratesUsed(), gaps: eur.gaps() };
}

// The report shows document currency from the DOCUMENT rows and EUR is made from the LOCAL rows: both have to hold the
// same lines and amounts. A line lost on one side would otherwise be seen by no check, so it holds back every rate type.
async function pairFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const text = (value: unknown) => (typeof value === 'number' ? value.toFixed(6) : String(value));
  const [report, lines] = await Promise.all([['DOCUMENT', 'currency', 'amount'], ['LOCAL', 'currency_document', 'amount_document']]
    .map(async ([basis, currency, amount]) => {
      const sums = await db.run(SELECT.from('jod.core.PaidLines').where({ load_id, basis })
        .columns('company_code', 'month', 'entry_class', { ref: [currency], as: 'currency' },
          { func: 'count', args: [{ val: 1 }], as: 'lines' }, { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money })
        .groupBy('company_code', 'month', 'entry_class', currency));
      return new Map<string, any>(sums.map((row: any) =>
        [JSON.stringify([row.company_code, row.month, row.entry_class, row.currency]), row]));
    }));
  const wrong = new Set<string>();
  for (const key of new Set([...report.keys(), ...lines.keys()])) {
    const [one, other] = [report.get(key), lines.get(key)];
    if (!one || !other || Number(one.lines) !== Number(other.lines) || !sameAmount(text(one.total), text(other.total))) {
      wrong.add((one ?? other).company_code);
    }
  }
  return RATE_TYPES.flatMap((rate_type) => [...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
}

export const stagePaidEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.PaidLines', local: 'amount',
    document: 'amount_document', only: { basis: 'LOCAL' }, also: () => pairFailures(db, load_id) });

// ----- Figures -----

const EUR_ROW = { basis: 'EUR', currency: 'EUR' };
const ZERO = { state: 'ready', total: '0.00', lines: 0, lines_without_rate: 0 } as const;
// As in company currency: a group of down payments alone has no Paid figure; any other has one, and it is that of its
// vendor payments, zero when there is none.
const observed = (group: EurRow[]) => group.some((row) => row.entry_class !== 'DOWN_PAYMENT');
const paid = (group: EurRow[]) => {
  const own = group.filter((row) => row.entry_class === 'VENDOR_PAYMENT');
  return own.length ? eurCell(own) : ZERO;
};
const figures = (rows: EurRow[], key: (row: EurRow) => string) =>
  [...eurGroups(rows, key).values()].filter(observed).map((group) => ({ first: group[0], ...paid(group) }));

export interface PaidSelection {
  live: { version: number; load_id: string; published: string[] };
  /** The chosen months, as the company currency figures choose them; nothing is selected `outside` the published ones. */
  months: Record<string, unknown>;
  outside: boolean;
}

/** The rows of a `summary` or, with `monthly`, of a `monthly` answer in EUR, and what is said beside them. */
export async function paidEurFigures(db: any, at: PaidSelection, expected_rate_type: unknown, monthly: boolean) {
  const rate_type = await rateType(db);
  checkRateType(expected_rate_type, rate_type);
  await eurState(db, MEASURE, at.live.version, rate_type);
  const { rows, note } = at.outside
    ? { rows: [] as EurRow[], note: { rate_type, used_types: [], from_eur: [], oldest_rate: null, posting_date_lines: 0, not_converted: [] } }
    : await eurFigures(db, {
      view: 'jod.core.PaidLines', stored: true, measure: MEASURE, load_id: at.live.load_id, rate_type,
      where: { load_id: at.live.load_id, company_code: { in: at.live.published }, basis: 'LOCAL', ...at.months },
      by: [...(monthly ? ['month'] : []), 'entry_class'], counted: { entry_class: 'VENDOR_PAYMENT' },
    });
  const companies = figures(rows, (row) => row.company_code)
    .map(({ first, ...cell }) => ({ company_code: first.company_code, ...cell }));
  // Over everything chosen: the vendor payments of the groups that have a figure.
  const seen = new Set(companies.map((row) => row.company_code));
  const counted = rows.filter((row) => seen.has(row.company_code));
  // A published company with no payment event at all in the chosen months paid nothing: zero, not missing. By month,
  // a month without events stays absent.
  const held = new Set(rows.map((row) => String(row.company_code)));
  const down_payments_only = [...held].filter((company_code) => !seen.has(company_code)).sort();
  if (!monthly && !at.outside) {
    companies.push(...at.live.published.filter((company_code) => !held.has(company_code))
      .map((company_code) => ({ company_code, ...ZERO })));
    companies.sort((a, b) => String(a.company_code).localeCompare(String(b.company_code)));
  }
  const whole = counted.length ? paid(counted) : companies.length ? ZERO : eurCell([]);
  const eur = { ...note, date_rule: 'translation date', ...whole, companies };
  if (!monthly) return { totals: companies.map((row) => ({ ...EUR_ROW, ...row })), down_payments_only, currency_totals: eurTotals(eur), eur };

  const byMonth = (a: EurRow, b: EurRow) => `${a.month}${a.company_code}`.localeCompare(`${b.month}${b.company_code}`);
  const ordered = [...rows].sort(byMonth);
  const months = figures(ordered, (row) => `${row.month} ${row.company_code}`).map(({ first, ...cell }) => ({
    month: first.month!, ...monthDays(first.month!), company_code: first.company_code, ...EUR_ROW, ...cell,
  }));
  const each = figures(ordered, (row) => row.month!).map(({ first, ...cell }) => ({ month: first.month!, ...cell }));
  return {
    months, month_totals: each.map(({ month, total, lines }) => ({ month, ...EUR_ROW, total, lines })),
    eur: { ...eur, months: each },
  };
}
