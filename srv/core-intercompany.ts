// Keeps one load's intercompany report, after checking that its totals tie to its own lines
// (docs/measures/intercompany.md). Nothing is kept when they do not.
import cds from '@sap/cds';
import { addTo } from './group.ts';
import type { RateBook } from './group-currency.ts';
import { eurBuild } from './eur.ts';
import { intercompanyEur } from './measures/intercompany-eur.ts';
import { addDecimal, compareDecimal, parseDecimal, subtractDecimal, type Decimal } from './measures/decimal.ts';
import type { IntercompanyResult, Line } from './measures/intercompany.ts';
import type { Partner, PartnerPoint } from './measures/intercompany-partners.ts';

const TABLES = ['IntercompanyLines', 'IntercompanyAccounts', 'IntercompanyLinks', 'IntercompanyPairs', 'IntercompanyPoints',
  'IntercompanyExcluded', 'IntercompanyPartners',
  'IntercompanyBuilds'];
const ZERO = parseDecimal('0');
const sum = (values: string[]): Decimal => values.reduce((total, value) => addDecimal(total, parseDecimal(value)), ZERO);
const equals = (value: string | null, expected: Decimal, held: boolean): boolean =>
  (held ? value !== null && compareDecimal(parseDecimal(value), expected) === 0 : value === null);

// An order can have more accounts than the column holds: keep whole ones and say how many more.
const MOST_TEXT = 255;
function fitting(accounts: string | null): string | null {
  if (accounts === null || accounts.length <= MOST_TEXT) return accounts;
  const all = accounts.split(' ');
  const shown = (kept: number) => `${all.slice(0, kept).join(' ')} +${all.length - kept} more`;
  let kept = all.length - 1;
  while (kept > 0 && shown(kept).length > MOST_TEXT) kept -= 1;
  return shown(kept);
}

/** Every total is worked out again from the lines. Each problem names documents or companies, never an amount. */
export function tieProblems(result: IntercompanyResult): string[] {
  const problems: string[] = [];
  const { lines } = result;

  const parts = new Map<number, IntercompanyResult['accounts']>();
  for (const part of result.accounts) addTo(parts, part.line, part);
  lines.forEach((line, index) => {
    if (line.figure !== 'BOUGHT' && line.figure !== 'SOLD') return;
    const own = parts.get(index) ?? [];
    for (const [value, expected] of [['amount', line.amount], ['local_amount', line.local_amount]] as const) {
      if (compareDecimal(sum(own.map((part) => part[value])), parseDecimal(expected)) !== 0) {
        problems.push(`accounts of ${line.company} ${line.document} ${line.item} do not add up`);
        return;
      }
    }
  });

  const amounts = (figure: Line['figure'], company: string, partner: string, currency: string, state: string, nature?: string) =>
    lines.filter((line) => line.figure === figure && line.company === company && line.partner_company === partner &&
      line.currency === currency && line.state === state && (!nature || line.nature === nature)).map((line) => line.amount);
  for (const pair of result.pairs) {
    const bought = ['BOUGHT', pair.buyer, pair.seller, pair.currency, pair.state] as const;
    const sold = ['SOLD', pair.seller, pair.buyer, pair.currency, pair.state] as const;
    const columns: [string | null, string[]][] = [
      [pair.bought, amounts(...bought, 'GOODS_SERVICES')], [pair.sold, amounts(...sold, 'GOODS_SERVICES')],
      [pair.not_known_bought, amounts(...bought, 'NOT_KNOWN')], [pair.not_known_sold, amounts(...sold, 'NOT_KNOWN')],
      [pair.migration_bought, amounts(...bought, 'MIGRATION')], [pair.migration_sold, amounts(...sold, 'MIGRATION')],
      [pair.paid, amounts('PAID', pair.buyer, pair.seller, pair.currency, pair.state)],
    ];
    const difference = pair.difference === null || (pair.bought !== null && pair.sold !== null &&
      compareDecimal(parseDecimal(pair.difference), subtractDecimal(parseDecimal(pair.bought), parseDecimal(pair.sold))) === 0);
    if (!difference || columns.some(([value, own]) => !equals(value, sum(own), own.length > 0))) {
      problems.push(`pair ${pair.seller} ${pair.buyer} ${pair.currency} does not tie to its lines`);
    }
  }

  for (const link of result.links) {
    if (link.difference === null) continue;
    const total = (indexes: number[]) => sum(indexes.map((index) => lines[index].amount));
    if (compareDecimal(subtractDecimal(total(link.buyer), total(link.seller)), parseDecimal(link.difference)) !== 0) {
      problems.push(`link of ${lines[link.buyer[0]].company} ${lines[link.buyer[0]].document} does not tie to its lines`);
    }
  }
  return problems;
}

/** An invoice the group partner list takes out: in no figure, told beside them. */
export interface TakenOut {
  company: string; document: string; year: string; item: string; currency: string; amount: string;
  document_currency: string; document_amount: string; month: string; posting_date: string; rate_date: string;
}
const NO_TAKEN_AMOUNT = {
  currency_code: null, amount: null, document_currency: null, document_amount: null, eur_eurx: null, eur_m: null, eur_p: null,
  eur_date: null, eur_date_source: null, eur_eurx_reason: null, eur_m_reason: null, eur_p_reason: null,
};

/** `book` is the load's SAP rates; with none, the EUR columns stay empty. */
export async function storeIntercompany(db: any, load_id: string, result: IntercompanyResult, book: RateBook | null,
  built: {
    partners: Partner[]; points: PartnerPoint[]; account_list_version?: string; partner_list_version?: string;
    migration_list_version?: string;
    account_groups_set?: boolean;
    outside?: TakenOut[];
  } = { partners: [], points: [] }): Promise<void> {
  const problems = tieProblems(result);
  if (problems.length) throw new Error(`Intercompany totals do not tie: ${problems.slice(0, 5).join('; ')}`.slice(0, 500));

  const linkOf = new Map<number, { link_no: number; match_label: string }>();
  result.links.forEach((link, link_no) => {
    for (const index of [...link.buyer, ...link.seller]) linkOf.set(index, { link_no, match_label: link.rule });
  });
  for (const row of result.unlinked) linkOf.set(row.line, { link_no: null as unknown as number, match_label: row.label });
  const partNumbers = new Map<number, number>();
  // None where the load holds no rates: then EUR comes with the next load.
  const eur = book && eurBuild(book, load_id, 'intercompany');
  // The amounts taken out are in no figure: what they miss is told beside them, not counted in the report's gaps.
  const aside = book && eurBuild(book, load_id, 'intercompany');

  const rows: Record<string, Record<string, unknown>[]> = {
    IntercompanyLines: result.lines.map((line, line_no) => ({
      line_no, company_code: line.company, document_number: line.document, fiscal_year: line.year, item: line.item,
      partner_company: line.partner_company, partner_number: line.partner_number, side: line.side, state: line.state,
      figure: line.figure, nature: line.nature, nature_from: line.nature_from, nature_reason: line.nature_reason,
      nature_direction: line.direction, nature_proposed: line.proposed, document_type: line.type, route: line.route,
      currency_code: line.currency, amount: line.amount, local_currency: line.local_currency, local_amount: line.local_amount,
      month: line.month, event_document: line.event_document, posting_date: line.posting_date, rate_date: line.rate_date,
      order_number: line.order, reference_text: line.reference, cross_company_number: line.cross_company_number,
      header_text: line.header_text, clearing_document: line.clearing_document,
      match_label: linkOf.get(line_no)?.match_label ?? null, link_no: linkOf.get(line_no)?.link_no ?? null,
      ...(eur ? intercompanyEur(eur, line) : {}),
    })),
    IntercompanyAccounts: result.accounts.map((part) => {
      const part_no = partNumbers.get(part.line) ?? 0;
      partNumbers.set(part.line, part_no + 1);
      return { line_no: part.line, part_no, kind: part.kind, account: fitting(part.account), amount: part.amount, local_amount: part.local_amount };
    }),
    IntercompanyLinks: result.links.map((link, link_no) => ({ link_no, link_rule: link.rule, difference: link.difference })),
    IntercompanyPairs: result.pairs.map(({ currency, result: outcome, reason, ...pair }) =>
      ({ ...pair, currency_code: currency, outcome, outcome_reason: reason })),
    IntercompanyPoints: [...result.points.map((point) => ({ code: point.code, line_no: point.line })),
      ...result.unconfirmed_accounts.map((row) => ({ code: 'ACCOUNT_NOT_CONFIRMED', line_no: null, chart: row.chart, account: row.account })),
      ...built.points.map((point) => ({ code: point.code, line_no: null, side: point.side, partner_number: point.number }))]
      .map((row, seq) => ({ seq, ...row })),
    IntercompanyExcluded: [
      ...result.excluded.map((row) => ({
        company_code: row.company, document_number: row.document, fiscal_year: row.year, item: row.item, reason: row.reason,
        ...NO_TAKEN_AMOUNT,
      })),
      ...(built.outside ?? []).map((row) => ({
        company_code: row.company, document_number: row.document, fiscal_year: row.year, item: row.item, reason: 'OUTSIDE_BY_LIST',
        ...NO_TAKEN_AMOUNT, currency_code: row.currency, amount: row.amount,
        document_currency: row.document_currency, document_amount: row.document_amount,
        ...(aside ? intercompanyEur(aside, {
          company: row.company, month: row.month, amount: row.document_amount, currency: row.document_currency,
          local_amount: row.amount, rate_date: row.rate_date, posting_date: row.posting_date,
        }) : {}),
      })),
    ],
    IntercompanyPartners: built.partners.map((partner) => ({
      side: partner.side, partner_number: partner.number, partner_company: partner.company, state: partner.state,
      evidence: partner.evidence.join(' ').slice(0, 255),
    })),
    // What the report was built with, so that a screen can say when a changed account list needs a new build.
    IntercompanyBuilds: [{ account_list_version: built.account_list_version ?? '',
      partner_list_version: built.partner_list_version ?? '',
      migration_list_version: built.migration_list_version ?? null,
      account_groups_set: built.account_groups_set ?? false, built_at: new Date().toISOString() }],
  };

  const { SELECT, INSERT } = (cds as any).ql;
  await db.tx(async (tx: any) => {
    for (const table of TABLES) {
      const [held] = await tx.run(SELECT.from(`jod.core.${table}`).where({ load_id }));
      if (held) throw new Error('Intercompany has already been built for this load');
    }
    for (const table of TABLES) {
      if (rows[table].length) await tx.run(INSERT.into(`jod.core.${table}`).entries(rows[table].map((row) => ({ load_id, ...row }))));
    }
    // Shared by every measure with EUR, and cleared by measure on a rebuild.
    const used = [...new Map([...eur?.ratesUsed() ?? [], ...aside?.ratesUsed() ?? []]
      .map((rate) => [`${rate.rate_type}|${rate.currency}|${rate.rate_date}`, rate])).values()];
    const gaps = eur?.gaps() ?? [];
    if (used.length) await tx.run(INSERT.into('jod.core.EurRatesUsed').entries(used));
    if (gaps.length) await tx.run(INSERT.into('jod.core.EurGaps').entries(gaps));
  });
}
