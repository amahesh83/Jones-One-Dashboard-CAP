import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import type { ControlTotal } from './invoiced.ts';
import { allocatePlanned, type AllocatedShare, type AllocationOptions, type PlannedLine } from './measures/allocation.ts';

export const MAX_ALLOCATION_ROWS = 100_000;
export type AllocationSourceLine = Omit<PlannedLine, 'shares'> & { category: string };
export type AllocationAccountRow = PlannedLine['shares'][number] & Pick<PlannedLine, 'company_code' | 'document_key' | 'line_key'>;
type AccountShares = PlannedLine['shares'];
export type AllocationControls = {
  companies: Array<{ company_code: string; source_line_count: number; account_row_count: number }>;
  source_totals: ControlTotal[];
};
export type AllocationPublication = {
  lines: Array<AllocatedShare & { category: string }>;
  coverage: Array<{ load_id: string; company_code: string; source_line_count: number; account_row_count: number }>;
  groups: Array<{ load_id: string; company_code: string; basis: 'DOCUMENT'|'LOCAL'; currency: string; category: string;
    source_line_count: number; allocated_share_count: number; unassigned_line_count: number;
    source_total: string; allocated_total: string }>;
  source_totals: ControlTotal[];
};

const baseKey = (row: Pick<PlannedLine, 'company_code' | 'document_key' | 'line_key'>) =>
  JSON.stringify([row.company_code, row.document_key, row.line_key]);
const lineKey = (row: Pick<PlannedLine, 'company_code' | 'document_key' | 'line_key' | 'basis'>) =>
  JSON.stringify([row.company_code, row.document_key, row.line_key, row.basis]);
const groupKey = (row: Pick<AllocationSourceLine, 'company_code' | 'basis' | 'currency' | 'category'>) =>
  JSON.stringify([row.company_code, row.basis, row.currency, row.category]);

function validateControls(lines: AllocationSourceLine[], accounts: AllocationAccountRow[], controls: AllocationControls): void {
  if (!Array.isArray(lines) || !Array.isArray(accounts) || !controls || !Array.isArray(controls.companies) ||
    !Array.isArray(controls.source_totals) || !lines.length) throw new Error('Allocation source lines and controls are required');
  if (lines.length + accounts.length > MAX_ALLOCATION_ROWS) throw new Error('Allocation inputs exceed the row limit');
  const companyLines = new Map<string, Set<string>>();
  const lineKeys = new Set<string>();
  for (const line of lines) {
    if (typeof line.company_code !== 'string' || !/^[A-Za-z0-9]{1,4}$/.test(line.company_code) ||
      typeof line.document_key !== 'string' || !line.document_key || line.document_key.length > 10 ||
      typeof line.line_key !== 'string' || !line.line_key || line.line_key.length > 5 ||
      typeof line.category !== 'string' || !line.category || line.category.length > 24 ||
      !['DOCUMENT', 'LOCAL'].includes(line.basis) || typeof line.currency !== 'string' || !/^[A-Z]{3}$/.test(line.currency)) {
      throw new Error('Invalid selected allocation line');
    }
    if (lineKeys.has(lineKey(line))) throw new Error('Selected allocation line is duplicated');
    lineKeys.add(lineKey(line));
    const found = companyLines.get(line.company_code) ?? new Set<string>();
    found.add(baseKey(line));
    companyLines.set(line.company_code, found);
  }
  const companyAccounts = new Map<string, number>();
  const accountsByLine = new Map<string, AccountShares>();
  for (const account of accounts) {
    if (typeof account.company_code !== 'string' || typeof account.document_key !== 'string' ||
      typeof account.line_key !== 'string' || typeof account.account_line !== 'string' ||
      typeof account.distribution !== 'string' || typeof account.share !== 'string' ||
      typeof account.cost_center !== 'string' || typeof account.wbs_element !== 'string' || typeof account.gl_account !== 'string') {
      throw new Error('Invalid canonical allocation account row');
    }
    const key = baseKey(account);
    if (!companyLines.get(account.company_code)?.has(key)) throw new Error('Allocation account row has no selected PO line');
    const found = accountsByLine.get(key) ?? [];
    found.push({ account_line: account.account_line, distribution: account.distribution, share: account.share,
      cost_center: account.cost_center, wbs_element: account.wbs_element, gl_account: account.gl_account });
    accountsByLine.set(key, found);
    companyAccounts.set(account.company_code, (companyAccounts.get(account.company_code) ?? 0) + 1);
  }
  const controlsByCompany = new Map<string, AllocationControls['companies'][number]>();
  for (const control of controls.companies) {
    if (!/^[A-Za-z0-9]{1,4}$/.test(control.company_code) || controlsByCompany.has(control.company_code) ||
      !Number.isSafeInteger(control.source_line_count) || control.source_line_count < 0 ||
      !Number.isSafeInteger(control.account_row_count) || control.account_row_count < 0) throw new Error('Invalid allocation source control');
    controlsByCompany.set(control.company_code, control);
  }
  if (controlsByCompany.size !== companyLines.size) throw new Error('Allocation controls must cover every source company');
  for (const [company, selected] of companyLines) {
    const control = controlsByCompany.get(company);
    if (!control || control.source_line_count !== selected.size || control.account_row_count !== (companyAccounts.get(company) ?? 0)) {
      throw new Error('Allocation source line or account row controls do not reconcile');
    }
  }
}

function sourceTotals(lines: AllocationSourceLine[], options: AllocationOptions): ControlTotal[] {
  const groups = new Map<string, ControlTotal>();
  for (const line of lines) {
    const key = JSON.stringify([line.company_code, line.basis, line.currency]);
    const found = groups.get(key) ?? { company_code: line.company_code, period: 'ALL', basis: line.basis,
      currency: line.currency, lines: 0, total: '0' };
    found.lines += 1;
    found.total = toFixedDecimal(addDecimal(parseDecimal(found.total), parseDecimal(line.amount)), options.currency_decimals[line.currency]);
    groups.set(key, found);
  }
  return [...groups.values()].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

function sameTotals(actual: ControlTotal[], expected: ControlTotal[]): boolean {
  const canonical = (rows: ControlTotal[]) => rows.map((row) => ({ company_code: row.company_code,
    period: row.period, basis: row.basis, currency: row.currency, lines: Number(row.lines),
    total: toFixedDecimal(parseDecimal(row.total), 9) }))
    .sort((a, b) => JSON.stringify([a.company_code, a.period, a.basis, a.currency])
      .localeCompare(JSON.stringify([b.company_code, b.period, b.basis, b.currency])));
  return JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected));
}

function aggregate(lines: AllocationPublication['lines'], selected: AllocationSourceLine[], load_id: string): AllocationPublication['groups'] {
  const groups = new Map<string, AllocationPublication['groups'][number]>();
  const shares = new Map<string, number>();
  const unassigned = new Map<string, number>();
  for (const row of lines) {
    const key = groupKey(row);
    const group = groups.get(key) ?? { load_id, company_code: row.company_code, basis: row.basis, currency: row.currency,
      category: row.category, source_line_count: 0, allocated_share_count: 0, unassigned_line_count: 0,
      source_total: '0', allocated_total: '0' };
    group.allocated_share_count += 1;
    group.allocated_total = toFixedDecimal(addDecimal(parseDecimal(group.allocated_total), parseDecimal(row.amount)), 9);
    groups.set(key, group);
    shares.set(key, (shares.get(key) ?? 0) + 1);
    if (!row.account_line) unassigned.set(key, (unassigned.get(key) ?? 0) + 1);
  }
  for (const line of selected) {
    const key = groupKey(line);
    const group = groups.get(key) ?? { load_id, company_code: line.company_code, basis: line.basis, currency: line.currency,
      category: line.category, source_line_count: 0, allocated_share_count: 0, unassigned_line_count: 0,
      source_total: '0', allocated_total: '0' };
    group.source_line_count += 1;
    group.source_total = toFixedDecimal(addDecimal(parseDecimal(group.source_total), parseDecimal(line.amount)), 9);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    group.allocated_share_count = shares.get(key) ?? 0;
    group.unassigned_line_count = unassigned.get(key) ?? 0;
    if (group.source_total !== group.allocated_total) {
      throw new Error('Allocation shares do not reconcile to selected lines');
    }
  }
  return [...groups.values()].sort((a, b) => groupKey(a).localeCompare(groupKey(b)));
}

export async function buildAllocation(db: any, load_id: string, lines: AllocationSourceLine[], accounts: AllocationAccountRow[],
  options: AllocationOptions, controls: AllocationControls): Promise<AllocationPublication> {
  const { SELECT, INSERT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Allocation currently accepts synthetic canonical inputs only');
  validateControls(lines, accounts, controls);
  if (!options || options.rounding !== 'HALF_EVEN' || !options.currency_decimals) throw new Error('Allocation settings are required');
  for (const line of lines) {
    const places = options.currency_decimals[line.currency];
    if (!Number.isInteger(places) || places < 0 || places > 9) throw new Error('Allocation currency precision is required');
  }
  if (!sameTotals(sourceTotals(lines, options), controls.source_totals)) throw new Error('Allocation source totals do not reconcile');
  const accountsByLine = new Map<string, AccountShares>();
  for (const account of accounts) {
    const key = baseKey(account);
    const found = accountsByLine.get(key) ?? [];
    found.push({ account_line: account.account_line, distribution: account.distribution, share: account.share,
      cost_center: account.cost_center, wbs_element: account.wbs_element, gl_account: account.gl_account });
    accountsByLine.set(key, found);
  }
  const planned: PlannedLine[] = lines.map((line) => ({ ...line, shares: accountsByLine.get(baseKey(line)) ?? [] }));
  const byLine = new Map(lines.map((line) => [lineKey(line), line]));
  const allocated = allocatePlanned(planned, options).map((row) => {
    const source = byLine.get(lineKey(row));
    if (!source) throw new Error('Allocation output has no selected source line');
    return { ...row, category: source.category };
  });
  if (allocated.length > MAX_ALLOCATION_ROWS) throw new Error('Allocation output exceeds the row limit');
  const coverage = controls.companies.map((row) => ({ load_id, ...row }))
    .sort((a, b) => a.company_code.localeCompare(b.company_code));
  const groups = aggregate(allocated, lines, load_id);
  const publication = { lines: allocated, coverage, groups, source_totals: controls.source_totals };
  await db.tx(async (tx: any) => {
    const asLine = allocated.map((row) => ({ load_id, ...row }));
    if (asLine.length) await tx.run(INSERT.into('jod.core.AllocationLines').entries(asLine));
    if (coverage.length) await tx.run(INSERT.into('jod.core.AllocationCoverage').entries(coverage));
    if (groups.length) await tx.run(INSERT.into('jod.core.AllocationGroups').entries(groups));
  });
  return publication;
}
