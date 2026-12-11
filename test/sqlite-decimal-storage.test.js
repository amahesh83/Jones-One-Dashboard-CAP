import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildInvoiced } from '../srv/core-invoiced.ts';
import { calculateInvoiced } from '../srv/invoiced.ts';

const model = await cds.load('db');
const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
db.model = cds.compile.for.nodejs(model);
const { SELECT, UPDATE } = cds.ql;

test('SQLite preserves exact RAW amounts through CORE and local-currency totals', async () => {
  const load_id = await loadSynthetic(db, 'invoiced');
  const sourceAmount = '90071992547409.93';
  await db.run(UPDATE('jod.raw.BSIK').set({ DMBTR: sourceAmount })
    .where({ load_id, MANDT: '300', BUKRS: 'S002', BELNR: '1900000002' }));

  const [raw] = await db.run(SELECT.from('jod.raw.BSIK').where({ load_id, MANDT: '300', BUKRS: 'S002', BELNR: '1900000002' }));
  assert.equal(typeof raw.DMBTR, 'string');
  assert.equal(raw.DMBTR, sourceAmount);
  const [storage] = await db.run(`SELECT typeof("DMBTR") AS storage_type FROM "jod_raw_BSIK" WHERE "load_id" = '${load_id}' AND "MANDT" = '300' AND "BUKRS" = 'S002' AND "BELNR" = '1900000002'`);
  assert.equal(storage.storage_type, 'text');

  await buildInvoiced(db, load_id);
  const rows = await db.run(SELECT.from('jod.core.InvoiceLines').where({ load_id, company_code: 'S002' }));
  assert.equal(rows.length, 1);
  assert.equal(typeof rows[0].net_local, 'string');
  assert.equal(rows[0].net_local, '9007199254740.993');
  const [coreStorage] = await db.run(`SELECT typeof("net_local") AS storage_type FROM "jod_core_InvoiceLines" WHERE "load_id" = '${load_id}' AND "company_code" = 'S002'`);
  assert.equal(coreStorage.storage_type, 'text');

  const calculationRows = rows.map((row) => {
    const copy = { ...row };
    delete copy.load_id;
    return copy;
  });
  const groups = calculateInvoiced(calculationRows, {
    currency_decimals: { BHD: 3, JPY: 0 },
    company_currencies: { S002: 'BHD' },
  }).groups;
  assert.equal(groups.find((group) => group.basis === 'LOCAL' && group.company_code === 'S002' && group.currency === 'BHD')?.total,
    '9007199254740.993');
});
