import cds from '@sap/cds';
import { knownSource } from './load-source.ts';
import { keyDateOf, openCommitmentEur } from './open-commitment-eur.ts';
import { ledgerNotes, poLedger, type LedgerExclusion } from './po-ledger.ts';
import { ledgerAdjustments, ledgerDataNotes, ledgerMarkers, persistLedgerProblems, type LedgerReconciliation } from './po-reconciliation.ts';
import { calculateOpenCommitment, type ControlMarker, type OpenCommitmentOptions, type OpenCommitmentRow } from './measures/openCommitment.ts';
import { tcurxCompleteForLoad } from './source-values.ts';
import { rawCurrencyPlaces } from './problem-values.ts';

/** Rows supplied by the caller: accepted for a synthetic load only, because nothing here proves where they came from. */
export async function buildOpenCommitment(
  db: any, load_id: string, rows: OpenCommitmentRow[], options: OpenCommitmentOptions,
): Promise<void> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Open Commitment currently accepts a synthetic canonical ledger only');
  await writeOpenCommitment(db, load, rows, options);
}

// Committed's default selection: purchase orders that are active (deleted lines count zero).
const SETTINGS = { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] };

/** What a measure over PO lines needs from a load: the year's valued lines in the measure's row shape, and the load's currency facts. */
export async function openLedgerInput(db: any, load_id: string, year: string) {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const ledger = await poLedger(db, load_id, year);
  // A company/year whose POs were all listed still publishes "without listed rows" (D2): the ledger explains the
  // emptiness. A genuinely empty source keeps refusing.
  const emptyExplained = ledger.lines.length === 0 && ledger.excluded.length > 0;
  if (!ledger.lines.length && !emptyExplained) throw new Error('No PO lines of the year in the load');
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const company_currencies = Object.fromEntries(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const places = new Map<string, unknown>(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const currency_decimals: Record<string, number> = {};
  // A currency is known from a valued line or from a listed one whose amount is exact: an all-listed
  // population still has to declare the precision of the controls it is reconciled against.
  // One company per currency, for the named record of a TCURX STOP (first line that uses it).
  const currencyCompany = new Map<string, string>();
  for (const line of ledger.lines) for (const currency of [line.currency_document, line.currency_local]) {
    if (!currencyCompany.has(currency)) currencyCompany.set(currency, line.company_code);
  }
  for (const currency of [...new Set(ledger.lines.flatMap((line) => [line.currency_document, line.currency_local])
    .concat(ledger.excluded.flatMap((row) => [row.document?.currency, row.local?.currency])
      .filter((code): code is string => code !== undefined)))]) {
    // TCURX split (F7): incomplete -> reference_table_incomplete, unusable CURRDEC -> malformed_value.
    currency_decimals[currency] = rawCurrencyPlaces(currency, places, tcurxComplete,
      { company_code: currencyCompany.get(currency), table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
  }
  const rows: OpenCommitmentRow[] = ledger.lines.map((line) => ({
    company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
    document_date: line.document_date, document_category: line.document_category, item_state: line.item_state,
    return_item: line.return_item, net_document: line.net_document, currency_document: line.currency_document,
    net_local: line.net_local, currency_local: line.currency_local,
    consumed_document: line.consumed_document, consumed_local: line.consumed_local,
    delivery_completed: line.delivery_completed, final_invoice: line.final_invoice, invoice_expected: line.invoice_expected,
    received_document: line.received_document, received_local: line.received_local,
    invoiced_document: line.invoiced_document, invoiced_local: line.invoiced_local,
  }));
  // The companies of the population: the valued lines' plus the listed ones', so an all-listed company is still scoped.
  const listCompanies = [...new Set(rows.map((row) => row.company_code).concat(ledger.excluded.map((row) => row.company_code)))].sort();
  return { load, rows, ledgerLines: ledger.lines, excluded: ledger.excluded, orphanRecords: ledger.orphanRecords, emptyExplained, base: {
    settings: SETTINGS, companies: listCompanies, company_currencies, currency_decimals, empty_explained: emptyExplained } };
}

/**
 * Open Commitment from a load's own RAW rows: the PO ledger values every line of the year's PO cohort, and the source's
 * net and progress totals (outside the loaded rows) must match before anything is written.
 */
export async function buildOpenCommitmentFromLoad(
  db: any, load_id: string, year: string,
  controls: Pick<OpenCommitmentOptions, 'controls' | 'progress_controls'>,
  run_id?: string,
): Promise<LedgerReconciliation> {
  const { load, rows, excluded, orphanRecords, base } = await openLedgerInput(db, load_id, year);
  const adjustments = ledgerAdjustments(excluded);
  await writeOpenCommitment(db, load, rows, { ...controls, ...base,
    control_adjustments: adjustments,
    control_markers: ledgerMarkers(excluded, 'build') as ControlMarker[],
    progress_markers: ledgerMarkers(excluded, 'progress') as ControlMarker[] }, excluded, run_id, orphanRecords, year);
  // The stage control is one ALL group per company: markers come in that shape, never in the progress shape.
  return { excluded, adjustments, markers: ledgerMarkers(excluded, 'all'), empty_explained: base.empty_explained };
}

async function writeOpenCommitment(
  db: any, load: any, rows: OpenCommitmentRow[], options: OpenCommitmentOptions, ledgerExcluded: LedgerExclusion[] = [],
  run_id?: string, orphanRecords: import('./run-problems.ts').ProblemRecord[] = [],
  /** The year of the load: without it there is no key date and so no EUR (rows supplied by a caller). */
  year: string | null = null,
): Promise<void> {
  const { SELECT, INSERT } = (cds as any).ql;
  const load_id: string = load.load_id;
  if (options.date_from !== undefined || options.date_to !== undefined) {
    throw new Error('Open Commitment publication requires a full-period canonical ledger');
  }
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const localCurrencies = new Map(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  const placesMap = new Map<string, unknown>(currencies.map((row: any) => [String(row.CURRKEY), row.CURRDEC]));
  const usedCurrencies = new Set(rows.flatMap((row) => [row.currency_document, row.currency_local]));
  for (const row of rows) {
    const actualLocal = localCurrencies.get(row.company_code);
    if (!actualLocal || actualLocal !== row.currency_local || options.company_currencies[row.company_code] !== actualLocal) {
      throw new Error('Open Commitment canonical company currency does not match this load');
    }
  }
  // Declared decimals are kept for currencies only listed rows name (an all-listed ledger has no valued
  // row to declare them): each used currency is still checked against the load below.
  const effectiveDecimals: Record<string, number> = { ...options.currency_decimals };
  const usedByCompany = new Map<string, string>();
  for (const row of rows) for (const currency of [row.currency_document, row.currency_local]) {
    if (!usedByCompany.has(currency)) usedByCompany.set(currency, row.company_code);
  }
  for (const currency of usedCurrencies) {
    // TCURX split (F7): the reference and malformed failures are named RunProblems; only a declared
    // precision that disagrees with the load stays this measure's own error.
    const actual = rawCurrencyPlaces(currency, placesMap, tcurxComplete,
      { company_code: usedByCompany.get(currency), table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
    if (options.currency_decimals[currency] !== actual) {
      throw new Error('Open Commitment currency precision does not match this load');
    }
    effectiveDecimals[currency] = actual;
  }

  // This adapter accepts canonical ledger v2 rows as-is. SAP source mapping is a separate step;
  // the measure validates the full ledger and independent net/progress controls before filtering.
  const groups = calculateOpenCommitment(rows, { ...options, currency_decimals: effectiveDecimals });
  const entries = groups.map((group) => ({ load_id, basis: group.basis, company_code: group.company_code,
    currency: group.currency, category: group.category, open_commitment: group.total, line_count: group.row_keys.length }));
  const eur = await openCommitmentEur(db, load_id, keyDateOf(year), rows, groups, options.settings,
    effectiveDecimals);
  await db.tx(async (tx: any) => {
    for (const [entity, stored] of [['jod.core.OpenCommitmentEurLines', eur.lines], ['jod.core.OpenCommitmentGroupsEur', eur.groups],
      ['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps]] as const) {
      if (stored.length) await tx.run(INSERT.into(entity).entries(stored));
    }
    if (entries.length) await tx.run(INSERT.into('jod.core.OpenCommitmentGroups').entries(entries));
    if (ledgerExcluded.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(ledgerNotes(load_id, 'open-commitment', ledgerExcluded)));
    const data = ledgerDataNotes(load_id, 'open-commitment', ledgerExcluded, orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  await persistLedgerProblems(db, run_id, 'open-commitment', ledgerExcluded, orphanRecords);
}
