// Group currency EUR for Open Commitment (decisions 37 and 38): what each line of the report still has open, at the rate
// of the key date, 31 December of the load year. The lines are those of the report's own groups, also the ones with
// nothing left open, so a company that has finished shows zero. An open line has the same value as in Commitment Ageing
// (check E6), which leaves out the lines older than its look-back window.
import cds from '@sap/cds';
import { eurGroupFailures, eurLineGroups } from './eur-groups.ts';
import { stageEurLines } from './eur-stage.ts';
import { eurBuild, eurLine, loadRates, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { sameAmount } from './invoiced.ts';
import { openOfLine } from './measures/commitmentAgeing.ts';
import { parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { OpenCommitmentGroup, OpenCommitmentRow, OpenCommitmentSettings } from './measures/openCommitment.ts';
import { money } from './summary.ts';

const MEASURE = 'open-commitment';
const KEYS = ['company_code', 'category'];

export const keyDateOf = (year: string | null): string | null => (year ? `${year}-12-31` : null);

const identity = (company_code: string, document_key: string, line_key: string) =>
  JSON.stringify([company_code, document_key, line_key]);

export async function openCommitmentEur(db: any, load_id: string, key_date: string | null, rows: OpenCommitmentRow[],
  groups: OpenCommitmentGroup[], settings: OpenCommitmentSettings, decimals: Record<string, number>) {
  const rates = key_date ? await loadRates(db, load_id) : null;
  if (!rates) return { lines: [], groups: [], used: [], gaps: [] };
  const eur = eurBuild(rates, load_id, MEASURE);
  // Every line of the report is in one company currency group.
  const counted = new Set(groups.filter((group) => group.basis === 'LOCAL').flatMap((group) =>
    group.row_keys.map(([document_key, line_key]) => identity(group.company_code, document_key, line_key))));
  const open = rows.filter((row) => counted.has(identity(row.company_code, row.document_key, row.line_key))).map((row) => {
    const value = openOfLine(row, settings);
    return { load_id, company_code: row.company_code, document_key: row.document_key, line_key: row.line_key,
      category: row.document_category, currency_document: row.currency_document, currency_local: row.currency_local,
      open_document: toFixedDecimal(value?.document ?? parseDecimal('0'), decimals[row.currency_document]),
      open_local: toFixedDecimal(value?.local ?? parseDecimal('0'), decimals[row.currency_local]) };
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

// The lines the EUR figures are made from against the report's own groups, on both bases: the same lines and the same
// amounts. A line lost before the EUR groups would otherwise be seen by no check, so it holds back every rate type.
async function reportFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const report = await db.run(SELECT.from('jod.core.OpenCommitmentGroups').where({ load_id }));
  const text = (value: unknown) => (typeof value === 'number' ? value.toFixed(6) : String(value));
  const wrong = new Set<string>();
  for (const [basis, currency, amount] of [
    ['DOCUMENT', 'currency_document', 'open_document'], ['LOCAL', 'currency_local', 'open_local'],
  ]) {
    const sums = await db.run(SELECT.from('jod.core.OpenCommitmentEurLines').where({ load_id })
      .columns('company_code', { ref: [currency], as: 'currency' }, 'category',
        { func: 'count', args: [{ val: 1 }], as: 'lines' }, { func: 'sum', args: [{ ref: [amount] }], as: 'total', cast: money })
      .groupBy('company_code', currency, 'category'));
    const keyOf = (row: any) => JSON.stringify([row.company_code, row.currency, row.category]);
    const lines = new Map<string, any>(sums.map((row: any) => [keyOf(row), row]));
    for (const group of report.filter((row: any) => row.basis === basis)) {
      const sum = lines.get(keyOf(group));
      lines.delete(keyOf(group));
      if (Number(sum?.lines ?? 0) !== Number(group.line_count) ||
        !sameAmount(text(sum?.total ?? '0'), text(group.open_commitment))) wrong.add(group.company_code);
    }
    for (const sum of lines.values()) wrong.add(sum.company_code);
  }
  return RATE_TYPES.flatMap((rate_type) => [...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
}

export const stageOpenCommitmentEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.OpenCommitmentEurLines', local: 'open_local',
    document: 'open_document', also: async () => [
      ...await eurGroupFailures(db, { load_id, lines: 'jod.core.OpenCommitmentEurLines',
        groups: 'jod.core.OpenCommitmentGroupsEur', keys: KEYS, total: 'open_commitment' }),
      ...await reportFailures(db, load_id),
    ] });
