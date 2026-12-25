// Group currency EUR for Received (decisions 37 and 38): each goods receipt at its posting date.
import cds from '@sap/cds';
import { eurCell, eurFigures, eurGroups, type EurRow } from './eur-figures.ts';
import { checkRateType, eurState, rateType } from './eur-read.ts';
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates, type LineAmounts } from './eur.ts';
import { checkDates, checkVersion, liveVersion } from './summary.ts';

const MEASURE = 'received';

type Receipt = Omit<LineAmounts, 'local' | 'document'> & { company_code: string; posting_date: string };

/** The further columns of each receipt row of a load; none when the load holds no rates. */
export async function receivedEur(db: any, load_id: string) {
  const rates = await loadRates(db, load_id);
  const eur = rates ? eurBuild(rates, load_id, MEASURE) : null;
  return {
    columns: (row: Record<string, unknown>): object => {
      if (!eur) return {};
      const line = row as unknown as Receipt & { amount_local: string; amount_document: string };
      return eurLine(eur, line.company_code, {
        local: line.amount_local, currency_local: line.currency_local,
        document: line.amount_document, currency_document: line.currency_document,
      }, { date: line.posting_date, source: 'receipt' });
    },
    used: () => eur?.ratesUsed() ?? [],
    gaps: () => eur?.gaps() ?? [],
  };
}

export const stageReceivedEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.ReceivedEvents', local: 'amount_local',
    document: 'amount_document' });

// ----- Figures -----

const NOTHING_SAID = { used_types: [], from_eur: [], oldest_rate: null, posting_date_lines: 0, not_converted: [] };

/** The receipts in EUR by company and over the chosen companies (company_code ''). The browser never adds amounts. */
export async function receivedEurTotals(db: any, companies: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  checkDates(data.date_from, data.date_to);
  const live = await liveVersion(db, companies, MEASURE);
  checkVersion(live, data.expected_version);
  const rate_type = await rateType(db);
  checkRateType(data.expected_rate_type, rate_type);
  await eurState(db, MEASURE, live.version, rate_type);
  const scope = { version: live.version, company_code: { in: live.published } };
  const [covered] = await db.run(SELECT.from('jod.mart.ReceivedEvents')
    .columns('min(posting_date) as first', 'max(posting_date) as last').where(scope));
  const { date_from: from, date_to: to } = data;
  const outside = Boolean(from && to && (to < covered.first || from > covered.last));
  const partial = Boolean(from && to && (from < covered.first || to > covered.last));
  const { rows, note } = outside ? { rows: [] as EurRow[], note: { rate_type, ...NOTHING_SAID } }
    : await eurFigures(db, { view: 'jod.mart.ReceivedEventsEur', measure: MEASURE, load_id: live.load_id, rate_type,
      where: { ...scope, ...(from ? { posting_date: { between: from, and: to } } : {}) } });
  // A published company with no receipt in the chosen dates received nothing: 0.00, not a missing company.
  const cellOf = (chosen: EurRow[]) => {
    const cell = eurCell(chosen);
    return { ...cell, total: cell.lines ? cell.total : '0.00' };
  };
  const byCompany = eurGroups(rows, (row) => row.company_code);
  const held = outside ? [] : [...live.published].sort()
    .map((company_code) => ({ company_code, ...cellOf(byCompany.get(company_code) ?? []) }));
  const whole = outside ? eurCell([]) : cellOf(rows);
  return {
    version: live.version, readiness: outside ? 'wrong-period' : partial ? 'partial' : 'ready',
    covered_from: covered.first, covered_to: covered.last, not_published: live.missing,
    totals: outside ? [] : [...held, { company_code: '', ...whole }],
    eur: { ...note, date_rule: 'posting date', ...whole, companies: held },
  };
}
