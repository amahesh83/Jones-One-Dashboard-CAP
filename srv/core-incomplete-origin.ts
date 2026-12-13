import cds from '@sap/cds';
import { calculateIncompleteOrigin, type IncompleteOriginOptions } from './measures/incomplete-origin.ts';
import type { InvoiceRow } from './invoiced.ts';

export const MAX_INCOMPLETE_ORIGIN_ROWS = 100_000;
export const MAX_INCOMPLETE_ORIGIN_CONTROLS = 5_000;
export const MAX_INCOMPLETE_ORIGIN_DETAILS = 200_000;

export type IncompleteOriginGroup = {
  company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string;
  metric_revision: string; expected_origins: string; po_total: string | null; non_po_total: string | null;
  total_text: string | null; missing_origins: string;
};
export type IncompleteOriginDetail = {
  company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; origin: 'PO' | 'NON_PO'; row_key: string;
};
export type IncompleteOriginCoverage = {
  company_code: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string;
  metric_revision: string; expected_origins: string; source_rows: number; source_total_text: string;
};
export type IncompleteOriginPublication = {
  companies: string[]; groups: IncompleteOriginGroup[]; details: IncompleteOriginDetail[]; coverage: IncompleteOriginCoverage[];
};

const controlKey = (basis: string, company: string, currency: string) => JSON.stringify([basis, company, currency]);

/** Build from canonical synthetic invoice rows. Source controls and Finance settings are explicit. */
export async function buildIncompleteOrigin(
  db: any, load_id: string, rows: InvoiceRow[], options: IncompleteOriginOptions,
): Promise<IncompleteOriginPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('Incomplete origin accepts synthetic loads only');
  if (options.date_from !== undefined || options.date_to !== undefined) {
    throw new Error('Incomplete origin publication requires a full snapshot without date bounds');
  }
  if (!Array.isArray(rows) || rows.length > MAX_INCOMPLETE_ORIGIN_ROWS || !Array.isArray(options?.companies) ||
    !options.companies.length || options.companies.length > 5_000 || options.companies.some((company) => !/^[A-Z0-9]{1,4}$/.test(company)) ||
    !Array.isArray(options?.controls) || !options.controls.length || options.controls.length > MAX_INCOMPLETE_ORIGIN_CONTROLS) {
    throw new Error('Incomplete origin requires bounded rows, company scope and source controls');
  }
  if (!options.settings || options.settings.metric_revision !== 'incomplete-origin-v1' ||
    !Array.isArray(options.settings.expected_origins) || options.settings.expected_origins.length === 0) {
    throw new Error('Incomplete origin requires explicit Finance expected_origins');
  }
  const controlledRows = new Map<string, number>([['DOCUMENT', 0], ['LOCAL', 0]]);
  const controlKeys = new Set<string>();
  for (const control of options.controls) {
    if (!Array.isArray(control) || control.length !== 5 || !['DOCUMENT', 'LOCAL'].includes(control[0]) ||
      !/^[A-Z0-9]{1,4}$/.test(control[1]) || !/^[A-Z]{3}$/.test(control[2]) ||
      !Number.isSafeInteger(control[3]) || control[3] < 1 || typeof control[4] !== 'string') {
      throw new Error('Incomplete origin source controls are invalid');
    }
    const key = controlKey(control[0], control[1], control[2]);
    if (controlKeys.has(key) || !options.companies.includes(control[1])) throw new Error('Incomplete origin source controls do not match scope');
    controlKeys.add(key);
    controlledRows.set(control[0], controlledRows.get(control[0])! + control[3]);
  }
  const controlledCompanies = new Set(options.controls.map((control) => control[1]));
  if (options.companies.some((company) => !controlledCompanies.has(company))) {
    throw new Error('Incomplete origin source controls must cover every declared company');
  }
  if ([...controlledRows.values()].some((count) => count !== rows.length || count > MAX_INCOMPLETE_ORIGIN_ROWS)) {
    throw new Error('Incomplete origin source controls do not cover the bounded input');
  }

  let calculated: ReturnType<typeof calculateIncompleteOrigin>;
  try {
    calculated = calculateIncompleteOrigin(rows, options);
  } catch {
    throw new Error('Incomplete origin rejected the supplied synthetic invoice rows or controls');
  }
  const expected_origins = options.settings.expected_origins.join(',');
  const groups: IncompleteOriginGroup[] = calculated.map((group) => ({
    company_code: group.company_code, basis: group.basis, currency: group.currency,
    metric_revision: options.settings.metric_revision, expected_origins,
    po_total: group.po_total, non_po_total: group.non_po_total, total_text: group.total,
    missing_origins: group.missing_origins.join(','),
  }));
  const details: IncompleteOriginDetail[] = calculated.flatMap((group) => group.contributing_rows.flatMap((contribution) =>
    contribution.row_keys.map((row_key) => ({
      company_code: group.company_code, basis: group.basis, currency: group.currency,
      origin: contribution.origin, row_key,
    }))));
  if (details.length > MAX_INCOMPLETE_ORIGIN_DETAILS || details.some((row) => row.row_key.length > 128)) {
    throw new Error('Incomplete origin details exceed the row or key limit');
  }
  const coverage: IncompleteOriginCoverage[] = options.controls.map(([basis, company_code, currency, source_rows, source_total_text]) => ({
    company_code, basis, currency, metric_revision: options.settings.metric_revision,
    expected_origins, source_rows, source_total_text,
  }));
  const companies = [...options.companies].sort();
  const publication = { companies, groups, details, coverage };

  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    const [existing] = await tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('Incomplete origin accepts synthetic loads only');
    if (existing) throw new Error('Incomplete origin load has already been built');
    if (groups.length) await tx.run(INSERT.into('jod.core.IncompleteOriginGroups').entries(groups.map((row) => ({ ...row, load_id }))));
    if (details.length) await tx.run(INSERT.into('jod.core.IncompleteOriginDetails').entries(details.map((row) => ({ ...row, load_id }))));
    await tx.run(INSERT.into('jod.core.IncompleteOriginScope').entries(companies.map((company_code) => ({ load_id, company_code }))));
    await tx.run(INSERT.into('jod.core.IncompleteOriginCoverage').entries(coverage.map((row) => ({ ...row, load_id }))));
  });
  return publication;
}
