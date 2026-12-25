import cds from '@sap/cds';
import { ledgerNotes, type LedgerExclusion } from './po-ledger.ts';
import { commitmentAgeingEur } from './commitment-ageing-eur.ts';
import { openLedgerInput } from './core-open-commitment.ts';
import { ledgerAdjustments, ledgerDataNotes, ledgerMarkers, persistLedgerProblems } from './po-reconciliation.ts';
import { addDecimal, compareDecimal, parseDecimal } from './measures/decimal.ts';
import type { ControlMarker } from './measures/openCommitment.ts';
import { calculateCommitmentAgeing, calculateCommitmentAgeingByCompany, type CommitmentAgeingOptions, type CommitmentAgeingResult } from './measures/commitmentAgeing.ts';
import { tcurxCompleteForLoad } from './source-values.ts';
import { rawCurrencyPlaces } from './problem-values.ts';

export interface CommitmentAgeingPublication {
  coverage: Array<{
    company_code: string; business_date: string; time_zone: string; metric_revision: string;
    max_lookback_days: number; categories: string; included_states: string;
    included_lines: number; lines_outside_window: number; lines_truncated: boolean;
  }>;
  groups: CommitmentAgeingResult['groups'];
  lines: CommitmentAgeingResult['lines'];
}

/** Rows supplied by the caller: accepted for a synthetic load only, because nothing here proves where they came from. */
export async function buildCommitmentAgeing(
  db: any, load_id: string, rows: Parameters<typeof calculateCommitmentAgeing>[0], options: CommitmentAgeingOptions,
): Promise<CommitmentAgeingPublication> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Commitment ageing currently accepts a synthetic canonical ledger only');
  return writeCommitmentAgeing(db, load, rows, options);
}

/**
 * Commitment Ageing from a load's own RAW rows, through the PO ledger. `outside` are the source's totals for the year:
 * net and progress controls (checked while calculating) and the open amounts per company, basis and currency. Ageing is
 * the same open commitment sorted into age buckets, so when no line is outside the look-back window the buckets must add
 * up to the source's open amounts; otherwise there is no independent figure to check against and the build is refused.
 */
export async function buildCommitmentAgeingFromLoad(
  db: any, load_id: string, year: string,
  controls: Pick<CommitmentAgeingOptions, 'controls' | 'progress_controls'>,
  when: Pick<CommitmentAgeingOptions, 'business_date' | 'time_zone' | 'ageing'>,
  open: Array<{ company_code: string; basis: string; currency: string; lines: number; total: string }>,
  run_id?: string,
): Promise<CommitmentAgeingPublication> {
  const { load, rows, excluded, orphanRecords, base } = await openLedgerInput(db, load_id, year);
  // The net/progress controls are the same source sets Open Commitment checks, so the listed rows are taken out of
  // them here too (§12 D2). The source's open amounts stay a strict check: an exclusion carries its net, its
  // received/invoiced when it has no history, and its open amount only when that can be worked out exactly (the
  // open rule also depends on the delivery and invoice flags, so a listed line with history has no open value).
  // If the source's open total still holds a listed line, the build refuses with
  // "Commitment ageing differs from the source's open commitment for: <company>/<basis>/<currency>".
  const result = await writeCommitmentAgeing(db, load, rows, { ...controls, ...base, ...when,
    control_adjustments: ledgerAdjustments(excluded),
    control_markers: ledgerMarkers(excluded, 'build') as ControlMarker[],
    progress_markers: ledgerMarkers(excluded, 'progress') as ControlMarker[] }, excluded, open, run_id, orphanRecords);
  return result;
}

async function writeCommitmentAgeing(
  db: any, load: any, rows: Parameters<typeof calculateCommitmentAgeing>[0], options: CommitmentAgeingOptions,
  ledgerExcluded: LedgerExclusion[] = [], sourceOpen?: Array<{ company_code: string; basis: string; currency: string; lines: number; total: string }>,
  run_id?: string, orphanRecords: import('./run-problems.ts').ProblemRecord[] = [],
): Promise<CommitmentAgeingPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const load_id: string = load.load_id;
  if ('date_from' in options || 'date_to' in options) {
    throw new Error('Commitment ageing publication requires a full-period canonical ledger');
  }
  // One pass over the ledger serves the validation here, the full result and every per-company
  // slice below. The declared precisions used here are checked against this load before anything
  // is written (every used currency must declare the load's places), so the result calculated from
  // them is the result the effective decimals would give; re-running it per company used to pay
  // the full validation-and-bucketing cost once per company on top of the full run.
  const calculated = calculateCommitmentAgeingByCompany(rows, options);
  const rowCompanies = new Set(rows.map((row) => row.company_code));
  const controlCompanies = new Set(options.controls.map((control) => control.company_code));
  const progressCompanies = new Set(options.progress_controls.map((control) => control.company_code));
  for (const company of options.companies) {
    // An all-listed company has no canonical row and may have no source control: the listed rows explain
    // the emptiness (ruling 5). A genuinely empty company still refuses.
    if (!options.empty_explained && (!rowCompanies.has(company) ||
        !controlCompanies.has(company) || !progressCompanies.has(company))) {
      throw new Error('Commitment ageing company requires canonical rows and 4.4 source controls');
    }
  }
  if (rows.some((row) => row.document_key.length > 10 || row.line_key.length > 5)) {
    throw new Error('Commitment ageing keys exceed CORE storage width');
  }
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const placesMap = new Map<string, unknown>(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  for (const company of options.companies) {
    if (!localCurrencies.has(company) || options.company_currencies[company] !== localCurrencies.get(company)) {
      throw new Error('Commitment ageing company currency does not match this load');
    }
  }
  // Each currency a valued row uses is checked against the load below, so the precisions the
  // calculation above ran with are the load's own; a mismatch still refuses before anything is written.
  const usedByCompany = new Map<string, string>();
  const usedCurrencies = new Set<string>();
  for (const row of rows) for (const currency of [row.currency_document, row.currency_local]) {
    usedCurrencies.add(currency);
    if (!usedByCompany.has(currency)) usedByCompany.set(currency, row.company_code);
  }
  for (const currency of usedCurrencies) {
    // TCURX split (F7): the reference and malformed failures are named RunProblems; only a declared
    // precision that disagrees with the load stays this measure's own error.
    const actual = rawCurrencyPlaces(currency, placesMap, tcurxComplete,
      { company_code: usedByCompany.get(currency), table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
    if (options.currency_decimals[currency] !== actual) {
      throw new Error('Commitment ageing currency precision does not match this load');
    }
  }
  for (const row of rows) if (localCurrencies.get(row.company_code) !== row.currency_local ||
    options.company_currencies[row.company_code] !== row.currency_local) {
    throw new Error('Commitment ageing canonical company currency does not match this load');
  }

  const full = calculated.full;
  const perCompany = calculated.companies;
  const included = perCompany.reduce((sum, item) => sum + item.included_lines, 0);
  const outside = perCompany.reduce((sum, item) => sum + item.lines_outside_window, 0);
  if (included !== full.included_lines || outside !== full.lines_outside_window) {
    throw new Error('Commitment ageing company counts do not reconcile to the selected population');
  }
  const result: CommitmentAgeingPublication = {
    coverage: perCompany.map(({ company_code, business_date, time_zone, metric_revision, max_lookback_days,
      included_lines, lines_outside_window, lines_truncated }) => ({
      company_code, business_date, time_zone, metric_revision, max_lookback_days,
      categories: JSON.stringify(options.settings.categories), included_states: JSON.stringify(options.settings.included_states),
      included_lines, lines_outside_window, lines_truncated,
    })),
    groups: full.groups,
    lines: perCompany.flatMap(({ lines }) => lines).sort((a, b) =>
      (a.company_code < b.company_code ? -1 : a.company_code > b.company_code ? 1 : 0) ||
      (a.document_key < b.document_key ? -1 : a.document_key > b.document_key ? 1 : 0) ||
      (a.line_key < b.line_key ? -1 : a.line_key > b.line_key ? 1 : 0)),
  };
  if (sourceOpen) {
    if (result.coverage.some((row) => row.lines_outside_window > 0)) {
      throw new Error('Commitment ageing has lines outside the look-back window: the source totals cannot check it');
    }
    const sum = (rows: Array<{ company_code: string; basis: string; currency: string; amount: string }>) => {
      const totals = new Map<string, ReturnType<typeof parseDecimal>>();
      for (const row of rows) {
        const key = `${row.company_code}\0${row.basis}\0${row.currency}`;
        totals.set(key, addDecimal(totals.get(key) ?? parseDecimal('0'), parseDecimal(String(row.amount))));
      }
      return totals;
    };
    const ours = sum(result.groups.map((group) => ({ ...group, amount: group.open_commitment })));
    const theirs = sum(sourceOpen.map((row) => ({ ...row, amount: row.total })));
    const differing = [...new Set([...ours.keys(), ...theirs.keys()])].filter((key) =>
      compareDecimal(ours.get(key) ?? parseDecimal('0'), theirs.get(key) ?? parseDecimal('0')) !== 0)
      .map((key) => key.split('\0').join('/'));
    if (differing.length) throw new Error(`Commitment ageing differs from the source's open commitment for: ${differing.join(', ')}`);
  }
  const eur = await commitmentAgeingEur(db, load_id, result.coverage[0]?.business_date ?? options.business_date, result.lines);
  await db.tx(async (tx: any) => {
    if (ledgerExcluded.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(ledgerNotes(load_id, 'commitment-ageing', ledgerExcluded)));
    if (result.coverage.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingCoverage').entries(
      result.coverage.map((row) => ({ load_id, ...row }))));
    if (result.groups.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingGroups').entries(
      result.groups.map((row) => ({ load_id, ...row }))));
    if (result.lines.length) await tx.run(INSERT.into('jod.core.CommitmentAgeingLines').entries(
      result.lines.map((row, at) => ({ load_id, ...row, ...eur.lines[at] }))));
    for (const [entity, entries] of [['jod.core.CommitmentAgeingGroupsEur', eur.groups],
      ['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps]] as const) {
      if (entries.length) await tx.run(INSERT.into(entity).entries(entries));
    }
    // The exception counts, written with the rows they describe (§12): cleared with them by a rebuild.
    const data = ledgerDataNotes(load_id, 'commitment-ageing', ledgerExcluded, orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  // Record-level exception report, after the build transaction and keyed by the run (§11.1 #4, §12).
  await persistLedgerProblems(db, run_id, 'commitment-ageing', ledgerExcluded, orphanRecords);
  return result;
}
