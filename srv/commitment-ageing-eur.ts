// Group currency EUR for Commitment Ageing (decisions 37 and 38): what each line still has open, at the rate of the
// business date of the report, added into the age bands. Open Commitment takes a line's EUR by the same rule.
import type { CommitmentAgeingLine } from './measures/commitmentAgeing.ts';
import { eurGroupFailures, eurLineGroups } from './eur-groups.ts';
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates } from './eur.ts';

const MEASURE = 'commitment-ageing';
const KEYS = ['company_code', 'category', 'bucket'];

export async function commitmentAgeingEur(db: any, load_id: string, business_date: string, lines: CommitmentAgeingLine[]) {
  const rates = await loadRates(db, load_id);
  if (!rates) return { lines: [], groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  const columns = lines.map((line) => eurLine(eur, line.company_code, {
    local: line.open_local, currency_local: line.currency_local,
    document: line.open_document, currency_document: line.currency_document,
  }, { date: business_date, source: 'key' }));
  return {
    lines: columns, groups: eurLineGroups(lines, columns, KEYS, load_id, 'open_commitment'),
    used: eur.ratesUsed(), gaps: eur.gaps(),
  };
}

export const stageCommitmentAgeingEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.CommitmentAgeingLines', local: 'open_local',
    document: 'open_document', also: () => eurGroupFailures(db, { load_id, lines: 'jod.core.CommitmentAgeingLines',
      groups: 'jod.core.CommitmentAgeingGroupsEur', keys: KEYS, total: 'open_commitment' }) });
