// Builds one load's intercompany report from its copied SAP rows (docs/measures/intercompany.md): who is a group
// company, their items with headers and the other lines of each document, then the calculation and the store.
// The load's Paid figure must have passed its check: Paid lines are taken from it, never worked out again.
import cds from '@sap/cds';
import { settingValue } from './admin-settings.ts';
import { storeIntercompany } from './core-intercompany.ts';
import { accountList, listVersion } from './intercompany-account-list.ts';
import { migrationListVersion } from './intercompany-list-store.ts';
import { partnerList, partnerListVersion } from './intercompany-partner-list.ts';
import { rateBook } from './group-currency.ts';
import { addTo } from './group.ts';
import { rawCurrencyPlaces } from './problem-values.ts';
import { sapDate, tcurxCompleteForLoad } from './source-values.ts';
import { parseDecimal, shiftDecimal, toFixedDecimal } from './measures/decimal.ts';
import { calculateIntercompany, type Header, type IntercompanyInput, type Item, type PaidEvent } from './measures/intercompany.ts';
import {
  partnerKey, recognisePartners, sapNumber, SIGNS, type NumberFacts, type PartnerPoint, type Side,
} from './measures/intercompany-partners.ts';

/** Set in the deployment, never in the code: the account groups that mark group companies. */
export interface IntercompanySettings {
  accountGroups?: { supplier?: string[]; customer?: string[] };
}
export const MIGRATION_SETTING = 'intercompany.migration_document_types';
const FLAG = 'Z_INTERNAL_VENDOR';
const CHUNK = 500;

const text = (value: unknown): string => (value == null ? '' : String(value).trim());
const copied = (value: unknown): string | null => (value == null ? null : String(value).trim()); // null: not copied
const documentKey = (row: any): string => `${row.BUKRS}/${row.GJAHR}/${row.BELNR}`;

export async function intercompanyInput(db: any, load_id: string, settings: IntercompanySettings = {}) {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const client = { load_id, MANDT: load.client };
  const migrationTypes = await settingValue(db, MIGRATION_SETTING) as string[];
  const read = (table: string, more: Record<string, unknown> = {}) =>
    db.run(SELECT.from(`jod.raw.${table}`).where({ ...client, ...more }));
  // Large tables are read only for the documents or numbers wanted.
  const readFor = async (table: string, column: string, values: Iterable<string>) => {
    const wanted = [...new Set(values)].filter(Boolean);
    const rows: any[] = [];
    for (let at = 0; at < wanted.length; at += CHUNK) rows.push(...await read(table, { [column]: { in: wanted.slice(at, at + CHUNK) } }));
    return rows;
  };

  const [t001, tcurx, open, cleared, customerOpen, customerCleared, posted] = await Promise.all([
    read('T001'), db.run(SELECT.from('jod.raw.TCURX').where({ load_id })), read('BSIK'), read('BSAK'), read('BSID'), read('BSAD'),
    db.run(SELECT.from('jod.raw.BKPF').columns('BUKRS').where(client).groupBy('BUKRS')),
  ]);
  const active = new Set(posted.map((row: any) => row.BUKRS));
  const companies = t001.map((row: any) => ({
    company: text(row.BUKRS), currency: text(row.WAERS), chart: text(row.KTOPL), company_number: text(row.RCOMP),
    has_postings: active.has(row.BUKRS),
  }));
  const sides: [Side, any[], string][] = [['SUPPLIER', [...open, ...cleared], 'LIFNR'], ['CUSTOMER', [...customerOpen, ...customerCleared], 'KUNNR']];

  // Who is a group company.
  const [lfa1, kna1, cabn, traded] = await Promise.all([
    read('LFA1'), read('KNA1'), read('CABN', { ATNAM: FLAG }), read('BSEG', { VBUND: { '!=': '' } }),
  ]);
  const flags = new Map<string, string[]>();
  for (const row of await readFor('AUSP', 'ATINN', cabn.map((entry: any) => entry.ATINN))) {
    if (text(row.LKENZ)) continue;
    const number = sapNumber(row.OBJEK);
    addTo(flags, number, text(row.ATWRT));
  }
  const lineTraded = new Map<string, string>(traded.map((row: any) => [`${documentKey(row)}/${row.BUZEI}`, text(row.VBUND)]));
  const master = {
    SUPPLIER: new Map<string, any>(lfa1.map((row: any) => [sapNumber(row.LIFNR), row])),
    CUSTOMER: new Map<string, any>(kna1.map((row: any) => [sapNumber(row.KUNNR), row])),
  };
  const numbers = new Map<string, NumberFacts & { line_trading_partners: string[] }>();
  for (const [side, rows, column] of sides) {
    for (const item of rows) {
      const number = sapNumber(item[column]);
      if (!number) continue;
      const key = partnerKey(side, number);
      let facts = numbers.get(key);
      if (!facts) {
        const row = master[side].get(number);
        facts = {
          side, number, trading_partner: text(row?.VBUND), account_group: text(side === 'SUPPLIER' ? row?.KTOKK : row?.KTOKD),
          flag_values: side === 'SUPPLIER' ? flags.get(number) ?? [] : [], linked_supplier: side === 'CUSTOMER' ? text(row?.LIFNR) : '',
          line_trading_partners: [],
        };
        numbers.set(key, facts);
      }
      const partner = lineTraded.get(`${documentKey(item)}/${item.BUZEI}`);
      if (partner) facts.line_trading_partners.push(partner);
    }
  }
  // The group partner list is read here, inside the load run: what it holds now is what this report is built with.
  const partnersListed = await partnerList(db);
  const recognised = recognisePartners({
    companies, numbers: [...numbers.values()], flag: cabn.length ? 'COPIED' : 'UNAVAILABLE',
    finance: partnersListed.map(({ side, number, company, state }) =>
      ({ side, number, company, state: state === 'PROPOSED' ? 'TO_BE_CONFIRMED' as const : state })),
    signs: { use: SIGNS, account_groups: settings.accountGroups?.supplier ?? [], customer_account_groups: settings.accountGroups?.customer ?? [] },
  });
  const group = new Set(recognised.partners.map((partner) => partnerKey(partner.side, partner.number)));
  const items = sides.flatMap(([side, rows, column]) => rows
    .filter((row) => group.has(partnerKey(side, sapNumber(row[column])))).map((row) => ({ side, number: sapNumber(row[column]), row })));

  // Paid lines of the group suppliers, as the Paid measure built them: its vendor payments only, so that other
  // clearings, credit memos and down payments are never counted as paid (docs/measures/intercompany.md, "Figures").
  // A refused Paid build leaves its lines stored, so rows alone prove nothing: the load's Paid version must be checked.
  const [paidVersion] = await db.run(SELECT.from('jod.mart.Versions').columns('status').where({ measure: 'paid', load_id }));
  if (paidVersion?.status !== 'checked') {
    throw new Error(paidVersion ? 'Intercompany is not built: the Paid figure of this load was refused by its check'
      : 'Intercompany needs a checked Paid figure for this load, and it has none');
  }
  const supplierItems = new Set(items.filter((item) => item.side === 'SUPPLIER')
    .map(({ row }) => `${row.BUKRS}/${row.GJAHR}/${row.BELNR}/${row.BUZEI}`));
  const events = new Map<string, Partial<PaidEvent>>();
  const paymentDocuments: string[] = [];
  const wantedPayments = [...new Set(items.filter((item) => item.side === 'SUPPLIER').map(({ row }) => String(row.BELNR)))];
  for (let at = 0; at < wantedPayments.length; at += CHUNK) {
    for (const row of await db.run(SELECT.from('jod.core.PaidLines').where({
      load_id, entry_class: 'VENDOR_PAYMENT', payment_key: { in: wantedPayments.slice(at, at + CHUNK) },
    }))) {
      const item = `${row.company_code}/${row.source_year}/${row.payment_key}/${row.line_key}`;
      if (!supplierItems.has(item)) continue;
      const key = `${item}/${row.event_key}/${row.month}`;
      const event: Partial<PaidEvent> = events.get(key) ?? {
        company: row.company_code, year: row.source_year, document: row.payment_key, item: row.line_key,
        event_document: row.event_key, month: row.month,
      };
      if (row.basis === 'DOCUMENT') Object.assign(event, { currency: row.currency, amount: String(row.amount) });
      else event.local_amount = String(row.amount);
      events.set(key, event);
      paymentDocuments.push(row.event_key);
    }
  }
  if ([...events.values()].some((event) => event.amount === undefined || event.local_amount === undefined)) {
    throw new Error('A Paid line lacks its document or company currency amount');
  }

  // Headers of the items, of what they reverse, and of the payments; every line of the items' documents.
  const itemDocuments = new Set(items.map(({ row }) => documentKey(row)));
  const heads = await readFor('BKPF', 'BELNR', [...items.map(({ row }) => String(row.BELNR)), ...paymentDocuments]);
  const reversed = heads.filter((row) => text(row.STBLG)).map((row) => String(row.STBLG));
  const known = new Set(heads.map(documentKey));
  for (const row of await readFor('BKPF', 'BELNR', reversed)) if (!known.has(documentKey(row))) heads.push(row);
  const headerOf = new Map(heads.map((row) => [documentKey(row), row]));
  // Which supplier or customer each partner line of a document is, so that one party's lines are one party.
  const partyOf = new Map<string, string>(sides.flatMap(([, rows, column]) => rows
    .map((row): [string, string] => [`${documentKey(row)}/${row.BUZEI}`, sapNumber(row[column])])));
  const list = await accountList(db);
  const lines = (await readFor('BSEG', 'BELNR', [...items.map(({ row }) => String(row.BELNR)), ...reversed]))
    .filter((row) => itemDocuments.has(documentKey(row)) || headerOf.has(documentKey(row)));

  const places = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, row.CURRDEC]));
  const complete = await tcurxCompleteForLoad(db, load_id);
  const decimals: Record<string, number> = {};
  const decimalsOf = (currency: string, company_code: string) => (decimals[currency] ??= rawCurrencyPlaces(currency, places, complete,
    { company_code, table_name: 'TCURX', field_name: 'CURRDEC', currency_document: currency }));
  // SAP stores two decimals; the amount is shifted to the currency's own places.
  const amount = (value: unknown, currency: string, company: string): string => {
    const found = decimalsOf(currency, company);
    return toFixedDecimal(shiftDecimal(parseDecimal(text(value) || '0'), 2 - found), found);
  };
  const local = new Map(companies.map((row: any) => [row.company, row.currency]));
  for (const row of companies) if (row.has_postings) decimalsOf(row.currency, row.company);
  for (const event of events.values()) decimalsOf(event.currency!, event.company!);

  const paymentKeys = new Set((await read('TBSL'))
    .filter((row: any) => row.XZAHL === 'X').map((row: any) => String(row.BSCHL)));
  const orders = items.filter((item) => item.side === 'SUPPLIER').map(({ row }) => text(row.EBELN)).filter(Boolean);

  // The invoices of the numbers the list takes out, so that the report can say what it left out. Payments and
  // special G/L items are not invoices. Credit adds in the buyer's books, debit in the seller's.
  const takenOut = new Set(recognised.outside.map((row) => partnerKey(row.side, row.number)));
  const takenRows = sides.flatMap(([side, rows, column]) => rows
    .filter((row) => takenOut.has(partnerKey(side, sapNumber(row[column]))) && !paymentKeys.has(text(row.BSCHL)) && !text(row.UMSKZ))
    .map((row) => ({ side, row })));
  // Their headers give the translation date. They are read apart: these documents are in no figure.
  const takenHeads = new Map((await readFor('BKPF', 'BELNR', takenRows.map(({ row }) => String(row.BELNR))))
    .map((row) => [documentKey(row), row]));
  const outside = takenRows.map(({ side, row }) => {
    const adds = text(row.SHKZG) === (side === 'SUPPLIER' ? 'H' : 'S');
    const signed = (value: string) => (adds || /^0(\.0+)?$/.test(value) ? value : value.startsWith('-') ? value.slice(1) : `-${value}`);
    const header = takenHeads.get(documentKey(row));
    const posting_date = sapDate(header?.BUDAT) ?? '';
    return {
      company: row.BUKRS as string, document: row.BELNR as string, year: row.GJAHR as string, item: row.BUZEI as string,
      currency: local.get(row.BUKRS) as string,
      amount: signed(amount(row.DMBTR, local.get(row.BUKRS) as string, row.BUKRS)),
      document_currency: text(row.WAERS), document_amount: signed(amount(row.WRBTR, text(row.WAERS), row.BUKRS)),
      month: posting_date.slice(0, 7), posting_date, rate_date: sapDate(header?.WWERT) ?? '',
    };
  });

  const input: IntercompanyInput = {
    companies, decimals, partners: recognised.partners,
    headers: heads.map((row): Header => ({
      company: row.BUKRS, year: row.GJAHR, document: row.BELNR, type: text(row.BLART), awtyp: text(row.AWTYP),
      posting_date: sapDate(row.BUDAT) ?? '', rate_date: sapDate(row.WWERT) ?? '', reference: copied(row.XBLNR),
      cross_company_number: copied(row.BVORG), header_text: copied(row.BKTXT), reversal_document: text(row.STBLG),
    })),
    items: items.map(({ side, number, row }): Item => ({
      company: row.BUKRS, year: row.GJAHR, document: row.BELNR, item: row.BUZEI, side, partner: number,
      posting_key: text(row.BSCHL), debit_credit: text(row.SHKZG), special_gl: text(row.UMSKZ), currency: text(row.WAERS),
      amount: amount(row.WRBTR, text(row.WAERS), row.BUKRS), local_amount: amount(row.DMBTR, local.get(row.BUKRS) as string, row.BUKRS),
      order: text(row.EBELN), clearing_document: text(row.AUGBL), invoice_reference: text(row.REBZG),
      // A payment Paid leaves out: nothing cleared and no invoice named.
      on_account: side === 'SUPPLIER' && paymentKeys.has(text(row.BSCHL)) && !text(row.UMSKZ) && !text(row.AUGBL) && !text(row.REBZG),
    })),
    ledger: lines.map((row) => {
      const header = headerOf.get(documentKey(row));
      const currency = text(header?.WAERS) || (local.get(row.BUKRS) as string);
      return {
        company: row.BUKRS, year: row.GJAHR, document: row.BELNR, account_type: text(row.KOART), debit_credit: text(row.SHKZG),
        amount: amount(row.WRBTR, currency, row.BUKRS), local_amount: amount(row.DMBTR, local.get(row.BUKRS) as string, row.BUKRS),
        account: copied(row.HKONT), tax_key: copied(row.KTOSL), party: partyOf.get(`${documentKey(row)}/${row.BUZEI}`) ?? '',
      };
    }),
    order_accounts: (await readFor('EKKN', 'EBELN', orders)).filter((row) => text(row.SAKTO))
      .map((row) => ({ order: row.EBELN, account: text(row.SAKTO) })),
    paid: [...events.values()] as PaidEvent[],
    accounts_copied: lines.some((row) => text(row.HKONT) !== ''),
    account_list: list,
    migration_types: migrationTypes,
  };

  const [rates, factors, types] = await Promise.all([read('TCURR'), read('TCURF'), read('TCURV')]);
  return {
    input, partnerPoints: recognised.points as PartnerPoint[], book: rateBook({ rates, factors, types }),
    listVersion: listVersion(list), partnerListVersion: partnerListVersion(partnersListed), outside,
    migrationListVersion: migrationListVersion(migrationTypes),
  };
}

export async function buildIntercompany(db: any, load_id: string, settings: IntercompanySettings = {}) {
  const {
    input, partnerPoints, book, listVersion: account_list_version, partnerListVersion: partner_list_version, outside,
    migrationListVersion: migration_list_version,
  } = await intercompanyInput(db, load_id, settings);
  const result = calculateIntercompany(input);
  const account_groups_set = [settings.accountGroups?.supplier, settings.accountGroups?.customer].some((groups) => Boolean(groups?.length));
  await storeIntercompany(db, load_id, result, book,
    {
      partners: input.partners, points: partnerPoints, account_list_version, partner_list_version, migration_list_version,
      account_groups_set, outside,
    });
  return result;
}
