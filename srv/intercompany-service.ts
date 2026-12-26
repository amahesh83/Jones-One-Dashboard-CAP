// `overview`, `pair`, `lines` and `document` of the intercompany report. Every amount of an answer is added up from the
// stored lines of the companies the person holds, and each column of a pair they see must agree with its stored row,
// or nothing is shown.
import cds from '@sap/cds';
import { settingDef } from './admin-settings-registry.ts';
import { settingValue } from './admin-settings.ts';
import { recordQuery } from './audit.ts';
import { checkStillAllowed, exportSheet, noStore, type OwnSheet } from './export.ts';
import { addTo } from './group.ts';
import { accountList, listVersion } from './intercompany-account-list.ts';
import { pairSheet } from './intercompany-export.ts';
import { eurView, type EurView } from './intercompany-service-eur.ts';
import { MIGRATION_SETTING } from './intercompany-build.ts';
import { migrationListVersion } from './intercompany-list-store.ts';
import { partnerList, partnerListVersion } from './intercompany-partner-list.ts';
import { formatAmount } from './invoiced.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { chosenCompanies, namesAllowed, refuse } from './scope.ts';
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
async function open(db: any, held: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, held, 'intercompany');
  checkVersion(live, data.expected_version);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'intercompany' }));
  const lines: any[] = await db.run(SELECT.from(core('Lines')).where({ load_id: live.load_id, company_code: { in: live.published } }));
  const text = await textOf(db, live.load_id);
  return { live, published_at: active.changed_at, lines, text, eur: await eurView(db, data, live, text) };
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
function pairRow(pair: any, lines: any[], held: Set<string>, text: Text, eur: EurView | null = null): { row: Record<string, unknown>; ties: boolean } {
  const [seller, buyer] = [held.has(pair.seller), held.has(pair.buyer)];
  const both = seller && buyer;
  const own = (figure: string, nature?: string) => lines.filter((line) => line.figure === figure && (!nature || line.nature === nature));
  let ties = true;
  const cells: { name: string; eur: ReturnType<EurView['part']> }[] = [];
  // A column no line adds to is empty in the store; so is it here.
  const column = (name: string, figure: string, nature: string | undefined, visible: boolean): string | null => {
    if (!visible) return null;
    const found = own(figure, nature);
    if (eur && found.length) cells.push({ name, eur: eur.part(found) });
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
  if (!eur) return { row, ties };
  // The difference of the converted amounts is only a display: the result stays the one of the document currency.
  const complete = (name: string) => cells.find((cell) => cell.name === name && cell.eur.state === 'ready')?.eur.total;
  const [bought, sold] = [complete('bought'), complete('sold')];
  const difference = row.difference !== null && bought && sold ? subtractDecimal(parseDecimal(bought), parseDecimal(sold)) : null;
  return { row: { ...row, eur: cells, eur_difference: difference && exact(difference) }, ties };
}

// With one book alone, a pair is there only when that book has a line: its existence says nothing of the other's.
const shown = (pair: any, lines: any[], held: Set<string>): boolean =>
  (held.has(pair.seller) && held.has(pair.buyer)) || lines.length > 0;
// These points come from the partner document, so they need both books.
const TWO_BOOKS = new Set(['DIFFERENT_MONTHS', 'DIFFERENT_NATURES']);

// Lines grouped by the named values, each group with its sum and count.
function grouped(lines: any[], keys: Record<string, string>, amount: string, currency: string, text: Text, eur: EurView | null = null) {
  const groups = new Map<string, any[]>();
  for (const line of lines) addTo(groups, Object.values(keys).map((key) => line[key] ?? '').join('|'), line);
  return [...groups.keys()].sort().map((group) => {
    const found = groups.get(group)!;
    const values = Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, found[0][key] ?? '']));
    return { ...values, amount: text(exact(sum(found, amount)), found[0][currency]), lines: found.length,
      ...(eur ? { eur: eur.part(found) } : {}) };
  });
}

// Totals in EUR over every currency: one for each state, figure and nature, and one for all natures.
function eurTotals(lines: any[], eur: EurView) {
  const by = (keys: string[], rest: Record<string, string>) => {
    const groups = new Map<string, any[]>();
    for (const line of lines) addTo(groups, keys.map((key) => line[key] ?? '').join('|'), line);
    return [...groups.keys()].sort().map((group) => {
      const [first] = groups.get(group)!;
      return { state: first.state, figure: first.figure, nature: first.nature, reason: first.nature_reason ?? '', ...rest,
        eur: eur.part(groups.get(group)!) };
    });
  };
  return [...by(['state', 'figure', 'nature', 'nature_reason'], {}), ...by(['state', 'figure'], { nature: 'ALL', reason: '' })];
}

const counted = (names: string[]) => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts.keys()].sort().map((name) => ({ name, lines: counts.get(name)! }));
};
const invoices = (lines: any[]) => lines.filter((line) => line.figure === 'BOUGHT' || line.figure === 'SOLD');
const stored = (db: any, table: string, load_id: string) =>
  db.run((cds as any).ql.SELECT.from(core(table)).where({ load_id }));

async function overview(db: any, held: string[], data: any) {
  const { live, published_at, lines, text, eur } = await open(db, held, data);
  const companies = new Set(live.published);
  const rows = byPair(lines);
  const of = (pair: any): any[] => rows.get(lineKey(pair.seller, pair.buyer, pair.currency_code, pair.state)) ?? [];
  const held_rows = (await stored(db, 'Pairs', live.load_id)).filter((pair: any) => companies.has(pair.seller) || companies.has(pair.buyer));
  const pairs = withUnstored(held_rows, rows)
    .filter((pair: any) => shown(pair, of(pair), companies))
    .map((pair: any) => pairRow(pair, of(pair), companies, text, eur));
  const head = { version: live.version, published_at };
  if (pairs.some((pair: any) => !pair.ties)) return { state: 'WAITING', ...head };
  const byNumber = new Map(lines.map((line) => [line.line_no, line]));
  const reported: any[] = await db.run((cds as any).ql.SELECT.from('jod.mart.ControlTotals').columns('company_code')
    .where({ measure: 'intercompany', version: live.version }));
  const holdsAll = reported.every((row) => companies.has(row.company_code));
  const [build] = await stored(db, 'Builds', live.load_id);
  // What the partner list took out of the books the person holds.
  const taken = (await stored(db, 'Excluded', live.load_id))
    .filter((row: any) => row.reason === 'OUTSIDE_BY_LIST' && companies.has(row.company_code));
  // For EUR they are read by their document amounts, as the lines are.
  const takenLines = taken.map((row: any) => ({ ...row, currency_code: row.document_currency, amount: row.document_amount }));
  return {
    state: 'READY', ...head,
    account_list_changed: (build?.account_list_version ?? '') !== listVersion(await accountList(db)),
    partner_list_changed: (build?.partner_list_version ?? '') !== partnerListVersion(await partnerList(db)),
    migration_list_version: build?.migration_list_version ?? null,
    // A report built before the version was recorded used the default list.
    migration_list_changed: (build?.migration_list_version ?? migrationListVersion(settingDef(MIGRATION_SETTING)!.default as string[]))
      !== migrationListVersion(await settingValue(db, MIGRATION_SETTING) as string[]),
    outside: grouped(taken, { currency: 'currency_code' }, 'amount', 'currency_code', text), // invoices, company currency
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
    ...(eur ? {
      group_eur: eur.head([...lines, ...takenLines]), eur_totals: eurTotals(invoices(lines), eur), outside_eur: eur.part(takenLines),
    } : {}),
  };
}

// The overview's pair table as a file: what the screen gets for the same companies, version and currency.
async function pairsFile(db: any, user: any, data: any): Promise<OwnSheet> {
  const { format, expected_version } = data;
  if (format !== 'csv' && format !== 'xlsx') refuse(400, 'format must be csv or xlsx');
  if (!Number.isInteger(expected_version) || expected_version < 1) refuse(400, 'expected_version is required: the version shown on screen');
  const held = await chosenCompanies(db, user.id, data.companies);
  const answer: any = await overview(db, held, data);
  if (answer.state !== 'READY') refuse(422, 'The totals do not agree with their lines, so no file is made', 'TotalsDoNotAgree');
  const live = await liveVersion(db, held, 'intercompany');
  // A version published since the answer was made would give the file its name, audit row and countries.
  if (live.version !== answer.version) {
    refuse(409, 'The data changed while the file was being made; refresh and export again', 'VersionChanged');
  }
  const companies: any[] = await db.run((cds as any).ql.SELECT.from('jod.raw.T001').columns('BUKRS', 'LAND1')
    .where({ load_id: live.load_id }));
  const countries = new Map(companies.map((row) => [row.BUKRS, row.LAND1 ?? '']));
  return {
    sheet: pairSheet(answer, live.missing, countries, user.id), format, version: live.version, held,
    file: answer.group_eur ? 'intercompany-pairs-eur' : 'intercompany-pairs',
    filter: { companies: live.published.join(','), currency: answer.group_eur ? 'EUR' : 'document', format },
  };
}

async function pair(db: any, held: string[], seller: string, buyer: string, data: any) {
  const { live, published_at, lines, text, eur } = await open(db, held, data);
  const companies = new Set(live.published);
  const { SELECT } = (cds as any).ql;
  const rows = byPair(lines);
  const of = (row: any): any[] => rows.get(lineKey(seller, buyer, row.currency_code, row.state)) ?? [];
  const between = new Map([...rows].filter(([key]) => key.startsWith(`${seller}|${buyer}|`)));
  const found = withUnstored(await db.run(SELECT.from(core('Pairs')).where({ load_id: live.load_id, seller, buyer })), between)
    .filter((row: any) => shown(row, of(row), companies));
  if (!found.length) refuse(404, 'No such pair');
  const own = found.flatMap(of);
  const pairs = found.map((row: any) => pairRow(row, of(row), companies, text, eur));
  const head = { version: live.version, published_at };
  if (pairs.some((row: any) => !row.ties)) return { state: 'WAITING', ...head };
  return {
    state: 'READY', ...head,
    pairs: pairs.map((row: any) => row.row),
    blocks: grouped(invoices(own), {
      currency: 'currency_code', state: 'state', figure: 'figure', nature: 'nature', direction: 'nature_direction', reason: 'nature_reason',
    }, 'amount', 'currency_code', text, eur),
    held_back: grouped(own.filter((line: any) => ['ON_ACCOUNT', 'SPECIAL_GL'].includes(line.figure)),
      { currency: 'currency_code', state: 'state', figure: 'figure' }, 'amount', 'currency_code', text, eur),
    // How partner documents were found tells whether the other book has them.
    matches: companies.has(seller) && companies.has(buyer) ? counted(invoices(own).map((line) => line.match_label).filter(Boolean)) : [],
    ...(eur ? { group_eur: eur.head(own) } : {}),
  };
}

// One line as the person may see it.
function lineRows(db: any, user: any, load_id: string, companies: Set<string>, text: Text, eur: EurView | null) {
  const named = namesAllowed(user);
  const day = (value: string | null) => value || null;
  const amountOf = (value: unknown, currency: string) => text(value, currency);
  return async (lines: any[]) => {
    const { SELECT } = (cds as any).ql;
    const parts: any[] = lines.length ? await db.run(SELECT.from(core('Accounts'))
      .where({ load_id, line_no: { in: lines.map((line) => line.line_no) } }).orderBy('line_no', 'part_no')) : [];
    const accounts = new Map<number, any[]>();
    for (const part of parts) addTo(accounts, part.line_no, part);
    return lines.map((line) => {
      const both = companies.has(line.partner_company);
      return {
        line_no: line.line_no, company_code: line.company_code, document_number: line.document_number,
        fiscal_year: line.fiscal_year, item: line.item, posting_date: day(line.posting_date), month: line.month,
        document_type: line.document_type, route: line.route, figure: line.figure, nature: line.nature,
        nature_from: line.nature_from, nature_reason: line.nature_reason, nature_direction: line.nature_direction,
        nature_proposed: Boolean(line.nature_proposed), currency: line.currency_code,
        amount: amountOf(line.amount, line.currency_code), local_currency: line.local_currency,
        local_amount: amountOf(line.local_amount, line.local_currency),
        eur_date: line.eur_date, eur_date_source: line.eur_date_source,
        order_number: line.order_number || null,
        ...(named ? { reference_text: line.reference_text, header_text: line.header_text } : {}),
        // Both can name the partner's document.
        cross_company_number: both ? line.cross_company_number : null, match_label: both ? line.match_label : null,
        clearing_document: line.clearing_document || null,
        accounts: (accounts.get(line.line_no) ?? []).map((part) => ({
          kind: part.kind, account: part.account, amount: amountOf(part.amount, line.currency_code),
          local_amount: amountOf(part.local_amount, line.local_currency),
        })),
        ...(eur ? eur.line(line) : {}),
      };
    });
  };
}

const sortKey = (line: any): string =>
  [line.posting_date, line.company_code, line.document_number, line.fiscal_year, line.item, String(line.line_no).padStart(9, '0')].join('|');
const inOrder = (lines: any[]): any[] => [...lines].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));

interface Clicked {
  seller: string; buyer: string; currency: string; state: string; figure: string; nature: string;
  reason: string | null; direction: string | null; // null: not narrowed
}

// The lines of one figure of a pair, tied to the pair's stored row. The figure's book must be one the person holds.
async function figureOf(db: any, held: string[], at: Clicked, data: any) {
  const { live, published_at, lines, text, eur } = await open(db, held, data);
  const companies = new Set(live.published);
  const rows = byPair(lines).get(lineKey(at.seller, at.buyer, at.currency, at.state)) ?? [];
  const { SELECT } = (cds as any).ql;
  const [stored] = withUnstored(await db.run(SELECT.from(core('Pairs'))
    .where({ load_id: live.load_id, seller: at.seller, buyer: at.buyer, currency_code: at.currency, state: at.state })),
    new Map(rows.length ? [[lineKey(at.seller, at.buyer, at.currency, at.state), rows]] : []));
  const narrowed = (value: string | null, held: unknown) => value === null || value === (held ?? '');
  const figure = rows.filter((line) => line.figure === at.figure && (!at.nature || line.nature === at.nature) &&
    narrowed(at.reason, line.nature_reason) && narrowed(at.direction, line.nature_direction));
  if (!stored || !figure.length) refuse(404, NOT_THERE);
  return { live, companies, lines, text, eur, figure, ties: pairRow(stored, rows, companies, text).ties,
    head: { version: live.version, published_at } };
}

const NOT_THERE = 'No such line in this figure';

async function linesOf(db: any, user: any, held: string[], at: Clicked, data: any) {
  const { live, companies, text, eur, figure, ties, head } = await figureOf(db, held, at, data);
  if (!ties) return { state: 'WAITING', ...head };
  const sorted = inOrder(figure);
  let from = 0;
  if (data.marker) {
    from = sorted.findIndex((line) => String(line.line_no) === data.marker) + 1;
    if (!from) refuse(400, 'No such page');
  }
  const page = sorted.slice(from, from + (data.top ?? SIZES[0]));
  return {
    state: 'READY', ...head,
    total: text(exact(sum(figure, 'amount')), at.currency), total_lines: figure.length,
    rows: await lineRows(db, user, live.load_id, companies, text, eur)(page),
    next_marker: from + page.length < sorted.length ? String(page[page.length - 1].line_no) : '',
    ...(eur ? { group_eur: eur.head(figure), eur: eur.part(figure) } : {}),
  };
}

async function documentOf(db: any, user: any, held: string[], at: Clicked, data: any) {
  const { live, companies, lines, text, eur, figure, ties, head } = await figureOf(db, held, at, data);
  const line = figure.find((found) => found.line_no === data.line_no);
  if (!line) refuse(404, NOT_THERE);
  if (!ties) return { state: 'WAITING', ...head };
  const same = (other: any) => other.company_code === line.company_code && other.document_number === line.document_number &&
    other.fiscal_year === line.fiscal_year;
  const own = lines.filter(same);
  const partner = companies.has(line.partner_company);
  const linked = new Set(own.map((row) => row.link_no).filter((link) => link !== null));
  const rows = lineRows(db, user, live.load_id, companies, text, eur);
  const chain = lines.filter((other) => line.order_number && other.order_number === line.order_number && !same(other));
  const theirs = partner ? lines.filter((other) => linked.has(other.link_no) && !same(other)) : [];
  return {
    state: 'READY', ...head,
    partner_book: partner,
    lines: await rows(inOrder(own)),
    chain: await rows(inOrder(chain)),
    partner_lines: await rows(inOrder(theirs)),
    ...(eur ? { group_eur: eur.head([...own, ...chain, ...theirs]) } : {}),
  };
}

const COMPANY = /^[A-Za-z0-9]{1,4}$/;
const SIZES = [25, 50, 100];
const FIGURES = ['BOUGHT', 'SOLD', 'PAID', 'ON_ACCOUNT', 'SPECIAL_GL'];

export default class IntercompanyService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    const viewed = (req: any): string[] => (req.data.currency_view ? ['currency_view'] : []);
    // One audit row before each answer: who asked for which companies and version, never an amount or a number.
    const answer = async (req: any, action: string, held: string[], read: () => Promise<unknown>, filters: string[] = []) => {
      noStore();
      const found = await read();
      await checkStillAllowed((cds as any).db, req.user, held, 'Your access changed while this was being read');
      await recordQuery((cds as any).db, req.user.id, `IntercompanyService.${action}`,
        JSON.stringify({ companies: held, expected_version: req.data.expected_version ?? null,
          ...(filters.length ? { filters } : {}) }));
      return found;
    };
    (this as any).on('overview', async (req: any) => {
      const db = (cds as any).db;
      const held = await chosenCompanies(db, req.user.id, req.data.companies);
      return answer(req, 'overview', held, () => overview(db, held, req.data), viewed(req));
    });
    (this as any).on('pair', async (req: any) => {
      const db = (cds as any).db;
      const { seller, buyer } = req.data;
      if (!COMPANY.test(seller ?? '') || !COMPANY.test(buyer ?? '')) return req.reject(400, 'Give the seller and the buyer');
      const all = await chosenCompanies(db, req.user.id, 'all');
      // Neither of the two: nothing is said, not even whether the pair exists.
      const held = [seller, buyer].filter((code: string) => all.includes(code));
      if (!held.length) return req.reject(403, 'No access to either company');
      return answer(req, 'pair', held, () => pair(db, held, seller, buyer, req.data), viewed(req));
    });
    // The clicked figure of `lines` and `document`: who asks, then what.
    const figure = (action: string, read: typeof linesOf) => (this as any).on(action, async (req: any) => {
      const db = (cds as any).db;
      const { seller, buyer, currency, state, figure: name, nature = null, reason = null, direction = null, top = null, marker = null } = req.data;
      if (!COMPANY.test(seller ?? '') || !COMPANY.test(buyer ?? '')) return req.reject(400, 'Give the seller and the buyer');
      if (!/^[A-Z]{3}$/.test(currency ?? '') || !['CONFIRMED', 'TO_BE_CONFIRMED'].includes(state) || !FIGURES.includes(name) ||
        ![nature, reason, direction].every((value) => /^[A-Z_]{0,20}$/.test(value ?? '')) || !(top === null || SIZES.includes(top)) || !/^\d{0,9}$/.test(marker ?? '')) {
        return req.reject(400, 'The request is not one this report can answer');
      }
      const all = await chosenCompanies(db, req.user.id, 'all');
      const held = [seller, buyer].filter((code: string) => all.includes(code));
      // A sale is in the seller's book, a purchase or a payment in the buyer's; the held back figures are in either.
      const book = name === 'SOLD' ? [seller] : name === 'BOUGHT' || name === 'PAID' ? [buyer] : [seller, buyer];
      if (!book.some((code: string) => held.includes(code))) return req.reject(403, 'You do not have access to this company');
      const at = { seller, buyer, currency, state, figure: name, nature: nature ?? '', reason, direction };
      const named = Object.entries({ currency, state, figure: name, nature, reason, direction }).filter(([, value]) => value).map(([key]) => key);
      return answer(req, action, held, () => read(db, req.user, held, at, req.data), [...named, ...viewed(req)]);
    });
    (this as any).on('exportPairs', (req: any) => exportSheet((cds as any).db, req.user, 'IntercompanyService.Pairs',
      () => pairsFile((cds as any).db, req.user, req.data)));
    figure('lines', linesOf);
    figure('document', documentOf);
    return super.init();
  }
}
