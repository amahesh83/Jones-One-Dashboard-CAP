import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';
import { sapBlank } from '../source-values.ts';

export const ACCOUNT_ASSIGNMENT_FIELDS = [
  'anln1', 'anln2', 'aufnr', 'nplnr', 'prctr', 'kokrs', 'kblnr', 'kblpos', 'projn', 'kstrg',
  'fipos', 'fistl', 'geber', 'grant_nbr', 'fkber', 'lstar', 'vbeln', 'vbelp', 'prznr',
] as const;
export type AccountAssignmentField = (typeof ACCOUNT_ASSIGNMENT_FIELDS)[number];
export type AccountAssignment = { [field in AccountAssignmentField]: string };

// All-zero text is "not set" for these assignment keys, consistent with PS_PSP_PNR (blankAccountKey, DQ-10).
// ANLN2 is carried as text (its valid '0000' asset subnumber is kept) and is not used for presence.
const ZERO_BLANK_ASSIGNMENT_FIELDS = new Set<AccountAssignmentField>(['anln1', 'aufnr', 'nplnr', 'prctr']);

/** The carried SAP assignment fields, with any missing or non-string input as a blank text key. */
export function accountAssignment(source?: Partial<Record<AccountAssignmentField, unknown>>): AccountAssignment {
  return Object.fromEntries(ACCOUNT_ASSIGNMENT_FIELDS.map((field) => {
    const value = source?.[field];
    if (typeof value !== 'string') return [field, ''];
    if (ZERO_BLANK_ASSIGNMENT_FIELDS.has(field) && sapBlank(value, { allZeroIsBlank: true })) return [field, ''];
    return [field, value];
  })) as AccountAssignment;
}

/**
 * Whether the account line names an account-assignment object. Only these five object fields
 * decide validity (owner decision 22 Dec 2026, widen EKKN): cost centre, WBS, asset main number,
 * internal order and network. Other EKKN keys (KOKRS, PRCTR, ...) are carried but never guessed
 * as an object. A G/L account with none of them stays a conserved unassigned share. Blank and
 * all-zero text (for example '000000000000') count as unset, consistent with PS_PSP_PNR.
 */
export function hasAccountAssignment(source: Partial<Record<'cost_center' | 'wbs_element' | 'anln1' | 'aufnr' | 'nplnr', unknown>>): boolean {
  const present = (value: unknown): boolean => typeof value === 'string'
    ? !sapBlank(value, { allZeroIsBlank: true })
    : Boolean(value);
  return present(source.cost_center) || present(source.wbs_element) || present(source.anln1)
    || present(source.aufnr) || present(source.nplnr);
}

/**
 * Whether the line names an asset main number (ANLN1 nonblank and not all zeros). In SAP account
 * assignment category A the G/L account is derived from the asset master and SAKTO may be blank
 * legitimately (fresh DEV load d2a85eeb), so an asset line is valid without a G/L account. Other
 * assignment objects (cost centre, order, network) still require a G/L account.
 */
export function hasAssetMainNumber(source: Partial<Record<'anln1', unknown>>): boolean {
  const value = source.anln1;
  return typeof value === 'string' ? !sapBlank(value, { allZeroIsBlank: true }) : Boolean(value);
}

/**
 * Whether the line names a WBS element (PS_PSP_PNR nonblank and not all zeros). In SAP project/WBS
 * account assignment the G/L account is likewise derived from the master and SAKTO may be blank
 * legitimately (fresh DEV load d2a85eeb).
 */
export function hasWbsElement(source: Partial<Record<'wbs_element', unknown>>): boolean {
  const value = source.wbs_element;
  return typeof value === 'string' ? !sapBlank(value, { allZeroIsBlank: true }) : Boolean(value);
}

/**
 * Whether a line with a blank G/L account is accepted: it has no assignment object (conserved as
 * an unassigned share, listed as a data-quality exception), or its account-assignment object is an
 * asset main number (ANLN1) or a WBS element (PS_PSP_PNR), each nonblank and not all zeros, which
 * derive the G/L account from the master. Other assignment objects (cost centre, order, network)
 * still require a G/L account.
 */
export function acceptsBlankGlAccount(source: Partial<Record<'cost_center' | 'wbs_element' | 'anln1' | 'aufnr' | 'nplnr', unknown>>): boolean {
  return !hasAccountAssignment(source) || hasAssetMainNumber(source) || hasWbsElement(source);
}

/**
 * Whether a blank G/L account line is still refused: it names an assignment object (cost centre,
 * WBS, asset, order or network) but not an asset main number or WBS element, so nothing derives
 * its G/L account. A line with no object is instead accepted as a conserved unassigned share.
 */
export function refusesBlankGlAccount(source: Partial<Record<'cost_center' | 'wbs_element' | 'anln1' | 'aufnr' | 'nplnr', unknown>>): boolean {
  return hasAccountAssignment(source) && !acceptsBlankGlAccount(source);
}

export interface AllocationShare extends AccountAssignment {
  account_line: string; distribution: 'SINGLE'|'PERCENT'|'QUANTITY'|'VALUE'; share: string;
  cost_center: string; wbs_element: string; gl_account: string;
}

export interface PlannedLine {
  company_code: string; document_key: string; line_key: string;
  basis: 'DOCUMENT' | 'LOCAL'; currency: string; amount: string;
  shares: AllocationShare[];
}
export interface AllocationOptions { currency_decimals: Record<string, number>; rounding: 'HALF_EVEN'; }
export interface AllocatedShare extends AccountAssignment { company_code: string; document_key: string; line_key: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; account_line: string; cost_center: string; wbs_element: string; gl_account: string; amount: string; }
const fail = (reason: string): never => { throw new Error(`Allocation input rejected: ${reason}`); };
const zero = (): Decimal => parseDecimal('0');
const cmpText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const distributions = ['SINGLE', 'PERCENT', 'QUANTITY', 'VALUE'] as const;
function roundedRatio(amount: Decimal, share: Decimal, total: Decimal, places: number): Decimal {
  const pow = (n: number) => 10n ** BigInt(n);
  let numerator = amount.coefficient * share.coefficient;
  let denominator = total.coefficient;
  const exponent = total.scale - amount.scale - share.scale + places;
  if (exponent >= 0) numerator *= pow(exponent); else denominator *= pow(-exponent);
  const scaledNumerator = numerator;
  const absN = scaledNumerator < 0n ? -scaledNumerator : scaledNumerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = absN / d; const rem = absN % d;
  if (rem * 2n > d || (rem * 2n === d && q % 2n === 1n)) q += 1n;
  if (scaledNumerator < 0n) q = -q;
  return { coefficient: q, scale: places };
}
export function allocatePlanned(lines: PlannedLine[], options: AllocationOptions): AllocatedShare[] {
  if (!Array.isArray(lines) || !options || options.rounding !== 'HALF_EVEN' || !options.currency_decimals) fail('required owner rounding setting or rows missing');
  if (lines.length === 0) return [];
  const seen = new Set<string>(); const result: AllocatedShare[] = [];
  for (const line of lines) {
    if (!line || !['DOCUMENT', 'LOCAL'].includes(line.basis) || !line.company_code || !line.document_key || !line.line_key || !line.currency) fail('invalid line identity');
    const id = JSON.stringify([line.company_code, line.document_key, line.line_key, line.basis]);
    if (seen.has(id)) fail('line allocated more than once'); seen.add(id);
    const places = options.currency_decimals[line.currency];
    if (!Number.isInteger(places) || places < 0 || places > 9) fail('currency precision required');
    const amount = parseDecimal(line.amount); toFixedDecimal(amount, places);
    if (!Array.isArray(line.shares)) fail('account shares required');
    if (line.shares.length === 0) { result.push({ company_code: line.company_code, document_key: line.document_key,
      line_key: line.line_key, basis: line.basis, currency: line.currency, account_line: '', cost_center: '',
      wbs_element: '', gl_account: '', ...accountAssignment(), amount: toFixedDecimal(amount, places) }); continue; }
    const ordered = [...line.shares].sort((a,b) => cmpText(a.account_line,b.account_line));
    if (ordered.some(s => !s.account_line || (!s.gl_account && refusesBlankGlAccount(s))) || new Set(ordered.map(s => s.account_line)).size !== ordered.length) fail('invalid account line');
    const distribution = ordered[0]!.distribution;
    if (!distributions.includes(distribution) || ordered.some(s => s.distribution !== distribution)) fail('account split distribution required and consistent');
    const shares = ordered.map(s => parseDecimal(s.share));
    if (shares.some(s => compareDecimal(s, zero()) <= 0)) fail('positive shares required');
    const total = shares.reduce(addDecimal, zero());
    if (distribution === 'SINGLE' && (shares.length !== 1 || compareDecimal(shares[0]!, parseDecimal('1')) !== 0)) fail('SINGLE distribution requires one share of 1');
    if (distribution === 'PERCENT' && compareDecimal(total, parseDecimal('100')) !== 0) fail('PERCENT shares must total 100');
    const parts = shares.map(s => roundedRatio(amount, s, total, places));
    const largest = shares.reduce((best, cur, i) => compareDecimal(cur, shares[best]!) > 0 ? i : best, 0);
    parts[largest] = addDecimal(parts[largest]!, subtractDecimal(amount, parts.reduce(addDecimal, zero())));
    ordered.forEach((share, i) => {
      const assigned = hasAccountAssignment(share);
      result.push({ company_code: line.company_code, document_key: line.document_key,
        line_key: line.line_key, basis: line.basis, currency: line.currency, account_line: share.account_line,
        cost_center: assigned ? share.cost_center : '', wbs_element: assigned ? share.wbs_element : '',
        gl_account: share.gl_account, ...(assigned ? accountAssignment(share) : accountAssignment()),
        amount: toFixedDecimal(parts[i]!, places) });
    });
  }
  return result.sort((a,b) => cmpText(a.company_code,b.company_code) || cmpText(a.document_key,b.document_key) || cmpText(a.line_key,b.line_key) || cmpText(a.basis,b.basis) || cmpText(a.account_line,b.account_line));
}

export interface SavedScope { revision: 'scope-v1'; name: string; version: number; combine: 'ALL'|'ANY'; cost_centers: string[]; wbs_elements: string[]; gl_accounts: string[]; }
const scopeKeys = ['cost_centers','wbs_elements','gl_accounts'] as const;
function validateSavedScope(s: unknown): asserts s is SavedScope {
  if (!s || typeof s !== 'object') return fail('invalid saved scope');
  const v = s as Record<string, unknown>;
  if (Object.keys(v).sort().join('|') !== ['combine','cost_centers','gl_accounts','name','revision','version','wbs_elements'].sort().join('|') || v.revision !== 'scope-v1' || typeof v.name !== 'string' || !/^[A-Za-z0-9 ._-]{1,60}$/.test(v.name) || !Number.isSafeInteger(v.version) || (v.version as number) < 1 || (v.combine !== 'ALL' && v.combine !== 'ANY')) fail('invalid saved scope');
  for (const key of scopeKeys) if (!Array.isArray(v[key]) || (v[key] as unknown[]).length > 1000 || new Set(v[key] as unknown[]).size !== (v[key] as unknown[]).length || (v[key] as unknown[]).some(x => typeof x !== 'string' || !/^[A-Za-z0-9._/-]{1,24}$/.test(x))) fail('invalid saved scope criteria');
  if (!scopeKeys.some(key => (v[key] as string[]).length)) fail('scope criterion required');
}
export function parseSavedScope(raw: string): SavedScope {
  let s: unknown; try { s = JSON.parse(raw); } catch { return fail('invalid saved scope JSON'); }
  validateSavedScope(s);
  return s;
}
export function applySavedScope(allocated: AllocatedShare[], scope: SavedScope): AllocatedShare[] {
  validateSavedScope(scope);
  const lists = [scope.cost_centers, scope.wbs_elements, scope.gl_accounts];
  return allocated.filter(row => {
    if (!row.account_line) return false;
    const matches = [row.cost_center,row.wbs_element,row.gl_account].flatMap((v,i) => lists[i]!.length ? [lists[i]!.includes(v)] : []);
    return scope.combine === 'ALL' ? matches.every(Boolean) : matches.some(Boolean);
  });
}
