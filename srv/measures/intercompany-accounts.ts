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
}

export interface AccountPart { kind: AccountKind; account: string; amount: Decimal; local_amount: Decimal }

const VAT_KEYS = new Set(['VST', 'MWS']);
const ZERO = parseDecimal('0');

export function accountParts(input: {
  lines: LedgerLine[]; // every BSEG line of the document
  amount: Decimal; local_amount: Decimal; // the partner line, signed as in its figure
  plus: 'S' | 'H'; // the side on the other lines that adds: S for Bought, H for Sold
  onOrder: string | null; // the order's accounts for a subcontract chain on the buyer side, else null
  specialLine: boolean; // the document has a special G/L line
  copied: boolean; // the load holds the G/L account
}): AccountPart[] {
  const whole = (kind: AccountKind, account = ''): AccountPart[] =>
    [{ kind, account, amount: input.amount, local_amount: input.local_amount }];
  if (input.onOrder !== null) return whole('ON_ORDER', input.onOrder);
  if (!input.copied) return whole('NOT_COPIED');
  const partners = input.lines.filter((line) => line.account_type === 'K' || line.account_type === 'D');
  if (partners.length > 1) return whole('SEVERAL_PARTIES');
  if (partners.length !== 1 || input.specialLine) return whole('NOT_WORKED_OUT');

  const parts = new Map<string, AccountPart>();
  let total = ZERO;
  let local = ZERO;
  for (const line of input.lines) {
    if (line === partners[0]) continue;
    if (!line.account || (line.debit_credit !== 'S' && line.debit_credit !== 'H')) return whole('NOT_WORKED_OUT');
    const sign = (value: Decimal) => (line.debit_credit === input.plus ? value : subtractDecimal(ZERO, value));
    const amount = sign(parseDecimal(line.amount));
    const localAmount = sign(parseDecimal(line.local_amount));
    total = addDecimal(total, amount);
    local = addDecimal(local, localAmount);
    const kind: AccountKind = VAT_KEYS.has(line.tax_key ?? '') ? 'VAT' : 'NET';
    const key = `${kind}|${line.account}`;
    const part = parts.get(key) ?? { kind, account: line.account, amount: ZERO, local_amount: ZERO };
    parts.set(key, { ...part, amount: addDecimal(part.amount, amount), local_amount: addDecimal(part.local_amount, localAmount) });
  }
  if (compareDecimal(total, input.amount) !== 0 || compareDecimal(local, input.local_amount) !== 0) return whole('NOT_WORKED_OUT');
  return [...parts.values()];
}
