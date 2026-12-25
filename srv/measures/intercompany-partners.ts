// Which supplier and customer numbers are group companies, and on what evidence (docs/measures/intercompany.md,
// "Who is a group company"). Nothing here picks a winner: two companies in the evidence means no company.
import { addTo } from '../group.ts';
import { classifySupplier } from './supplier-classes.ts';

export type Side = 'SUPPLIER' | 'CUSTOMER';
export type PartnerState = 'CONFIRMED' | 'TO_BE_CONFIRMED';
export type FlagState = 'COPIED' | 'UNAVAILABLE' | 'NOT_COPIED';

// The signs SAP gives. Which of them count, and which account groups, is set by an admin, not in the code.
// The Finance list is data of its own and always counts.
export const SIGNS = ['IC_NUMBER', 'TRADING_PARTNER', 'FLAG', 'ACCOUNT_GROUP'] as const;
export type Sign = typeof SIGNS[number];
export interface SignSettings {
  use: readonly Sign[];
  account_groups: readonly string[]; // supplier account groups
  customer_account_groups: readonly string[];
}
export const DEFAULT_SIGNS: SignSettings = { use: SIGNS, account_groups: [], customer_account_groups: [] };

export interface GroupCompany { company: string; company_number?: string | null }

export interface NumberFacts {
  side: Side;
  number: string;
  trading_partner?: string | null;
  line_trading_partners?: string[];
  flag_values?: string[];
  account_group?: string | null;
  linked_supplier?: string | null; // customers only
}

// An entry of the group partner list. `company` is '' when it is not known; OUTSIDE says the number is no group company.
export interface FinanceEntry { side: Side; number: string; company: string; state: PartnerState | 'OUTSIDE' }

export interface Partner {
  side: Side;
  number: string;
  company: string; // '' when no single company is known
  state: PartnerState;
  evidence: string[];
}

export type PartnerPointCode = 'NOT_CONFIRMED' | 'TRADING_PARTNER_ONLY' | 'MISSED_BY_CLASS' |
  'TRADING_PARTNER_CONFLICT' | 'FLAG_NOT_SET' | 'UNKNOWN_FLAG_VALUE' | 'UNKNOWN_IC_NUMBER' | 'UNKNOWN_FINANCE_COMPANY' |
  'OUTSIDE_BY_LIST' | 'OUTSIDE_CONFLICT';

export interface PartnerPoint { code: PartnerPointCode; side: Side; number: string }

export interface PartnerInput {
  companies: GroupCompany[];
  numbers: NumberFacts[];
  finance: FinanceEntry[];
  flag: FlagState;
  signs?: SignSettings;
}

const text = (value: unknown): string => (value == null ? '' : String(value).trim());
const upper = (values: readonly string[]) => new Set(values.map((value) => text(value).toUpperCase()).filter(Boolean));
const byText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);
export const partnerKey = (side: Side, number: string): string => `${side}/${number}`;

/** A number as SAP holds it: digits padded to ten places, anything else trimmed and in capitals. */
export function sapNumber(value: string): string {
  const trimmed = text(value).toUpperCase();
  return /^\d{1,10}$/.test(trimmed) ? trimmed.padStart(10, '0') : trimmed;
}

/** `outside`: the numbers the list takes out of the report although their trading partner would put them in. */
export function recognisePartners(input: PartnerInput):
{ partners: Partner[]; points: PartnerPoint[]; outside: { side: Side; number: string }[] } {
  const signs = input.signs ?? DEFAULT_SIGNS;
  const uses = (sign: Sign) => signs.use.includes(sign);
  const groups = { SUPPLIER: upper(signs.account_groups), CUSTOMER: upper(signs.customer_account_groups) };
  // Company codes are taken as the load holds them, whatever case a number or the Finance list writes them in.
  const codes = new Map(input.companies.map((row) => [text(row.company).toUpperCase(), text(row.company)]));
  const byNumber = new Map<string, string[]>();
  for (const row of input.companies) {
    const number = text(row.company_number);
    if (!number) continue;
    addTo(byNumber, number, row.company);
  }
  // A trading partner that is the company number of none, or of several, names no company.
  const companyOf = (value: unknown): string => {
    const found = byNumber.get(text(value)) ?? [];
    return found.length === 1 ? found[0] : '';
  };
  const finance = new Map<string, FinanceEntry>();
  for (const entry of input.finance) {
    const key = partnerKey(entry.side, sapNumber(entry.number));
    // Never let the order of the list decide: the same number twice is refused, as for the partner numbers.
    if (finance.has(key)) throw new Error('A Finance list number is listed twice');
    finance.set(key, entry);
  }

  const facts = new Map<string, NumberFacts>();
  for (const row of input.numbers) {
    const key = partnerKey(row.side, sapNumber(row.number));
    if (facts.has(key)) throw new Error('A partner number is listed twice');
    facts.set(key, row);
  }
  for (const [key, entry] of finance) {
    if (!facts.has(key)) facts.set(key, { side: entry.side, number: entry.number });
  }

  const found = new Map<string, Partner>();
  const points: PartnerPoint[] = [];
  const outside: { side: Side; number: string }[] = [];
  // Suppliers first: a customer's linked supplier can be its second sign.
  for (const [key, row] of [...facts].sort(([left], [right]) => byText(right.split('/')[0], left.split('/')[0]) || byText(left, right))) {
    const number = sapNumber(row.number);
    const point = (code: PartnerPointCode) => points.push({ code, side: row.side, number });
    const evidence: string[] = [];
    const named = new Set<string>(); // every company any evidence points to
    const sap = new Set<string>(); // number and trading partners only
    const add = (label: string, company: string, fromSap: boolean) => {
      evidence.push(`${label}:${company}`);
      named.add(company);
      if (fromSap) sap.add(company);
    };

    const stripped = number.replace(/^0+/, '');
    let byIc = '';
    let unknownCode = false;
    if (uses('IC_NUMBER') && stripped.startsWith('IC')) {
      byIc = codes.get(stripped.slice(2)) ?? '';
      // An IC number is intercompany even when its code is no company of the load: then no company is named.
      unknownCode = !byIc;
      if (byIc) add('NUMBER', byIc, true);
      else {
        evidence.push('NUMBER_UNKNOWN');
        point('UNKNOWN_IC_NUMBER');
      }
    }
    const byPartner = uses('TRADING_PARTNER') ? companyOf(row.trading_partner) : '';
    if (byPartner) add('TRADING_PARTNER', byPartner, true);
    const lineCompanies = uses('TRADING_PARTNER')
      ? [...new Set((row.line_trading_partners ?? []).map(companyOf).filter(Boolean))].sort() : [];

    let confirmedByFinance = false;
    let suggested = false;
    const entry = finance.get(key);
    const takenOut = entry?.state === 'OUTSIDE';
    // Any other entry makes the number a group company, whether or not it says which.
    const listed = takenOut ? undefined : entry;
    let unidentified = false;
    if (listed) {
      const company = codes.get(text(listed.company).toUpperCase());
      if (!company) {
        unidentified = true;
        if (text(listed.company)) point('UNKNOWN_FINANCE_COMPANY');
        evidence.push('LIST_NOT_IDENTIFIED');
      } else if (listed.state === 'CONFIRMED') {
        confirmedByFinance = true;
        add('FINANCE_CONFIRMED', company, false);
      } else {
        suggested = true;
        add('FINANCE_SUGGESTED', company, false);
      }
    }

    // Only suppliers have the internal flag.
    const flagRead = input.flag === 'COPIED' && row.side === 'SUPPLIER' && uses('FLAG');
    const flags = flagRead ? [...new Set((row.flag_values ?? []).map(text).filter(Boolean))] : [];
    if (flags.some((value) => value !== 'Y')) point('UNKNOWN_FLAG_VALUE');
    const flagged = flags.includes('Y');
    const accountGroup = text(row.account_group).toUpperCase();
    const grouped = uses('ACCOUNT_GROUP') && groups[row.side].has(accountGroup);
    const linked = row.side === 'CUSTOMER' && byPartner && text(row.linked_supplier)
      ? found.get(partnerKey('SUPPLIER', sapNumber(text(row.linked_supplier)))) : undefined;
    const linkedSupplier = linked?.state === 'CONFIRMED' && linked.company === byPartner;

    // A line's trading partner alone makes no group company and names none; it only confirms or contradicts the
    // company other evidence names.
    // OUTSIDE wins over a trading partner alone; with a sign of its own the number stays, as a conflict.
    const otherSign = Boolean(byIc) || unknownCode || flagged || grouped;
    if (takenOut && !otherSign) {
      if (byPartner) {
        outside.push({ side: row.side, number });
        point('OUTSIDE_BY_LIST');
      }
      continue;
    }
    if (!byIc && !unknownCode && !byPartner && !listed && !flagged && !grouped) continue;
    const otherNamed = named.size > 0;
    for (const company of lineCompanies) {
      evidence.push(`LINE_TRADING_PARTNER:${company}`);
      sap.add(company);
      if (otherNamed) named.add(company);
    }
    if (flagged) evidence.push('FLAG');
    if (grouped) evidence.push(`ACCOUNT_GROUP:${accountGroup}`);
    if (linkedSupplier) evidence.push('LINKED_SUPPLIER');

    // A trading partner names a company, but alone never confirms it.
    const secondSign = flagged || grouped || linkedSupplier;
    // Confirmed as a group company of no known code: only when the list says so and names none.
    const confirmedUnnamed = unidentified && listed!.state === 'CONFIRMED' && !text(listed!.company) && named.size === 0;
    if (takenOut) {
      evidence.push('LIST_OUTSIDE');
      point('OUTSIDE_CONFLICT');
    }
    const state: PartnerState = !takenOut && named.size <= 1 &&
      (byIc || confirmedByFinance || confirmedUnnamed || (byPartner && secondSign)) ? 'CONFIRMED' : 'TO_BE_CONFIRMED';
    found.set(key, { side: row.side, number, company: named.size === 1 ? [...named][0] : '', state, evidence });

    if (state !== 'CONFIRMED') point('NOT_CONFIRMED');
    else if (row.side === 'SUPPLIER' && classifySupplier(number) !== 'INTERCOMPANY') point('MISSED_BY_CLASS');
    if (byPartner && !byIc && !confirmedByFinance && !secondSign) point('TRADING_PARTNER_ONLY');
    if (sap.size > 1) point('TRADING_PARTNER_CONFLICT');
    // A missing flag never rules a supplier out; Finance is shown that the flag disagrees.
    if (flagRead && (byIc || byPartner) && !flagged) point('FLAG_NOT_SET');
  }
  const partners = [...found].sort(([left], [right]) => byText(left, right)).map(([, partner]) => partner);
  return { partners, points, outside };
}
