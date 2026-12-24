// The booking route of a document and the nature of a line: what the money was for
// (docs/measures/intercompany.md, "Booking route" and "Nature of a line"). The account decides, never the text.
import type { AccountPart } from './intercompany-accounts.ts';

export type Route = 'MIGRATION' | 'SUBCONTRACT_CHAIN' | 'PURCHASE_ORDER' | 'TIMESHEET' | 'COST_REPOSTING' | 'DIRECT_NO_ORDER' | 'JOURNAL';
export type Nature = 'GOODS_SERVICES' | 'MIGRATION' | 'DIVIDEND' | 'LOAN' | 'OTHER' | 'NOT_KNOWN';
export type NatureReason = '' | 'SEVERAL_NATURES' | 'ACCOUNT_NOT_LISTED' | 'SEVERAL_PARTIES' | 'NOT_WORKED_OUT' |
  'NOT_COPIED' | 'NOTHING_CLEARED';

export interface ListedAccount {
  account: string;
  nature: 'GOODS_SERVICES' | 'DIVIDEND' | 'LOAN' | 'OTHER' | 'CLEARING';
  direction: string; // of a dividend or a loan, as the account list gives it
  state: 'PROPOSED' | 'CONFIRMED';
}
export interface LineNature {
  nature: Nature;
  nature_from: '' | 'MIGRATION_TYPE' | 'ACCOUNTS' | 'ROUTE';
  nature_reason: NatureReason; // why it is not known
  direction: string;
  proposed: boolean; // from an account Finance has not confirmed
}

const DIRECT_TYPES = new Set(['KR', 'KG', 'KA', 'DR', 'DG', 'DA']);
export const ROUTES_THAT_GIVE = new Set<Route>(['SUBCONTRACT_CHAIN', 'PURCHASE_ORDER', 'TIMESHEET', 'COST_REPOSTING']);

export function bookingRoute(awtyp: string, type: string): Exclude<Route, 'MIGRATION'> {
  if (awtyp === 'DIDPC') return 'SUBCONTRACT_CHAIN';
  if (awtyp === 'RMRP') return 'PURCHASE_ORDER';
  if (awtyp === 'CATS') return 'TIMESHEET';
  if (awtyp === 'COBK') return 'COST_REPOSTING';
  return awtyp === 'BKPF' && DIRECT_TYPES.has(type) ? 'DIRECT_NO_ORDER' : 'JOURNAL';
}

const nature = (value: Nature, from: LineNature['nature_from'], reason: NatureReason = ''): LineNature =>
  ({ nature: value, nature_from: from, nature_reason: reason, direction: '', proposed: false });
export const migrationNature = (): LineNature => nature('MIGRATION', 'MIGRATION_TYPE');

/** The nature of the lines of one document that is not a migration entry. */
export function documentNature(input: {
  parts: AccountPart[]; // the document's own accounts, never the accounts on the order
  accounts: Map<string, ListedAccount>; // the account list of the company's chart
  route: Route;
  onlyPartnerLine: boolean; // the document has no other line at all
  oneParty?: boolean; // its supplier and customer lines are all of one number
  others?: string[]; // the accounts on its other lines, without VAT
}): LineNature {
  const routeGives = ROUTES_THAT_GIVE.has(input.route);
  const fromRoute = () => nature('GOODS_SERVICES', 'ROUTE');
  const notKnown = (reason: NatureReason) => nature('NOT_KNOWN', '', reason);
  const fromAccounts = (telling: ListedAccount[]): LineNature => {
    const directions = new Set(telling.map((entry) => entry.direction));
    return {
      ...nature(telling[0].nature as Nature, 'ACCOUNTS'),
      direction: directions.size === 1 ? [...directions][0] : '',
      proposed: telling.some((entry) => entry.state !== 'CONFIRMED'),
    };
  };
  // Order routes of one party: a listed dividend, loan or other still decides; all else is goods and services.
  if (routeGives && input.oneParty) {
    const listed = (input.others ?? []).map((account) => input.accounts.get(account));
    const telling = listed.filter((entry) => entry && entry.nature !== 'CLEARING') as ListedAccount[];
    const natures = new Set(telling.map((entry) => entry.nature));
    if (natures.size > 1) return notKnown('SEVERAL_NATURES');
    const decides = natures.size === 1 && (telling[0].nature !== 'GOODS_SERVICES' || !listed.includes(undefined));
    return decides ? fromAccounts(telling) : fromRoute();
  }
  for (const part of input.parts) {
    if (part.kind === 'SEVERAL_PARTIES') return notKnown('SEVERAL_PARTIES');
    if (part.kind === 'NOT_COPIED') return routeGives ? fromRoute() : notKnown('NOT_COPIED');
    if (part.kind === 'NOT_WORKED_OUT') return routeGives && input.onlyPartnerLine ? fromRoute() : notKnown('NOT_WORKED_OUT');
  }

  // VAT follows the net lines, and a clearing account says nothing by itself.
  const listed = input.parts.filter((part) => part.kind === 'NET').map((part) => input.accounts.get(part.account));
  const telling = listed.filter((entry) => entry && entry.nature !== 'CLEARING') as ListedAccount[];
  const natures = new Set(telling.map((entry) => entry.nature as Nature));
  if (natures.size > 1) return notKnown('SEVERAL_NATURES');
  if (listed.includes(undefined)) return notKnown('ACCOUNT_NOT_LISTED');
  return natures.size ? fromAccounts(telling) : routeGives ? fromRoute() : notKnown('NOT_WORKED_OUT');
}

// Where the cleared lines give different reasons, the payment shows the first of these, whatever their order.
const REASONS: NatureReason[] = ['SEVERAL_NATURES', 'ACCOUNT_NOT_LISTED', 'SEVERAL_PARTIES', 'NOT_WORKED_OUT', 'NOT_COPIED',
  'NOTHING_CLEARED'];

/** A payment takes the nature of the invoices it cleared: several natures, or none cleared, is not known. */
export function paymentNature(cleared: LineNature[]): LineNature {
  if (!cleared.length) return nature('NOT_KNOWN', '', 'NOTHING_CLEARED');
  if (new Set(cleared.map((row) => row.nature)).size > 1) return nature('NOT_KNOWN', '', 'SEVERAL_NATURES');
  const reasons = new Set(cleared.map((row) => row.nature_reason));
  const froms = new Set(cleared.map((row) => row.nature_from));
  const directions = new Set(cleared.map((row) => row.direction));
  return {
    nature: cleared[0].nature,
    nature_from: froms.size === 1 ? cleared[0].nature_from : '',
    nature_reason: REASONS.find((reason) => reasons.has(reason)) ?? '',
    direction: directions.size === 1 ? cleared[0].direction : '',
    proposed: cleared.some((row) => row.proposed),
  };
}
