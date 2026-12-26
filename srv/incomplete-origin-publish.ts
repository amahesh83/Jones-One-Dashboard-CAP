import cds from '@sap/cds';
import { stageEurLines } from './eur-stage.ts';
import { incompleteOriginEurFailures } from './incomplete-origin-eur.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import type { ControlTotal } from './invoiced.ts';
import {
  checkedInvoiced, coverageControls, incompleteOriginFromLines, type IncompleteOriginPublication,
} from './core-incomplete-origin.ts';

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

export const stageIncompleteOriginEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: MEASURE, version, load_id, table: 'jod.core.InvoiceLines',
    local: 'net_local', document: 'net_document', gapsOf: 'invoiced', also: () => incompleteOriginEurFailures(db, load_id) });

/**
 * Stages a build of a load (buildIncompleteOriginFromLoad). The outside check is the checked Invoiced figure of the same
 * load, which was matched to the source's own totals: the coverage holds its line count and total for every company,
 * basis and currency, and what is stored is what its lines give.
 */
export async function stageIncompleteOriginFromLoad(db: any, load_id: string): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const invoiced = await checkedInvoiced(db, load_id);
  const totals: ControlTotal[] = (await db.run(SELECT.from('jod.mart.ControlTotals')
    .columns('company_code', 'period', 'basis', 'currency', 'lines', 'total').where({ measure: 'invoiced', version: invoiced })))
    // A count of listed rows without a value is not a group of lines.
    .filter((row: any) => row.basis !== 'UNVALUED');
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
  const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  const controls = coverageControls(totals, decimals);
  const expected: ControlTotal[] = controls.map(([basis, company_code, currency, lines, total]) =>
    ({ company_code, period: 'ALL', basis, currency, lines, total }));
  const staged = await stageMeasure(db, MEASURE, load_id, expected, async () => {
    const { publication } = await incompleteOriginFromLines(db, load_id);
    const [groups, details, coverage, scope] = await Promise.all(['Groups', 'Details', 'Coverage', 'Scope']
      .map((name) => db.run(SELECT.from(`jod.core.IncompleteOrigin${name}`).where({ load_id }))));
    if (!sameRows(groups, publication.groups, GROUP_FIELDS) || !sameRows(details, publication.details, DETAIL_FIELDS) ||
      !sameRows(coverage, publication.coverage, COVERAGE_FIELDS) ||
      !sameCompanies(scope.map((row: any) => row.company_code), publication.companies)) {
      throw new Error('Incomplete origin CORE differs from the Invoiced lines of the load');
    }
    return coverage.map((row: any) => ({ company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: Number(row.source_rows), total: String(row.source_total_text) }));
  });
  await stageIncompleteOriginEur(db, staged.version, load_id);
  return staged;
}

export const publishIncompleteOrigin = (db: any, version: number): Promise<void> => publishMeasure(db, 'incomplete-origin', version, async (tx, batch, active) => {
  if (!active) return;
  const { SELECT } = (cds as any).ql;
  const [current] = await tx.run(SELECT.from('jod.mart.Versions').where({ measure: MEASURE, version: active.version }));
  const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: current.load_id }));
  const [candidateLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id: batch.load_id }));
  // A real load is held to the rule of every measure (publishMeasure): no published company is dropped. A synthetic
  // publication keeps exactly its declared companies, and never takes the place of a real one.
  if (candidateLoad?.source !== 'synthetic') return;
  if (currentLoad?.source !== 'synthetic') throw new Error('A synthetic version cannot replace a real one');
  const [currentScope, candidateScope] = await Promise.all([
    tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: current.load_id })),
    tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id: batch.load_id })),
  ]);
  if (!sameCompanies(currentScope.map((row: any) => row.company_code), candidateScope.map((row: any) => row.company_code))) {
    throw new Error('Incomplete origin replacement must cover the same explicit company scope');
  }
});
export const rollbackIncompleteOrigin = (db: any): Promise<number> => rollbackMeasure(db, MEASURE);
