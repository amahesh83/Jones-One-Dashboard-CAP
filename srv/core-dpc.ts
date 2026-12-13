import cds from '@sap/cds';
import { calculateDownPaymentChains, type DpcWindow } from './measures/downPaymentChains.ts';
import { compareDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';

type Counts = { company_code: string; chain_rows: number; document_rows: number; segment_rows: number };
type Inputs = { windows: DpcWindow; source_counts: Counts[]; fi_controls?: Record<string, string | undefined>[] };
type DpcResult = ReturnType<typeof calculateDownPaymentChains>;
const AMOUNTS = ['certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay'] as const;
const validDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const json = (value: unknown, width: number, field: string): string => {
  const result = JSON.stringify(value);
  if (Buffer.byteLength(result, 'utf8') > width) throw new Error(`DPC ${field} exceeds storage width`);
  return result;
};

function validateWindows(windows: DpcWindow): void {
  const { period, running_total: running } = windows;
  if (![period.from, period.through, running.from, running.through].every(validDay) ||
    period.from > period.through || running.from > period.from || running.through !== period.through) {
    throw new Error('DPC windows must be valid, the running total cannot start after the period, and both must end together');
  }
}

export async function buildDpc(db: any, load_id: string, inputs: Inputs): Promise<DpcResult> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('DPC publication currently accepts synthetic loads only');
  validateWindows(inputs.windows);
  const companies = [...new Set(inputs.source_counts.map((row) => row.company_code))].sort();
  if (!companies.length || companies.length !== inputs.source_counts.length ||
    inputs.source_counts.some((row) => !/^[A-Z0-9]{1,4}$/.test(row.company_code) ||
      [row.chain_rows, row.document_rows, row.segment_rows].some((n) => !Number.isInteger(n) || n < 0))) {
    throw new Error('DPC source coverage must give unique companies and nonnegative integer row counts');
  }
  const clientRows = (table: string) => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, source: 'synthetic', MANDT: load.client }));
  const [companiesRaw, placesRaw, chainsRaw, documentsRaw, segmentsRaw] = await Promise.all([
    clientRows('T001'), db.run(SELECT.from('jod.raw.TCURX').where({ load_id, source: 'synthetic' })),
    clientRows('SAPPCE_TDPC01'), clientRows('SAPPCE_TDPC20'), clientRows('SAPPCE_TDPC21'),
  ]);
  const companyRows = companiesRaw.filter((row: any) => companies.includes(row.BUKRS));
  if (new Set(companyRows.map((row: any) => row.BUKRS)).size !== companies.length) throw new Error('DPC source coverage names an unknown company');
  const selected = (rows: any[]) => rows.filter((row) => companies.includes(row.BUKRS));
  const chains = selected(chainsRaw); const documents = selected(documentsRaw); const segments = selected(segmentsRaw);
  for (const expected of inputs.source_counts) {
    const count = (rows: any[]) => rows.filter((row) => row.BUKRS === expected.company_code).length;
    if (count(chains) !== expected.chain_rows || count(documents) !== expected.document_rows || count(segments) !== expected.segment_rows) {
      throw new Error(`DPC source coverage does not match for ${expected.company_code}`);
    }
  }
  const places = new Map<string, number>(placesRaw.map((row: any) => [String(row.CURRKEY), Number(row.CURRDEC)] as [string, number]));
  for (const row of segments) {
    if (!/^[A-Z]{3,5}$/.test(row.CURRENCY)) throw new Error('DPC currency is missing or invalid');
    const precision = places.get(row.CURRENCY) ?? 2;
    if (!Number.isInteger(precision) || precision < 0 || precision > 6) throw new Error('DPC currency precision is invalid');
  }
  const result = calculateDownPaymentChains(chains, documents, segments, inputs.windows, inputs.fi_controls ?? []);
  for (const row of [...result.groups, ...result.chains]) for (const field of AMOUNTS) {
    const value = parseDecimal(row[field]);
    const precision = places.get(row.currency) ?? 2;
    if (compareDecimal(value, parseDecimal(toFixedDecimal(value, precision))) !== 0) {
      throw new Error(`DPC ${field} exceeds currency precision`);
    }
  }
  const coverage = inputs.source_counts.map((row) => ({ load_id, ...row,
    period_from: inputs.windows.period.from, period_through: inputs.windows.period.through,
    running_from: inputs.windows.running_total.from, running_through: inputs.windows.running_total.through }));
  const groupRows = result.groups.map((row) => ({ load_id, company_code: row.company, currency: row.currency,
    certified_period: row.certified_period, certified_running_total: row.certified_running_total,
    awaiting_release: row.awaiting_release, released: row.released, payable: row.payable, retention_held: row.retention_held,
    paid: row.paid, still_to_pay: row.still_to_pay, reconciliation_verdict: row.reconciliation.verdict,
    awaiting_ledger: row.reconciliation.awaiting_release.ledger, awaiting_control: row.reconciliation.awaiting_release.control,
    awaiting_difference: row.reconciliation.awaiting_release.difference, awaiting_verdict: row.reconciliation.awaiting_release.verdict,
    retention_ledger: row.reconciliation.retention_held.ledger, retention_control: row.reconciliation.retention_held.control,
    retention_difference: row.reconciliation.retention_held.difference, retention_verdict: row.reconciliation.retention_held.verdict,
    contributing_row_keys: json(row.contributing_row_keys, 5000, 'group row keys') }));
  const chainRows = result.chains.map((row) => ({ load_id, company_code: row.company, currency: row.currency, chain_id: row.chain,
    purchase_order: row.purchase_order, purchase_order_item: row.purchase_order_item, vendor_code: row.vendor,
    flags: json(row.flags, 4000, 'flags'), ...Object.fromEntries(AMOUNTS.map((field) => [field, row[field]])),
    contributing_row_keys: json(row.contributing_row_keys, 5000, 'chain row keys') }));
  await db.tx(async (tx: any) => {
    if (coverage.length) await tx.run(INSERT.into('jod.core.DpcCoverage').entries(coverage));
    if (groupRows.length) await tx.run(INSERT.into('jod.core.DpcGroups').entries(groupRows));
    if (chainRows.length) await tx.run(INSERT.into('jod.core.DpcChains').entries(chainRows));
  });
  return result;
}

export type DpcPublication = DpcResult & { source_counts: Counts[]; windows: DpcWindow };
