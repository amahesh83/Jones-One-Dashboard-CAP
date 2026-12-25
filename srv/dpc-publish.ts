import cds from '@sap/cds';
import { sameAmount, type ControlTotal } from './invoiced.ts';
import { publishMeasure, rollbackMeasure, stageMeasure, type Staged } from './publish.ts';
import { persistMeasureExceptions, withMarkers } from './measure-exceptions.ts';
import type { DpcPublication } from './core-dpc.ts';
import { stageChainsEur } from './eur-dpc.ts';

export interface DpcStageOptions {
  /** The run driving this job, when there is one: its LIST records go to jod.load.RunProblems. */
  run_id?: string;
}

const withoutLoad = (row: any): any => { const { load_id: _load, ...rest } = row; return rest; };
const rowKeyOf = (row: any, keyFields: string[]): string => keyFields.map((field) => String(row[field] ?? '')).join('\u0000');
const rowLabel = (row: any): string => [row.company_code, row.currency].filter((part) => part != null && part !== '').join('/') || '(row)';

/**
 * Compares stored rows with the calculated rows by their key fields, never by serialized order: a
 * database may return the same columns in another order (HANA does), and a JSON sort then misaligns
 * identical rows. Returns null when equal, else a plain description naming only row labels, field
 * names and counts - never amounts or source keys.
 */
export function compareRows(actual: any[], expected: any[], decimalFields: string[], keyFields: string[]): string | null {
  if (actual.length !== expected.length) return `row count differs (stored ${actual.length}, calculated ${expected.length})`;
  const stored = new Map<string, any>();
  for (const raw of actual) {
    const row = withoutLoad(raw); const key = rowKeyOf(row, keyFields);
    if (stored.has(key)) return `duplicate stored row for ${rowLabel(row)}`;
    stored.set(key, row);
  }
  const fieldsDiffer = new Map<string, number>();
  for (const raw of expected) {
    const row = withoutLoad(raw); const key = rowKeyOf(row, keyFields); const other = stored.get(key);
    if (!other) return `stored rows are missing ${rowLabel(row)}`;
    stored.delete(key);
    const expectedFields = Object.keys(row).sort(); const storedFields = Object.keys(other).sort();
    if (expectedFields.length !== storedFields.length || expectedFields.some((field, index) => field !== storedFields[index])) {
      return `field set differs for ${rowLabel(row)}`;
    }
    for (const field of expectedFields) {
      const same = decimalFields.includes(field)
        ? row[field] == null || other[field] == null ? row[field] == null && other[field] == null
          : sameAmount(String(other[field]), String(row[field]))
        : String(other[field] ?? '') === String(row[field] ?? '');
      if (!same) fieldsDiffer.set(field, (fieldsDiffer.get(field) ?? 0) + 1);
    }
  }
  if (stored.size) return `stored rows contain ${stored.size} unexpected row(s)`;
  if (fieldsDiffer.size) return `fields differ: ${[...fieldsDiffer].map(([field, count]) => `${field} (${count})`).join(', ')}`;
  return null;
}

function totals(source: DpcPublication['source_counts'], period: string): ControlTotal[] {
  return source.map((row) => ({ company_code: row.company_code, period, basis: 'COVERAGE',
    currency: 'XXX', lines: row.chain_rows + row.document_rows + row.segment_rows, total: '0' })) as unknown as ControlTotal[];
}

function expectedGroups(load_id: string, groups: DpcPublication['groups'], adjustedControls: DpcPublication['adjusted_controls']) {
  const adjustedByKey = new Map(adjustedControls.map((row) => [`${row.company}/${row.currency}/${row.account}`, row]));
  const adjusted = (company: string, currency: string, account: 'awaiting_release' | 'retention_held') => {
    const row = adjustedByKey.get(`${company}/${currency}/${account}`);
    if (!row) throw new Error(`DPC adjusted control missing for ${company}/${currency}/${account}`);
    return row;
  };
  return groups.map((row) => ({ load_id, company_code: row.company, currency: row.currency,
    certified_period: row.certified_period, certified_running_total: row.certified_running_total,
    awaiting_release: row.awaiting_release, released: row.released, payable: row.payable, retention_held: row.retention_held,
    paid: row.paid, still_to_pay: row.still_to_pay, reconciliation_verdict: row.reconciliation.verdict,
    awaiting_ledger: row.reconciliation.awaiting_release.ledger, awaiting_control: row.reconciliation.awaiting_release.control,
    awaiting_difference: row.reconciliation.awaiting_release.difference, awaiting_verdict: row.reconciliation.awaiting_release.verdict,
    awaiting_adjustment: adjusted(row.company, row.currency, 'awaiting_release').adjustment,
    awaiting_adjusted_control: adjusted(row.company, row.currency, 'awaiting_release').adjusted_control,
    awaiting_adjusted_difference: adjusted(row.company, row.currency, 'awaiting_release').adjusted_difference,
    awaiting_adjusted_verdict: adjusted(row.company, row.currency, 'awaiting_release').verdict,
    retention_ledger: row.reconciliation.retention_held.ledger, retention_control: row.reconciliation.retention_held.control,
    retention_difference: row.reconciliation.retention_held.difference, retention_verdict: row.reconciliation.retention_held.verdict,
    retention_adjustment: adjusted(row.company, row.currency, 'retention_held').adjustment,
    retention_adjusted_control: adjusted(row.company, row.currency, 'retention_held').adjusted_control,
    retention_adjusted_difference: adjusted(row.company, row.currency, 'retention_held').adjusted_difference,
    retention_adjusted_verdict: adjusted(row.company, row.currency, 'retention_held').verdict }));
}
function expectedChains(load_id: string, chains: DpcPublication['chains'], period_through: string) {
  return chains.map((row) => ({ load_id, company_code: row.company, currency: row.currency, chain_id: row.chain,
    purchase_order: row.purchase_order, purchase_order_item: row.purchase_order_item, vendor_code: row.vendor,
    flags: JSON.stringify(row.flags), certified_period: row.certified_period, certified_running_total: row.certified_running_total,
    awaiting_release: row.awaiting_release, released: row.released, payable: row.payable, retention_held: row.retention_held,
    paid: row.paid, still_to_pay: row.still_to_pay, eur_original_currency: row.currency, eur_date: period_through }));
}
function expectedGroupKeys(load_id: string, groups: DpcPublication['groups']) {
  return groups.flatMap((row) => row.contributing_row_keys.map((row_key) => ({
    load_id, company_code: row.company, currency: row.currency, row_key,
  })));
}
function expectedChainKeys(load_id: string, chains: DpcPublication['chains']) {
  return chains.flatMap((row) => row.contributing_row_keys.map((row_key) => ({
    load_id, company_code: row.company, currency: row.currency, chain_id: row.chain, row_key,
  })));
}

export async function stageDpc(db: any, load_id: string, expected: DpcPublication, options: DpcStageOptions = {}): Promise<Staged> {
  const { SELECT } = (cds as any).ql;
  const exceptions = expected.exceptions ?? [];
  await persistMeasureExceptions(db, { run_id: options.run_id, load_id, measure: 'down-payment-chains' }, exceptions);
  // DpcCoverage and the source counts stay raw: the listed rows exchange a count-only marker on both sides
  // (withMarkers), so the equation includes them without pretending a raw source row was not loaded.
  const expectedTotals = withMarkers(totals(expected.source_counts, expected.windows.period.from.slice(0, 7)), exceptions, 'total');
  const staged = await stageMeasure(db, 'down-payment-chains', load_id,
    expectedTotals, async () => {
      const [coverage, groups, chains, groupKeys, chainKeys] = await Promise.all([
        db.run(SELECT.from('jod.core.DpcCoverage').where({ load_id })),
        db.run(SELECT.from('jod.core.DpcGroups').where({ load_id })),
        db.run(SELECT.from('jod.core.DpcChains').where({ load_id })),
        db.run(SELECT.from('jod.core.DpcGroupKeys').where({ load_id })),
        db.run(SELECT.from('jod.core.DpcChainKeys').where({ load_id })),
      ]);
      const expectedCoverage = expected.source_counts.map((row) => ({ company_code: row.company_code,
        period_from: expected.windows.period.from, period_through: expected.windows.period.through,
        running_from: expected.windows.running_total.from, running_through: expected.windows.running_total.through,
        chain_rows: row.chain_rows, document_rows: row.document_rows, segment_rows: row.segment_rows }));
      const actualCoverage = coverage.map((row: any) => ({ company_code: row.company_code,
        period_from: String(row.period_from).slice(0, 10), period_through: String(row.period_through).slice(0, 10),
        running_from: String(row.running_from).slice(0, 10), running_through: String(row.running_through).slice(0, 10),
        chain_rows: Number(row.chain_rows), document_rows: Number(row.document_rows), segment_rows: Number(row.segment_rows) }));
      const coverageProblem = compareRows(actualCoverage, expectedCoverage, [], ['company_code']);
      if (coverageProblem) throw new Error(`DPC source coverage or windows do not match: ${coverageProblem}`);
      const groupsProblem = compareRows(groups, expectedGroups(load_id, expected.groups, expected.adjusted_controls), ['certified_period', 'certified_running_total',
        'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay', 'awaiting_ledger',
        'awaiting_control', 'awaiting_difference', 'awaiting_adjustment', 'awaiting_adjusted_control', 'awaiting_adjusted_difference',
        'retention_ledger', 'retention_control', 'retention_difference', 'retention_adjustment', 'retention_adjusted_control',
        'retention_adjusted_difference'], ['company_code', 'currency']);
      if (groupsProblem) throw new Error(`DPC groups or reconciliation diagnostics do not match the calculated result: ${groupsProblem}`);
      const chainsProblem = compareRows(chains, expectedChains(load_id, expected.chains, expected.windows.period.through), ['certified_period', 'certified_running_total',
        'awaiting_release', 'released', 'payable', 'retention_held', 'paid', 'still_to_pay'], ['company_code', 'currency', 'chain_id']);
      if (chainsProblem) throw new Error(`DPC chain rows do not match the calculated result: ${chainsProblem}`);
      const groupKeysProblem = compareRows(groupKeys, expectedGroupKeys(load_id, expected.groups), [], ['company_code', 'currency', 'row_key']);
      if (groupKeysProblem) throw new Error(`DPC group contributing row keys do not match the calculated result: ${groupKeysProblem}`);
      const chainKeysProblem = compareRows(chainKeys, expectedChainKeys(load_id, expected.chains), [], ['company_code', 'currency', 'chain_id', 'row_key']);
      if (chainKeysProblem) throw new Error(`DPC chain contributing row keys do not match the calculated result: ${chainKeysProblem}`);
      const actualTotals = totals(coverage.map((row: any) => ({ company_code: row.company_code, chain_rows: Number(row.chain_rows),
        document_rows: Number(row.document_rows), segment_rows: Number(row.segment_rows) })),
      String(coverage[0]?.period_from ?? expected.windows.period.from).slice(0, 7));
      return withMarkers(actualTotals, exceptions, 'total');
    });
  await stageChainsEur(db, load_id, staged.version);
  return staged;
}

export const publishDpc = (db: any, version: number): Promise<void> => publishMeasure(db, 'down-payment-chains', version);
export const rollbackDpc = (db: any): Promise<number> => rollbackMeasure(db, 'down-payment-chains');
