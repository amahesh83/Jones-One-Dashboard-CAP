// Every EUR line view shows the amount and names the rate of its own report and of its own rate type (decisions 37 and
// 38). The views are found in the model, so a new one is checked without being listed here. Made-up rows only.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';

const model = await cds.load('db');
const { SELECT, INSERT } = cds.ql;
const RATE_TYPES = ['EURX', 'M', 'P'];
const RATE_COLUMNS = ['rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from', 'rate_factor_to'];
const LOAD = 'load-line-rates';
const DAY = '2026-01-05';
// An amount of each rate type, so that a view showing another type's amount shows.
const AMOUNTS = { EURX: 1, M: 2, P: 3 };

// A view of EUR rows that does not say how many of its lines have no rate is a list of lines.
const lineViews = Object.entries(model.definitions)
  .filter(([name, def]) => name.startsWith('jod.mart.') && name.endsWith('Eur') && def.query && !def.elements.lines_without_rate);
const measures = [...new Set(Object.values(model.definitions).map((def) => def['@jod.measure']).filter(Boolean))];

/** The table a view reads under an alias: its lines as `line`, and as `eur` rows of one rate type each, if it has them. */
function tableCalled(node, alias) {
  if (Array.isArray(node)) return node.map((part) => tableCalled(part, alias)).find(Boolean);
  if (!node || typeof node !== 'object') return undefined;
  if (node.as === alias && node.ref) return node.ref[0].id ?? node.ref[0];
  return Object.values(node).map((part) => tableCalled(part, alias)).find(Boolean);
}

// One line of the company, in another currency than EUR, with a different amount for every rate type.
function madeUpLine(table) {
  const values = { load_id: LOAD, company_code: 'C001', basis: 'LOCAL', eur_original_currency: 'BHD', eur_date: DAY,
    eur_eurx: AMOUNTS.EURX, eur_m: AMOUNTS.M, eur_p: AMOUNTS.P };
  const made = { 'cds.String': 'X', 'cds.Date': DAY, 'cds.Integer': 1, 'cds.Decimal': '1', 'cds.Boolean': false };
  return Object.fromEntries(Object.entries(model.definitions[table].elements)
    .filter(([, element]) => element.type in made)
    .map(([name, element]) => [name, values[name] ?? (name.endsWith('_reason') ? null : made[element.type])]));
}

// The rows of the made-up line in a table that stores each rate type on its own: every amount is that of the type.
function madeUpRows(table) {
  const decimals = Object.entries(model.definitions[table].elements).filter(([, element]) => element.type === 'cds.Decimal');
  return RATE_TYPES.map((rate_type) => ({
    ...madeUpLine(table), rate_type, ...Object.fromEntries(decimals.map(([name]) => [name, AMOUNTS[rate_type]])),
  }));
}

// Every report has its own rate of every type for the same currency and day, so that a wrong join shows.
const rateOf = (measure, rate_type) => (measures.indexOf(measure) + 1) * 10 + RATE_TYPES.indexOf(rate_type) + 1;

test('each EUR line list has one row for each line and rate type, with the rate of that report and type', async () => {
  assert.ok(lineViews.length >= 2, 'the line views are found');
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  await db.run(INSERT.into('jod.raw.Loads').entries({ load_id: LOAD, source: 'synthetic', client: '300', loaded_at: new Date().toISOString() }));
  await db.run(INSERT.into('jod.raw.T001').entries({ load_id: LOAD, source: 'synthetic', MANDT: '300', BUKRS: 'C001', WAERS: 'BHD' }));
  for (const [at, measure] of measures.entries()) {
    await db.run(INSERT.into('jod.mart.Versions').entries({ measure, version: at + 1, load_id: LOAD, status: 'checked', problem: '', staged_at: new Date().toISOString() }));
    await db.run(INSERT.into('jod.core.EurRatesUsed').entries(RATE_TYPES.map((rate_type) => {
      const rate = rateOf(measure, rate_type);
      return { load_id: LOAD, measure, rate_type, currency: 'BHD', rate_date: DAY, used_type: `U${rate}`, direction: 'wanted',
        valid_from: `2025-${String(measures.indexOf(measure) % 12 + 1).padStart(2, '0')}-0${RATE_TYPES.indexOf(rate_type) + 1}`,
        rate, factor_from: rate + 100, factor_to: rate + 200, old: false, factors_differ: false };
    })));
  }
  const filled = new Set();
  for (const [name, view] of lineViews) {
    for (const column of RATE_COLUMNS) assert.ok(view.elements[column], `${name} has no column ${column}`);
    const measure = view['@jod.measure'];
    assert.ok(measure, `${name} names its report`);
    const table = tableCalled(view.query, 'line');
    assert.ok(table, `${name} calls its lines \`line\``);
    const stored = tableCalled(view.query, 'eur');
    if (!filled.has(table)) await db.run(INSERT.into(table).entries(madeUpLine(table)));
    if (stored && !filled.has(stored)) await db.run(INSERT.into(stored).entries(madeUpRows(stored)));
    filled.add(table).add(stored);
    const rows = await db.run(SELECT.from(name).where({ version: measures.indexOf(measure) + 1 }));
    assert.deepEqual(rows.map((row) => row.rate_type).sort(), RATE_TYPES, `${name}: one row for each rate type`);
    for (const row of rows) {
      const rate = rateOf(measure, row.rate_type);
      assert.deepEqual([Number(row.rate), row.rate_type_used, Number(row.rate_factor_from), Number(row.rate_factor_to), row.rate_direction],
        [rate, `U${rate}`, rate + 100, rate + 200, 'wanted'], `${name}: the rate of ${row.rate_type}`);
      assert.equal(Number(row.amount_eur), AMOUNTS[row.rate_type], `${name}: the amount of ${row.rate_type}`);
      assert.match(String(row.rate_valid_from), new RegExp(`-0${RATE_TYPES.indexOf(row.rate_type) + 1}$`), name);
    }
  }
});
