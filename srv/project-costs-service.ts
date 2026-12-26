// `projects`, `project` and `orderLines` of the draft project cost and margin report. Every amount of an answer is added up here
// from what the build stored, for the companies the person holds, so that the screen adds up nothing.
import cds from '@sap/cds';
import { recordQuery } from './audit.ts';
import { checkStillAllowed, noStore } from './export.ts';
import { addTo } from './group.ts';
import { addDecimal, compareDecimal, parseDecimal, roundHalfUp, subtractDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { commitmentCounts } from './project-costs-build.ts';
import { orderLines } from './project-costs-order-lines.ts';
import { chosenCompanies, namesAllowed, refuse } from './scope.ts';
import { checkVersion, liveVersion } from './summary.ts';

const core = (name: string): string => `jod.core.ProjectCost${name}`;
const ZERO = parseDecimal('0');
const STORED = ['revenue', 'cost', 'revenue_year', 'cost_year', 'requisition', 'purchase_order'] as const;
type Amounts = Record<typeof STORED[number], Decimal>;

const noAmounts = (): Amounts => Object.fromEntries(STORED.map((name) => [name, ZERO])) as Amounts;
const amountsOf = (row: any): Amounts => Object.fromEntries(STORED.map((name) => [name, parseDecimal(String(row[name]))])) as Amounts;
const sum = (all: Amounts[]): Amounts => all.reduce((total, one) =>
  Object.fromEntries(STORED.map((name) => [name, addDecimal(total[name], one[name])])) as Amounts, noAmounts());
const money = (value: Decimal): string => toFixedDecimal(roundHalfUp(value, 2), 2);

/** Margin over revenue in percent, one decimal, half away from zero; empty when revenue is zero or less. */
export function marginPercent(margin: Decimal, revenue: Decimal): string | null {
  if (compareDecimal(revenue, ZERO) <= 0) return null;
  const scale = Math.max(margin.scale, revenue.scale);
  const [m, r] = [margin, revenue].map((value) => value.coefficient * 10n ** BigInt(scale - value.scale));
  const tenths = (2000n * m! + (m! < 0n ? -r! : r!)) / (2n * r!);
  return toFixedDecimal({ coefficient: tenths, scale: 1 }, 1);
}

function figures(amounts: Amounts): Record<string, string | null> {
  const margin = subtractDecimal(amounts.revenue, amounts.cost);
  const margin_year = subtractDecimal(amounts.revenue_year, amounts.cost_year);
  return {
    revenue: money(amounts.revenue), cost: money(amounts.cost), margin: money(margin), margin_percent: marginPercent(margin, amounts.revenue),
    revenue_year: money(amounts.revenue_year), cost_year: money(amounts.cost_year), margin_year: money(margin_year),
    margin_percent_year: marginPercent(margin_year, amounts.revenue_year), requisition: money(amounts.requisition),
    purchase_order: money(amounts.purchase_order),
  };
}

/** A project number as SAP shows it, for the one length whose coding mask is known; any other is shown as stored. */
export const projectNumber = (stored: string | null): string | null =>
  stored && /^[A-Z]{2}\d{6}0000$/.test(stored) ? `${stored.slice(0, 4)}.${stored.slice(4, 8)}` : stored;

// The live version and what its build says of itself.
async function open(db: any, held: string[], expected: unknown) {
  const { SELECT } = (cds as any).ql;
  const live = await liveVersion(db, held, 'project-costs');
  checkVersion(live, expected);
  const [active] = await db.run(SELECT.from('jod.mart.Active').where({ measure: 'project-costs' }));
  const [build] = await db.run(SELECT.from(core('Builds')).where({ load_id: live.load_id }));
  const other: any[] = await db.run(SELECT.from(core('OtherPostings'))
    .where({ load_id: live.load_id, company_code: { in: live.published } }).orderBy('company_code'));
  const left_out = { unmatched_rows: build.unmatched_rows as number, unplaced_elements: build.unplaced_elements as number,
    other_postings: other.map((row) => ({ company_code: row.company_code, postings: row.postings, amount: money(parseDecimal(String(row.amount))) })) };
  return { live, head: { state: 'READY', version: live.version, published_at: active.changed_at,
    fiscal_year: build.fiscal_year as string, groups_state: build.groups_state as string, left_out } };
}

const SIZES = [50, 100, 200];
const ORDERS: Record<string, ((a: Amounts) => Decimal) | null> = {
  PROJECT: null, COST: (a) => a.cost, REVENUE: (a) => a.revenue, MARGIN: (a) => subtractDecimal(a.revenue, a.cost),
  MARGIN_LOW: (a) => subtractDecimal(a.cost, a.revenue),
};
const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

async function projects(db: any, held: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  const { live, head } = await open(db, held, data.expected_version);
  const rows: any[] = await db.run(SELECT.from(core('Totals')).where({ load_id: live.load_id, company_code: { in: live.published }, wbs: '' }));
  const all = rows.map((row) => ({ row, amounts: amountsOf(row) }));
  const companies = new Map<string, Amounts[]>();
  for (const one of all) addTo(companies, one.row.company_code, one.amounts);

  const wanted = (data.search ?? '').trim().toLowerCase();
  const measure = ORDERS[data.order_by ?? 'PROJECT'];
  const found = all.filter(({ row }) => !wanted || [row.project_id, projectNumber(row.project_id), row.project_name]
    .some((value) => String(value ?? '').toLowerCase().includes(wanted)));
  // Largest first; equal amounts, and the plain list, go by company and number.
  found.sort((a, b) => (measure ? compareDecimal(measure(b.amounts), measure(a.amounts)) : 0) ||
    text(a.row.company_code, b.row.company_code) || text(a.row.project_id ?? '', b.row.project_id ?? '') || text(a.row.project, b.row.project));

  const mark = (row: any): string => `${row.company_code}|${row.project}`;
  let from = 0;
  if (data.marker) {
    from = found.findIndex(({ row }) => mark(row) === data.marker) + 1;
    if (!from) refuse(400, 'No such page');
  }
  const page = found.slice(from, from + (data.top ?? SIZES[0]!));
  return {
    ...head, companies: live.published,
    totals: [...companies.keys()].sort().map((company_code) => ({
      company_code, projects: companies.get(company_code)!.length, ...figures(sum(companies.get(company_code)!)),
    })),
    total_projects: found.length,
    rows: page.map(({ row, amounts }) => ({
      company_code: row.company_code, project: row.project, project_number: projectNumber(row.project_id), project_name: row.project_name,
      ...figures(amounts),
    })),
    next_marker: from + page.length < found.length ? mark(page[page.length - 1]!.row) : '',
  };
}

// What a line adds to each stored figure.
function lineAmounts(line: any, year: string): Amounts {
  const of = (name: string): Decimal => parseDecimal(String(line[name]));
  const inYear = line.fiscal_year === year;
  const committed = commitmentCounts(line.fiscal_year, year);
  return {
    revenue: of('revenue'), cost: of('cost'), revenue_year: inYear ? of('revenue') : ZERO, cost_year: inYear ? of('cost') : ZERO,
    requisition: committed ? of('requisition') : ZERO, purchase_order: committed ? of('purchase_order') : ZERO,
  };
}

const nonZero = (amounts: Amounts, names: ReadonlyArray<typeof STORED[number]>): boolean =>
  names.some((name) => compareDecimal(amounts[name], ZERO) !== 0);
const COST_SIDE = ['cost', 'cost_year', 'requisition', 'purchase_order'] as const;
const REVENUE_SIDE = ['revenue', 'revenue_year'] as const;
const only = (amounts: Amounts, names: ReadonlyArray<typeof STORED[number]>): Amounts =>
  ({ ...noAmounts(), ...Object.fromEntries(names.map((name) => [name, amounts[name]])) });
// Groups as the set orders them, then those in several, then those in none.
const place = (group: any): number => (group.group_code === '' ? 2 : group.group_code === 'SEVERAL' ? 1 : 0);

async function project(db: any, held: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  const { live, head } = await open(db, held, data.expected_version);
  const at = { load_id: live.load_id, company_code: data.company, project: data.project };
  const totals: any[] = await db.run(SELECT.from(core('Totals')).where(at).orderBy('wbs_id', 'wbs'));
  const whole = totals.find((row) => row.wbs === '');
  if (!whole || (data.wbs && !totals.some((row) => row.wbs === data.wbs))) refuse(404, 'No such project');
  const lines: any[] = await db.run(SELECT.from(core('Lines')).where(at));
  const elements = totals.filter((row) => row.wbs !== '');

  // The stored totals and the lines below them must say the same, or nothing is shown.
  const stored = amountsOf(whole);
  const same = (other: Amounts): boolean => STORED.every((name) => compareDecimal(stored[name], other[name]) === 0);
  if (!same(sum(lines.map((line) => lineAmounts(line, head.fiscal_year)))) || !same(sum(elements.map(amountsOf)))) {
    return { state: 'WAITING', version: head.version, published_at: head.published_at };
  }

  const byElement = new Map<string, Amounts[]>();
  for (const line of lines) {
    if (!data.wbs || line.wbs === data.wbs) addTo(byElement, line.cost_element, lineAmounts(line, head.fiscal_year));
  }
  const known = new Map<string, any>((await db.run(SELECT.from(core('Elements'))
    .where({ load_id: live.load_id, company_code: data.company, cost_element: { in: [...byElement.keys()] } })))
    .map((row: any) => [row.cost_element, row]));
  const found = [...byElement.keys()].sort().map((cost_element) => ({ cost_element, row: known.get(cost_element), amounts: sum(byElement.get(cost_element)!) }));
  const elementRow = ({ cost_element, row }: (typeof found)[number], amounts: Amounts) => ({ cost_element, name: row?.name ?? null, ...figures(amounts) });

  const groups = new Map<string, typeof found>();
  for (const one of found) {
    if (!nonZero(one.amounts, COST_SIDE)) continue;
    addTo(groups, JSON.stringify([one.row?.group_code ?? '', one.row?.group_name ?? null]), one);
  }
  const cost_groups = [...groups.values()]
    .map((members) => ({
      group_code: members[0]!.row?.group_code ?? '', group_name: members[0]!.row?.group_name ?? null,
      group_order: members[0]!.row?.group_order ?? 0,
      ...figures(sum(members.map((one) => only(one.amounts, COST_SIDE)))),
      elements: members.map((one) => elementRow(one, only(one.amounts, COST_SIDE))),
    }))
    .sort((a, b) => place(a) - place(b) || a.group_order - b.group_order || text(a.group_code, b.group_code) ||
      text(a.group_name ?? '', b.group_name ?? ''))
    .map(({ group_order, ...group }) => group);

  return {
    ...head, company_code: data.company, project: data.project, project_number: projectNumber(whole.project_id), project_name: whole.project_name,
    total: figures(stored),
    wbs: elements.map((row) => ({ wbs: row.wbs, wbs_number: row.wbs_id, wbs_name: row.wbs_name, ...figures(amountsOf(row)) })),
    cost_groups,
    revenue_elements: found.filter((one) => nonZero(one.amounts, REVENUE_SIDE)).map((one) => elementRow(one, only(one.amounts, REVENUE_SIDE))),
  };
}

// The element has to be one of this project's, of this company, in the live version.
async function orderLinesOf(db: any, user: any, held: string[], data: any) {
  const { SELECT } = (cds as any).ql;
  const { live, head } = await open(db, [data.company], data.expected_version);
  const [element] = await db.run(SELECT.from(core('Totals'))
    .where({ load_id: live.load_id, company_code: data.company, project: data.project, wbs: data.wbs }));
  if (!element) refuse(404, 'No such project');
  const found = await orderLines(db, { load_id: live.load_id, wbs: data.wbs, marker: data.marker || null,
    held: new Set(held), names: namesAllowed(user) });
  return { version: head.version, published_at: head.published_at, fiscal_year: head.fiscal_year, ...found };
}

const KEY = /^[A-Za-z0-9]{1,8}$/;
const COMPANY = /^[A-Za-z0-9]{1,4}$/;

export default class ProjectCostsService extends (cds as any).ApplicationService {
  init(): Promise<void> {
    // One audit row before each answer: who asked for which companies and version, never an amount, number or name.
    const answer = async (req: any, action: string, held: string[], read: () => Promise<unknown>, filters: string[]) => {
      noStore();
      const found = await read();
      await checkStillAllowed((cds as any).db, req.user, held, 'Your access changed while this was being read');
      await recordQuery((cds as any).db, req.user.id, `ProjectCostsService.${action}`,
        JSON.stringify({ companies: held, expected_version: req.data.expected_version ?? null,
          ...(filters.length ? { filters } : {}) }));
      return found;
    };
    const named = (data: any, names: string[]): string[] => names.filter((name) => data[name]);
    (this as any).on('projects', async (req: any) => {
      const db = (cds as any).db;
      const { search = null, order_by = null, top = null, marker = null } = req.data;
      if ((search ?? '').length > 40 || !Object.hasOwn(ORDERS, order_by ?? 'PROJECT') || !(top === null || SIZES.includes(top)) ||
        (marker ?? '').length > 13) return req.reject(400, 'The request is not one this report can answer');
      const held = await chosenCompanies(db, req.user.id, req.data.companies);
      return answer(req, 'projects', held, () => projects(db, held, req.data), named(req.data, ['search', 'order_by']));
    });
    (this as any).on('project', async (req: any) => {
      const db = (cds as any).db;
      const { company, project: key, wbs = null } = req.data;
      if (!COMPANY.test(company ?? '') || !KEY.test(key ?? '') || !(wbs === null || wbs === '' || KEY.test(wbs))) {
        return req.reject(400, 'Give the company and the project');
      }
      const held = await chosenCompanies(db, req.user.id, company);
      return answer(req, 'project', held, () => project(db, held, req.data), named(req.data, ['wbs']));
    });
    (this as any).on('orderLines', async (req: any) => {
      const db = (cds as any).db;
      const { company, project: key, wbs, marker = null } = req.data;
      if (!COMPANY.test(company ?? '') || !KEY.test(key ?? '') || !KEY.test(wbs ?? '') || (marker ?? '').length > 16) {
        return req.reject(400, 'Give the company, the project and the element');
      }
      // The project's company must be held; the orders shown are of every company held.
      const all = await chosenCompanies(db, req.user.id, 'all');
      if (!all.includes(company)) return req.reject(403, 'No access to a chosen company');
      return answer(req, 'orderLines', all, () => orderLinesOf(db, req.user, all, req.data), ['wbs']);
    });
    return super.init();
  }
}
