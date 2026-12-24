import cds from '@sap/cds';
import { ledgerNotes, poLedger } from './po-ledger.ts';
import { ledgerDataNotes, ledgerMarkers, ledgerReconciliation, persistLedgerProblems, type LedgerReconciliation } from './po-reconciliation.ts';
import { calculateCommitted, type CommittedControl, type CommittedRow, type ControlMarker } from './measures/committed.ts';
import { parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { tcurxCompleteForLoad } from './source-values.ts';
import { rawCurrencyPlaces } from './problem-values.ts';
import { eurBuild, eurLine, loadRates } from './eur.ts';

const SETTINGS = { metric_revision: 'committed-v1', categories: ['PO'], included_states: ['ACTIVE'] };

type SapItem = { LOEKZ?: string; RETPO?: string };
type SapOrder = { MEMORY?: string; FRGRL?: string };

export function committedState(item: SapItem, order: SapOrder): CommittedRow['item_state'] {
  const deletion = item.LOEKZ ?? '';
  if (!['', 'L', 'S'].includes(deletion)) throw new Error('Unknown LOEKZ deletion indicator');
  if (deletion === 'L') throw new Error('Committed deleted-line history adapter requires EKBE validation');
  if (!['', 'X'].includes(item.RETPO ?? '') || !['', 'X'].includes(order.MEMORY ?? '') ||
    !['', 'X'].includes(order.FRGRL ?? '')) throw new Error('Unknown Committed source flag');
  return order.MEMORY === 'X' ? 'HELD' : deletion === 'S' ? 'BLOCKED' :
    order.FRGRL === 'X' ? 'UNRELEASED' : 'ACTIVE';
}

/**
 * `year` limits the build to the PO cohort of that year (PO date in the year). A real load also holds older POs that
 * the year's invoice and receipt events point to; they belong to the receipts and invoices, not to Committed.
 * Returns what the ledger listed (F5): the exact control adjustments, the count-only markers exchanged with the
 * staged controls, and the exclusions themselves (DataNotes written in the build transaction, RunProblems after it).
 */
export async function buildCommitted(db: any, load_id: string, controls: CommittedControl[],
  options: { year?: string; run_id?: string } = {}): Promise<LedgerReconciliation> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  // PO lines are valued once, for every PO-line measure, by the PO ledger (foreign currency at the PO's own rate, deleted
  // lines by what was consumed, lines that cannot be valued listed with a reason).
  const ledger = await poLedger(db, load_id, options.year);
  const [companies, currencies] = await Promise.all([
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.TCURX').where({ load_id })),
  ]);
  const companyCurrency = Object.fromEntries(companies.map((row: any) => [row.BUKRS, row.WAERS]));
  const places = Object.fromEntries(currencies.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const tcurxComplete = await tcurxCompleteForLoad(db, load_id);
  // One company per currency, for the named record of a TCURX STOP (first line that uses it).
  const currencyCompany = new Map<string, string>();
  for (const line of ledger.lines) for (const currency of [line.currency_document, line.currency_local]) {
    if (!currencyCompany.has(currency)) currencyCompany.set(currency, line.company_code);
  }
  const decimals = (currency: string): number => rawCurrencyPlaces(currency, places, tcurxComplete,
    { company_code: currencyCompany.get(currency), table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency });
  const rows: CommittedRow[] = ledger.lines.map((line) => ({
    company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
    document_date: line.document_date, document_category: line.document_category, item_state: line.item_state,
    return_item: line.return_item, net_document: line.net_document, currency_document: line.currency_document,
    net_local: line.net_local, currency_local: line.currency_local,
    consumed_document: line.consumed_document, consumed_local: line.consumed_local, loekz: line.loekz,
  }));
  const listed = ledgerReconciliation(ledger);
  const { adjustments, empty_explained } = listed;
  const buildMarkers = ledgerMarkers(ledger.excluded, 'build') as ControlMarker[];
  // A currency is known from a valued line or from a listed one whose amount is exact: an all-listed
  // population still has to declare the precision of the controls it is reconciled against.
  const usedCurrencies = [...new Set(rows.flatMap((row) => [row.currency_document, row.currency_local])
    .concat(ledger.excluded.flatMap((row) => [row.document?.currency, row.local?.currency])
      .filter((currency): currency is string => currency !== undefined)))];
  const groups = calculateCommitted(rows, {
    settings: SETTINGS, companies: [...new Set(rows.map((row) => row.company_code).concat(ledger.excluded.map((row) => row.company_code)))],
    currency_decimals: Object.fromEntries(usedCurrencies.map((currency) => [currency, decimals(currency)])),
    company_currencies: companyCurrency, controls,
    control_adjustments: adjustments, control_markers: buildMarkers, empty_explained,
  });
  const included = new Map<string, string>();
  for (const group of groups) for (const [document, line] of group.row_keys) {
    included.set(JSON.stringify([group.company_code, group.category, document, line]), group.category);
  }
  const byKey = new Map(rows.map((row) => [`${row.company_code}\0${row.document_key}\0${row.line_key}`, row]));
  const entries = [...included].map(([identity, category]) => {
    const [company_code, , document_key, line_key] = JSON.parse(identity);
    const row = byKey.get(`${company_code}\0${document_key}\0${line_key}`)!;
    const signed = (value: string) => toFixedDecimal({ ...parseDecimal(value),
      coefficient: parseDecimal(value).coefficient * (row.return_item === 'Y' ? -1n : 1n) }, 6);
    return { load_id, company_code, document_key, line_key, category, document_date: row.document_date,
      amount_document: signed(row.item_state === 'DELETED' ? row.consumed_document : row.net_document), currency_document: row.currency_document,
      amount_local: signed(row.item_state === 'DELETED' ? row.consumed_local : row.net_local), currency_local: row.currency_local };
  });
  const coverage = new Map<string, { load_id: string; company_code: string; period: string; basis: string;
    currency: string; eligible_lines: number }>();
  const coverageKey = (company_code: string, period: string, basis: string, currency: string) =>
    JSON.stringify([company_code, period, basis, currency]);
  for (const row of rows) for (const [basis, currency] of [
    ['DOCUMENT', row.currency_document], ['LOCAL', row.currency_local],
  ]) {
    const period = row.document_date.slice(0, 7);
    const key = coverageKey(row.company_code, period, basis, currency);
    if (!coverage.has(key)) coverage.set(key, { load_id, company_code: row.company_code, period, basis, currency, eligible_lines: 0 });
  }
  for (const entry of entries) {
    const row = byKey.get(`${entry.company_code}\0${entry.document_key}\0${entry.line_key}`)!;
    for (const [basis, currency] of [['DOCUMENT', entry.currency_document], ['LOCAL', entry.currency_local]]) {
      const key = coverageKey(entry.company_code, entry.document_date.slice(0, 7), basis, currency);
      const found = coverage.get(key);
      if (!found) throw new Error('Committed eligible line has no source coverage');
      found.eligible_lines += 1;
    }
  }
  const coverageRows = [...coverage.values()];
  // Group currency EUR (decision 37): each line at the rate of its order date.
  const rates = await loadRates(db, load_id);
  const eur = rates && eurBuild(rates, load_id, 'committed');
  const stored = !eur ? entries : entries.map((entry) => ({
    ...entry, ...eurLine(eur, entry.company_code, {
      local: entry.amount_local, currency_local: entry.currency_local, document: entry.amount_document,
      currency_document: entry.currency_document,
    }, { date: entry.document_date, source: 'order' }),
  }));
  await db.tx(async (tx: any) => {
    if (stored.length) await tx.run(INSERT.into('jod.core.CommittedLines').entries(stored));
    const used = eur?.ratesUsed() ?? [];
    const gaps = eur?.gaps() ?? [];
    if (used.length) await tx.run(INSERT.into('jod.core.EurRatesUsed').entries(used));
    if (gaps.length) await tx.run(INSERT.into('jod.core.EurGaps').entries(gaps));
    if (coverageRows.length) await tx.run(INSERT.into('jod.core.CommittedCoverage').entries(coverageRows));
    // Lines the ledger could not value: kept as counts per company and reason, never dropped silently.
    const notes = ledgerNotes(load_id, 'committed', ledger.excluded);
    if (notes.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(notes));
    const data = ledgerDataNotes(load_id, 'committed', ledger.excluded, ledger.orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  // Record level exception report, after the build transaction and keyed by the run (§11.1 #4, §12).
  await persistLedgerProblems(db, options.run_id, 'committed', ledger.excluded, ledger.orphanRecords);
  return listed;
}
