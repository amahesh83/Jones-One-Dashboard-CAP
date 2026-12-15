import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import type { IncompleteOriginPublication } from './core-incomplete-origin.ts';

const MEASURE = 'incomplete-origin';
const GROUP_FIELDS = ['company_code', 'basis', 'currency', 'metric_revision', 'expected_origins',
  'po_total', 'non_po_total', 'total_text', 'missing_origins'] as const;
const DETAIL_FIELDS = ['company_code', 'basis', 'currency', 'origin', 'row_key'] as const;
const COVERAGE_FIELDS = ['company_code', 'basis', 'currency', 'metric_revision', 'expected_origins',
  'source_rows', 'source_total_text'] as const;
const sameCompanies = (left: string[], right: string[]) => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
const markers = (coverage: IncompleteOriginPublication['coverage']): ControlTotal[] => coverage.map((row) => ({
  company_code: row.company_code, period: 'ALL', basis: row.basis, currency: row.currency,
  lines: row.source_rows, total: '0',
}));
const canonical = (rows: any[], fields: readonly string[]) => rows.map((row) => JSON.stringify(fields.map((field) => row[field]))).sort();
const sameRows = (left: any[], right: any[], fields: readonly string[]) => left.length === right.length &&
  canonical(left, fields).join('\n') === canonical(right, fields).join('\n');

export function stageIncompleteOrigin(db: any, load_id: string, expected: IncompleteOriginPublication): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const compareScope = async (): Promise<void> => {
    const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: MEASURE }));
    if (!active) return;
    const [current] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: MEASURE, version: active.version }));
    const priorScope = await db.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: current.load_id }));
    if (!sameCompanies(priorScope.map((row: any) => row.company_code), expected.companies)) {
      throw new Error('Incomplete origin replacement must cover the same explicit company scope');
    }
  };
  return stageMeasure(db, MEASURE, load_id, markers(expected.coverage), async (load) => {
    if (load.source !== 'synthetic') throw new Error('Incomplete origin accepts synthetic loads only');
    await compareScope();
    const [groups, details, coverage, scope] = await Promise.all([
      db.run(SELECT.from('jod.core.IncompleteOriginGroups').where({ load_id })),
      db.run(SELECT.from('jod.core.IncompleteOriginDetails').where({ load_id })),
      db.run(SELECT.from('jod.core.IncompleteOriginCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id })),
    ]);
    const project = (rows: any[], fields: readonly string[]) => rows.map((row) => Object.fromEntries(fields.map((field) => [field, row[field]])));
    const stored = { groups: project(groups, GROUP_FIELDS), details: project(details, DETAIL_FIELDS), coverage: project(coverage, COVERAGE_FIELDS) };
    if (!sameRows(stored.groups, expected.groups, GROUP_FIELDS) || !sameRows(stored.details, expected.details, DETAIL_FIELDS) ||
      !sameRows(stored.coverage, expected.coverage, COVERAGE_FIELDS) ||
      !sameCompanies(scope.map((row: any) => row.company_code), expected.companies)) {
      throw new Error('Incomplete origin CORE differs from synthetic fixture controls');
    }
    return markers(stored.coverage as IncompleteOriginPublication['coverage']);
  });
}

export const publishIncompleteOrigin = (db: any, version: number): Promise<void> => publishMeasure(db, 'incomplete-origin', version, async (tx, batch, active) => {
  if (!active) return;
  const { SELECT } = (cds as any).ql;
  const [current] = await tx.run(SELECT.from('jod.mart.Versions').where({ measure: MEASURE, version: active.version }));
  const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: current.load_id }));
  const [candidateLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: batch.load_id }));
  if (currentLoad?.source !== 'synthetic' || candidateLoad?.source !== 'synthetic') {
    throw new Error('Incomplete origin accepts synthetic loads only');
  }
  const [currentScope, candidateScope] = await Promise.all([
    tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: current.load_id })),
    tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: batch.load_id })),
  ]);
  if (!sameCompanies(currentScope.map((row: any) => row.company_code), candidateScope.map((row: any) => row.company_code))) {
    throw new Error('Incomplete origin replacement must cover the same explicit company scope');
  }
});
export const rollbackIncompleteOrigin = (db: any): Promise<number> => rollbackMeasure(db, MEASURE);
