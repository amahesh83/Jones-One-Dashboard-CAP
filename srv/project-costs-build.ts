// Builds the project cost and margin figures of one load from its own project totals (docs/measures/project-costs.md):
// lines by WBS element, cost element and fiscal year; totals by project and WBS element; cost element names and groups.
import cds from '@sap/cds';
import { lit } from '../load/plan.ts';
import { selectQuoted } from '../load/sql.ts';
import type { ControlTotal } from './invoiced.ts';
import { accountKey, costGroups, shortAccount, type CostGroupSetting } from './measures/costGroups.ts';
import { addDecimal, parseDecimal, subtractDecimal, toFixedDecimal, type Decimal } from './measures/decimal.ts';
import { addTo } from './group.ts';

const CHUNK = 1000;
/** Actual (cost and revenue), purchase requisition and purchase order. Statistical postings (11) are left out. */
const TYPES = "('04', '21', '22')";
const AMOUNT = Array.from({ length: 17 }, (_, i) => `COALESCE(r.WLP${String(i).padStart(2, '0')}, 0)`).join(' + ');
const ZERO = parseDecimal('0');

/**
 * The fiscal years whose commitment counts. A commitment is a position, not a flow, and how SAP carries it from one
 * fiscal year to the next is not yet proved, so only the load year's is taken. This is the one place that says so.
 */
export const commitmentCounts = (fiscalYear: string, loadYear: string): boolean => fiscalYear === loadYear;

// An amount as the database answers it: decimal text on HANA, a number on SQLite. SAP's amounts have two places.
const amountOf = (value: unknown): Decimal => (value === null || value === undefined ? ZERO
  : parseDecimal(typeof value === 'number' ? value.toFixed(2) : String(value)));
const exact = (value: Decimal): string => toFixedDecimal(value, value.scale);

// A load id has dashes, which `lit` refuses; it is checked for its own shape.
function loadLit(load_id: string): string {
  if (!/^[0-9A-Za-z-]{1,36}$/.test(load_id)) throw new Error('Not a load id');
  return `'${load_id}'`;
}

interface Figures { revenue: Decimal; cost: Decimal; requisition: Decimal; purchase_order: Decimal }
const nothing = (): Figures => ({ revenue: ZERO, cost: ZERO, requisition: ZERO, purchase_order: ZERO });

interface Total { revenue: Decimal; cost: Decimal; revenue_year: Decimal; cost_year: Decimal; requisition_year: Decimal; purchase_order_year: Decimal }
const noTotal = (): Total => ({ revenue: ZERO, cost: ZERO, revenue_year: ZERO, cost_year: ZERO, requisition_year: ZERO, purchase_order_year: ZERO });

function addFigures(total: Total, line: Figures, fiscalYear: string, year: string): void {
  total.revenue = addDecimal(total.revenue, line.revenue);
  total.cost = addDecimal(total.cost, line.cost);
  if (fiscalYear === year) {
    total.revenue_year = addDecimal(total.revenue_year, line.revenue);
    total.cost_year = addDecimal(total.cost_year, line.cost);
  }
  if (commitmentCounts(fiscalYear, year)) {
    total.requisition_year = addDecimal(total.requisition_year, line.requisition);
    total.purchase_order_year = addDecimal(total.purchase_order_year, line.purchase_order);
  }
}

async function insert(db: any, entity: string, rows: unknown[]): Promise<void> {
  const { INSERT } = (cds as any).ql;
  for (let at = 0; at < rows.length; at += CHUNK) await db.run(INSERT.into(`jod.core.${entity}`).entries(rows.slice(at, at + CHUNK)));
}

// The parts of the SQL over RAW that the lines and the outside totals share.
function sqlParts(load_id: string, client: string, year: string) {
  const mine = (alias: string): string => `${alias}.load_id = ${loadLit(load_id)} AND ${alias}.MANDT = ${lit(client)}`;
  const ledger = (alias: string): string => `${mine(alias)} AND ${alias}.LEDNR = '0001' AND ${alias}.VERSN = '000' AND ${alias}.WRTTP IN ${TYPES}`;
  // A project is in the report when it has an actual or commitment row in the load year.
  const active = `SELECT q.PSPHI FROM jod_raw_PRPS q WHERE ${mine('q')} AND q.OBJNR IN ` +
    `(SELECT s.OBJNR FROM jod_raw_RPSCO s WHERE ${ledger('s')} AND s.GJAHR = ${lit(year)})`;
  return { mine, ledger, active };
}

// The control totals: one for each company, fiscal year and figure.
interface Sums { company_code: string; period: string; REVENUE: Decimal; COST: Decimal; COMMIT: Decimal }

function sumsOf(sums: Map<string, Sums>, company_code: string, period: string): Sums {
  const key = JSON.stringify([company_code, period]);
  let sum = sums.get(key);
  if (!sum) sums.set(key, sum = { company_code, period, REVENUE: ZERO, COST: ZERO, COMMIT: ZERO });
  return sum;
}

const controlRows = (sums: Map<string, Sums>): ControlTotal[] =>
  [...sums.values()].flatMap((sum) => (['REVENUE', 'COST', 'COMMIT'] as const).map((basis) =>
    ({ company_code: sum.company_code, period: sum.period, basis, currency: 'EUR', lines: 1, total: exact(sum[basis]) }))) as unknown as ControlTotal[];

/**
 * The totals the stored lines must agree with: added up by the database straight from the loaded project totals. Every
 * year is checked as it was loaded, so which commitment counts plays no part here.
 */
async function outsideTotals(db: any, load_id: string, client: string, year: string): Promise<ControlTotal[]> {
  const { mine, ledger, active } = sqlParts(load_id, client, year);
  const rows = await selectQuoted(db,
    `SELECT p.PBUKR AS "company", r.GJAHR AS "gjahr", r.WRTTP AS "wrttp", r.BELTP AS "beltp", SUM(${AMOUNT}) AS "amount" FROM jod_raw_RPSCO r ` +
    `INNER JOIN jod_raw_PRPS p ON p.load_id = r.load_id AND p.MANDT = r.MANDT AND p.OBJNR = r.OBJNR ` +
    `WHERE ${ledger('r')} AND r.GJAHR <= ${lit(year)} AND p.PSPHI IN (${active}) AND ${mine('p')} ` +
    'GROUP BY p.PBUKR, r.GJAHR, r.WRTTP, r.BELTP', ['company', 'gjahr', 'wrttp', 'beltp', 'amount']);
  const sums = new Map<string, Sums>();
  for (const row of rows) {
    const sum = sumsOf(sums, String(row.company), String(row.gjahr));
    const amount = amountOf(row.amount);
    if (row.wrttp !== '04') sum.COMMIT = addDecimal(sum.COMMIT, amount);
    else if (String(row.beltp) === '2') sum.REVENUE = subtractDecimal(sum.REVENUE, amount);
    else if (String(row.beltp) === '1') sum.COST = addDecimal(sum.COST, amount);
  }
  return controlRows(sums);
}

/** The same totals from the stored lines. */
export async function storedTotals(db: any, load_id: string): Promise<ControlTotal[]> {
  const rows = await selectQuoted(db,
    'SELECT company_code AS "company", fiscal_year AS "year", SUM(revenue) AS "revenue", SUM(cost) AS "cost", ' +
    'SUM(requisition) + SUM(purchase_order) AS "commitment" ' +
    `FROM jod_core_ProjectCostLines WHERE load_id = ${loadLit(load_id)} GROUP BY company_code, fiscal_year`,
    ['company', 'year', 'revenue', 'cost', 'commitment']);
  const sums = new Map<string, Sums>();
  for (const row of rows) {
    Object.assign(sumsOf(sums, String(row.company), String(row.year)),
      { REVENUE: amountOf(row.revenue), COST: amountOf(row.cost), COMMIT: amountOf(row.commitment) });
  }
  return controlRows(sums);
}

export async function buildProjectCosts(
  db: any, load_id: string, options: { year: string; costGroups?: CostGroupSetting },
): Promise<{ expected: ControlTotal[] }> {
  const { SELECT } = (cds as any).ql;
  const [load] = await db.run(SELECT.from('jod.raw.Loads').where({ load_id }));
  if (!load) throw new Error('Unknown load');
  const { year } = options;
  const client: string = load.client;
  const read = (table: string, where: object = {}): Promise<any[]> => db.run(SELECT.from(`jod.raw.${table}`).where({ load_id, MANDT: client, ...where }));
  const { mine, ledger, active } = sqlParts(load_id, client, year);

  const [anyRow] = await db.run(SELECT.from('jod.raw.RPSCO').columns('OBJNR').where({ load_id, MANDT: client }).limit(1));
  if (!anyRow) throw new Error('The load holds no project totals');

  const activeRows = await selectQuoted(db, `SELECT p.PSPNR AS "wbs", p.PSPHI AS "project", p.PBUKR AS "company", p.OBJNR AS "objnr", ` +
    `p.POSID AS "wbs_id", p.POST1 AS "wbs_name" FROM jod_raw_PRPS p WHERE ${mine('p')} AND p.PSPHI IN (${active})`,
  ['wbs', 'project', 'company', 'objnr', 'wbs_id', 'wbs_name']);
  const byCompany = new Map<string, any[]>();
  for (const row of activeRows) addTo(byCompany, String(row.company), row);
  const projects = new Map<string, any>((await read('PROJ')).map((row) => [String(row.PSPNR), row]));

  const groups = costGroups({
    headers: await read('SETHEADER', { SETCLASS: '0102' }), texts: await read('SETHEADERT', { SETCLASS: '0102', LANGU: 'E' }),
    nodes: await read('SETNODE', { SETCLASS: '0102' }), leaves: await read('SETLEAF', { SETCLASS: '0102' }),
  }, options.costGroups);
  const charts = new Map<string, string>((await read('T001')).map((row) => [String(row.BUKRS), String(row.KTOPL ?? '')]));
  const names = new Map<string, string>((await read('CSKU', { SPRAS: 'E' }))
    .map((row) => [`${row.KTOPL}|${accountKey(row.KSTAR)}`, String(row.LTEXT || row.KTEXT || '')]));

  // One company at a time, so that the rows held in memory stay few.
  for (const [company_code, elements] of byCompany) {
    const rows = await selectQuoted(db,
      `SELECT r.OBJNR AS "objnr", r.ACPOS AS "acpos", r.GJAHR AS "gjahr", r.WRTTP AS "wrttp", r.BELTP AS "beltp", SUM(${AMOUNT}) AS "amount" ` +
      `FROM jod_raw_RPSCO r WHERE ${ledger('r')} AND r.GJAHR <= ${lit(year)} AND r.OBJNR IN ` +
      `(SELECT p.OBJNR FROM jod_raw_PRPS p WHERE ${mine('p')} AND p.PBUKR = ${lit(company_code)} AND p.PSPHI IN (${active})) ` +
      'GROUP BY r.OBJNR, r.ACPOS, r.GJAHR, r.WRTTP, r.BELTP', ['objnr', 'acpos', 'gjahr', 'wrttp', 'beltp', 'amount']);
    const wbsOf = new Map<string, any>(elements.map((element) => [String(element.objnr), element]));
    const lines = new Map<string, Figures & { wbs: any; cost_element: string; fiscal_year: string }>();
    for (const row of rows) {
      const wbs = wbsOf.get(String(row.objnr))!;
      const cost_element = shortAccount(row.acpos);
      const key = JSON.stringify([wbs.wbs, cost_element, row.gjahr]);
      let line = lines.get(key);
      if (!line) lines.set(key, line = { ...nothing(), wbs, cost_element, fiscal_year: String(row.gjahr) });
      const amount = amountOf(row.amount);
      if (row.wrttp === '21') line.requisition = addDecimal(line.requisition, amount);
      else if (row.wrttp === '22') line.purchase_order = addDecimal(line.purchase_order, amount);
      else if (String(row.beltp) === '2') line.revenue = subtractDecimal(line.revenue, amount);
      else if (String(row.beltp) === '1') line.cost = addDecimal(line.cost, amount);
    }

    const totals = new Map<string, Total & { project: string; wbs: any | null }>();
    for (const line of lines.values()) {
      const project = String(line.wbs.project);
      for (const wbs of [null, line.wbs]) {
        const key = JSON.stringify([project, wbs?.wbs ?? '']);
        let total = totals.get(key);
        if (!total) totals.set(key, total = { ...noTotal(), project, wbs });
        addFigures(total, line, line.fiscal_year, year);
      }
    }

    await insert(db, 'ProjectCostLines', [...lines.values()].map((line) => ({
      load_id, company_code, project: line.wbs.project, wbs: line.wbs.wbs, cost_element: line.cost_element, fiscal_year: line.fiscal_year,
      revenue: exact(line.revenue), cost: exact(line.cost), requisition: exact(line.requisition), purchase_order: exact(line.purchase_order),
    })));
    await insert(db, 'ProjectCostTotals', [...totals.values()].map(({ project, wbs, ...total }) => ({
      load_id, company_code, project, wbs: wbs?.wbs ?? '',
      project_id: projects.get(project)?.PSPID ?? null, project_name: projects.get(project)?.POST1 ?? null,
      wbs_id: wbs?.wbs_id ?? null, wbs_name: wbs?.wbs_name ?? null,
      ...Object.fromEntries(Object.entries(total).map(([name, value]) => [name, exact(value as Decimal)])),
    })));
    await insert(db, 'ProjectCostElements', [...new Set([...lines.values()].map((line) => line.cost_element))].map((cost_element) => {
      const group = groups.of(cost_element);
      return { load_id, company_code, cost_element, name: names.get(`${charts.get(company_code)}|${accountKey(cost_element)}`) || null,
        group_code: group?.code ?? '', group_name: group?.name ?? null, group_order: group?.order ?? null };
    }));
  }

  const [unmatched] = await selectQuoted(db, `SELECT COUNT(*) AS "n" FROM jod_raw_RPSCO r WHERE ${ledger('r')} AND r.GJAHR <= ${lit(year)} ` +
    `AND r.OBJNR NOT IN (SELECT p.OBJNR FROM jod_raw_PRPS p WHERE ${mine('p')})`, ['n']);
  await insert(db, 'ProjectCostBuilds', [{ load_id, fiscal_year: year, groups_state: groups.state, unmatched_rows: Number(unmatched.n) }]);
  return { expected: await outsideTotals(db, load_id, client, year) };
}
