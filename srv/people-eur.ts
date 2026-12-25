// Group currency EUR for People (decisions 37 and 38): each order line behind the totals at its order date, by the rule
// of Committed, added up by class and, where creators are shown, by creator. The stored lines carry no order and no
// person. Requisitions have no EUR figure: what is loaded for them is a price, not a line value.
import cds from '@sap/cds';
import { openLedgerInput } from './core-open-commitment.ts';
import { stageEurLines } from './eur-stage.ts';
import { COLUMN, eurBuild, eurLine, loadRates, type EurFailure } from './eur.ts';
import { RATE_TYPES } from './group-currency.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from './measures/decimal.ts';
import { BUSINESS, BUSINESS_FLOOR_LABEL, PEOPLE_RULESET } from './measures/people.ts';
import { sameAmount } from './invoiced.ts';
import { money } from './summary.ts';

/** One order line of the People population; `amount` is in the currency's own places. */
export interface PeopleOrderLine {
  company_code: string; document: string; line: string; date: string; currency: string; amount: string;
  classification: string; creator_id: string;
}
/** An order, also one with no line left to value: it is still a document. */
export type PeopleOrder = Pick<PeopleOrderLine, 'company_code' | 'document' | 'classification' | 'creator_id'>;

export const NO_PEOPLE_EUR = { lines: [], groups: [], creators: [], used: [], gaps: [] };

export async function peopleEur(
  db: any, load_id: string, year: string, orders: PeopleOrder[], lines: PeopleOrderLine[], byCreator: boolean,
) {
  const rates = await loadRates(db, load_id);
  if (!rates || !orders.length) return NO_PEOPLE_EUR;
  const eur = eurBuild(rates, load_id, 'people');
  const rows = lines.length ? (await openLedgerInput(db, load_id, year)).rows : [];
  const ledger = new Map(rows.map((row) => [JSON.stringify([row.company_code, row.document_key, row.line_key]), row]));
  const stored = lines.map((line, at) => {
    // The amounts of Committed; a line it does not hold is converted from its order currency.
    const row = ledger.get(JSON.stringify([line.company_code, line.document, line.line]));
    const amounts = row
      ? { local: row.net_local, currency_local: row.currency_local, document: row.net_document, currency_document: row.currency_document }
      : { local: line.amount, currency_local: line.currency, document: line.amount, currency_document: line.currency };
    return {
      load_id, line_no: at + 1, company_code: line.company_code, classification: line.classification,
      amount_local: amounts.local, currency_local: amounts.currency_local,
      amount_document: amounts.document, currency_document: amounts.currency_document,
      ...eurLine(eur, line.company_code, amounts, { date: line.date, source: 'order' }),
    };
  });

  // By class, or by class and creator: the creator is a column of the creator totals only, never of a line.
  const total = (ofCreator: boolean) => {
    const groups = new Map<string, any>();
    const group = (row: PeopleOrder, rate_type: string) => {
      const key = JSON.stringify([row.company_code, row.classification, ofCreator ? row.creator_id : '', rate_type]);
      let found = groups.get(key);
      if (!found) {
        const floor = row.classification === BUSINESS;
        groups.set(key, found = {
          load_id, company_code: row.company_code, document_kind: 'PO', classification: row.classification, rate_type,
          ...(ofCreator ? { creator_id: row.creator_id } : {}),
          amount: null, orders: new Set<string>(), lines: 0, lines_without_rate: 0,
          basis: floor ? 'floor' : 'exact', label: floor ? BUSINESS_FLOOR_LABEL : '', ruleset: PEOPLE_RULESET,
        });
      }
      return found;
    };
    for (const order of orders) for (const rate_type of RATE_TYPES) group(order, rate_type).orders.add(order.document);
    for (const [at, line] of lines.entries()) for (const rate_type of RATE_TYPES) {
      const found = group(line, rate_type);
      const value = stored[at][COLUMN[rate_type]];
      found.lines += 1;
      if (value === null) found.lines_without_rate += 1;
      else found.amount = toFixedDecimal(addDecimal(parseDecimal(found.amount ?? '0'), parseDecimal(value)), 6);
    }
    // Orders with no line left add up to zero; lines with no rate at all have no amount.
    return [...groups.values()].map(({ orders: own, amount, ...rest }) =>
      ({ ...rest, documents: own.size, amount: rest.lines ? amount : '0' }));
  };
  return {
    lines: stored, groups: total(false), creators: byCreator ? total(true) : [],
    used: eur.ratesUsed(), gaps: eur.gaps(),
  };
}

export async function insertPeopleEur(tx: any, eur: Awaited<ReturnType<typeof peopleEur>> | typeof NO_PEOPLE_EUR) {
  const { INSERT } = (cds as any).ql;
  for (const [entity, entries] of [
    ['jod.core.PeopleEurLines', eur.lines], ['jod.core.PeopleGroupsEur', eur.groups],
    ['jod.core.PeopleCreatorGroupsEur', eur.creators], ['jod.core.EurRatesUsed', eur.used], ['jod.core.EurGaps', eur.gaps],
  ] as const) {
    if (entries.length) await tx.run(INSERT.into(entity).entries(entries));
  }
}

// The stored class totals against the database's own sum of the lines, and the creator totals against the class totals.
async function groupFailures(db: any, load_id: string): Promise<EurFailure[]> {
  const { SELECT } = (cds as any).ql;
  const keys = ['company_code', 'classification'];
  const sums = await db.run(SELECT.from('jod.core.PeopleEurLines').where({ load_id })
    .columns(...keys, { func: 'count', args: [{ val: 1 }], as: 'lines' }, ...RATE_TYPES.flatMap((type) => [
      { func: 'sum', args: [{ ref: [COLUMN[type]] }], as: `sum_${type}`, cast: money },
      { func: 'count', args: [{ ref: [COLUMN[type]] }], as: `count_${type}` },
    ])).groupBy(...keys));
  const groups = await db.run(SELECT.from('jod.core.PeopleGroupsEur').where({ load_id }));
  const creators = await db.run(SELECT.from('jod.core.PeopleCreatorGroupsEur').where({ load_id }));
  const text = (value: unknown) => (value === null || value === undefined ? '0'
    : typeof value === 'number' ? value.toFixed(6) : String(value));
  const added = (values: unknown[]) => {
    const sum = values.map((value) => parseDecimal(text(value))).reduce(addDecimal, parseDecimal('0'));
    return toFixedDecimal(sum, sum.scale);
  };
  const failed: EurFailure[] = [];
  for (const rate_type of RATE_TYPES) {
    const lines = new Map<string, any>(sums.map((row: any) => [JSON.stringify([row.company_code, row.classification]), row]));
    const wrong = new Set<string>();
    for (const group of groups.filter((row: any) => row.rate_type === rate_type)) {
      const key = JSON.stringify([group.company_code, group.classification]);
      const sum = lines.get(key);
      lines.delete(key);
      const count = Number(sum?.lines ?? 0);
      const without = count - Number(sum?.[`count_${rate_type}`] ?? 0);
      const own = creators.filter((row: any) => row.rate_type === rate_type &&
        row.company_code === group.company_code && row.classification === group.classification);
      if (Number(group.lines) !== count || Number(group.lines_without_rate) !== without ||
        !sameAmount(added([sum?.[`sum_${rate_type}`]]), added([group.amount])) ||
        (own.length && (!sameAmount(added(own.map((row: any) => row.amount)), added([group.amount])) ||
          own.reduce((total: number, row: any) => total + Number(row.lines), 0) !== count))) {
        wrong.add(group.company_code);
      }
    }
    // Lines with no stored total are as wrong as a total with no lines.
    for (const sum of lines.values()) wrong.add(sum.company_code);
    failed.push(...[...wrong].map((company_code) => ({ check: 'E3' as const, rate_type, company_code })));
  }
  return failed;
}

export const stagePeopleEur = (db: any, version: number, load_id: string): Promise<void> =>
  stageEurLines(db, { measure: 'people', version, load_id, table: 'jod.core.PeopleEurLines', local: 'amount_local',
    document: 'amount_document', also: () => groupFailures(db, load_id) });
