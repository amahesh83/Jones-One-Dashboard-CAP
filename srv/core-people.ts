import cds from '@sap/cds';
import {
  creatorSplit, type CreatorGroup, type CreatorRow, type CreatorList, type IdentityMap,
} from './measures/people.ts';

export const MAX_PEOPLE_ROWS = 100_000;

export type PeopleInput = {
  rows: readonly CreatorRow[];
  identities: IdentityMap;
  creatorList: CreatorList;
  companies: ReadonlySet<string>;
  start: string;
  end: string;
};
export type PeopleGroup = Omit<CreatorGroup, 'company' | 'kind' | 'currency' | 'amount'> & {
  company_code: string; document_kind: string; currency_code: string; amount_text: string;
};
export type PeopleCoverage = {
  company_code: string; date_from: string; date_to: string; state: 'available' | 'not_available';
  documents: number; unclassified_documents: number | null; reason: string; ruleset: string;
};
export type PeoplePublication = { groups: PeopleGroup[]; coverage: PeopleCoverage[] };

const within = (row: CreatorRow, input: PeopleInput) => input.companies.has(row.company_code) &&
  row.created_on >= input.start && row.created_on <= input.end;
const identityKeys = (input: PeopleInput) => [
  ...input.identities.technicalUsers,
  ...input.identities.requesterAliases.keys(), ...input.identities.requesterAliases.values(),
  ...input.creatorList.technical, ...input.creatorList.business,
];

function assertNoDimensionCollisions(output: PeoplePublication, input: PeopleInput, inScope: CreatorRow[]): void {
  const dimensions = new Set([
    ...output.groups.flatMap((row) => [row.company_code, row.document_kind, row.currency_code, row.classification, row.basis]),
    ...output.coverage.flatMap((row) => [row.company_code, row.state, row.ruleset]),
  ]);
  const identifiers = new Set([...inScope.map((row) => row.creator_id), ...identityKeys(input)]);
  if ([...identifiers].some((id) => dimensions.has(id))) {
    throw new Error('People aggregates cannot expose a creator identifier as a dimension');
  }
}

/** Synthetic only: creator IDs are inputs to the in-memory split and never CORE columns. */
export async function buildPeople(db: any, load_id: string, input: PeopleInput): Promise<PeoplePublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
  if (!Array.isArray(input?.rows) || input.rows.length > MAX_PEOPLE_ROWS) {
    throw new Error('People source is required and bounded');
  }

  // Call once for the entire scope: exact Decimal output precision depends on all in-scope rows.
  const split = creatorSplit(input.rows, {
    identities: input.identities, creatorList: input.creatorList,
    companies: input.companies, start: input.start, end: input.end,
  });
  const groups: PeopleGroup[] = split.state === 'available' ? split.groups.map((group) => ({
    company_code: group.company, document_kind: group.kind, currency_code: group.currency,
    classification: group.classification, amount_text: group.amount, documents: group.documents,
    basis: group.basis, label: group.label, ruleset: group.ruleset,
  })) : [];
  const inScope = input.rows.filter((row) => within(row, input));
  const coverage: PeopleCoverage[] = [...input.companies].sort().map((company_code) => {
    const companyRows = inScope.filter((row) => row.company_code === company_code);
    const companyGroups = groups.filter((group) => group.company_code === company_code);
    const documents = split.state === 'available'
      ? companyGroups.reduce((sum, group) => sum + group.documents, 0) : companyRows.length;
    if (documents !== companyRows.length) throw new Error('People aggregate counts do not reconcile');
    return {
      company_code, date_from: input.start, date_to: input.end, state: split.state,
      documents, unclassified_documents: split.state === 'available' ? companyGroups
        .filter((group) => group.classification === 'UNCLASSIFIED')
        .reduce((sum, group) => sum + group.documents, 0) : null,
      reason: split.state === 'not_available' ? split.reason : '', ruleset: split.ruleset,
    };
  });
  const publication = { groups, coverage };
  assertNoDimensionCollisions(publication, input, inScope);

  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [existing] = await tx.run(SELECT.from('jod.core.PeopleCoverage').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('People publication requires a synthetic load');
    if (existing) throw new Error('People load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.PeopleGroups').entries(groups.map((row) => ({ load_id, ...row }))));
    await tx.run(INSERT.into('jod.core.PeopleCoverage').entries(coverage.map((row) => ({ load_id, ...row }))));
  });
  return publication;
}
