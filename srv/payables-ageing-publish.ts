import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PayablesAgePublication } from './core-payables-ageing.ts';

const MEASURE = 'payables-ageing';
const GROUP_FIELDS = ['company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'] as const;
const COVERAGE_FIELDS = ['company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows',
  'cleared_rows', 'eligible_rows', 'zero_open_rows'] as const;
const markers = (coverage: PayablesAgePublication['coverage']): ControlTotal[] => coverage.map((row) => ({
  company_code: row.company_code, period: 'ALL', basis: row.basis, currency: row.currency,
  lines: row.source_rows, total: '0',
}));
const canonical = (rows: any[], fields: readonly string[]) => rows
  .map((row) => JSON.stringify(fields.map((field) => row[field]))).sort();
const sameRows = (left: any[], right: any[], fields: readonly string[]) => left.length === right.length &&
  canonical(left, fields).join('\n') === canonical(right, fields).join('\n');

export function stagePayablesAgeing(db: any, load_id: string, expected: PayablesAgePublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  return stageMeasure(db, MEASURE, load_id, markers(expected.coverage), async (load) => {
    if (load.source !== 'synthetic') throw new Error('Payables ageing accepts synthetic loads only');
    const [groups, coverage] = await Promise.all([
      db.run(SELECT.from('jod.core.PayablesAgeGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.PayablesAgeCoverage').where({ load_id })),
    ]);
    const storedGroups = groups.map((row: Record<string, unknown>) => Object.fromEntries(GROUP_FIELDS.map((field) => [field, row[field]])));
    const storedCoverage = coverage.map((row: Record<string, unknown>) => Object.fromEntries(COVERAGE_FIELDS.map((field) => [field, row[field]])));
    if (!sameRows(storedGroups, expected.groups, GROUP_FIELDS) || !sameRows(storedCoverage, expected.coverage, COVERAGE_FIELDS)) {
      throw new Error('Payables ageing CORE differs from synthetic fixture controls');
    }
    return markers(storedCoverage as PayablesAgePublication['coverage']);
  });
}

export const publishPayablesAgeing = (db: any, version: number): Promise<void> => publishMeasure(db, 'payables-ageing', version);
export const rollbackPayablesAgeing = (db: any): Promise<number> => rollbackMeasure(db, MEASURE);
