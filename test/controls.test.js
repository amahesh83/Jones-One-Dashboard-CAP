// Controls period filter: default behaviour is unchanged (rows limited to the load year); an explicit
// `period_filter: 'none'` skips only that year filter so event-month controls keep cross-year events.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { configuredControls, controlsFromRelation } from '../load/controls.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
await db.run('CREATE TABLE CTL_PAID (BUKRS, PERIOD, BASIS, CCY, LINES, AMOUNT)');
for (const row of [
  ['S001', '202412', 'DOCUMENT', 'BHD', 1, 10], ['S001', '202512', 'DOCUMENT', 'BHD', 1, 20],
  ['S001', '202601', 'DOCUMENT', 'BHD', 2, 30], ['S001', '202601', 'DOCUMENT', 'BHD', 1, 40],
  ['S001', '202602', 'DOCUMENT', 'BHD', 1, -50], ['S001', '202612', 'DOCUMENT', 'BHD', 1, 60],
]) await db.run(`INSERT INTO CTL_PAID VALUES (${row.map((v) => (typeof v === 'string' ? `'${v}'` : v)).join(', ')})`);

const columns = { company_code: 'BUKRS', period: 'PERIOD', basis: 'BASIS', currency: 'CCY', lines: 'LINES', total: 'AMOUNT' };
const context = (year = '2026') => {
  const sqls = [];
  return { sqls, db: { run: (sql) => { sqls.push(sql); return db.run(sql); } }, load_id: 'x', year, client: '300' };
};

test('default and load-year keep only the load year: the LIKE filter and result are unchanged', async () => {
  for (const map of [{ relation: 'CTL_PAID', columns }, { relation: 'CTL_PAID', columns, period_filter: 'load-year' }]) {
    const c = context();
    const rows = await controlsFromRelation(c, map);
    assert.deepEqual(rows.map((r) => [r.period, Number(r.lines), Number(r.total)]), [['2026-01', 3, 70], ['2026-02', 1, -50], ['2026-12', 1, 60]]);
    assert.match(c.sqls[0], / WHERE PERIOD LIKE '2026%' /);
  }
});

test("period_filter 'none' drops only the LIKE; period is still selected, grouped and returned", async () => {
  const filtered = context();
  await controlsFromRelation(filtered, { relation: 'CTL_PAID', columns });
  const unfiltered = context();
  const rows = await controlsFromRelation(unfiltered, { relation: 'CTL_PAID', columns, period_filter: 'none' });
  assert.deepEqual(rows.map((r) => [r.period, Number(r.lines), Number(r.total)]), [
    ['2024-12', 1, 10], ['2025-12', 1, 20], ['2026-01', 3, 70], ['2026-02', 1, -50], ['2026-12', 1, 60],
  ]);
  assert.doesNotMatch(unfiltered.sqls[0], /WHERE/);
  assert.match(unfiltered.sqls[0], /PERIOD AS "period"/);
  assert.match(unfiltered.sqls[0], /GROUP BY BUKRS, PERIOD, BASIS, CCY /);
  assert.equal(unfiltered.sqls[0], filtered.sqls[0].replace(" WHERE PERIOD LIKE '2026%'", ''), 'only the year filter differs');
});

test('an unknown or null period_filter value is refused clearly and reads nothing', async () => {
  for (const [value, shown] of [['all', '"all"'], [null, 'null']]) {
    const c = context();
    await assert.rejects(controlsFromRelation(c, { relation: 'CTL_PAID', columns, period_filter: value }),
      new RegExp(`Control period_filter must be load-year or none, not ${shown.replace(/"/g, '\\"')}`));
    assert.equal(c.sqls.length, 0);
  }
});

test("configuredControls: period_filter 'none' is refused on a filter-only mapping and reads nothing", async () => {
  const buildColumns = { company_code: 'BUKRS', period: 'PERIOD', basis: 'BASIS', currency: 'CCY', count: 'LINES', total: 'AMOUNT' };
  const controls = configuredControls({
    committed_build: { relation: 'CTL_PAID', columns: buildColumns, period_filter: 'none' },
  });
  const c = context();
  await assert.rejects(controls.read('committed_build', c), /Control period_filter 'none' needs the period column/);
  assert.equal(c.sqls.length, 0);
});

test('configuredControls: an opt-out mapping keeps every month while a default mapping stays filtered', async () => {
  const controls = configuredControls({
    invoiced: { relation: 'CTL_PAID', columns },
    paid: { relation: 'CTL_PAID', columns, period_filter: 'none' },
  });
  const invoiced = context();
  const defaultRows = await controls.read('invoiced', invoiced);
  assert.deepEqual(defaultRows.map((r) => r.period), ['2026-01', '2026-02', '2026-12']);
  assert.match(invoiced.sqls[0], / WHERE PERIOD LIKE '2026%' /);
  const paid = context();
  const optedOutRows = await controls.read('paid', paid);
  assert.deepEqual(optedOutRows.map((r) => r.period), ['2024-12', '2025-12', '2026-01', '2026-02', '2026-12']);
  assert.doesNotMatch(paid.sqls[0], /WHERE/);
});
