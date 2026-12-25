import cds from '@sap/cds';
import { loadRates } from './eur.ts';
import { incompleteOriginEur } from './incomplete-origin-eur.ts';
import { controlTotals, formatAmount, type ControlTotal, type InvoiceRow } from './invoiced.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import {
  calculateIncompleteOrigin, WORKING_ORIGIN_RULE, type IncompleteOriginOptions, type IncompleteOriginSettings,
} from './measures/incomplete-origin.ts';
import { sapBlank, tcurxCompleteForLoad } from './source-values.ts';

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

function publicationOf(
  calculated: ReturnType<typeof calculateIncompleteOrigin>, settings: IncompleteOriginSettings,
  scope: string[], controls: NonNullable<IncompleteOriginOptions['controls']>,
): IncompleteOriginPublication {
  const expected_origins = settings.expected_origins.join(',');
  const groups: IncompleteOriginGroup[] = calculated.map((group) => ({
    company_code: group.company_code, basis: group.basis, currency: group.currency,
    metric_revision: settings.metric_revision, expected_origins,
    po_total: group.po_total, non_po_total: group.non_po_total, total_text: group.total,
    missing_origins: group.missing_origins.join(','),
  }));
  const details: IncompleteOriginDetail[] = calculated.flatMap((group) => group.contributing_rows.flatMap((contribution) =>
    contribution.row_keys.map((row_key) => ({
      company_code: group.company_code, basis: group.basis, currency: group.currency,
      origin: contribution.origin, row_key,
    }))));
  if (details.some((row) => row.row_key.length > 128)) {
    throw new Error('Incomplete origin details exceed the key limit');
  }
  const coverage: IncompleteOriginCoverage[] = controls.map(([basis, company_code, currency, source_rows, source_total_text]) => ({
    company_code, basis, currency, metric_revision: settings.metric_revision,
    expected_origins, source_rows, source_total_text,
  }));
  return { companies: [...scope].sort(), groups, details, coverage };
}

async function store(tx: any, load_id: string, { companies, groups, details, coverage }: IncompleteOriginPublication): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [existing] = await tx.run(SELECT.from('jod.core.IncompleteOriginScope').where({ load_id }));
  if (existing) throw new Error('Incomplete origin load has already been built');
  if (groups.length) await tx.run(INSERT.into('jod.core.IncompleteOriginGroups').entries(groups.map((row) => ({ ...row, load_id }))));
  if (details.length) await tx.run(INSERT.into('jod.core.IncompleteOriginDetails').entries(details.map((row) => ({ ...row, load_id }))));
  await tx.run(INSERT.into('jod.core.IncompleteOriginScope').entries(companies.map((company_code) => ({ load_id, company_code }))));
  await tx.run(INSERT.into('jod.core.IncompleteOriginCoverage').entries(coverage.map((row) => ({ ...row, load_id }))));
}

/** The version of the checked Invoiced figure of a load: Incomplete origin is worked out from its lines and no other. */
export async function checkedInvoiced(db: any, load_id: string): Promise<number> {
  const { SELECT } = (cds as any).ql;
  const [invoiced] = await db.run(SELECT.from('jod.mart.Versions').columns('version')
    .where({ measure: 'invoiced', load_id, status: 'checked' }));
  if (!invoiced) throw new Error('Incomplete origin needs a checked Invoiced figure on this load');
  return invoiced.version;
}

/** Line counts and totals by company, basis and currency, all months added: what the coverage says and is checked by. */
export function coverageControls(totals: ControlTotal[], currency_decimals: Record<string, number>):
  NonNullable<IncompleteOriginOptions['controls']> {
  const found = new Map<string, { basis: 'DOCUMENT' | 'LOCAL'; company: string; currency: string; lines: number; total: string }>();
  for (const row of totals) {
    const key = controlKey(row.basis, row.company_code, row.currency);
    const held = found.get(key) ?? { basis: row.basis, company: row.company_code, currency: row.currency, lines: 0, total: '0' };
    held.lines += Number(row.lines);
    held.total = toFixedDecimal(addDecimal(parseDecimal(held.total), parseDecimal(String(row.total))), 6);
    found.set(key, held);
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) =>
    [row.basis, row.company, row.currency, row.lines, formatAmount(row.total, row.currency, currency_decimals)]);
}

/** What the stored Invoiced lines of a load give under the working rule for origins. */
export async function incompleteOriginFromLines(db: any, load_id: string):
  Promise<{ publication: IncompleteOriginPublication; lines: any[] }> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const lines: any[] = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  if (!lines.length) throw new Error('No Invoiced CORE lines are available for incomplete origin');
  // The invoice rows alone, as the Invoiced stage reads them: not the load, the supplier or the EUR side of a line.
  const rows: InvoiceRow[] = lines.map((line: Record<string, unknown>) => Object.fromEntries(Object.entries(line)
    .filter(([name]) => !['load_id', 'supplier_key', 'document_type'].includes(name) && !name.startsWith('eur_'))) as unknown as InvoiceRow);
  const masters = await db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client }));
  const decimals = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
  const companies: string[] = [...new Set<string>(rows.map((row) => row.company_code))].sort();
  const options: IncompleteOriginOptions = {
    companies, settings: WORKING_ORIGIN_RULE, max_rows: rows.length,
    company_currencies: Object.fromEntries(masters.map((row: any) => [row.BUKRS, sapBlank(row.WAERS) ? '' : String(row.WAERS).trim()])),
    currency_decimals: Object.fromEntries(decimals.map((row: any) =>
      [row.CURRKEY, row.CURRDEC == null ? null : Number(row.CURRDEC)])) as Record<string, number>,
    tcurx_complete: await tcurxCompleteForLoad(db, load_id),
  };
  const calculated = calculateIncompleteOrigin(rows, options);
  const controls = coverageControls(controlTotals(rows, options), options.currency_decimals!);
  return { publication: publicationOf(calculated, WORKING_ORIGIN_RULE, companies, controls), lines };
}

/** Build from the checked Invoiced lines of a load, with their EUR amounts where the load holds rates. */
export async function buildIncompleteOriginFromLoad(db: any, load_id: string): Promise<IncompleteOriginPublication> {
  const { INSERT } = (cds as any).ql;
  await checkedInvoiced(db, load_id);
  const { publication, lines } = await incompleteOriginFromLines(db, load_id);
  const eur = await loadRates(db, load_id) ? incompleteOriginEur(lines, WORKING_ORIGIN_RULE) : [];
  await db.tx(async (tx: any) => {
    await store(tx, load_id, publication);
    if (eur.length) await tx.run(INSERT.into('jod.core.IncompleteOriginGroupsEur').entries(eur.map((row) => ({ ...row, load_id }))));
  });
  return publication;
}

/** Build from canonical synthetic invoice rows. Source controls and Finance settings are explicit. */
export async function buildIncompleteOrigin(
  db: any, load_id: string, rows: InvoiceRow[], options: IncompleteOriginOptions,
): Promise<IncompleteOriginPublication> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (load?.source !== 'synthetic') throw new Error('Incomplete origin accepts synthetic loads only');
  if (options.date_from !== undefined || options.date_to !== undefined) {
    throw new Error('Incomplete origin publication requires a full snapshot without date bounds');
  }
  if (!Array.isArray(rows) || !Array.isArray(options?.companies) ||
    !options.companies.length || options.companies.length > 5_000 || options.companies.some((company) => !/^[A-Z0-9]{1,4}$/.test(company)) ||
    !Array.isArray(options?.controls) || !options.controls.length) {
    throw new Error('Incomplete origin requires rows, company scope and source controls');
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
  if ([...controlledRows.values()].some((count) => count !== rows.length)) {
    throw new Error('Incomplete origin source controls do not cover the input');
  }

  let calculated: ReturnType<typeof calculateIncompleteOrigin>;
  try {
    calculated = calculateIncompleteOrigin(rows, options);
  } catch {
    throw new Error('Incomplete origin rejected the supplied synthetic invoice rows or controls');
  }
  const publication = publicationOf(calculated, options.settings, options.companies, options.controls);

  await db.tx(async (tx: any) => {
    const [currentLoad] = await tx.run(SELECT.from('jod.raw.Loads').where({ load_id }));
    if (currentLoad?.source !== 'synthetic') throw new Error('Incomplete origin accepts synthetic loads only');
    await store(tx, load_id, publication);
  });
  return publication;
}
