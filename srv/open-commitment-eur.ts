// Group currency EUR for Open Commitment (decisions 37 and 38): what each line of the year still has open, at the rate of
// the key date, 31 December of the load year. It is the same line value as in Commitment Ageing (check E6), which leaves
// out the lines older than its look-back window.
import { eurGroupFailures, eurLineGroups } from './eur-groups.ts';
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates } from './eur.ts';
import { openOfLine } from './measures/commitmentAgeing.ts';
import { toFixedDecimal } from './measures/decimal.ts';
import type { OpenCommitmentRow, OpenCommitmentSettings } from './measures/openCommitment.ts';

const MEASURE = 'open-commitment';
const KEYS = ['company_code', 'category'];

export const keyDateOf = (year: string | null): string | null => (year ? `${year}-12-31` : null);

export async function openCommitmentEur(db: any, load_id: string, key_date: string | null, rows: OpenCommitmentRow[],
  settings: OpenCommitmentSettings, decimals: Record<string, number>) {
  const rates = key_date ? await loadRates(db, load_id) : null;
  if (!rates) return { lines: [], groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  const open = rows.flatMap((row) => {
    const value = openOfLine(row, settings);
    if (!value || (value.document.coefficient === 0n && value.local.coefficient === 0n)) return [];
    return [{ load_id, company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
      category: row.document_category, currency_document: row.currency_document, currency_local: row.currency_local,
      open_document: toFixedDecimal(value.document, decimals[row.currency_document]),
      open_local: toFixedDecimal(value.local, decimals[row.currency_local]) }];
  });
  const columns = open.map((line) => eurLine(eur, line.company_code, {
    local: line.open_local, currency_local: line.currency_local,
    document: line.open_document, currency_document: line.currency_document,
  }, { date: key_date!, source: 'key' }));
  return {
    lines: open.map((line, at) => ({ ...line, ...columns[at] })),
    groups: eurLineGroups(open, columns, KEYS, load_id, 'open_commitment'),
    used: eur.ratesUsed(), gaps: eur.gaps(),
  };
}

export const stageOpenCommitmentEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.OpenCommitmentEurLines', local: 'open_local',
    document: 'open_document', also: () => eurGroupFailures(db, { load_id, lines: 'jod.core.OpenCommitmentEurLines',
      groups: 'jod.core.OpenCommitmentGroupsEur', keys: KEYS, total: 'open_commitment' }) });
