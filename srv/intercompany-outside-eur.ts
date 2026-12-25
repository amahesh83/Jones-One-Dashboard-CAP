// The EUR checks of the amounts the group partner list takes out (checks E1 and E4 of srv/eur.ts). They are beside the
// report's figures, not in them, so they are not stored lines of the measure; a failure holds EUR back all the same.
import cds from '@sap/cds';
import { checkEuroLines, checkRecalculation, loadRates, needsNoRate, NO_RATE_NEEDED, COLUMN, type EurFailure, type SourceSum } from './eur.ts';
import { asText } from './eur-figures.ts';
import { RATE_TYPES } from './group-currency.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';

const add = (total: string, value: unknown): string => {
  const sum = addDecimal(parseDecimal(total), parseDecimal(value === null || value === undefined ? '0' : asText(value)));
  return toFixedDecimal(sum, sum.scale);
};
const stored = (value: unknown): string | null => (value === null || value === undefined ? null : asText(value));

export async function outsideEurFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const rows: any[] = await db.run((cds as any).ql.SELECT.from('jod.core.IntercompanyExcluded')
    .where({ load_id, reason: 'OUTSIDE_BY_LIST' }));
  const rates = rows.length ? await loadRates(db, load_id) : null;
  if (!rates) return [];
  const own = (row: any) => ({ amount: asText(row.document_amount), currency: row.document_currency });
  const lines = rows.map((row) => ({
    company_code: row.company_code, own: own(row), eur_eurx: stored(row.eur_eurx), eur_m: stored(row.eur_m), eur_p: stored(row.eur_p),
  }));

  // The document amounts of each company, currency and date, beside what was stored for them.
  const sums = new Map<string, SourceSum>();
  for (const row of rows) {
    const rateDate = String(row.eur_date ?? '').slice(0, 10);
    const key = `${row.company_code}|${row.document_currency}|${rateDate}`;
    const sum = sums.get(key) ?? {
      company_code: row.company_code, currency: row.document_currency, rateDate, source: '0', lines: 0, zeros: 0,
      eur: Object.fromEntries(RATE_TYPES.map((type) => [type, { amount: '0', lines: 0, zeros: 0 }])) as SourceSum['eur'],
    };
    sum.source = add(sum.source, row.document_amount);
    sum.lines += 1;
    if (needsNoRate(own(row), asText(row.amount))) sum.zeros! += 1;
    for (const type of RATE_TYPES) {
      const held = sum.eur[type];
      held.amount = add(held.amount, row[COLUMN[type]]);
      if (stored(row[COLUMN[type]]) !== null) held.lines += 1;
      if (row[`${COLUMN[type]}_reason`] === NO_RATE_NEEDED) held.zeros! += 1;
    }
    sums.set(key, sum);
  }
  return [...checkEuroLines(lines, (line) => line.own), ...checkRecalculation([...sums.values()], rates)];
}
