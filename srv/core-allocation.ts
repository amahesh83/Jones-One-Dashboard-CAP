import cds from '@sap/cds';
import { addDecimal, compareDecimal, parseDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import type { ControlTotal } from './invoiced.ts';
import { knownSource } from './load-source.ts';
import { openLedgerInput } from './core-open-commitment.ts';
import { ledgerNotes, type LedgerExclusion } from './po-ledger.ts';
import { ledgerDataNotes, persistLedgerProblems } from './po-reconciliation.ts';
import { accountAssignment, allocatePlanned, hasAccountAssignment, refusesBlankGlAccount, ACCOUNT_ASSIGNMENT_FIELDS, type AccountAssignment, type AllocatedShare, type AllocationOptions, type AllocationShare, type PlannedLine } from './measures/allocation.ts';
import { addTo } from './group.ts';
import { blankAccountKey, sapBlank } from './source-values.ts';
import { parseRawAmount } from './problem-values.ts';
import { COLUMN, eurBuild, eurLine, eurSource, loadRates } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';

/** EKKN-SAP column names to the carried account-assignment keys (owner decision 22 Dec 2026, widen EKKN). */
const EKKN_ASSIGNMENT_COLUMNS: Array<[string, keyof AccountAssignment]> = [
  ['ANLN1', 'anln1'], ['ANLN2', 'anln2'], ['AUFNR', 'aufnr'], ['NPLNR', 'nplnr'], ['PRCTR', 'prctr'],
  ['KOKRS', 'kokrs'], ['KBLNR', 'kblnr'], ['KBLPOS', 'kblpos'], ['PROJN', 'projn'], ['KSTRG', 'kstrg'],
  ['FIPOS', 'fipos'], ['FISTL', 'fistl'], ['GEBER', 'geber'], ['GRANT_NBR', 'grant_nbr'], ['FKBER', 'fkber'],
  ['LSTAR', 'lstar'], ['VBELN', 'vbeln'], ['VBELP', 'vbelp'], ['PRZNR', 'prznr'],
];

/** An account share's carried fields: blank all assignment keys when no assignment object is present. */
function shareFields(share: AllocationShare): Pick<AllocatedShare, 'cost_center' | 'wbs_element' | 'gl_account'> & AccountAssignment {
  const assigned = hasAccountAssignment(share);
  return { cost_center: assigned ? share.cost_center : '', wbs_element: assigned ? share.wbs_element : '',
    gl_account: share.gl_account, ...(assigned ? accountAssignment(share) : accountAssignment()) };
}

/** PO numbers per block of account-line reads. */
export const ACCOUNT_BLOCK = 2000;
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
      typeof account.cost_center !== 'string' || typeof account.wbs_element !== 'string' || typeof account.gl_account !== 'string' ||
      ACCOUNT_ASSIGNMENT_FIELDS.some((field) => account[field] != null && typeof account[field] !== 'string')) {
      throw new Error('Invalid canonical allocation account row');
    }
    const key = baseKey(account);
    if (!companyLines.get(account.company_code)?.has(key)) throw new Error('Allocation account row has no selected PO line');
    const found = accountsByLine.get(key) ?? [];
    found.push({ account_line: account.account_line, distribution: account.distribution, share: account.share,
      ...shareFields(account) });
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

const shareKey = (row: Pick<AllocatedShare, 'company_code' | 'document_key' | 'line_key' | 'account_line'>) =>
  JSON.stringify([row.company_code, row.document_key, row.line_key, row.account_line]);

// Group currency EUR (decision 37): each PO line at its order date, by the rule of Committed, then split over its
// account lines as the line itself is, so that the shares add up to the line. Null when the load holds no rates.
async function convert(db: any, load_id: string, planned: PlannedLine[], orderDates: Map<string, string>,
  allocated: AllocationPublication['lines'], split: (list: PlannedLine[]) => AllocatedShare[]) {
  const rates = await loadRates(db, load_id);
  if (!rates) return null;
  const eur = eurBuild(rates, load_id, 'allocation');
  const own = new Map(planned.map((line) => [lineKey(line), line]));
  const shareAmounts = new Map(allocated.map((row) => [JSON.stringify([shareKey(row), row.basis]), row.amount]));
  const lines = new Map<string, any>();
  for (const local of planned.filter((line) => line.basis === 'LOCAL')) {
    const document = own.get(lineKey({ ...local, basis: 'DOCUMENT' }))!;
    const amounts = { local: local.amount, currency_local: local.currency, document: document.amount, currency_document: document.currency };
    const source = eurSource(amounts);
    lines.set(baseKey(local), {
      row: {
        load_id, company_code: local.company_code, document_key: local.document_key, line_key: local.line_key,
        category: (local as AllocationSourceLine & PlannedLine).category,
        amount_document: document.amount, currency_document: document.currency,
        amount_local: local.amount, currency_local: local.currency,
        ...eurLine(eur, local.company_code, amounts, { date: orderDates.get(baseKey(local))!, source: 'order' }),
      },
      // The basis whose shares are the shares of the amount that was converted.
      basis: source.currency === local.currency && source.amount === local.amount ? 'LOCAL' : 'DOCUMENT',
    });
  }
  const parts = Object.fromEntries(RATE_TYPES.map((type) => {
    const converted = planned.filter((line) => line.basis === 'LOCAL' && lines.get(baseKey(line)).row[COLUMN[type]] !== null)
      .map((line) => ({ ...line, currency: 'EUR', amount: lines.get(baseKey(line)).row[COLUMN[type]] as string }));
    return [type, new Map(split(converted).map((share) => [shareKey(share), share.amount]))];
  }));
  const shares = new Map<string, Record<string, unknown>>();
  const groups = new Map<string, any>();
  const counted = new Set<string>();
  for (const share of allocated.filter((row) => row.basis === 'LOCAL')) {
    const { row, basis } = lines.get(baseKey(share));
    const values = Object.fromEntries(RATE_TYPES.map((type) => [COLUMN[type], parts[type].get(shareKey(share)) ?? null]));
    shares.set(shareKey(share), {
      ...values, eur_eurx_reason: row.eur_eurx_reason, eur_m_reason: row.eur_m_reason, eur_p_reason: row.eur_p_reason,
      eur_original: shareAmounts.get(JSON.stringify([shareKey(share), basis])), eur_original_currency: row.eur_original_currency,
      eur_date: row.eur_date, eur_date_source: row.eur_date_source,
    });
    for (const rate_type of RATE_TYPES) {
      const key = JSON.stringify([share.company_code, row.category, rate_type]);
      const group = groups.get(key) ?? { load_id, company_code: share.company_code, category: row.category, rate_type,
        amount: null, source_line_count: 0, allocated_share_count: 0, unassigned_line_count: 0, lines_without_rate: 0 };
      const value = values[COLUMN[rate_type]];
      if (value !== null) group.amount = toFixedDecimal(addDecimal(parseDecimal(group.amount ?? '0'), parseDecimal(value)), 2);
      group.allocated_share_count += 1;
      if (!share.account_line) group.unassigned_line_count += 1;
      const line = JSON.stringify([key, baseKey(share)]);
      if (!counted.has(line)) {
        counted.add(line);
        group.source_line_count += 1;
        if (row[COLUMN[rate_type]] === null) group.lines_without_rate += 1;
      }
      groups.set(key, group);
    }
  }
  return { shares, lines: [...lines.values()].map((line) => line.row), groups: [...groups.values()],
    used: eur.ratesUsed(), gaps: eur.gaps() };
}

export async function buildAllocation(db: any, load_id: string, lines: AllocationSourceLine[], accounts: AllocationAccountRow[],
  options: AllocationOptions, controls: AllocationControls): Promise<AllocationPublication> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  if (load.source !== 'synthetic') throw new Error('Allocation currently accepts synthetic canonical inputs only');
  return writeAllocation(db, load_id, lines, accounts, options, controls);
}

async function writeAllocation(db: any, load_id: string, lines: AllocationSourceLine[], accounts: AllocationAccountRow[],
  options: AllocationOptions, controls: AllocationControls, ledgerExcluded: LedgerExclusion[] = [], run_id?: string,
  orphanRecords: import('./run-problems.ts').ProblemRecord[] = [],
  orderDates?: Map<string, string>): Promise<AllocationPublication> {
  const { INSERT } = (cds as any).ql;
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
      ...shareFields(account) });
    accountsByLine.set(key, found);
  }
  const planned: PlannedLine[] = lines.map((line) => ({ ...line, shares: accountsByLine.get(baseKey(line)) ?? [] }));
  const byLine = new Map(lines.map((line) => [lineKey(line), line]));
  // A proven zero-value deleted line (one explicit zero share beside positive shares, raw history all
  // zero, line amount zero in both bases) is not put through the strict positive-share split: no value
  // is moved and no split is inferred. Its account rows are kept and each allocated exactly zero.
  // An active line with explicit zero shares beside positive shares is allocated by its weights: the
  // zero rows keep share 0 and receive zero, while the positive weights split the full line amount.
  const zeroValueKeys = new Set(ledgerExcluded.filter((row) => row.reason === 'zero_value_split').map((row) => baseKey(row)));
  const zeroShareKeys = new Set(ledgerExcluded.filter((row) => row.reason === 'zero_share_assignment').map((row) => baseKey(row)));
  // The same three cases for any amounts of the lines: their own, and the EUR amounts below.
  const split = (list: PlannedLine[], options: AllocationOptions): AllocatedShare[] => {
  const otherLines = list.filter((line) => !zeroValueKeys.has(baseKey(line)) && !zeroShareKeys.has(baseKey(line)));
  const zeroValueLines = list.filter((line) => zeroValueKeys.has(baseKey(line)));
  const zeroShareLines = list.filter((line) => zeroShareKeys.has(baseKey(line)) && !zeroValueKeys.has(baseKey(line)));
  const orderedAccountShares = (line: PlannedLine): AccountShares => {
    const ordered = [...line.shares].sort((a, b) => a.account_line.localeCompare(b.account_line));
    if (!ordered.length || ordered.some((share) => !share.account_line || (!share.gl_account && refusesBlankGlAccount(share))) ||
      new Set(ordered.map((share) => share.account_line)).size !== ordered.length ||
      new Set(ordered.map((share) => share.distribution)).size !== 1) {
      throw new Error('Invalid canonical allocation account row');
    }
    return ordered;
  };
  const zeroAllocated: AllocatedShare[] = zeroValueLines.flatMap((line) => {
    if (compareDecimal(parseDecimal(line.amount), parseDecimal('0')) !== 0) {
      throw new Error('Allocation zero-value split line amount is not zero');
    }
    const places = options.currency_decimals[line.currency];
    return orderedAccountShares(line).map((share) => ({
      company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
      basis: line.basis, currency: line.currency, account_line: share.account_line,
      ...shareFields(share), amount: toFixedDecimal(parseDecimal('0'), places),
    }));
  });
  const zeroShareAllocated: AllocatedShare[] = zeroShareLines.flatMap((line) => {
    const places = options.currency_decimals[line.currency];
    const positiveShares: AccountShares = [];
    const zeroRows: AllocatedShare[] = [];
    for (const share of orderedAccountShares(line)) {
      const weight = compareDecimal(parseDecimal(share.share), parseDecimal('0'));
      if (weight < 0) throw new Error('Invalid canonical allocation account row');
      if (weight > 0) positiveShares.push(share);
      else zeroRows.push({
        company_code: line.company_code, document_key: line.document_key, line_key: line.line_key,
        basis: line.basis, currency: line.currency, account_line: share.account_line,
        ...shareFields(share), amount: toFixedDecimal(parseDecimal('0'), places),
      });
    }
    if (!positiveShares.length || !zeroRows.length) throw new Error('Invalid canonical allocation account row');
    return [...allocatePlanned([{ ...line, shares: positiveShares }], options), ...zeroRows];
  });
  return [...allocatePlanned(otherLines, options), ...zeroAllocated, ...zeroShareAllocated];
  };
  const textOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const allocated = split(planned, options)
    .sort((a, b) => textOrder(a.company_code, b.company_code) || textOrder(a.document_key, b.document_key) ||
      textOrder(a.line_key, b.line_key) || textOrder(a.basis, b.basis) || textOrder(a.account_line, b.account_line))
    .map((row) => {
      const source = byLine.get(lineKey(row));
      if (!source) throw new Error('Allocation output has no selected source line');
      return { ...row, category: source.category };
    });
  const coverage = controls.companies.map((row) => ({ load_id, ...row }))
    .sort((a, b) => a.company_code.localeCompare(b.company_code));
  const groups = aggregate(allocated, lines, load_id);
  const publication = { lines: allocated, coverage, groups, source_totals: controls.source_totals };
  const eur = orderDates && await convert(db, load_id, planned, orderDates, publication.lines,
    (list) => split(list, { ...options, currency_decimals: { ...options.currency_decimals, EUR: 2 } }));
  await db.tx(async (tx: any) => {
    const asLine = allocated.map((row) => ({ load_id, ...row, ...(row.basis === 'LOCAL' ? eur?.shares.get(shareKey(row)) : {}) }));
    if (asLine.length) await tx.run(INSERT.into('jod.core.AllocationLines').entries(asLine));
    if (coverage.length) await tx.run(INSERT.into('jod.core.AllocationCoverage').entries(coverage));
    if (groups.length) await tx.run(INSERT.into('jod.core.AllocationGroups').entries(groups));
    for (const [entity, entries] of [['jod.core.AllocationEurLines', eur?.lines], ['jod.core.AllocationGroupsEur', eur?.groups],
      ['jod.core.EurRatesUsed', eur?.used], ['jod.core.EurGaps', eur?.gaps]] as const) {
      if (entries?.length) await tx.run(INSERT.into(entity).entries(entries));
    }
    if (ledgerExcluded.length) await tx.run(INSERT.into('jod.core.LedgerNotes').entries(ledgerNotes(load_id, 'allocation', ledgerExcluded)));
    // The exception counts, written with the rows they describe (§12): cleared with them by a rebuild.
    const data = ledgerDataNotes(load_id, 'allocation', ledgerExcluded, orphanRecords);
    if (data.length) await tx.run(INSERT.into('jod.core.DataNotes').entries(data));
  });
  // Record-level exception report, after the build transaction and keyed by the run (§11.1 #4, §12).
  await persistLedgerProblems(db, run_id, 'allocation', ledgerExcluded, orphanRecords);
  return publication;
}

export interface AllocationSourceAccounts { company_code: string; account_rows: number; assigned_lines: number }
type ControlRow = { company_code: string; basis: string; currency: string; lines: number | string; total: string };

/**
 * Splits the year's PO commitment (what Committed counts: PO lines that are active or deleted, signed, a deleted line at what was
 * consumed) over the EKKN account lines of the load. The weights follow the FY2025 oracle: one account line takes all; percentages
 * that add to 100 split by percentage; else quantities; else values. The source's Committed totals (outside the loaded rows)
 * must match the selected lines, and its account-row counts the EKKN rows loaded.
 */
export async function buildAllocationFromLoad(
  db: any, load_id: string, year: string, committed: ControlRow[], sourceAccounts: AllocationSourceAccounts[],
  run_id?: string,
): Promise<AllocationPublication> {
  const { SELECT } = (cds as any).ql;
  const { load, ledgerLines, excluded, orphanRecords, base } = await openLedgerInput(db, load_id, year);
  if (!knownSource(load.source)) throw new Error('Load has no recognised source label');
  const selected = ledgerLines.filter((line) => line.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(line.item_state));
  if (!selected.length) throw new Error('No PO lines to allocate');
  const places = (currency: string) => base.currency_decimals[currency];
  const signed = (value: string, returned: boolean, currency: string) => {
    const d = parseDecimal(value);
    return toFixedDecimal({ ...d, coefficient: returned ? -d.coefficient : d.coefficient }, places(currency));
  };
  const lines: AllocationSourceLine[] = selected.flatMap((line) => [
    { company_code: line.company_code, document_key: line.document_key, line_key: line.line_key, category: 'PO', basis: 'DOCUMENT' as const,
      currency: line.currency_document, amount: signed(line.item_state === 'DELETED' ? line.consumed_document : line.net_document, line.return_item === 'Y', line.currency_document) },
    { company_code: line.company_code, document_key: line.document_key, line_key: line.line_key, category: 'PO', basis: 'LOCAL' as const,
      currency: line.currency_local, amount: signed(line.item_state === 'DELETED' ? line.consumed_local : line.net_local, line.return_item === 'Y', line.currency_local) },
  ]);

  // Account lines of the selected PO lines only (the load also holds EKKN rows of older POs and of lines that are not selected).
  const companyOf = new Map(selected.map((line) => [`${line.document_key}\0${line.line_key}`, line.company_code]));
  // Read in blocks of PO numbers and only the columns used, so memory never holds the whole of EKKN (the agent has 512 MB).
  const byLine = new Map<string, any[]>();
  const documents = [...new Set(selected.map((line) => line.document_key))].sort();
  for (let at = 0; at < documents.length; at += ACCOUNT_BLOCK) {
    const rows = await db.run(SELECT.from('jod.raw.EKKN')
      .columns('EBELN', 'EBELP', 'ZEKKN', 'MENGE', 'VPROZ', 'NETWR', 'KOSTL', 'PS_PSP_PNR', 'SAKTO',
        ...EKKN_ASSIGNMENT_COLUMNS.map(([column]) => column))
      .where({ load_id, MANDT: load.client, EBELN: { in: documents.slice(at, at + ACCOUNT_BLOCK) } }));
    for (const row of rows) {
      const key = `${row.EBELN}\0${row.EBELP}`;
      if (!companyOf.has(key)) continue;
      addTo(byLine, key, row);
    }
  }
  const accounts: AllocationAccountRow[] = [];
  let missingGl = 0;
  // An unused account field is blank or, for the numeric WBS key, all zeros ('00000000'); both mean "not set".
  // The rule lives in srv/source-values.ts (`blankAccountKey`, DQ-10) so every build shares it.
  const blank = blankAccountKey;
  // The widened EKKN assignment keys are plain text: trim and blank null/empty/all-spaces. All-zero is
  // retained here as text (for example the asset subnumber ANLN2 '0000'); accountAssignment blanks
  // all-zero for the named object keys (ANLN1/AUFNR/NPLNR/PRCTR).
  const textKey = (value: unknown): string => {
    const text = String(value ?? '').trim();
    return sapBlank(text) ? '' : text;
  };
  const zero = parseDecimal('0');
  const selectedByLine = new Map(selected.map((line) => [`${line.document_key}\0${line.line_key}`, line]));
  const lineAmounts = new Map<string, { DOCUMENT: Decimal; LOCAL: Decimal }>();
  for (const line of lines) {
    const key = `${line.document_key}\0${line.line_key}`;
    const found = lineAmounts.get(key) ?? { DOCUMENT: zero, LOCAL: zero };
    found[line.basis] = parseDecimal(line.amount);
    lineAmounts.set(key, found);
  }
  const zeroValueExceptions: LedgerExclusion[] = [];
  const zeroShareExceptions: LedgerExclusion[] = [];
  const unassignedExceptions: LedgerExclusion[] = [];
  // Aggregate-only diagnostics for a non-positive chosen weight (handover P5; rule A4 is unchanged):
  // per company and distribution, the affected PO-line count, the account-row counts by weight sign
  // (positive/zero/negative/blank), the summed chosen weight's sign, and whether every affected
  // line's chosen weights total positive (its proportional denominator). No PO key, share or amount
  // is collected here, so none can reach the refusal message. A blank chosen weight never reaches
  // this diagnostic: it refuses through parseRawAmount's named blank_amount_text problem below.
  type ShareDiagnostic = { company_code: string; distribution: string; lines: number;
    positive: number; zero_count: number; negative: number; blank_count: number;
    total: Decimal; conserved: boolean };
  const shareDiagnostics = new Map<string, ShareDiagnostic>();
  for (const [key, rows] of byLine) {
    const [document_key, line_key] = key.split('\0');
    const ctx = (row: any, field_name: string) => ({ company_code: companyOf.get(key)!, table_name: 'EKKN', field_name,
      document: document_key, item: `${line_key}-${String(row.ZEKKN ?? '')}` });
    // A blank share candidate is absent, never 0 (no `?? 0`): an all-blank column adds nothing to its
    // sum. A present value goes through the shared raw-amount rule (blank -> blank_amount_text,
    // malformed -> malformed_value), so a malformed candidate is never silently skipped.
    const sum = (field: string) => rows.reduce((total, row) =>
      sapBlank(row[field]) ? total : addDecimal(total, parseRawAmount(row[field], ctx(row, field))), zero);
    const distribution = rows.length === 1 ? 'SINGLE' : compareDecimal(sum('VPROZ'), parseDecimal('100')) === 0 ? 'PERCENT'
      : compareDecimal(sum('MENGE'), zero) > 0 ? 'QUANTITY' : 'VALUE';
    const field = { PERCENT: 'VPROZ', QUANTITY: 'MENGE', VALUE: 'NETWR' } as Record<string, string>;
    // The chosen field's weights, parsed once: a blank is a named STOP (never a zero share),
    // malformed is named too. A non-positive weight does not throw here: the line is classified
    // into the aggregate diagnostic and the refusal is raised once, after every line is read.
    const parsedShares: Decimal[] = [];
    if (distribution !== 'SINGLE') {
      const chosen = field[distribution]!;
      let positive = 0; let zeroCount = 0; let negative = 0; let blankCount = 0;
      let lineTotal = zero;
      for (const row of rows) {
        if (sapBlank(row[chosen])) { blankCount += 1; parsedShares.push(zero); continue; }
        const parsed = parseRawAmount(row[chosen], ctx(row, chosen));
        parsedShares.push(parsed);
        lineTotal = addDecimal(lineTotal, parsed);
        if (compareDecimal(parsed, zero) > 0) positive += 1;
        else if (compareDecimal(parsed, zero) === 0) zeroCount += 1;
        else negative += 1;
      }
      if (blankCount) {
        // Route the first blank through the named path, exactly as a per-row parse would.
        const blankRow = rows.find((row) => sapBlank(row[chosen]))!;
        parseRawAmount(blankRow[chosen], ctx(blankRow, chosen));
      }
      if (zeroCount || negative) {
        const ledgerLine = selectedByLine.get(key);
        const amounts = lineAmounts.get(key);
        // Both document and local line amounts must be proven zero, never assumed from a displayed zero.
        const zeroLineAmounts = amounts !== undefined
          && compareDecimal(amounts.DOCUMENT, zero) === 0 && compareDecimal(amounts.LOCAL, zero) === 0;
        const zeroConsumed = ledgerLine !== undefined && ledgerLine.item_state === 'DELETED'
          && ledgerLine.consumed_document !== '' && ledgerLine.consumed_local !== ''
          && compareDecimal(parseDecimal(ledgerLine.consumed_document), zero) === 0
          && compareDecimal(parseDecimal(ledgerLine.consumed_local), zero) === 0;
        const zeroValueSplit = ledgerLine !== undefined && ledgerLine.item_state === 'DELETED'
          && ledgerLine.history_settled === 'Y'
          && zeroCount === 1 && positive >= 1 && negative === 0 && blankCount === 0
          && zeroLineAmounts && zeroConsumed;
        const zeroShareAssignment = ledgerLine !== undefined && ledgerLine.item_state === 'ACTIVE'
          && zeroCount >= 1 && positive >= 1 && negative === 0 && blankCount === 0
          && compareDecimal(lineTotal, zero) > 0;
        if (zeroValueSplit) {
          zeroValueExceptions.push({
            company_code: ledgerLine.company_code, document_key, line_key, reason: 'zero_value_split',
            ...(ledgerLine.document_date ? { period: ledgerLine.document_date.slice(0, 7) } : {}),
            category: ledgerLine.document_category, state: ledgerLine.item_state, return_item: ledgerLine.return_item,
            account_field: chosen,
          });
        } else if (zeroShareAssignment) {
          zeroShareExceptions.push({
            company_code: ledgerLine.company_code, document_key, line_key, reason: 'zero_share_assignment',
            ...(ledgerLine.document_date ? { period: ledgerLine.document_date.slice(0, 7) } : {}),
            category: ledgerLine.document_category, state: ledgerLine.item_state, return_item: ledgerLine.return_item,
            account_field: chosen,
          });
        } else {
          const company_code = companyOf.get(key)!;
          const diagKey = `${company_code}\0${distribution}`;
          const found = shareDiagnostics.get(diagKey) ?? { company_code, distribution, lines: 0,
            positive: 0, zero_count: 0, negative: 0, blank_count: 0, total: zero, conserved: true };
          found.lines += 1;
          found.positive += positive;
          found.zero_count += zeroCount;
          found.negative += negative;
          found.blank_count += blankCount;
          found.total = addDecimal(found.total, lineTotal);
          found.conserved = found.conserved && compareDecimal(lineTotal, zero) > 0;
          shareDiagnostics.set(diagKey, found);
        }
      }
    }
    for (const [index, row] of rows.entries()) {
      let share = '1';
      if (distribution !== 'SINGLE') share = toFixedDecimal(parsedShares[index]!, parsedShares[index]!.scale);
      const assignment = accountAssignment(Object.fromEntries(EKKN_ASSIGNMENT_COLUMNS.map(([column, field]) => [field, textKey(row[column])])));
      const assignmentObject = { cost_center: blank(row.KOSTL), wbs_element: blank(row.PS_PSP_PNR), ...assignment };
      const assigned = hasAccountAssignment(assignmentObject);
      const account: AllocationAccountRow = {
        company_code: companyOf.get(key)!, document_key, line_key, account_line: String(row.ZEKKN),
        distribution: distribution as AccountShares[number]['distribution'], share,
        gl_account: blank(row.SAKTO),
        cost_center: assigned ? assignmentObject.cost_center : '',
        wbs_element: assigned ? assignmentObject.wbs_element : '',
        ...(assigned ? assignment : accountAssignment()),
      };
      if (!account.gl_account && refusesBlankGlAccount(assignmentObject)) {
        // SAP account assignment category A derives the G/L account from the asset master, and
        // project/WBS assignment (PS_PSP_PNR) likewise derives it, so an asset or WBS line may have
        // blank SAKTO. A line with a cost centre, order or network only, or a blank non-asset/WBS
        // object, stays refused. A line with SAKTO and no object, or blank SAKTO and no object,
        // is conserved as an unassigned share below.
        missingGl += 1;
      } else if (!assigned) {
        // No account-assignment object anywhere (with or without a G/L account): conserved as an
        // unassigned share, blank assignment keys, its proportion of the line still allocated,
        // and listed as a data-quality exception.
        const ledgerLine = selectedByLine.get(key);
        unassignedExceptions.push({
          company_code: companyOf.get(key)!, document_key, line_key, account_line: account.account_line,
          reason: 'unassigned_account_line',
          ...(ledgerLine?.document_date ? { period: ledgerLine.document_date.slice(0, 7) } : {}),
          ...(ledgerLine ? { category: ledgerLine.document_category, state: ledgerLine.item_state, return_item: ledgerLine.return_item } : {}),
        });
      }
      accounts.push(account);
    }
  }
  if (shareDiagnostics.size) {
    const groups = [...shareDiagnostics.values()]
      .sort((a, b) => `${a.company_code}\0${a.distribution}`.localeCompare(`${b.company_code}\0${b.distribution}`))
      .map((found) => {
        const totalWord = compareDecimal(found.total, zero) > 0 ? 'positive'
          : compareDecimal(found.total, zero) === 0 ? 'zero' : 'negative';
        return `${found.lines} PO line(s) in company ${found.company_code} ${found.lines === 1 ? 'has' : 'have'} an account line with no positive ${found.distribution.toLowerCase()} share (${found.distribution} split; rows positive ${found.positive} / zero ${found.zero_count} / negative ${found.negative} / blank ${found.blank_count}; total weight ${totalWord}; line conservation ${found.conserved})`;
      });
    throw new Error(`Allocation: ${groups.join('; ')}`);
  }
  if (missingGl) throw new Error(`Allocation: ${missingGl} account lines have no G/L account`);

  // Source controls: the Committed totals with the months added (lines with nothing selected are left out), and the account rows.
  // Listed PO lines are not reconciled here: their account assignment (EKKN rows) is not read, since only valued lines
  // are allocated. A source control that still holds a listed line refuses with "Allocation source totals do not
  // reconcile", "Allocation source line or account row controls do not reconcile" or "Allocation: lines with account
  // assignment differ from the source for: <companies>". The exception report names the listed lines.
  const totals = new Map<string, ControlTotal>();
  for (const row of committed) {
    if (Number(row.lines) === 0 && compareDecimal(parseDecimal(String(row.total)), zero) === 0) continue;
    const key = JSON.stringify([row.company_code, row.basis, row.currency]);
    const found = totals.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis as 'DOCUMENT' | 'LOCAL', currency: row.currency, lines: 0, total: '0' };
    found.lines += Number(row.lines);
    found.total = toFixedDecimal(addDecimal(parseDecimal(found.total), parseDecimal(String(row.total))), 9);
    totals.set(key, found);
  }
  const source_totals = [...totals.values()];
  const companies = [...new Set(lines.map((line) => line.company_code))].sort();
  const accountControl = new Map(sourceAccounts.map((row) => [row.company_code, row]));
  const controls: AllocationControls = { source_totals, companies: companies.map((company_code) => {
    const found = accountControl.get(company_code);
    if (!found) throw new Error(`Allocation: no account-row control from the source for ${company_code}`);
    return { company_code, account_row_count: Number(found.account_rows),
      source_line_count: source_totals.filter((row) => row.company_code === company_code && row.basis === 'DOCUMENT').reduce((sum, row) => sum + row.lines, 0) };
  }) };
  // Lines that got an account split, per company: the source says how many have one (the rest are unassigned).
  const assigned = new Map<string, Set<string>>();
  for (const account of accounts) assigned.set(account.company_code, (assigned.get(account.company_code) ?? new Set()).add(`${account.document_key}\0${account.line_key}`));
  const differ = companies.filter((company) => (assigned.get(company)?.size ?? 0) !== Number(accountControl.get(company)!.assigned_lines));
  if (differ.length) throw new Error(`Allocation: lines with account assignment differ from the source for: ${differ.join(', ')}`);
  const options: AllocationOptions = { rounding: 'HALF_EVEN', currency_decimals: base.currency_decimals };
  return writeAllocation(db, load_id, lines, accounts, options, controls,
    [...excluded, ...zeroValueExceptions, ...zeroShareExceptions, ...unassignedExceptions], run_id, orphanRecords,
    new Map(selected.map((line) => [baseKey(line), line.document_date])));
}
