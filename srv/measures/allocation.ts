import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './decimal.ts';

export interface PlannedLine {
  company_code: string; document_key: string; line_key: string;
  basis: 'DOCUMENT' | 'LOCAL'; currency: string; amount: string;
  shares: Array<{ account_line: string; share: string; cost_center: string; wbs_element: string; gl_account: string }>;
}
export interface AllocationOptions { currency_decimals: Record<string, number>; rounding: 'HALF_EVEN'; }
export interface AllocatedShare { company_code: string; document_key: string; line_key: string; basis: 'DOCUMENT' | 'LOCAL'; currency: string; account_line: string; cost_center: string; wbs_element: string; gl_account: string; amount: string; }
const fail = (reason: string): never => { throw new Error(`Allocation input rejected: ${reason}`); };
const zero = (): Decimal => parseDecimal('0');
const cmpText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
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
      wbs_element: '', gl_account: '', amount: toFixedDecimal(amount, places) }); continue; }
    const ordered = [...line.shares].sort((a,b) => cmpText(a.account_line,b.account_line));
    if (ordered.some(s => !s.account_line || !s.gl_account || !(s.cost_center || s.wbs_element)) || new Set(ordered.map(s => s.account_line)).size !== ordered.length) fail('invalid account line');
    const shares = ordered.map(s => parseDecimal(s.share));
    if (shares.some(s => compareDecimal(s, zero()) <= 0)) fail('positive shares required');
    const total = shares.reduce(addDecimal, zero());
    const parts = shares.map(s => roundedRatio(amount, s, total, places));
    const largest = shares.reduce((best, cur, i) => compareDecimal(cur, shares[best]!) > 0 ? i : best, 0);
    parts[largest] = addDecimal(parts[largest]!, subtractDecimal(amount, parts.reduce(addDecimal, zero())));
    const amountSign = compareDecimal(amount, zero());
    if (parts.some(part => (amountSign < 0 && compareDecimal(part, zero()) > 0) ||
        (amountSign > 0 && compareDecimal(part, zero()) < 0))) {
      fail('rounded allocation would reverse a share sign; Finance rule required');
    }
    ordered.forEach((share, i) => result.push({ company_code: line.company_code, document_key: line.document_key,
      line_key: line.line_key, basis: line.basis, currency: line.currency, account_line: share.account_line,
      cost_center: share.cost_center, wbs_element: share.wbs_element, gl_account: share.gl_account,
      amount: toFixedDecimal(parts[i]!, places) }));
  }
  return result.sort((a,b) => cmpText(a.company_code,b.company_code) || cmpText(a.document_key,b.document_key) || cmpText(a.line_key,b.line_key) || cmpText(a.basis,b.basis) || cmpText(a.account_line,b.account_line));
}

export interface SavedScope { revision: 'scope-v1'; name: string; version: number; combine: 'ALL'|'ANY'; cost_centers: string[]; wbs_elements: string[]; gl_accounts: string[]; }
const scopeKeys = ['cost_centers','wbs_elements','gl_accounts'] as const;
function validateSavedScope(s: unknown): asserts s is SavedScope {
  if (!s || typeof s !== 'object') return fail('invalid saved scope');
  const v = s as Record<string, unknown>;
  if (Object.keys(v).sort().join('|') !== ['combine','cost_centers','gl_accounts','name','revision','version','wbs_elements'].sort().join('|') || v.revision !== 'scope-v1' || typeof v.name !== 'string' || !/^[A-Za-z0-9 ._-]{1,60}$/.test(v.name) || !Number.isInteger(v.version) || (v.version as number) < 1 || (v.combine !== 'ALL' && v.combine !== 'ANY')) fail('invalid saved scope');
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
