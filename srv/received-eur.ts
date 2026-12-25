// Group currency EUR for Received (decisions 37 and 38): each goods receipt at its posting date.
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates, type LineAmounts } from './eur.ts';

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
