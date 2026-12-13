import cds from '@sap/cds';
import { calculateInvoiceTiming, MAX_INVOICE_ROWS } from './measures/timing.ts';

export type TimingPairInput = {
  company_code: string;
  pair_key: string;
  received_date: string | null;
  invoice_date: string | null;
};
export type TimingSourceControl = {
  company_code: string;
  source_invoice_count: number;
  ambiguous_invoices: number;
};
export type TimingPublication = {
  coverage: Array<{ load_id: string; company_code: string; source_invoice_count: number; pair_rows: number; ambiguous_invoices: number }>;
  groups: Array<{ load_id: string; company_code: string; metric_revision: string; definition: string; status: string;
    measured: number; unknown: number; ambiguous_invoices: number; median_days: string | null; exception_count: number;
    earliest_exception_days: number | null; latest_exception_days: number | null }>;
};

const date = (value: unknown, field: string): string | null => {
  if (value === null) return null;
  if (value === '00000000') return value;
  const timestamp = typeof value === 'string' ? Date.parse(`${value}T00:00:00.000Z`) : Number.NaN;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isSafeInteger(timestamp) ||
    new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error(`Timing ${field} must be an ISO date or null`);
  }
  return value;
};

export async function buildTiming(db: any, load_id: string, pairs: TimingPairInput[], controls: TimingSourceControl[]): Promise<TimingPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Timing publication currently accepts synthetic loads only');
  if (!Array.isArray(pairs) || !Array.isArray(controls) || !controls.length) throw new Error('Timing pairs and source coverage are required');
  const controlByCompany = new Map<string, TimingSourceControl>();
  let sourceTotal = 0;
  for (const control of controls) {
    if (!/^[A-Z0-9]{1,4}$/.test(control.company_code) || controlByCompany.has(control.company_code) ||
      !Number.isSafeInteger(control.source_invoice_count) || control.source_invoice_count < 0 ||
      !Number.isSafeInteger(control.ambiguous_invoices) || control.ambiguous_invoices < 0 ||
      control.ambiguous_invoices > control.source_invoice_count) throw new Error('Invalid Timing source control');
    sourceTotal += control.source_invoice_count;
    if (sourceTotal > MAX_INVOICE_ROWS) throw new Error('Timing source population exceeds the row limit');
    controlByCompany.set(control.company_code, control);
  }
  if (pairs.length > MAX_INVOICE_ROWS || pairs.length > sourceTotal) {
    throw new Error('Timing pair rows exceed the declared source population or row limit');
  }
  const companies = await db.run(SELECT.from('jod.raw.T001').where({ load_id, source: load.source, MANDT: load.client }));
  const available = new Set<string>(companies.map((row: any) => String(row.BUKRS)));
  if (available.size !== controlByCompany.size || [...available].some((company) => !controlByCompany.has(company))) {
    throw new Error('Timing source coverage must include every company in the load');
  }
  const pairByCompany = new Map<string, TimingPairInput[]>();
  const keys = new Set<string>();
  for (const input of pairs) {
    const control = controlByCompany.get(input.company_code);
    if (!control || typeof input.pair_key !== 'string' || !input.pair_key.trim() || input.pair_key.length > 128) throw new Error('Timing pair has invalid company or key');
    const key = JSON.stringify([input.company_code, input.pair_key]);
    if (keys.has(key)) throw new Error('Timing pair key is duplicated');
    keys.add(key);
    const row = { ...input, received_date: date(input.received_date, 'receipt date'), invoice_date: date(input.invoice_date, 'invoice date') };
    const found = pairByCompany.get(input.company_code) ?? [];
    found.push(row);
    pairByCompany.set(input.company_code, found);
  }
  const coverage: TimingPublication['coverage'] = [];
  const groups: TimingPublication['groups'] = [];
  for (const [company_code, control] of controlByCompany) {
    const companyPairs = pairByCompany.get(company_code) ?? [];
    if (companyPairs.length + control.ambiguous_invoices !== control.source_invoice_count) throw new Error('Timing source coverage does not reconcile');
    const result = calculateInvoiceTiming(companyPairs.map((row) => [row.received_date, row.invoice_date] as const), control.ambiguous_invoices);
    if (result.measured + result.unknown !== companyPairs.length || result.measured + result.unknown + result.ambiguous_invoices !== control.source_invoice_count) {
      throw new Error('Timing result does not reconcile to source coverage');
    }
    coverage.push({ load_id, company_code, source_invoice_count: control.source_invoice_count,
      pair_rows: companyPairs.length, ambiguous_invoices: control.ambiguous_invoices });
    groups.push({ load_id, company_code, metric_revision: result.metric_revision, definition: result.definition,
      status: result.status, measured: result.measured, unknown: result.unknown, ambiguous_invoices: result.ambiguous_invoices,
      median_days: result.median_days, exception_count: result.exception_count,
      earliest_exception_days: result.earliest_exception_days, latest_exception_days: result.latest_exception_days });
  }
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.core.TimingCoverage').entries(coverage));
    await tx.run(INSERT.into('jod.core.TimingGroups').entries(groups));
  });
  return { coverage, groups };
}
