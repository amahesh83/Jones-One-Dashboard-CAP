import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildDpc } from '../srv/core-dpc.ts';
import { publishDpc, stageDpc } from '../srv/dpc-publish.ts';
import { grant, startServer } from './server.js';

const { db, call, stop } = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
after(stop);
await grant(db, 'viewer', 'S003');

const windows = {
  period: { from: '2025-01-01', through: '2025-01-31' },
  running_total: { from: '2025-01-01', through: '2025-01-31' },
};
const EXTRA_KEYS = 600;
const baseCounts = { company_code: 'S003', chain_rows: 2, document_rows: 8 };

async function buildLargeGroup() {
  const load_id = await loadSynthetic(db, 'down-payments');
  const extra = Array.from({ length: EXTRA_KEYS }, (_, index) => ({
    load_id, source: 'synthetic', MANDT: '300', BUKRS: 'S003', DPCNR: '10', DCPNR: '0000000001', DPNRB: '0001',
    DPNRS: String(100 + index).padStart(4, '0'), DPCPT: 'G', SHKZG: index % 2 === 0 ? 'H' : 'S',
    SP_GL_IND: 'K', CURRENCY: 'EUR', AMT_DOCCUR_NET: '0.01', AMT_DOCCUR_GROSS: '0.02',
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.SAPPCE_TDPC21').entries(extra));
  const source_counts = [{ ...baseCounts, segment_rows: 16 + extra.length }];
  const calculated = await buildDpc(db, load_id, { windows, source_counts, fi_controls: [] });
  return { load_id, source_counts, calculated };
}

test('DPC build stores contributing keys beyond 5000 bytes in child tables, every key once', async () => {
  const { load_id, calculated } = await buildLargeGroup();
  const chain = calculated.chains.find((row) => row.chain === '10');
  const group = calculated.groups.find((row) => row.company === 'S003' && row.currency === 'EUR');
  assert.ok(Buffer.byteLength(JSON.stringify(chain.contributing_row_keys), 'utf8') > 5000);
  assert.ok(Buffer.byteLength(JSON.stringify(group.contributing_row_keys), 'utf8') > 5000);
  assert.ok(chain.contributing_row_keys.length > 500, 'more key rows than one bounded insert batch');

  const storedChain = await db.run(cds.ql.SELECT.from('jod.core.DpcChainKeys')
    .where({ load_id, company_code: 'S003', currency: 'EUR', chain_id: '10' }));
  const storedGroup = await db.run(cds.ql.SELECT.from('jod.core.DpcGroupKeys')
    .where({ load_id, company_code: 'S003', currency: 'EUR' }));
  assert.equal(storedChain.length, chain.contributing_row_keys.length);
  assert.equal(new Set(storedChain.map((row) => row.row_key)).size, storedChain.length);
  assert.deepEqual(storedChain.map((row) => row.row_key).sort(), [...chain.contributing_row_keys].sort());
  assert.equal(storedGroup.length, group.contributing_row_keys.length);
  assert.equal(new Set(storedGroup.map((row) => row.row_key)).size, storedGroup.length);
  assert.deepEqual(storedGroup.map((row) => row.row_key).sort(), [...group.contributing_row_keys].sort());
});

async function readAllKeys(entity) {
  const rows = [];
  for (let skip = 0; ; skip += 200) {
    const path = `down-payment-chains/${entity}?companies=S003&$top=200&$skip=${skip}&$orderby=row_key`
      + (skip ? '&expected_version=1' : '');
    const response = await call('viewer', path);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    rows.push(...response.body.value);
    if (response.body.value.length < 200) return rows;
  }
}

test('a published group and chain expose every contributing key through the service', async () => {
  const { load_id, source_counts, calculated } = await buildLargeGroup();
  const staged = await stageDpc(db, load_id, { ...calculated, windows, source_counts });
  assert.equal(staged.status, 'checked');
  await publishDpc(db, staged.version);

  const group = calculated.groups.find((row) => row.company === 'S003' && row.currency === 'EUR');
  const [publishedGroup] = await db.run(cds.ql.SELECT.from('jod.mart.DpcGroups')
    .where({ version: staged.version, company_code: 'S003', currency: 'EUR' }));
  assert.equal(publishedGroup.contributing_row_keys, null, 'the bounded string field is not truncated; child rows carry the full list');
  const groupKeys = await readAllKeys('GroupKeys');
  assert.deepEqual(groupKeys.map((row) => row.row_key).sort(), [...group.contributing_row_keys].sort());

  const chain = calculated.chains.find((row) => row.chain === '10');
  const [publishedChain] = await db.run(cds.ql.SELECT.from('jod.mart.DpcChains')
    .where({ version: staged.version, company_code: 'S003', currency: 'EUR', chain_id: '10' }));
  assert.equal(publishedChain.contributing_row_keys, null, 'the bounded chain string field is not truncated; child rows carry the full list');
  const chainKeys = await readAllKeys('ChainKeys');
  assert.deepEqual(chainKeys.filter((row) => row.chain_id === '10').map((row) => row.row_key).sort(),
    [...chain.contributing_row_keys].sort());
});

test('DPC staging refuses a stored chain key row that is missing from the calculated result', async () => {
  const { load_id, source_counts, calculated } = await buildLargeGroup();
  await db.run(cds.ql.DELETE.from('jod.core.DpcChainKeys').where({
    load_id, company_code: 'S003', currency: 'EUR', chain_id: '10', row_key: calculated.chains.find((row) => row.chain === '10').contributing_row_keys[0],
  }));
  await assert.rejects(stageDpc(db, load_id, { ...calculated, windows, source_counts }), /chain contributing row keys/);
});
