// `projects` and `project` of the draft project report: who sees which company, amounts and margin as text, pages, the
// project's elements and cost groups, and the audit row. All values are made up.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { buildProjectCosts } from '../srv/project-costs-build.ts';
import { portion } from '../srv/project-costs-order-lines.ts';
import { publishProjectCosts, stageProjectCosts } from '../srv/project-costs-publish.ts';
import { marginPercent, projectNumber } from '../srv/project-costs-service.ts';
import { grant, startServer } from './server.js';

const viewer = { roles: ['DASH_Viewer'] };
const named = { roles: ['DASH_Viewer', 'DASH_Admin'] };
const { db, call, stop } = await startServer({ both: viewer, one: viewer, outsider: viewer, nobody: viewer, named });
after(stop);
const { SELECT, INSERT, UPDATE } = cds.ql;
const load_id = '00000000-0000-4000-8000-000000000001'; // the order ledger takes only a real load key
const M = '300';

const put = (table, rows) => db.run(INSERT.into(`jod.raw.${table}`).entries(rows.map((row) => ({ load_id, source: 'synthetic', MANDT: M, ...row }))));
const total = (OBJNR, ACPOS, amount, extra = {}) => ({ OBJNR, ACPOS, WLP01: amount, LEDNR: '0001', WRTTP: '04', TRGKZ: '1', GJAHR: '2025',
  VORGA: 'AAAA', VERSN: '000', ABKAT: '', GEBER: '', TWAER: 'EUR', PERBL: '000', BELTP: '1', ...extra });
const wbs = (PSPNR, PSPHI, PBUKR) => ({ PSPNR, PSPHI, PBUKR, OBJNR: `PR${PSPNR}`, POSID: `E-${PSPNR.slice(-2)}`, POST1: `Made-up element ${PSPNR.slice(-2)}` });
const set = (SETNAME, extra = {}) => ({ SETCLASS: '0102', SUBCLASS: 'MADEUP', SETNAME, ...extra });

await db.run(INSERT.into('jod.raw.Loads').entries({ load_id, source: 'synthetic', client: M, loaded_at: new Date().toISOString() }));
await put('T001', [{ BUKRS: 'C1', WAERS: 'EUR', KTOPL: 'P1' }, { BUKRS: 'C2', WAERS: 'GBP', KTOPL: 'P1' }]);
await put('PROJ', [['00000001', 'AA1200340000', 'Made-up harbour'], ['00000002', 'AA1200050000', 'Made-up bridge'], ['00000003', 'SHORT1', 'Made-up depot']]
  .map(([PSPNR, PSPID, POST1]) => ({ PSPNR, PSPID, POST1, VBUKR: 'C1' })));
await put('PRPS', [wbs('00000011', '00000001', 'C1'), wbs('00000012', '00000001', 'C1'), wbs('00000021', '00000002', 'C1'), wbs('00000031', '00000003', 'C2'), wbs('00000013', '00000001', '')]);
await put('RPSCO', [
  total('PR00000011', '500000', '-900.00', { BELTP: '2' }), total('PR00000011', '500000', '-100.00', { BELTP: '2', GJAHR: '2024' }),
  total('PR00000011', '100000', '300.00'), total('PR00000011', '100000', '50.00', { GJAHR: '2024' }),
  total('PR00000012', '200000', '150.00'), total('PR00000012', '900000', '25.00'),
  total('PR00000012', '100000', '40.00', { WRTTP: '22' }), total('PR00000012', '100000', '10.00', { WRTTP: '21' }),
  total('PR00000012', '100000', '999.00', { WRTTP: '22', GJAHR: '2024' }),
  total('PR00000021', '100000', '80.00'), // cost and no revenue
  total('PR00000031', '100000', '7.00'), total('PR00000031', '500000', '-5.00', { BELTP: '2' }),
  total('PR00000011', '100000', '3.00', { BELTP: '' }), total('PR00000031', '100000', '2.00', { BELTP: '' }), // neither cost nor revenue
  total('PR00000099', '100000', '1.00'), // no such element
]);
await put('CSKU', [{ SPRAS: 'E', KTOPL: 'P1', KSTAR: '0000100000', KTEXT: 'Made-up wages' }]);
await put('SETHEADER', [set('ALL_GROUPS'), set('LABOUR'), set('MATERIAL')]);
await put('SETHEADERT', [set('LABOUR', { LANGU: 'E', DESCRIPT: 'Made-up labour' }), set('MATERIAL', { LANGU: 'E', DESCRIPT: 'Made-up material' })]);
await put('SETNODE', [['MATERIAL', '2', 2], ['LABOUR', '1', 1]].map(([name, LINEID, SEQNR]) =>
  set('ALL_GROUPS', { LINEID, SEQNR, SUBSETCLS: '0102', SUBSETSCLS: 'MADEUP', SUBSETNAME: name })));
await put('SETLEAF', [['LABOUR', '0000100000'], ['MATERIAL', '0000200000']].map(([name, VALFROM]) =>
  set(name, { LINEID: '1', VALSIGN: 'I', VALOPTION: 'EQ', VALFROM, VALTO: VALFROM })));

const { expected } = await buildProjectCosts(db, load_id, { year: '2025', costGroups: { set: 'ALL_GROUPS' } });
const staged = await stageProjectCosts(db, load_id, expected);
assert.equal(staged.problem, '');
await publishProjectCosts(db, staged.version);
await grant(db, 'both', 'C1', 'C2');
await grant(db, 'one', 'C1');
await grant(db, 'named', 'C1');
await grant(db, 'outsider', 'QQ01');

const act = (user, action, data) => call(user, `project-costs/${action}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
});
const list = async (user, data = {}) => (await act(user, 'projects', { companies: 'all', ...data })).body;
const one = async (user, data) => (await act(user, 'project', { company: 'C1', project: '00000001', ...data })).body;
const amounts = (row) => [row.revenue, row.cost, row.margin, row.margin_percent];

test('each project has revenue, cost and margin to the end of the year, and the year beside them', async () => {
  const body = await list('both');
  assert.deepEqual([body.state, body.version, body.fiscal_year, body.groups_state, body.companies], ['READY', staged.version, '2025', 'READY', ['C1', 'C2']]);
  assert.deepEqual(body.rows.map((row) => [row.company_code, row.project_number, row.project_name]), [
    ['C1', 'AA12.0005', 'Made-up bridge'], ['C1', 'AA12.0034', 'Made-up harbour'], ['C2', 'SHORT1', 'Made-up depot']]);
  const harbour = body.rows[1];
  assert.deepEqual(amounts(harbour), ['1000.00', '525.00', '475.00', '47.5']);
  assert.deepEqual([harbour.revenue_year, harbour.cost_year, harbour.margin_year, harbour.margin_percent_year], ['900.00', '475.00', '425.00', '47.2']);
  // Commitment adds up the years (40 of 2025 and 999 of 2024), requisitions apart, and no sum of the two is given.
  assert.deepEqual([harbour.requisition, harbour.purchase_order, harbour.commitment_year], ['10.00', '1039.00', undefined]);
  assert.deepEqual(amounts(body.rows[0]), ['0.00', '80.00', '-80.00', null], 'no percentage without revenue');
  assert.deepEqual(amounts(body.rows[2]), ['5.00', '7.00', '-2.00', '-40.0']);
  assert.deepEqual(body.totals.map((row) => [row.company_code, row.projects, row.revenue, row.cost]),
    [['C1', 2, '1000.00', '605.00'], ['C2', 1, '5.00', '7.00']]);
});

test('what is in no figure is said: amounts only for the companies asked for', async () => {
  const both = await list('both');
  assert.deepEqual([both.left_out.unmatched_rows, both.left_out.unplaced_elements], [1, 1]);
  assert.deepEqual(both.left_out.other_postings.map((row) => [row.company_code, row.postings, row.amount]), [['C1', 1, '3.00'], ['C2', 1, '2.00']]);
  for (const body of [await list('one'), await one('both')]) {
    assert.deepEqual(body.left_out.other_postings.map((row) => row.company_code), ['C1']);
  }
});

test('a person sees only the companies they hold, and nothing says what another holds', async () => {
  const body = await list('one');
  assert.deepEqual([body.companies, body.total_projects, body.totals.map((row) => row.company_code)], [['C1'], 2, ['C1']]);
  assert.ok(!/C2|depot/.test(JSON.stringify(body)));
  assert.equal((await act('one', 'projects', { companies: 'C2' })).status, 403);
  assert.equal((await act('one', 'project', { company: 'C2', project: '00000003' })).status, 403);
  // Another company's project asked for under one's own does not exist there.
  assert.equal((await act('one', 'project', { company: 'C1', project: '00000003' })).status, 404);
  assert.equal((await act('nobody', 'projects', { companies: 'all' })).status, 403);
  assert.equal((await act('outsider', 'projects', { companies: 'all' })).status, 424);
});

test('the list is searched, ordered and paged', async () => {
  const names = async (data) => (await list('both', data)).rows.map((row) => row.project_number);
  assert.deepEqual(await names({ search: 'HARB' }), ['AA12.0034']);
  assert.deepEqual(await names({ search: 'aa12.0005' }), ['AA12.0005']);
  assert.deepEqual(await names({ order_by: 'COST' }), ['AA12.0034', 'AA12.0005', 'SHORT1']);
  assert.deepEqual(await names({ order_by: 'MARGIN_LOW' }), ['AA12.0005', 'SHORT1', 'AA12.0034']);
  const next = await list('both', { marker: 'C1|00000002', top: 50 });
  assert.deepEqual([next.total_projects, next.rows.length, next.next_marker, next.totals[0].projects], [3, 2, '', 2]);
  for (const data of [{ order_by: 'constructor' }, { top: 3 }, { search: 'x'.repeat(41) }, { marker: 'C9|1' }, { expected_version: staged.version + 1 }]) {
    assert.ok([400, 409].includes((await act('both', 'projects', { companies: 'all', ...data })).status), JSON.stringify(data));
  }
});

test('a project shows its elements and its cost by group and cost element, revenue apart', async () => {
  const body = await one('one');
  assert.deepEqual([body.state, body.project_number, ...amounts(body.total)], ['READY', 'AA12.0034', '1000.00', '525.00', '475.00', '47.5']);
  assert.deepEqual(body.wbs.map((row) => [row.wbs_number, row.revenue, row.cost, row.requisition, row.purchase_order]),
    [['E-11', '1000.00', '350.00', '0.00', '0.00'], ['E-12', '0.00', '175.00', '10.00', '1039.00']]);
  assert.deepEqual(body.cost_groups.map((group) => [group.group_code, group.group_name, group.cost, group.purchase_order,
    group.elements.map((row) => `${row.cost_element} ${row.name} ${row.cost}`)]), [
    ['LABOUR', 'Made-up labour', '350.00', '1039.00', ['100000 Made-up wages 350.00']],
    ['MATERIAL', 'Made-up material', '150.00', '0.00', ['200000 null 150.00']],
    ['', null, '25.00', '0.00', ['900000 null 25.00']],
  ]);
  assert.deepEqual(body.revenue_elements.map((row) => [row.cost_element, row.revenue, row.revenue_year, row.cost]), [['500000', '1000.00', '900.00', '0.00']]);
  // One element chosen: its cost only, while the project's figures stay.
  const chosen = await one('one', { wbs: '00000012' });
  assert.deepEqual([chosen.total.cost, chosen.cost_groups.map((group) => group.cost), chosen.revenue_elements], ['525.00', ['0.00', '150.00', '25.00'], []]);
  assert.equal((await act('one', 'project', { company: 'C1', project: '00000001', wbs: '00000031' })).status, 404);
});

const storedLines = async (user, data = {}) => (await act(user, 'lines', { company: 'C1', project: '00000001', ...data })).body;

test('the loaded year’s stored lines show the element, cost group and cost element, and add up to the year figures', async () => {
  const body = await storedLines('one');
  assert.deepEqual([body.state, body.version, body.fiscal_year, body.company_code, body.project, body.wbs, body.project_number, body.project_name],
    ['READY', staged.version, '2025', 'C1', '00000001', '', 'AA12.0034', 'Made-up harbour']);
  assert.equal(body.total_lines, 5);
  assert.equal(body.next_marker, '');
  assert.deepEqual(body.rows.map((row) => [row.wbs, row.wbs_number, row.wbs_name, row.cost_element, row.name,
    row.group_code, row.group_name, row.fiscal_year, row.revenue, row.cost, row.requisition, row.purchase_order]), [
    ['00000011', 'E-11', 'Made-up element 11', '100000', 'Made-up wages', 'LABOUR', 'Made-up labour', '2025', '0.00', '300.00', '0.00', '0.00'],
    ['00000011', 'E-11', 'Made-up element 11', '500000', null, '', null, '2025', '900.00', '0.00', '0.00', '0.00'],
    ['00000012', 'E-12', 'Made-up element 12', '100000', 'Made-up wages', 'LABOUR', 'Made-up labour', '2025', '0.00', '0.00', '10.00', '40.00'],
    ['00000012', 'E-12', 'Made-up element 12', '200000', null, 'MATERIAL', 'Made-up material', '2025', '0.00', '150.00', '0.00', '0.00'],
    ['00000012', 'E-12', 'Made-up element 12', '900000', null, '', null, '2025', '0.00', '25.00', '0.00', '0.00'],
  ]);
  const sumOf = (name) => toFixedDecimal(body.rows.reduce((total, row) => addDecimal(total, parseDecimal(row[name])), parseDecimal('0')), 2);
  const project = await one('one');
  assert.deepEqual([sumOf('revenue'), sumOf('cost'), project.total.revenue_year, project.total.cost_year], ['900.00', '475.00', '900.00', '475.00']);
  // The earlier year's line is stored but is not a 2025 line.
  const earlier = await db.run(SELECT.from('jod.core.ProjectCostLines').where({ load_id, company_code: 'C1', project: '00000001', fiscal_year: '2024' }));
  assert.ok(earlier.length > 0);
  assert.ok(!JSON.stringify(body).includes('999.00'), 'a 2024 order is not in the 2025 lines');
});

test('the loaded year’s lines can be narrowed to one WBS element and paged by their stored key', async () => {
  const element = await storedLines('one', { wbs: '00000012' });
  assert.deepEqual([element.wbs, element.total_lines, element.rows.map((row) => row.cost_element), element.next_marker],
    ['00000012', 3, ['100000', '200000', '900000'], '']);
  const after = await storedLines('one', { marker: '00000011|500000' });
  assert.deepEqual([after.total_lines, after.rows.map((row) => `${row.wbs}|${row.cost_element}`), after.next_marker],
    [5, ['00000012|100000', '00000012|200000', '00000012|900000'], '']);
  assert.equal((await act('one', 'lines', { company: 'C1', project: '00000001', wbs: '00000031' })).status, 404);
  assert.equal((await act('one', 'lines', { company: 'C1', project: '00000001', marker: 'nothing' })).status, 400);
  assert.equal((await act('one', 'lines', { company: 'C1', project: '00000001', marker: 'x'.repeat(34) })).status, 400);
  assert.equal((await act('one', 'lines', { company: 'C2', project: '00000003' })).status, 403);
  assert.equal((await act('one', 'lines', { company: 'C1', project: '00000003' })).status, 404);
  assert.equal((await act('one', 'lines', { company: 'C1', project: '00000001', expected_version: staged.version + 1 })).status, 409);
  assert.equal((await act('nobody', 'lines', { company: 'C1', project: '00000001' })).status, 403);

  // Zero-amount stored lines still belong to the list: the page stops at 50 and the marker reads the next page.
  const extra = Array.from({ length: 50 }, (_, index) => ({ load_id, company_code: 'C1', project: '00000001', wbs: '00000012',
    cost_element: `Z${String(index + 1).padStart(5, '0')}`, fiscal_year: '2025', revenue: '0.00', cost: '0.00', requisition: '0.00', purchase_order: '0.00' }));
  await db.run(INSERT.into('jod.core.ProjectCostLines').entries(extra));
  try {
    const first = await storedLines('one');
    assert.deepEqual([first.total_lines, first.rows.length, first.next_marker], [55, 50, '00000012|Z00045']);
    const second = await storedLines('one', { marker: first.next_marker });
    assert.deepEqual([second.rows.length, second.rows.map((row) => row.cost_element), second.next_marker],
      [5, ['Z00046', 'Z00047', 'Z00048', 'Z00049', 'Z00050'], '']);
  } finally {
    await db.run(cds.ql.DELETE.from('jod.core.ProjectCostLines').where({ load_id, cost_element: { in: extra.map((row) => row.cost_element) } }));
  }
});

test('each answer leaves an audit row with no amount, number or name', async () => {
  await db.run('DELETE FROM jod_audit_Events');
  await list('one', { search: 'harbour' });
  await one('one', { wbs: '00000012' });
  await storedLines('one', { wbs: '00000012' });
  const rows = await db.run(SELECT.from('jod.audit.Events').orderBy('at'));
  assert.deepEqual(rows.map((row) => row.subject), ['ProjectCostsService.projects', 'ProjectCostsService.project', 'ProjectCostsService.lines']);
  assert.deepEqual(rows.map((row) => JSON.parse(row.filter)), [
    { companies: ['C1'], expected_version: null, filters: ['search'] }, { companies: ['C1'], expected_version: null, filters: ['wbs'] },
    { companies: ['C1'], expected_version: null, filters: ['wbs'] }]);
});

test('stored totals that no longer agree with the lines show nothing', async () => {
  await db.run(UPDATE('jod.core.ProjectCostLines').set({ cost: '1.00' }).where({ load_id, cost_element: '900000' }));
  const body = await one('one');
  assert.equal(body.state, 'WAITING');
  assert.equal(body.total ?? null, null);
  const lines = await storedLines('one');
  assert.equal(lines.state, 'WAITING');
  assert.equal(lines.rows ?? null, null);
});

const lines = async (user, data = {}) => act(user, 'orderLines', { company: 'C1', project: '00000001', wbs: '00000012', ...data });

test('the order lines of an element show its part of each line, and only the companies held', async () => {
  assert.equal((await lines('one')).body.state, 'NOT_AVAILABLE', 'no allocation was built for this load');
  const share = (company_code, document_key, line_key, account_line, wbs_element, amount) => ({ load_id, company_code, document_key,
    line_key, basis: 'DOCUMENT', account_line, category: 'PO', currency: 'EUR', cost_center: '', wbs_element, gl_account: '', amount });
  await db.run(INSERT.into('jod.core.AllocationCoverage').entries({ load_id, company_code: 'C1', source_line_count: 3, account_row_count: 4 }));
  // A line of 100 split 75 and 25 over two elements, one of this element alone, and one of another company.
  await db.run(INSERT.into('jod.core.AllocationLines').entries(
    share('C1', '4500000001', '00010', '01', '00000012', '75.00'), share('C1', '4500000001', '00010', '02', '00000011', '25.00'),
    share('C1', '4500000001', '00020', '01', '00000012', '40.00'), share('C2', '4500000002', '00010', '01', '00000012', '9.00')));
  // Built rows are not enough: the allocation of this load has to have passed its checks.
  const version = (number, status) => db.run(INSERT.into('jod.mart.Versions')
    .entries({ measure: 'allocation', version: number, load_id, status, problem: '', staged_at: new Date().toISOString() }));
  assert.equal((await lines('one')).body.state, 'NOT_AVAILABLE', 'no version');
  await version(1, 'failed');
  assert.equal((await lines('one')).body.state, 'NOT_AVAILABLE', 'a failed version');
  await db.run(UPDATE('jod.mart.Versions').set({ status: 'checked' }).where({ measure: 'allocation', load_id }));
  const order = (EBELN, BUKRS) => ({ EBELN, BUKRS, LIFNR: '0000100001', BSTYP: 'F', BSART: 'NB', WAERS: 'EUR', BEDAT: '20250310', WKURS: '1', FRGRL: '' });
  await put('EKKO', [order('4500000001', 'C1'), order('4500000002', 'C2')]);
  const item = (EBELN, EBELP, NETWR) => ({ EBELN, EBELP, NETWR, NETPR: NETWR, PEINH: 1, MENGE: 1, LOEKZ: '', RETPO: '', ELIKZ: '', EREKZ: '', REPOS: 'X', WEPOS: 'X', VRTKZ: '' });
  await put('EKPO', [item('4500000001', '00010', '100.00'), item('4500000001', '00020', '40.00'), item('4500000002', '00010', '9.00')]);
  await put('LFA1', [{ LIFNR: '0000100001', NAME1: 'Made-up supplier' }]);
  // The order ledger needs the currency tables of a load.
  await put('TCURF', [{ KURST: 'M', FCURR: 'GBP', TCURR: 'EUR', GDATU: '79999999', FFACT: 1, TFACT: 1 }]);
  await db.run(INSERT.into('jod.raw.TCURX').entries({ load_id, source: 'synthetic', CURRKEY: 'EUR', CURRDEC: 2 }));
  const event = (VGABE, BELNR, WRBTR, MENGE) => ({ EBELN: '4500000001', EBELP: '00010', ZEKKN: '01', VGABE, GJAHR: '2025', BELNR, BUZEI: '000001',
    BUDAT: '20250401', SHKZG: 'S', WAERS: 'EUR', WRBTR, DMBTR: WRBTR, HSWAE: 'EUR', BPMNG: MENGE, MENGE });
  await put('EKBE', [event('1', '5000000001', '80.00', 0.8), event('2', '5100000001', '60.00', 0.6)]); // received is valued by quantity

  const body = (await lines('one')).body;
  assert.deepEqual([body.state, body.fiscal_year, body.total_lines, body.hidden_lines, body.next_marker], ['READY', '2025', 2, 1, '']);
  assert.deepEqual(body.rows.map((row) => [row.document_number, row.item, row.net, row.received, row.invoiced, row.open, row.shared]), [
    ['4500000001', '00010', '75.00', '60.00', '45.00', '30.00', true],
    ['4500000001', '00020', '40.00', '0.00', '0.00', '40.00', false],
  ]);
  assert.equal(body.rows[0].supplier_code, '0000100001');
  assert.equal(body.rows[0].supplier_name ?? null, null, 'names only to the roles that may see them');
  assert.ok(!/4500000002|"C2"/.test(JSON.stringify(body)));
  const all = (await lines('both')).body;
  assert.deepEqual([all.total_lines, all.hidden_lines, all.rows.at(-1).company_code], [3, 0, 'C2']);
  // The element has to be this project's, and the project's company one the person holds.
  assert.equal((await lines('one', { wbs: '00000021' })).status, 404);
  assert.equal((await lines('one', { company: 'C2', project: '00000003', wbs: '00000031' })).status, 403);
  assert.equal((await lines('one', { marker: 'nothing' })).status, 400);
});

test('a part of an amount is exact, halves away from zero', () => {
  const of = (value, part, whole) => { const found = portion(parseDecimal(value), parseDecimal(part), parseDecimal(whole), 2); return Number(found.coefficient); };
  assert.deepEqual([of('100', '1', '3'), of('0.01', '1', '2'), of('-0.01', '1', '2'), of('80.00', '75.00', '100.00'), of('10', '-1', '-4')], [3333, 1, -1, 6000, 250]);
});

test('the margin percentage has one decimal, halves away from zero, and project numbers take the SAP form', () => {
  const percent = (margin, revenue) => marginPercent(parseDecimal(margin), parseDecimal(revenue));
  assert.deepEqual([percent('1', '3'), percent('2', '3'), percent('1', '4'), percent('0', '100'), percent('0.5', '1000'), percent('-0.5', '1000'),
    percent('5', '0'), percent('5', '-10')], ['33.3', '66.7', '25.0', '0.0', '0.1', '-0.1', null, null]);
  assert.deepEqual(['AA1200340000', 'AA1200340001', 'SHORT1', null].map(projectNumber), ['AA12.0034', 'AA1200340001', 'SHORT1', null]);
});

const file = async (user, name, data = {}) => {
  const query = Object.entries({ companies: "'all'", format: "'csv'", expected_version: staged.version, ...data })
    .map(([key, value]) => `${key}=${value}`).join(',');
  const response = await call(user, `project-costs/${name}(${query})`);
  return { status: response.status, text: String(typeof response.body === 'string' ? response.body : JSON.stringify(response.body)) };
};
const rowsOf = (text, columns) => {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.split(','));
  const at = lines.findIndex((line) => line[0] === 'company_code');
  return { head: lines[at], rows: lines.slice(at + 1).filter((line) => line.length > 1)
    .map((line) => columns.map((name) => line[lines[at].indexOf(name)])) };
};

test('the files hold the figures of the screen, for the companies held, and are recorded', async () => {
  const figures = ['company_code', 'project_number', 'currency', 'revenue', 'cost', 'margin', 'margin_percent', 'requisition', 'purchase_order'];
  const projects = await file('both', 'exportProjectFile');
  assert.equal(projects.status, 200, projects.text);
  const screen = (await list('both')).rows;
  const projectRows = rowsOf(projects.text, figures).rows;
  assert.deepEqual(projectRows.map((row) => [row[0], row[1], row[3], row[4], row[5], row[6], row[7], row[8]]).sort(),
    screen.map((row) => [row.company_code, row.project_number, row.revenue, row.cost, row.margin, row.margin_percent ?? '',
      row.requisition, row.purchase_order]).sort());
  assert.deepEqual(Object.fromEntries(projectRows.map((row) => [row[1], row[6]])),
    { 'AA12.0034': '47.5', 'AA12.0005': '', SHORT1: '-40.0' }, 'margin % keeps one decimal and is blank without revenue');
  assert.ok(!rowsOf(projects.text, figures).head.includes('project_name'), 'no names without a role that may see them');
  assert.match(projects.text, /Not a consolidated margin/);

  const lines = await file('one', 'exportLineFile');
  const read = rowsOf(lines.text, ['company_code', 'wbs_number', 'cost_element', 'fiscal_year', 'purchase_order']);
  assert.deepEqual([...new Set(read.rows.map((row) => row[0]))], ['C1'], 'only the company the person holds');
  assert.ok(read.rows.some((row) => row[3] === '2024' && row[4] === '999.00'), 'every loaded year, the element and the year on each row');
  const [recorded] = await db.run(SELECT.from('jod.audit.Events').where({ user_id: 'one', action: 'export' }));
  assert.ok(recorded, 'the download is recorded');
});

test('a file is refused for an older version, for companies not held, and the rows are not read as entities', async () => {
  assert.equal((await file('both', 'exportProjectFile', { expected_version: staged.version + 1 })).status, 409);
  assert.equal((await file('outsider', 'exportProjectFile')).status, 424);
  assert.equal((await file('one', 'exportLineFile', { companies: "'C2'" })).status, 403);
  assert.equal((await file('nobody', 'exportProjectFile')).status, 403);
  for (const entity of ['ProjectFile', 'LineFile']) {
    assert.equal((await call('both', `project-costs/${entity}?companies=all`)).status, 405, entity);
  }
});

test('a role that may see names has them in the files, each cost element with its group', async () => {
  const lines = await file('named', 'exportLineFile');
  assert.equal(lines.status, 200, lines.text);
  const read = rowsOf(lines.text, ['project_name', 'wbs_name', 'cost_element', 'cost_element_name', 'cost_group_name', 'fiscal_year']);
  assert.ok(read.rows.some((row) => row.join() === 'Made-up harbour,Made-up element 11,100000,Made-up wages,Made-up labour,2025'), lines.text);
});
