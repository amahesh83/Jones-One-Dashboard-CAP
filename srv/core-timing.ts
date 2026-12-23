import cds from '@sap/cds';
import { knownSource } from './load-source.ts';
import { distinctNumbers, inBlocks } from './raw-blocks.ts';
import { calculateInvoiceTiming, invoiceLag } from './measures/timing.ts';
import { addTo } from './group.ts';

export type TimingPairInput = {
  company_code: string;
  pair_key: string;
  received_date: string | null;
  invoice_date: string | null;
  // The invoice line's own keys in EKBE; left out where a pair is given without them.
  document_key?: string;
  line_key?: string;
  account_key?: string;
  fiscal_year?: string;
  document_number?: string;
  document_item?: string;
};
export type TimingPairRow = {
  load_id: string; company_code: string; pair_key: string; document_key: string | null; line_key: string | null;
  account_key: string | null; fiscal_year: string | null; document_number: string | null; document_item: string | null;
  received_date: string | null; invoice_date: string | null; days: number | null;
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
  pairs: TimingPairRow[];
};

// An empty SAP date is no date: the column holds null, as the figures already count it as unknown.
const stored = (value: string | null): string | null => (value === '00000000' ? null : value);
const PAIR_BLOCK = 5000;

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
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Timing publication currently accepts synthetic loads only');
  return writeTiming(db, load, pairs, controls);
}

async function writeTiming(db: any, load: any, pairs: TimingPairInput[], controls: TimingSourceControl[]): Promise<TimingPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const load_id: string = load.load_id;
  if (!Array.isArray(pairs) || !Array.isArray(controls) || !controls.length) throw new Error('Timing pairs and source coverage are required');
  const controlByCompany = new Map<string, TimingSourceControl>();
  let sourceTotal = 0;
  for (const control of controls) {
    if (!/^[A-Z0-9]{1,4}$/.test(control.company_code) || controlByCompany.has(control.company_code) ||
      !Number.isSafeInteger(control.source_invoice_count) || control.source_invoice_count < 0 ||
      !Number.isSafeInteger(control.ambiguous_invoices) || control.ambiguous_invoices < 0 ||
      control.ambiguous_invoices > control.source_invoice_count) throw new Error('Invalid Timing source control');
    sourceTotal += control.source_invoice_count;
    controlByCompany.set(control.company_code, control);
  }
  if (pairs.length > sourceTotal) {
    throw new Error('Timing pair rows exceed the declared source population');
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
  const rows: TimingPairRow[] = [];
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
    for (const row of companyPairs) {
      rows.push({ load_id, company_code, pair_key: row.pair_key, document_key: row.document_key ?? null,
        line_key: row.line_key ?? null, account_key: row.account_key ?? null, fiscal_year: row.fiscal_year ?? null,
        document_number: row.document_number ?? null, document_item: row.document_item ?? null,
        received_date: stored(row.received_date), invoice_date: stored(row.invoice_date),
        days: invoiceLag(row.received_date, row.invoice_date).days });
    }
  }
  await db.tx(async (tx: any) => {
    await tx.run(INSERT.into('jod.core.TimingCoverage').entries(coverage));
    await tx.run(INSERT.into('jod.core.TimingGroups').entries(groups));
    for (const block of inBlocks(rows, PAIR_BLOCK)) await tx.run(INSERT.into('jod.core.TimingPairs').entries(block));
  });
  return { coverage, groups, pairs: rows };
}

export interface TimingSourceInvoices { company_code: string; invoices: number; ambiguous: number }
const isoDate = (sap: string): string => (sap === '00000000' ? sap : `${sap.slice(0, 4)}-${sap.slice(4, 6)}-${sap.slice(6, 8)}`);

/**
 * Invoice timing from the load's own purchase order history (EKBE): every invoice receipt (debit) posted in `year` is paired with the
 * single goods receipt (debit) of the same PO item; an item with several receipts is counted as ambiguous, one with none as unknown.
 * The source's invoice and ambiguous counts per company (outside the loaded rows) must match before anything is written.
 * A company the source lists no invoices for must have none here.
 */
export async function buildTimingFromLoad(db: any, load_id: string, year: string, source: TimingSourceInvoices[]): Promise<TimingPublication> {
  const { SELECT } = (cds as any).ql;
  if (!/^\d{4}$/.test(year)) throw new Error('Timing needs a four-digit year');
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const [headers, companies] = await Promise.all([
    db.run(SELECT.from('jod.raw.EKKO').columns('EBELN', 'BUKRS').where({ load_id, MANDT: load.client })),
    db.run(SELECT.from('jod.raw.T001').where({ load_id, MANDT: load.client })),
  ]);
  const companyOf = new Map<string, string>(headers.map((row: any) => [row.EBELN, row.BUKRS]));
  const itemKey = (row: any) => `${row.EBELN}\0${row.EBELP}`;
  const pairs: TimingPairInput[] = [];
  const ambiguous = new Map<string, number>();
  const total = new Map<string, number>();
  // Every rule here is per PO item, so the history is read per block of PO numbers (receipts and invoices only, debits only) and
  // only the columns used: memory holds one block, not all of EKPO and EKBE.
  const numbers = await distinctNumbers(db, 'EKBE', { load_id, MANDT: load.client, VGABE: { in: ['1', '2'] }, SHKZG: 'S' });
  for (const block of inBlocks(numbers)) {
    const [items, history] = await Promise.all([
      db.run(SELECT.from('jod.raw.EKPO').columns('EBELN', 'EBELP').where({ load_id, MANDT: load.client, EBELN: { in: block } })),
      db.run(SELECT.from('jod.raw.EKBE').columns('EBELN', 'EBELP', 'ZEKKN', 'GJAHR', 'BELNR', 'BUZEI', 'VGABE', 'SHKZG', 'BUDAT')
        .where({ load_id, MANDT: load.client, EBELN: { in: block }, VGABE: { in: ['1', '2'] }, SHKZG: 'S' })),
    ]);
    const known = new Set<string>(items.filter((row: any) => companyOf.has(row.EBELN)).map(itemKey));
    const receipts = new Map<string, string[]>();
    const invoices: any[] = [];
    for (const row of history) {
      if (!known.has(itemKey(row))) continue;
      if (row.VGABE === '1') addTo(receipts, itemKey(row), row.BUDAT);
      else if (row.VGABE === '2' && String(row.BUDAT).slice(0, 4) === year) invoices.push(row);
    }
    for (const row of invoices) {
      const company_code = companyOf.get(row.EBELN)!;
      total.set(company_code, (total.get(company_code) ?? 0) + 1);
      const gr = receipts.get(itemKey(row)) ?? [];
      if (gr.length > 1) { ambiguous.set(company_code, (ambiguous.get(company_code) ?? 0) + 1); continue; }
      pairs.push({ company_code, pair_key: JSON.stringify([row.EBELN, row.EBELP, row.ZEKKN, row.GJAHR, row.BELNR, row.BUZEI]),
        document_key: row.EBELN, line_key: row.EBELP, account_key: row.ZEKKN, fiscal_year: row.GJAHR,
        document_number: row.BELNR, document_item: row.BUZEI,
        received_date: gr.length ? isoDate(gr[0]) : null, invoice_date: isoDate(row.BUDAT) });
    }
  }
  // The source's counts, per company of the load; none listed means none expected.
  const given = new Map(source.map((row) => [row.company_code, row]));
  const controls: TimingSourceControl[] = companies.map((row: any) => {
    const found = given.get(row.BUKRS);
    return { company_code: row.BUKRS, source_invoice_count: Number(found?.invoices ?? 0), ambiguous_invoices: Number(found?.ambiguous ?? 0) };
  });
  const differ = controls.filter((c) => c.source_invoice_count !== (total.get(c.company_code) ?? 0) ||
    c.ambiguous_invoices !== (ambiguous.get(c.company_code) ?? 0)).map((c) => c.company_code);
  if (differ.length) throw new Error(`Timing invoice counts differ from the source for: ${differ.join(', ')}`);
  return writeTiming(db, load, pairs, controls);
}
