import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import cds from '@sap/cds';
import { loadSynthetic, parseCsv } from '../../load/synthetic.ts';
import { buildCommitted } from '../../srv/core-committed.ts';
import { calculateCommitted } from '../../srv/measures/committed.ts';

const text = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(text(file));

export default async function check() {
  const controls = json('input/controls.json');
  const expected = json('expected.json');
  const source = parseCsv(text('input/ledger.csv')).rows;
  const options = { ...controls, companies: ['S001', 'S002'], controls: controls.controls.map(([basis, company_code, currency, count, total]) =>
    ({ basis, company_code, currency, count, total })) };
  assert.deepEqual(calculateCommitted(source, options), expected.groups);

  const model = await cds.load('db');
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  const load_id = await loadSynthetic(db, 'committed');
  const coreControls = [
    { basis: 'DOCUMENT', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'LOCAL', company_code: 'S003', currency: 'EUR', count: 2, total: '20.00' },
    { basis: 'DOCUMENT', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
    { basis: 'LOCAL', company_code: 'S004', currency: 'EUR', count: 1, total: '27.50' },
  ];
  await buildCommitted(db, load_id, coreControls);
  const rows = await db.run(cds.ql.SELECT.from('jod.core.CommittedLines').where({ load_id }));
  assert.equal(rows.length, 3, 'SAP-shaped synthetic EKKO/EKPO rows are canonicalised into CORE');
  assert.deepEqual(rows.map((row) => [row.company_code, row.document_key, row.line_key, row.amount_document])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2])), [
    ['S003', '4500000091', '00010', '15.000000'], ['S003', '4500000091', '00020', '-5.000000'],
    ['S004', '4500000092', '00010', '27.500000'],
  ]);
  await db.disconnect();
}
