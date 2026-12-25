import cds from '@sap/cds';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { sumExactAmounts } from './measures/people.ts';
import type { ControlTotal } from './invoiced.ts';
import type { PeopleGroup, PeoplePublication } from './core-people.ts';
import { externalAmounts } from './core-people.ts';
import { stagePeopleEur } from './people-eur.ts';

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
      // Supported PO activity may be counted without creator classification (documents > 0),
      // but a not-available company may carry no groups and no unclassified count.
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

type CoverageRow = { company_code: string; state: string; documents: number | string; unvalued_documents?: number | string | null };
type GroupRow = { company_code: string; currency_code: string; documents: number | string; amount_text: string };

/** Exact DOCUMENT-basis controls for the allowed creator groups, grouped by company and currency. */
function valuedControls(groups: GroupRow[], availableCompanies: ReadonlySet<string>): ControlTotal[] {
  const totals = new Map<string, { company_code: string; currency: string; lines: number; amounts: string[] }>();
  for (const group of groups) {
    if (!availableCompanies.has(group.company_code)) continue;
    const key = `${group.company_code}\u0000${group.currency_code}`;
    const found = totals.get(key) ?? {
      company_code: group.company_code, currency: group.currency_code, lines: 0, amounts: [],
    };
    found.lines += Number(group.documents);
    found.amounts.push(String(group.amount_text));
    totals.set(key, found);
  }
  return [...totals.values()]
    .sort((left, right) => `${left.company_code}\u0000${left.currency}` < `${right.company_code}\u0000${right.currency}` ? -1 : 1)
    .map((row) => ({
      company_code: row.company_code, period: 'ALL', basis: 'DOCUMENT', currency: row.currency,
      lines: row.lines, total: sumExactAmounts(row.amounts),
    })) as unknown as ControlTotal[];
}

/** `currency` and `amount` come together: the source's stored line value of those orders, in that currency. */
export interface PeopleOrderCount { company_code: string; po_headers: number; currency?: string; amount?: string }

/**
 * Stage source-based People coverage against the source's own order headers per company.
 * Today's source has no creator fields, so each company's CORE coverage is `not_available`
 * and its supported count is the distinct PO headers on the document-date basis.
 * The control counts the same population (every order header of the year), not the orders with an eligible line that
 * PO counts shows; any difference is recorded as `failed`, never checked, and Active is preserved.
 */
export async function stagePeopleFromSource(
  db: any, load_id: string, expectedOrders: PeopleOrderCount[],
): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  if (!Array.isArray(expectedOrders) || expectedOrders.some((row) =>
    !row || typeof row.company_code !== 'string' || !row.company_code ||
    !Number.isSafeInteger(row.po_headers) || row.po_headers < 0)) {
    throw new Error('People source order counts are required');
  }
  const withAmounts = expectedOrders.some((row) => row.currency !== undefined || row.amount !== undefined);
  if (withAmounts && expectedOrders.some((row) => typeof row.currency !== 'string' || !row.amount)) {
    throw new Error('People source amounts need a currency and a total on every row');
  }
  // The control has a row per currency; coverage counts a company's orders in one. Its row with a blank currency is
  // the orders the build leaves out (D4): their number is compared too, and they have no amount.
  const blank = (row: PeopleOrderCount) => row.currency !== undefined && !row.currency.trim();
  const orders = new Map<string, number>();
  const unvalued = new Map<string, number>();
  for (const row of expectedOrders) {
    orders.set(row.company_code, (orders.get(row.company_code) ?? 0) + (blank(row) ? 0 : row.po_headers));
    if (blank(row)) unvalued.set(row.company_code, (unvalued.get(row.company_code) ?? 0) + row.po_headers);
  }
  const [coverage, groups] = await Promise.all([
    db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id })),
    db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id })),
  ]);
  const coverageByCompany = new Map<string, CoverageRow>(
    coverage.map((row: CoverageRow) => [row.company_code, row]),
  );
  for (const expected of expectedOrders) {
    if (!coverageByCompany.has(expected.company_code)) {
      throw new Error('People coverage is missing for a source order-count company');
    }
  }
  const available = new Set<string>(coverage.filter((row: CoverageRow) => row.state === 'available')
    .map((row: CoverageRow) => row.company_code));
  // A not_available count mismatch reaches the control comparison as a different COVERAGE
  // line count (expected po_headers vs actual CORE coverage.documents) and stages as failed.
  // With source amounts, the amounts built are compared with the source's, shifted by the currency places the same way.
  // Without them (no run takes this path: the control requires both) only the counts have an outside check.
  const valued = withAmounts
    ? (await externalAmounts(db, load_id, expectedOrders.filter((row) => !blank(row)).map((row) => ({
      company_code: row.company_code, currency_code: row.currency!, amount: row.amount!, documents: row.po_headers,
    })))).map(({ amount, ...row }) => ({ ...row, amount_text: amount }))
    : groups as GroupRow[];
  const expectedMarkers = [
    ...[...orders].map(([company_code, lines]) => ({
      company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX', lines, total: '0',
    })),
    ...[...unvalued].map(([company_code, lines]) => ({
      company_code, period: 'ALL', basis: 'UNVALUED', currency: 'XXX', lines, total: '0',
    })),
    ...valuedControls(valued, available),
  ] as unknown as ControlTotal[];

  const staged = await stageMeasure(db, MEASURE, load_id, expectedMarkers, async () => {
    const [actualCoverage, actualGroups] = await Promise.all([
      db.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id })),
      db.run(SELECT.from('jod.core.PeopleGroups').where({ load_id })),
    ]);
    const actualAvailable = new Set<string>(actualCoverage
      .filter((row: CoverageRow) => row.state === 'available')
      .map((row: CoverageRow) => row.company_code));
    return [
      ...actualCoverage.map((row: CoverageRow) => ({
        company_code: row.company_code, period: 'ALL', basis: 'COVERAGE', currency: 'XXX',
        lines: Number(row.documents), total: '0',
      })),
      ...actualCoverage.filter((row: CoverageRow) => Number(row.unvalued_documents ?? 0) > 0).map((row: CoverageRow) => ({
        company_code: row.company_code, period: 'ALL', basis: 'UNVALUED', currency: 'XXX',
        lines: Number(row.unvalued_documents), total: '0',
      })),
      ...valuedControls(actualGroups as GroupRow[], actualAvailable),
    ] as unknown as ControlTotal[];
  }, { mode: 'all' });
  await stagePeopleEur(db, staged.version, load_id);
  return staged;
}
