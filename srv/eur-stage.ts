// The EUR checks of a measure whose lines are stored, run when its version is staged, and the status they give
// (decisions 37 and 38; checks E1 to E5 in srv/eur.ts). A failed check holds back EUR for that rate type only: it never
// stops the document and company currency figures from being published.
import cds from '@sap/cds';
import {
  checkEuroCompanies, checkEuroLines, checkGaps, checkGroups, checkRecalculation, checkTotal, eurStatus, loadRates,
  NO_RATE_NEEDED, SOURCE_RULE, COLUMN, type CheckedLine, type EurFailure, type SourceSum,
} from './eur.ts';
import { EUR, RATE_TYPES, type RateType } from './group-currency.ts';
import { money } from './summary.ts';

export interface StoredLines {
  measure: string; version: number; load_id: string;
  /** The CORE table, with the columns of `eurLine`, `currency_local` and `currency_document`. */
  table: string;
  /** Its amount columns in company and document currency. */
  local: string; document: string;
  /** The column of the document currency, when it is not `currency_document`. */
  documentCurrency?: string;
  /** The column of the company currency, when it is not `currency_local`. */
  localCurrency?: string;
  /** For a measure that converts the document amount of every company (rule 2 of the sheet). */
  fromDocument?: boolean;
  /** Only these rows, for a table that holds a line more than once. */
  only?: Record<string, string>;
  /** For a measure built from another measure's lines: whose gap records count the lines without a rate. */
  gapsOf?: string;
  /** Checks of what the measure stores beside those lines. */
  also?: (lines: CheckedLine[]) => Promise<EurFailure[]>;
}

// A database sum as plain decimal text. HANA answers with text; SQLite, in tests, with a number that may have drifted
// in a place the columns do not hold.
const text = (value: unknown): string => (value === null || value === undefined ? '0'
  : typeof value === 'number' ? value.toFixed(6) : String(value));
const valueOf = (value: unknown): string | null => (value === null || value === undefined ? null : text(value));

export async function stageEurLines(db: any, at: StoredLines): Promise<void> {
  const { INSERT } = (cds as any).ql;
  const status = (rows: object[]) => db.run(INSERT.into('jod.mart.EurStatus')
    .entries(rows.map((row) => ({ measure: at.measure, version: at.version, ...row }))));
  let states;
  try {
    states = await checkedStates(db, at);
  } catch (error) {
    // EUR never holds back company currency: the version is published, and no EUR figure is shown from it.
    (cds as any).log('publish').warn(`EUR checks could not run for ${at.measure}: ${String((error as Error).message).slice(0, 300)}`);
    states = RATE_TYPES.map((rate_type) => ({ rate_type, state: 'failed', reason: 'the checks could not run' }));
  }
  if (states) await status(states);
}

async function checkedStates(db: any, at: StoredLines) {
  const { SELECT } = (cds as any).ql;
  const rates = await loadRates(db, at.load_id);
  if (!rates) return; // no status row: the reader is told that EUR comes with the next load
  const where = { load_id: at.load_id, ...at.only };
  const localCurrency = at.localCurrency ?? 'currency_local';
  const documentCurrency = at.documentCurrency ?? 'currency_document';
  const stored = await db.run(SELECT.from(at.table).where(where)
    .columns('company_code', at.local, localCurrency, ...(at.fromDocument ? [at.document, documentCurrency] : []),
      ...RATE_TYPES.flatMap((type) => [COLUMN[type], `${COLUMN[type]}_reason`])));
  const lines: (CheckedLine & { own?: { amount: string; currency: string } })[] = stored.map((row: any) => ({
    company_code: row.company_code, local: text(row[at.local]), currency_local: row[localCurrency],
    ...(at.fromDocument ? { own: { amount: text(row[at.document]), currency: row[documentCurrency] } } : {}),
    eur_eurx: valueOf(row.eur_eurx), eur_m: valueOf(row.eur_m), eur_p: valueOf(row.eur_p),
    eur_eurx_reason: row.eur_eurx_reason, eur_m_reason: row.eur_m_reason, eur_p_reason: row.eur_p_reason,
  }));
  const gaps = await db.run(SELECT.from('jod.core.EurGaps').where({ load_id: at.load_id, measure: at.gapsOf ?? at.measure }));

  const sums = RATE_TYPES.flatMap((type) => [
    { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
    { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
  ]);
  const counted = { func: 'count', args: [{ val: 1 }], as: 'lines' };

  // E3: what the database adds up, which is what a screen reads, against the lines added up one by one.
  const companies = await db.run(SELECT.from(at.table).where(where)
    .columns('company_code', counted, ...sums).groupBy('company_code'));
  const groups = companies.flatMap((row: any) => RATE_TYPES.map((rate_type) => ({
    key: row.company_code, company_code: row.company_code, rate_type, amount: text(row[`sum_${rate_type}`]),
    missing: Number(row.lines) - Number(row[`count_${rate_type}`]),
  })));

  // E4: the source amounts, added up by a query of their own that does not ask `eurSource`; the lines with both
  // amounts zero by another, and the stored lines that say they need no rate by one simple grouped count per rate
  // type. (A CASE inside an aggregate is not sent to HANA: its client refuses it with "Argument must be a string".)
  const sources: Array<[string, string, object]> = at.fromDocument ? [[documentCurrency, at.document, {}]]
    : SOURCE_RULE === 'sap'
      ? [[localCurrency, at.local, { [localCurrency]: EUR }], [documentCurrency, at.document, { [localCurrency]: { '!=': EUR } }]]
      : [[localCurrency, at.local, {}]];
  const recalculate: SourceSum[] = [];
  for (const [currency, amount, filter] of sources) {
    const found = await db.run(SELECT.from(at.table).where({ ...where, ...filter })
      .columns('company_code', { ref: [currency], as: 'currency' }, 'eur_date', counted,
        { func: 'sum', args: [{ ref: [amount] }], as: 'source', cast: money }, ...sums)
      .groupBy('company_code', currency, 'eur_date'));
    const zero = await db.run(SELECT.from(at.table).where({ ...where, ...filter, [at.local]: 0, [at.document]: 0 })
      .columns('company_code', { ref: [currency], as: 'currency' }, 'eur_date', counted)
      .groupBy('company_code', currency, 'eur_date'));
    const id = (row: any) => JSON.stringify([row.company_code, row.currency, String(row.eur_date)]);
    const zeros = new Map<string, number>(zero.map((row: any) => [id(row), Number(row.lines)]));
    const needless = new Map<RateType, Map<string, number>>();
    for (const type of RATE_TYPES) {
      const rows = await db.run(SELECT.from(at.table)
        .where({ ...where, ...filter, [`${COLUMN[type]}_reason`]: NO_RATE_NEEDED })
        .columns('company_code', { ref: [currency], as: 'currency' }, 'eur_date', counted)
        .groupBy('company_code', currency, 'eur_date'));
      needless.set(type, new Map(rows.map((row: any) => [id(row), Number(row.lines)])));
    }
    for (const row of found) {
      recalculate.push({
        company_code: row.company_code, currency: row.currency, rateDate: String(row.eur_date ?? ''), source: text(row.source),
        lines: Number(row.lines),
        zeros: row.currency === EUR ? 0 : zeros.get(id(row)) ?? 0, // an amount in EUR needs no rate anyway
        eur: Object.fromEntries(RATE_TYPES.map((type) => [type, { amount: text(row[`sum_${type}`]),
          lines: Number(row[`count_${type}`]), zeros: needless.get(type)!.get(id(row)) ?? 0 }])) as SourceSum['eur'],
      });
    }
  }

  // E5: one sum over everything against the sum of the companies.
  const [all] = await db.run(SELECT.from(at.table).where(where).columns(...sums));
  const failed: EurFailure[] = [
    // E1: what is already in EUR is shown as it is.
    ...(at.fromDocument ? checkEuroLines(lines, (line) => line.own!) : checkEuroCompanies(lines)),
    ...checkGaps(lines, gaps),
    ...checkGroups(lines, (line) => line.company_code, groups),
    ...checkRecalculation(recalculate, rates),
    ...RATE_TYPES.flatMap((type) => checkTotal(type, text(all?.[`sum_${type}`]),
      new Map(companies.map((row: any) => [row.company_code, text(row[`sum_${type}`])])))),
    ...await at.also?.(lines) ?? [],
  ];
  if (failed.length) {
    // Which check, rate type and company; no amounts.
    (cds as any).log('publish').warn(`EUR checks failed for ${at.measure}: ${failed
      .map((entry) => `${entry.check} ${entry.rate_type} ${entry.company_code}`.trim()).join('; ').slice(0, 900)}`);
  }
  return eurStatus(gaps, failed);
}
