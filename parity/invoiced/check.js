// Invoiced against the reference: its own ledger through the measure rules, then the same case as
// SAP tables through the real load (RAW, then CORE).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cds from '@sap/cds';
import { loadSynthetic, parseCsv } from '../../load/synthetic.ts';
import { buildInvoiced } from '../../srv/core-invoiced.ts';
import { calculateInvoiced } from '../../srv/invoiced.ts';

const text = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(text(file));

// Totals and contributing rows must match, for all dates and for each posting-date case.
function match(rows, options, expected, keyOf, label) {
  const wanted = (groups) => ({ groups: groups.map((g) => ({ ...g, row_keys: g.row_keys.map(keyOf).sort() })) });
  assert.deepEqual(calculateInvoiced(rows, options), wanted(expected.groups), `${label}: totals or row keys differ`);
  for (const { from, to, groups } of expected.posting_date_cases) {
    const actual = calculateInvoiced(rows, { ...options, date_from: from, date_to: to });
    assert.deepEqual(actual, wanted(groups), `${label}: ${from}..${to} differs`);
  }
}

async function coreRows() {
  const model = await cds.load('db');
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  const load_id = await loadSynthetic(db, 'invoiced');
  await buildInvoiced(db, load_id);
  const rows = await db.run(cds.ql.SELECT.from('jod.core.InvoiceLines').where({ load_id }));
  // Only the invoice row itself: not its load, its supplier or its EUR side.
  for (const row of rows) {
    for (const name of Object.keys(row)) if (['load_id', 'supplier_key', 'document_type'].includes(name) || name.startsWith('eur_')) delete row[name];
  }
  await db.disconnect();
  return rows;
}

export default async function check() {
  const options = json('input/controls.json');
  const expected = json('expected.json');
  match(parseCsv(text('input/ledger.csv')).rows, options, expected, (key) => key, 'Reference ledger');
  // The reference's source controls count its own ledger rows; the SAP load has none to compare.
  const fromSap = { ...options };
  delete fromSap.controls;
  const sapKeys = json('sap-keys.json');
  match(await coreRows(), fromSap, expected, (key) => sapKeys[key], 'SAP tables');
}
