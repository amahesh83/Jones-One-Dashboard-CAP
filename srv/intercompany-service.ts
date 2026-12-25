// `overview` and `pair` of the intercompany report. Every amount of an answer is added up from the stored lines of the
// companies the person holds, and a pair seen with both books must agree with its stored row, or nothing is shown.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { checkStillAllowed, noStore } from './export.ts';
import { addTo } from './group.ts';
import { accountList, listVersion } from './intercompany-account-list.ts';
import { formatAmount } from './invoiced.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { chosenCompanies, refuse } from './scope.ts';
import { checkVersion, liveVersion } from './summary.ts';

const core = (name: string): string => `jod.core.Intercompany${name}`;
const sum = (rows: any[], column: string): Decimal =>
  rows.reduce((total: Decimal, row: any) => addDecimal(total, parseDecimal(String(row[column]))), parseDecimal('0'));
const exact = (value: Decimal): string => toFixedDecimal(value, value.scale);

type Text = (value: unknown, currency: string) => string | null;

async function textOf(db: any, load_id: string): Promise<Text> {
  const { SELECT } = (cds as any).ql;
  const tcurx = await db.run(SELECT.from('jod.raw.TCURX').where({ load_id }));
  const decimals = Object.fromEntries(tcurx.map((row: any) => [row.CURRKEY, Number(row.CURRDEC)]));
  return (value, currency) => (value === null || value === undefined ? null : formatAmount(String(value), currency, decimals));
}

// The live version and what is read of it. A line belongs to the book of its company: others are never read.
async function open(db: any, held: string[], expected: unknown) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, held, 'intercompany');
  checkVersion(live, expected);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'intercompany' }));
  const lines: any[] = await db.run(SELECT.from(core('Lines'))
    .columns('line_no', 'company_code', 'partner_company', 'side', 'state', 'figure', 'nature', 'nature_reason', 'nature_direction',
      'currency_code', 'amount', 'local_currency', 'local_amount', 'match_label')
    .where({ load_id: live.load_id, company_code: { in: live.published } }));
  return { live, published_at: active.changed_at, lines, text: await textOf(db, live.load_id) };
}

const lineKey = (seller: string, buyer: string, currency: string, state: string) => [seller, buyer, currency, state].join('|');
/** The lines of each pair, in the book they are in: a sale is the seller's line, a purchase or payment the buyer's; any other goes by its side. */
function byPair(lines: any[]): Map<string, any[]> {
  const found = new Map<string, any[]>();
  for (const line of lines) {
    if (!line.partner_company) continue;
    const sold = line.figure === 'SOLD' || (line.figure !== 'BOUGHT' && line.figure !== 'PAID' && line.side === 'CUSTOMER');
    addTo(found, lineKey(sold ? line.company_code : line.partner_company, sold ? line.partner_company : line.company_code,
      line.currency_code, line.state), line);
  }
  return found;
}

// The stored rows, and a row for each pair the calculation compares nothing of (payments, a loan or a dividend only),
// which has none stored. Such a row holds the payments alone; a line that should have been compared fails its check.
function withUnstored(stored: any[], rows: Map<string, any[]>): any[] {
  const found = new Map(stored.map((pair) => [lineKey(pair.seller, pair.buyer, pair.currency_code, pair.state), pair]));
  for (const [key, lines] of rows) {
    if (found.has(key)) continue;
    const [seller, buyer, currency_code, state] = key.split('|');
    const paid = lines.filter((line) => line.figure === 'PAID');
    found.set(key, { seller, buyer, currency_code, state, paid: paid.length ? exact(sum(paid, 'amount')) : null });
  }
  return [...found.keys()].sort().map((key) => found.get(key));
}

// One pair as the person may see it, and whether its stored row agrees with the lines.
function pairRow(pair: any, lines: any[], held: Set<string>, text: Text): { row: Record<string, unknown>; ties: boolean } {
  const [seller, buyer] = [held.has(pair.seller), held.has(pair.buyer)];
  const both = seller && buyer;
  const own = (figure: string, nature?: string) => lines.filter((line) => line.figure === figure && (!nature || line.nature === nature));
  let ties = true;
  // A column no line adds to is empty in the store; so is it here.
  const column = (name: string, figure: string, nature: string | undefined, visible: boolean): string | null => {
    if (!visible) return null;
    const found = own(figure, nature);
    const total = found.length ? sum(found, 'amount') : null;
    const stored = pair[name] === null || pair[name] === undefined ? null : parseDecimal(String(pair[name]));
    ties &&= stored === null || total === null ? stored === total : compareDecimal(stored, total) === 0;
    return text(total === null ? null : exact(total), pair.currency_code);
  };
  const row = {
    seller: pair.seller, buyer: pair.buyer, currency: pair.currency_code, state: pair.state,
    access: both ? 'BOTH' : seller ? 'SELLER' : 'BUYER',
    compared: invoices(lines).some((line) => ['GOODS_SERVICES', 'NOT_KNOWN', 'MIGRATION'].includes(line.nature)),
    bought: column('bought', 'BOUGHT', 'GOODS_SERVICES', buyer), sold: column('sold', 'SOLD', 'GOODS_SERVICES', seller),
    difference: null as string | null, outcome: both ? pair.outcome ?? null : null, outcome_reason: both ? pair.outcome_reason ?? null : null,
    paid: column('paid', 'PAID', undefined, buyer),
    not_known_bought: column('not_known_bought', 'BOUGHT', 'NOT_KNOWN', buyer),
    not_known_sold: column('not_known_sold', 'SOLD', 'NOT_KNOWN', seller),
    migration_bought: column('migration_bought', 'BOUGHT', 'MIGRATION', buyer),
    migration_sold: column('migration_sold', 'SOLD', 'MIGRATION', seller),
    migration_count: invoices(lines).filter((line) => line.nature === 'MIGRATION').length,
    // With one book alone it could tell of the other company's amounts.
    other_state: both ? Boolean(pair.other_state) : null,
  };
  if (both && pair.difference !== null && pair.difference !== undefined) {
    ties &&= compareDecimal(parseDecimal(String(pair.difference)),
      subtractDecimal(parseDecimal(String(pair.bought)), parseDecimal(String(pair.sold)))) === 0;
    row.difference = text(pair.difference, pair.currency_code);
  }
  return { row, ties };
}

// With one book alone, a pair is there only when that book has a line: its existence says nothing of the other's.
const shown = (pair: any, lines: any[], held: Set<string>): boolean =>
  (held.has(pair.seller) && held.has(pair.buyer)) || lines.length > 0;
// These points come from the partner document, so they need both books.
const TWO_BOOKS = new Set(['DIFFERENT_MONTHS', 'DIFFERENT_NATURES']);

// Lines grouped by the named values, each group with its sum and count.
function grouped(lines: any[], keys: Record<string, string>, amount: string, currency: string, text: Text) {
  const groups = new Map<string, any[]>();
  for (const line of lines) addTo(groups, Object.values(keys).map((key) => line[key] ?? '').join('|'), line);
  return [...groups.keys()].sort().map((group) => {
    const found = groups.get(group)!;
    const values = Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, found[0][key] ?? '']));
    return { ...values, amount: text(exact(sum(found, amount)), found[0][currency]), lines: found.length };
  });
}

const counted = (names: string[]) => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts.keys()].sort().map((name) => ({ name, lines: counts.get(name)! }));
};
const invoices = (lines: any[]) => lines.filter((line) => line.figure === 'BOUGHT' || line.figure === 'SOLD');
const stored = (db: any, table: string, load_id: string) =>
  db.run((cds as any).ql.SELECT.from(core(table)).where({ load_id }));

async function overview(db: any, held: string[], expected: unknown) {
  const { live, published_at, lines, text } = await open(db, held, expected);
  const companies = new Set(live.published);
  const rows = byPair(lines);
  const of = (pair: any): any[] => rows.get(lineKey(pair.seller, pair.buyer, pair.currency_code, pair.state)) ?? [];
  const held_rows = (await stored(db, 'Pairs', live.load_id)).filter((pair: any) => companies.has(pair.seller) || companies.has(pair.buyer));
  const pairs = withUnstored(held_rows, rows)
    .filter((pair: any) => shown(pair, of(pair), companies))
    .map((pair: any) => pairRow(pair, of(pair), companies, text));
  const head = { version: live.version, published_at };
  if (pairs.some((pair: any) => !pair.ties)) return { state: 'WAITING', ...head };
  const byNumber = new Map(lines.map((line) => [line.line_no, line]));
  const reported: any[] = await db.run((cds as any).ql.SELECT.from('jod.mart.ControlTotals').columns('company_code')
    .where({ measure: 'intercompany', version: live.version }));
  const holdsAll = reported.every((row) => companies.has(row.company_code));
  const [build] = await stored(db, 'Builds', live.load_id);
  return {
    state: 'READY', ...head,
    account_list_changed: (build?.account_list_version ?? '') !== listVersion(await accountList(db)),
    account_groups_set: Boolean(build?.account_groups_set),
    companies: live.published,
    totals: [
      ...grouped(invoices(lines), { currency: 'local_currency', state: 'state', figure: 'figure', nature: 'nature', reason: 'nature_reason' },
        'local_amount', 'local_currency', text),
      // Added up here, so that the screen adds up nothing.
      ...grouped(invoices(lines), { currency: 'local_currency', state: 'state', figure: 'figure' }, 'local_amount', 'local_currency', text)
        .map((row) => ({ ...row, nature: 'ALL', reason: '' })),
    ],
    pairs: pairs.map((pair: any) => pair.row),
    // A point about a line is counted only for a person who holds its company. One about a partner or an account can
    // come from any book, so it is counted only for a person who holds every company of the report.
    points: counted((await stored(db, 'Points', live.load_id))
      .filter((point: any) => {
        if (point.line_no === null) return holdsAll;
        const line = byNumber.get(point.line_no);
        return line !== undefined && (!TWO_BOOKS.has(point.code) || companies.has(line.partner_company));
      }).map((point: any) => point.code)),
  };
}

async function pair(db: any, held: string[], seller: string, buyer: string, expected: unknown) {
  const { live, published_at, lines, text } = await open(db, held, expected);
  const companies = new Set(live.published);
  const { SELECT } = (cds as any).ql;
  const rows = byPair(lines);
  const of = (row: any): any[] => rows.get(lineKey(seller, buyer, row.currency_code, row.state)) ?? [];
  const between = new Map([...rows].filter(([key]) => key.startsWith(`${seller}|${buyer}|`)));
  const found = withUnstored(await db.run(SELECT.from(core('Pairs')).where({ load_id: live.load_id, seller, buyer })), between)
    .filter((row: any) => shown(row, of(row), companies));
  if (!found.length) refuse(404, 'No such pair');
  const own = found.flatMap(of);
  const pairs = found.map((row: any) => pairRow(row, of(row), companies, text));
  const head = { version: live.version, published_at };
  if (pairs.some((row: any) => !row.ties)) return { state: 'WAITING', ...head };
  return {
    state: 'READY', ...head,
    pairs: pairs.map((row: any) => row.row),
    blocks: grouped(invoices(own), {
      currency: 'currency_code', state: 'state', figure: 'figure', nature: 'nature', direction: 'nature_direction', reason: 'nature_reason',
    }, 'amount', 'currency_code', text),
    held_back: counted(own.filter((line: any) => ['ON_ACCOUNT', 'SPECIAL_GL'].includes(line.figure)).map((line: any) => line.figure)),
    // How partner documents were found tells whether the other book has them.
    matches: companies.has(seller) && companies.has(buyer) ? counted(invoices(own).map((line) => line.match_label).filter(Boolean)) : [],
  };
}

const COMPANY = /^[A-Za-z0-9]{1,4}$/;

export default class IntercompanyService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // One audit row before each answer: who asked for which companies and version, never an amount or a number.
    const answer = async (req: any, action: string, held: string[], read: () => Promise<unknown>) => {
      noStore();
      const found = await read();
      await checkStillAllowed((cds as any).db, req.user, held, 'Your access changed while this was being read');
      await recordQuery((cds as any).db, req.user.id, `IntercompanyService.${action}`,
        JSON.stringify({ companies: held, expected_version: req.data.expected_version ?? null }));
      return found;
    };
    (this as any).on('overview', async (req: any) => {
      const db = (cds as any).db;
      const held = await chosenCompanies(db, req.user.id, req.data.companies);
      return answer(req, 'overview', held, () => overview(db, held, req.data.expected_version));
    });
    (this as any).on('pair', async (req: any) => {
      const db = (cds as any).db;
      const { seller, buyer } = req.data;
      if (!COMPANY.test(seller ?? '') || !COMPANY.test(buyer ?? '')) return req.reject(400, 'Give the seller and the buyer');
      const all = await chosenCompanies(db, req.user.id, 'all');
      // Neither of the two: nothing is said, not even whether the pair exists.
      const held = [seller, buyer].filter((code: string) => all.includes(code));
      if (!held.length) return req.reject(403, 'No access to either company');
      return answer(req, 'pair', held, () => pair(db, held, seller, buyer, req.data.expected_version));
    });
    return super.init();
  }
}
