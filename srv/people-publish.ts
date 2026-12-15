import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, type Staged } from './publish.ts';
import type { PeopleGroup, PeoplePublication } from './core-people.ts';

const MEASURE = 'people';
const GROUP_FIELDS = ['company_code', 'document_kind', 'currency_code', 'classification', 'amount_text',
  'documents', 'basis', 'label', 'ruleset'] as const;
const COVERAGE_FIELDS = ['company_code', 'date_from', 'date_to', 'state', 'documents',
  'unclassified_documents', 'reason', 'ruleset'] as const;

function canonical(rows: any[], fields: readonly string[]): string[] {
  return rows.map((row) => JSON.stringify(fields.map((field) => row[field]))).sort();
}

function coherent(publication: PeoplePublication): boolean {
  if (!Array.isArray(publication?.groups) || !Array.isArray(publication?.coverage) || !publication.coverage.length) return false;
  if (publication.groups.some((row) => !row || typeof row !== 'object') ||
    publication.coverage.some((row) => !row || typeof row !== 'object' || typeof row.company_code !== 'string' || !row.company_code)) return false;
  const coverage = new Map(publication.coverage.map((row) => [row.company_code, row]));
  if (coverage.size !== publication.coverage.length) return false;
  const groupKeys = new Set<string>();
  const totals = new Map<string, { documents: number; unclassified: number }>();
  for (const group of publication.groups) {
    const key = JSON.stringify([group.company_code, group.document_kind, group.currency_code, group.classification]);
    if (!coverage.has(group.company_code) || groupKeys.has(key) || !Number.isInteger(group.documents) || group.documents < 1 ||
      typeof group.amount_text !== 'string') return false;
    groupKeys.add(key);
    const total = totals.get(group.company_code) ?? { documents: 0, unclassified: 0 };
    total.documents += group.documents;
    if (group.classification === 'UNCLASSIFIED') total.unclassified += group.documents;
    totals.set(group.company_code, total);
  }
  return publication.coverage.every((row) => {
    if (!Number.isInteger(row.documents) || row.documents < 0) return false;
    const total = totals.get(row.company_code) ?? { documents: 0, unclassified: 0 };
    if (row.state === 'not_available') {
      return total.documents === 0 && row.unclassified_documents === null;
    }
    return row.state === 'available' && Number.isInteger(row.unclassified_documents) && row.unclassified_documents! >= 0 &&
      row.unclassified_documents! <= row.documents && total.documents === row.documents &&
      total.unclassified === row.unclassified_documents;
  });
}

function matches(actual: PeoplePublication, expected: PeoplePublication): boolean {
  return coherent(actual) && coherent(expected) &&
    canonical(actual.groups, GROUP_FIELDS).join('\n') === canonical(expected.groups, GROUP_FIELDS).join('\n') &&
    canonical(actual.coverage, COVERAGE_FIELDS).join('\n') === canonical(expected.coverage, COVERAGE_FIELDS).join('\n');
}

/** Stage only exact aggregate and coverage controls; generic money totals cannot represent People amounts. */
export async function stagePeople(db: any, load_id: string, expected: PeoplePublication): Promise<Staged> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
  const [alreadyStaged] = await db.run(SELECT.from('jod.mart.Versions').where({ measure: MEASURE, load_id }));
  if (alreadyStaged) throw new Error('People load has already been staged');
  const [groups, coverage] = await Promise.all([
    db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id })),
    db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id })),
  ]);
  const actual: PeoplePublication = {
    groups: groups.map((row: Record<string, unknown>) => Object.fromEntries(GROUP_FIELDS.map((key) => [key, row[key]]))) as PeopleGroup[],
    coverage: coverage.map((row: any) => Object.fromEntries(COVERAGE_FIELDS.map((key) => [key, row[key]]))),
  };
  const problem = matches(actual, expected) ? '' : 'People groups or coverage differ from synthetic controls';
  const status = problem ? 'failed' : 'checked';
  return db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [duplicate] = await tx.run(SELECT.from('jod.mart.Versions').where({ measure: MEASURE, load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
    if (duplicate) throw new Error('People load has already been staged');
    const prior = await tx.run(SELECT.from('jod.mart.Versions').columns('version').where({ measure: MEASURE }));
    const version = Math.max(0, ...prior.map((row: any) => row.version)) + 1;
    await tx.run(INSERT.into('jod.mart.Versions').entries({
      measure: MEASURE, version, load_id, status, problem, staged_at: new Date().toISOString(),
    }));
    await tx.run(INSERT.into('jod.mart.ControlTotals').entries(actual.coverage.map((row) => ({
      measure: MEASURE, version, company_code: row.company_code, period: 'ALL', basis: 'COUNT', currency: 'XXX',
      lines: row.documents, total: '0',
    }))));
    return { version, status, problem };
  });
}

export const publishPeople = (db: any, version: number): Promise<void> => publishMeasure(db, 'people', version);
export const rollbackPeople = (db: any): Promise<number> => rollbackMeasure(db, MEASURE);
