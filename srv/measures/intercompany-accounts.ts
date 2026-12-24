// What was bought or sold: the accounts on the other lines of the document (docs/measures/intercompany.md,
// "G/L account and net amount"). Every part of a partner line lands somewhere, so the parts equal the line.
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, type Decimal } from './decimal.ts';

export type AccountKind = 'NET' | 'VAT' | 'ON_ORDER' | 'SEVERAL_PARTIES' | 'NOT_WORKED_OUT' | 'NOT_COPIED';

export interface LedgerLine {
  account_type: string;
  debit_credit: string;
  amount: string;
  local_amount: string;
  account: string | null; // null: the load has no G/L account column
  tax_key: string | null;
  party?: string; // the supplier or customer number of a K or D line; unknown: a party of its own
}

export interface AccountPart { kind: AccountKind; account: string; amount: Decimal; local_amount: Decimal }

const VAT_KEYS = new Set(['VST', 'MWS']);
const ZERO = parseDecimal('0');
const isPartnerLine = (line: LedgerLine): boolean => line.account_type === 'K' || line.account_type === 'D';

/** How many different suppliers and customers the document has; several lines of one number are one party. */
export const partyCount = (lines: LedgerLine[]): number =>
  new Set(lines.filter(isPartnerLine).map((line, at) => (line.party ? `${line.account_type}/${line.party}` : `?${at}`))).size;

/** The accounts that can say what was bought or sold: every line but the partner lines and the VAT. */
export const otherAccounts = (lines: LedgerLine[]): string[] => lines
  .filter((line) => !isPartnerLine(line) && !VAT_KEYS.has(line.tax_key ?? '') && line.account)
  .map((line) => line.account as string);

export function accountParts(input: {
  lines: LedgerLine[]; // every BSEG line of the document
  amount: Decimal | null; local_amount: Decimal | null; // the partner line, signed as in its figure; null: the party's lines together
  plus: 'S' | 'H'; // the side on the other lines that adds: S for Bought, H for Sold
  onOrder: string | null; // the order's accounts for a subcontract chain on the buyer side, else null
  specialLine: boolean; // the document has a special G/L line
  copied: boolean; // the load holds the G/L account
}): AccountPart[] {
  const whole = (kind: AccountKind, account = ''): AccountPart[] =>
    [{ kind, account, amount: input.amount ?? ZERO, local_amount: input.local_amount ?? ZERO }];
  if (input.onOrder !== null) return whole('ON_ORDER', input.onOrder);
  if (!input.copied) return whole('NOT_COPIED');
  const partners = input.lines.filter(isPartnerLine);
  if (partyCount(input.lines) > 1) return whole('SEVERAL_PARTIES');
  if (!partners.length || input.specialLine) return whole('NOT_WORKED_OUT');

  const parts = new Map<string, AccountPart>();
  let total = ZERO;
  let local = ZERO;
  const sign = (line: LedgerLine, value: Decimal) => (line.debit_credit === input.plus ? value : subtractDecimal(ZERO, value));
  // What the party's own lines come to, on the opposite side to the accounts.
  const own = (value: (line: LedgerLine) => string) =>
    partners.reduce((sum, line) => subtractDecimal(sum, sign(line, parseDecimal(value(line)))), ZERO);
  for (const line of input.lines) {
    if (isPartnerLine(line)) continue;
    if (!line.account || (line.debit_credit !== 'S' && line.debit_credit !== 'H')) return whole('NOT_WORKED_OUT');
    const amount = sign(line, parseDecimal(line.amount));
    const localAmount = sign(line, parseDecimal(line.local_amount));
    total = addDecimal(total, amount);
    local = addDecimal(local, localAmount);
    const kind: AccountKind = VAT_KEYS.has(line.tax_key ?? '') ? 'VAT' : 'NET';
    const key = `${kind}|${line.account}`;
    const part = parts.get(key) ?? { kind, account: line.account, amount: ZERO, local_amount: ZERO };
    parts.set(key, { ...part, amount: addDecimal(part.amount, amount), local_amount: addDecimal(part.local_amount, localAmount) });
  }
  // One partner line must be what the accounts come to; several lines of one party, their sum.
  const several = partners.length > 1;
  const expected = several || input.amount === null ? own((line) => line.amount) : input.amount;
  const expectedLocal = several || input.local_amount === null ? own((line) => line.local_amount) : input.local_amount;
  if (compareDecimal(total, expected) !== 0 || compareDecimal(local, expectedLocal) !== 0) return whole('NOT_WORKED_OUT');
  if (!several || input.amount === null) return [...parts.values()];
  // One amount is never split: a line of several takes the accounts only when they are all one.
  const [only, ...more] = parts.values();
  return only && !more.length ? whole(only.kind, only.account) : whole('NOT_WORKED_OUT');
}
