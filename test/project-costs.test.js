// Project cost and margin figures of a load (docs/measures/project-costs.md). All values are made up.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { JOBS } from '../load/run-now.ts';
import { measureDating } from '../srv/dating.ts';
import { accountKey, costGroups, shortAccount } from '../srv/measures/costGroups.ts';
import { buildProjectCosts } from '../srv/project-costs-build.ts';
import { publishProjectCosts, stageProjectCosts } from '../srv/project-costs-publish.ts';
import { activeVersion } from '../srv/publish.ts';
import { hanaCase, hanaCaseOn } from './hana-case.js';

const model = await cds.load('db');
const { SELECT, INSERT, UPDATE } = cds.ql;
const load_id = 'made-up-load';
const M = '300';
const GROUPS = { set: 'ALL_GROUPS' };

const set = (SETNAME, extra = {}) => ({ SETCLASS: '0102', SUBCLASS: 'MADEUP', SETNAME, ...extra });
const node = (parent, child, LINEID, SEQNR = null) => set(parent, { LINEID, SUBSETCLS: '0102', SUBSETSCLS: 'MADEUP', SUBSETNAME: child, SEQNR });
const range = (name, LINEID, VALFROM, VALTO = VALFROM) => set(name, { LINEID, VALSIGN: 'I', VALOPTION: 'BT', VALFROM, VALTO });
// Two groups under the top set; labour has a set below it, and element 0000200000 is in both groups.
const SETS = {
  headers: ['ALL_GROUPS', 'LABOUR', 'LABOUR_AGENCY', 'MATERIAL'].map((name) => set(name)),
  texts: [set('LABOUR', { LANGU: 'E', DESCRIPT: 'Made-up labour' }), set('MATERIAL', { LANGU: 'E', DESCRIPT: 'Made-up material' })],
  nodes: [node('ALL_GROUPS', 'MATERIAL', '0000000002', 2), node('ALL_GROUPS', 'LABOUR', '0000000001', 1), node('LABOUR', 'LABOUR_AGENCY', '0000000001'),
    node('LABOUR_AGENCY', 'LABOUR', '0000000001')], // a set below itself is read once
  leaves: [range('LABOUR', '1', '0000100000', '0000100999'), range('LABOUR_AGENCY', '1', 'S600000', 'S699999'),
    range('LABOUR', '2', '0000200000'), range('MATERIAL', '1', '0000200000', '0000299999')],
};

// A project total with its amount in one period.
const total = (OBJNR, ACPOS, amount, extra = {}) => ({ OBJNR, ACPOS, WLP03: amount, LEDNR: '0001', WRTTP: '04', TRGKZ: '1', GJAHR: '2025',
  VORGA: 'AAAA', VERSN: '000', ABKAT: '', GEBER: '', TWAER: 'EUR', PERBL: '000', BELTP: '1', ...extra });

async function database(totals) {
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  const put = (table, rows) => db.run(INSERT.into(`jod.raw.${table}`).entries(rows.map((row) => ({ load_id, source: 'synthetic', MANDT: M, ...row }))));
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: M, loaded_at: new Date().toISOString() }));
  await put('T001', [{ BUKRS: 'C1', WAERS: 'EUR', KTOPL: 'P1' }, { BUKRS: 'C2', WAERS: 'GBP', KTOPL: 'P2' }]);
  await put('PROJ', [1, 2, 3].map((n) => ({ PSPNR: `0000000${n}`, PSPID: `AA0${n}00000000`, POST1: `Made-up project ${n}`, VBUKR: 'C1' })));
  const wbs = (PSPNR, PSPHI, PBUKR) => ({ PSPNR, PSPHI, PBUKR, OBJNR: `PR${PSPNR}`, POSID: `AA0${PSPHI.at(-1)}.${PSPNR.slice(-2)}`, POST1: `Made-up element ${PSPNR}` });
  await put('PRPS', [wbs('00000011', '00000001', 'C1'), wbs('00000012', '00000001', 'C1'), wbs('00000021', '00000002', 'C2'), wbs('00000031', '00000003', 'C1')]);
  await put('RPSCO', totals);
  await put('CSKU', [{ SPRAS: 'E', KTOPL: 'P1', KSTAR: '0000100000', KTEXT: 'Made-up wages' }, { SPRAS: 'E', KTOPL: 'P1', KSTAR: 'S600100', KTEXT: 'Made-up agency' },
    { SPRAS: 'E', KTOPL: 'P1', KSTAR: '0000900000', KTEXT: 'Made-up other', LTEXT: 'Made-up other costs' }, { SPRAS: 'E', KTOPL: 'P2', KSTAR: '0000100000', KTEXT: 'Other chart' }]);
  for (const [table, rows] of [['SETHEADER', SETS.headers], ['SETHEADERT', SETS.texts], ['SETNODE', SETS.nodes], ['SETLEAF', SETS.leaves]]) await put(table, rows);
  if (hanaCaseOn) hanaCase(db);
  return db;
}

// Make the database answer SQL-text SUM amounts the way HANA can, in scientific notation (9.99e+9), while CQN queries stay as they are.
function scientificSums(db) {
  const original = db.run;
  db.run = async function (...args) {
    const result = await original.apply(this, args);
    const sql = args[0];
    if (typeof sql !== 'string' || !/^\s*SELECT\s/i.test(sql) || !Array.isArray(result)) return result;
    const columns = ['amount', 'revenue', 'cost', 'commitment'].filter((name) => sql.includes(`"${name}"`));
    if (!columns.length) return result;
    return result.map((row) => (row && typeof row === 'object'
      ? Object.fromEntries(Object.entries(row).map(([key, value]) => [key,
        columns.includes(key) && value !== null && value !== undefined ? Number(value).toExponential() : value]))
      : row));
  };
  return db;
}

const TOTALS = [
  // Project 1: revenue, cost and commitment in the year and before it.
  total('PR00000011', '500000', '-1000.00', { BELTP: '2' }), total('PR00000011', '500000', '-200.10', { BELTP: '2', GJAHR: '2024' }),
  total('PR00000011', '100000', '600.20'), total('PR00000011', '100000', '50.05', { TRGKZ: 'P', WLP00: '0.01', WLP16: '0.02' }),
  total('PR00000012', 'S600100', '100.00', { GJAHR: '2023' }), total('PR00000012', '200000', '40.00'), total('PR00000012', '900000', '5.00'),
  total('PR00000011', '100000', '30.00', { WRTTP: '22' }), total('PR00000011', '100000', '7.00', { WRTTP: '21' }),
  total('PR00000011', '100000', '999.00', { WRTTP: '22', GJAHR: '2024' }),
  // Left out: the company-currency ledger, another version and a statistical posting.
  total('PR00000011', '100000', '888.00', { LEDNR: '0002' }), total('PR00000011', '100000', '777.00', { VERSN: '001' }),
  total('PR00000011', '100000', '666.00', { WRTTP: '11' }),
  // Project 2, in another company: a commitment only.
  total('PR00000021', '100000', '12.00', { WRTTP: '22' }),
  // Project 3 has nothing in the year, so it is not in the report.
  total('PR00000031', '100000', '555.00', { GJAHR: '2024' }),
  // No WBS element of this number is in the load.
  total('PR00000099', '100000', '1.00'),
];

const rows = (db, entity, where = {}) => db.run(SELECT.from(`jod.core.${entity}`).where({ load_id, ...where }));
const money = (row, ...names) => names.map((name) => Number(row[name]));

test('lines keep the year, and totals run to the end of the load year with the year beside them', async () => {
  const db = await database(TOTALS);
  const { expected } = await buildProjectCosts(db, load_id, { year: '2025', costGroups: GROUPS });
  const totals = await rows(db, 'ProjectCostTotals');
  assert.deepEqual(totals.map((t) => `${t.company_code}/${t.project}/${t.wbs}`).sort(),
    ['C1/00000001/', 'C1/00000001/00000011', 'C1/00000001/00000012', 'C2/00000002/', 'C2/00000002/00000021']);
  const project = totals.find((t) => t.project === '00000001' && t.wbs === '');
  assert.deepEqual([project.project_id, project.project_name], ['AA0100000000', 'Made-up project 1']);
  assert.deepEqual(money(project, 'revenue', 'cost', 'revenue_year', 'cost_year'), [1200.1, 795.28, 1000, 695.28]);
  // Commitment adds up over the fiscal years, requisitions and orders apart: 30 of 2025 and 999 of 2024.
  assert.deepEqual(money(project, 'requisition', 'purchase_order'), [7, 1029]);
  const older = await rows(db, 'ProjectCostLines', { fiscal_year: '2024', wbs: '00000011', cost_element: '100000' });
  assert.deepEqual(older.map((line) => money(line, 'purchase_order', 'cost')), [[999, 0]], 'the line keeps its year');
  assert.deepEqual([Number(project.margin), Number(project.margin_year), project.margin_percent, project.margin_percent_year],
    [404.82, 304.72, '33.7', '30.5']);
  const other = totals.find((t) => t.project === '00000002' && t.wbs === '');
  assert.deepEqual(money(other, 'revenue', 'cost', 'purchase_order'), [0, 0, 12]);
  assert.deepEqual([Number(other.margin), other.margin_percent], [0, null], 'no percentage without revenue');
  const [build] = await rows(db, 'ProjectCostBuilds');
  assert.deepEqual([build.fiscal_year, build.groups_state, build.unmatched_rows], ['2025', 'READY', 1]);
  // The outside totals are added up by the database, one per company, year and figure; every year's commitment is checked.
  assert.deepEqual(expected.filter((c) => Number(c.total)).map((c) => `${c.company_code} ${c.period} ${c.basis} ${Number(c.total)}`).sort(), [
    'C1 2023 COST 100', 'C1 2024 COMMIT 999', 'C1 2024 REVENUE 200.1', 'C1 2025 COMMIT 37', 'C1 2025 COST 695.28', 'C1 2025 REVENUE 1000', 'C2 2025 COMMIT 12',
  ]);
});

test('a SUM answered in scientific notation, as HANA can, builds and checks the same exact figures', async () => {
  const db = scientificSums(await database([
    total('PR00000011', '100000', '9990000000.00'), // cost: SUM is 9.99e+9
    total('PR00000011', '500000', '-123000000000.00', { BELTP: '2' }), // revenue: SUM is -1.23e+11
    total('PR00000011', '100000', '1.50', { BELTP: '' }), // another posting: 1.5e+0
    total('PR00000011', '100000', '7.00', { WRTTP: '21' }),
    total('PR00000011', '100000', '2000000000.00', { WRTTP: '22' }),
    total('PR00000021', '100000', '0.01'), // cost: SUM is 1e-2
  ]));
  assert.equal((await db.run('SELECT 1 AS "amount"'))[0].amount, '1e+0', 'the test database answers in scientific notation');
  const { expected } = await buildProjectCosts(db, load_id, { year: '2025', costGroups: GROUPS });
  const totals = await rows(db, 'ProjectCostTotals');
  const project = totals.find((t) => t.project === '00000001' && t.wbs === '');
  assert.deepEqual([String(project.revenue), String(project.cost), String(project.margin)],
    ['123000000000.000000', '9990000000.000000', '113010000000.000000']);
  assert.deepEqual([String(project.requisition), String(project.purchase_order)], ['7.000000', '2000000000.000000']);
  assert.deepEqual([project.margin_percent, project.margin_percent_year], ['91.9', '91.9']);
  const small = totals.find((t) => t.project === '00000002' && t.wbs === '');
  assert.deepEqual([String(small.cost), String(small.margin), small.margin_percent], ['0.010000', '-0.010000', null]);
  const other = await rows(db, 'ProjectCostOtherPostings');
  assert.deepEqual(other.map((row) => [row.company_code, row.postings, String(row.amount)]), [['C1', 1, '1.500000']]);
  const controls = expected.map((c) => `${c.company_code} ${c.period} ${c.basis} ${c.total}`).sort();
  assert.deepEqual(controls, ['C1 2025 COMMIT 2000000007', 'C1 2025 COST 9990000000', 'C1 2025 REVENUE 123000000000',
    'C2 2025 COMMIT 0', 'C2 2025 COST 0.01', 'C2 2025 REVENUE 0']);
  assert.equal((await stageProjectCosts(db, load_id, expected)).status, 'checked');
});

test('margin and margin percent are stored beside the totals, one decimal, blank without revenue', async () => {
  const db = await database([
    total('PR00000011', '500000', '-1000.00', { BELTP: '2' }),
    total('PR00000011', '100000', '750.00'),
    total('PR00000021', '100000', '12.00', { WRTTP: '22' }),
  ]);
  await buildProjectCosts(db, load_id, { year: '2025', costGroups: GROUPS });
  const totals = await rows(db, 'ProjectCostTotals');
  const project = totals.find((t) => t.project === '00000001' && t.wbs === '');
  assert.deepEqual([Number(project.margin), Number(project.margin_year)], [250, 250]);
  assert.deepEqual([project.margin_percent, project.margin_percent_year], ['25.0', '25.0'], 'a whole percentage keeps its one decimal');
  const other = totals.find((t) => t.project === '00000002' && t.wbs === '');
  assert.deepEqual([Number(other.margin), other.margin_percent], [0, null]);
});

test('what is in no figure is counted: an element with no company, and a posting that is neither cost nor revenue', async () => {
  const db = await database([...TOTALS,
    total('PR00000011', '100000', '25.00', { BELTP: '' }), total('PR00000012', '900000', '4.00', { BELTP: '9', GJAHR: '2024' }),
    total('PR00000013', '100000', '321.00')]);
  await db.run(INSERT.into('jod.raw.PRPS').entries({ load_id, source: 'synthetic', MANDT: M, PSPNR: '00000013', PSPHI: '00000001', PBUKR: '',
    OBJNR: 'PR00000013', POSID: 'AA01.13', POST1: 'Made-up element with no company' }));
  const { expected } = await buildProjectCosts(db, load_id, { year: '2025', costGroups: GROUPS });
  const [build] = await rows(db, 'ProjectCostBuilds');
  assert.deepEqual([build.unplaced_elements, build.unmatched_rows], [1, 1]);
  const other = await rows(db, 'ProjectCostOtherPostings');
  assert.deepEqual(other.map((row) => [row.company_code, row.postings, Number(row.amount)]), [['C1', 2, 29]]);
  const totals = await rows(db, 'ProjectCostTotals');
  assert.deepEqual(totals.filter((t) => t.wbs === '00000013'), []);
  assert.deepEqual(money(totals.find((t) => t.project === '00000001' && t.wbs === ''), 'revenue', 'cost'), [1200.1, 795.28]);
  assert.equal((await stageProjectCosts(db, load_id, expected)).status, 'checked', 'the outside totals leave the same out');
});

test('each cost element has its name and its group, and one in two groups is listed in both once', async () => {
  const db = await database(TOTALS);
  await buildProjectCosts(db, load_id, { year: '2025', costGroups: GROUPS });
  const elements = (await rows(db, 'ProjectCostElements', { company_code: 'C1' }))
    .map((e) => `${e.cost_element} ${e.name ?? '-'} [${e.group_code}] ${e.group_name ?? '-'}`).sort();
  assert.deepEqual(elements, [
    '100000 Made-up wages [LABOUR] Made-up labour',
    '200000 - [SEVERAL] Made-up labour + Made-up material',
    '500000 - [] -',
    '900000 Made-up other costs [] -',
    'S600100 Made-up agency [LABOUR] Made-up labour',
  ]);
  const [second] = await rows(db, 'ProjectCostElements', { company_code: 'C2' });
  assert.equal(second.name, 'Other chart', 'the name of the company’s own chart of accounts');
  const lines = await rows(db, 'ProjectCostLines', { cost_element: '200000' });
  assert.equal(lines.length, 1, 'an element in two groups is stored once');
});

test('a checked build publishes, and lines that no longer agree with the loaded totals do not', async () => {
  const db = await database(TOTALS);
  const job = JOBS.find((each) => each.measure === 'project-costs');
  const staged = await job.run(db, load_id, {}, { year: '2025' }, { costGroups: GROUPS });
  assert.equal(staged.status, 'checked', staged.problem);
  await publishProjectCosts(db, staged.version);
  assert.equal(await activeVersion(db, 'project-costs'), staged.version);
  const { measures: [dated] } = await measureDating(db, ['C1']);
  assert.deepEqual([dated.date_basis, dated.covered_from, dated.covered_to], ['fiscal year in SAP', '2023', '2025'], 'the years the figures hold');

  const changed = await database(TOTALS);
  const { expected } = await buildProjectCosts(changed, load_id, { year: '2025' });
  await changed.run(UPDATE('jod.core.ProjectCostLines').set({ cost: '1.00' }).where({ load_id, cost_element: '900000' }));
  const refused = await stageProjectCosts(changed, load_id, expected);
  assert.equal(refused.status, 'failed');
  assert.match(refused.problem, /C1 2025 COST EUR/);
  await assert.rejects(publishProjectCosts(changed, refused.version));
});

test('a load with no project totals builds nothing', async () => {
  const db = await database([total('PR00000011', '100000', '1.00')]);
  await db.run('DELETE FROM jod_raw_RPSCO');
  await assert.rejects(buildProjectCosts(db, load_id, { year: '2025' }), /holds no project totals/);
});

test('a cost element number is matched with and without its leading zeros, and letters stay as they are', () => {
  assert.deepEqual(['100000', '0000100000', 'S600100'].map(accountKey), ['0000100000', '0000100000', 'S600100']);
  assert.deepEqual(['100000', '0000100000', 'S600100'].map(shortAccount), ['100000', '100000', 'S600100']);
  const { of } = costGroups(SETS, GROUPS);
  assert.equal(of('100000').code, 'LABOUR');
  assert.equal(of('0000100000').code, 'LABOUR');
  assert.equal(of('S600100').code, 'LABOUR', 'through the set below the group');
  assert.equal(of('250000').code, 'MATERIAL');
  assert.equal(of('200000').code, 'SEVERAL');
  assert.equal(of('999999'), null);
});

test('the group set is named by the deployment, and a missing or repeated name groups nothing', () => {
  assert.equal(costGroups(SETS).state, 'NOT_SET');
  assert.equal(costGroups(SETS, { set: 'OTHER' }).state, 'NOT_FOUND');
  const twice = { ...SETS, headers: [...SETS.headers, { SETCLASS: '0102', SUBCLASS: 'SECOND', SETNAME: 'ALL_GROUPS' }] };
  assert.equal(costGroups(twice, GROUPS).state, 'AMBIGUOUS');
  assert.equal(costGroups(twice, { ...GROUPS, subclass: 'MADEUP' }).state, 'READY');
  assert.equal(costGroups(SETS, { set: 'OTHER' }).of('100000'), null);
});

test('a range that leaves an element out is honoured', () => {
  const left = { ...SETS, leaves: [...SETS.leaves, { ...range('MATERIAL', '2', '0000200000'), VALSIGN: 'E' }] };
  assert.equal(costGroups(left, GROUPS).of('200000').code, 'LABOUR');
});
