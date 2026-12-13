import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { CommitmentAgeingPublication } from './core-commitment-ageing.ts';

type CoverageControl = Omit<ControlTotal, 'basis'> & { basis: string };

function matches(actual: any[], expected: any[]): boolean {
  const canonical = (row: any) => {
    const { load_id: _load, ...fields } = row;
    const decimals = ['open_commitment', 'open_document', 'open_local'];
    const numbers = ['age_days', 'included_lines', 'lines_outside_window', 'max_lookback_days', 'lines'];
    const result = { ...fields };
    if (result.document_date !== undefined) result.document_date = String(result.document_date).slice(0, 10);
    for (const name of decimals) if (result[name] !== undefined) result[name] = toFixedDecimal(parseDecimal(String(result[name])), 6);
    for (const name of numbers) if (result[name] !== undefined) {
      result[name] = Number(result[name]);
    }
    return result;
  };
  const sort = (a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  return JSON.stringify(actual.map(canonical).sort(sort)) === JSON.stringify(expected.map(canonical).sort(sort));
}

function totals(groups: CommitmentAgeingPublication['groups'], coverage: CommitmentAgeingPublication['coverage']): CoverageControl[] {
  const grouped = new Map<string, any>();
  for (const row of groups) {
    const key = [row.company_code, row.basis, row.currency].join('\0');
    const total = grouped.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, total: '0' };
    total.lines += row.lines;
    total.total = toFixedDecimal(addDecimal(parseDecimal(total.total), parseDecimal(row.open_commitment)), 6);
    grouped.set(key, total);
  }
  const markers = coverage.map(({ company_code, included_lines, lines_outside_window }) => ({
    company_code, period: 'ALL', basis: 'AGEING', currency: 'XXX', lines: included_lines + lines_outside_window, total: '0',
  }));
  return [...grouped.values(), ...markers];
}

export function stageCommitmentAgeing(db: any, load_id: string, expected: CommitmentAgeingPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, 'commitment-ageing', load_id, totals(expected.groups, expected.coverage) as unknown as ControlTotal[], async () => {
    const [coverage, groups, lines] = await Promise.all([
      db.run(SELECT.from('jod.core.CommitmentAgeingCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.CommitmentAgeingLines').where({ load_id })),
    ]);
    if (!matches(coverage, expected.coverage)) throw new Error('Commitment ageing CORE coverage differs from the calculated results');
    if (!matches(groups, expected.groups)) throw new Error('Commitment ageing CORE groups differ from the calculated results');
    if (!matches(lines, expected.lines)) throw new Error('Commitment ageing CORE lines differ from the calculated results');
    return totals(groups.map(({ load_id: _load, ...row }: any) => row),
      coverage.map(({ load_id: _load, ...row }: any) => row)) as unknown as ControlTotal[];
  });
}

export const publishCommitmentAgeing = (db: any, version: number): Promise<void> =>
  publishMeasure(db, 'commitment-ageing', version);
export const rollbackCommitmentAgeing = (db: any): Promise<number> => rollbackMeasure(db, 'commitment-ageing');
