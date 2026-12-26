import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildRecoverableMoneyFromLoad } from '../srv/core-recoverable-money.ts';
import { publishRecoverableMoney, stageRecoverableMoney } from '../srv/recoverable-money-publish.ts';
import { grant, startServer } from './server.js';

const YEAR = '2025';
const CLIENT = '300';
const SOURCE = 'synthetic';
const AS_OF = '2025-06-30';

function itemRow(load_id, overrides = {}) {
  return {
    load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1000000001', GJAHR: YEAR, BUZEI: '001',
    LIFNR: 'V0001', UMSKZ: '', AUGDT: '', AUGBL: '', BSCHL: '31', SHKZG: 'H', WAERS: 'EUR',
    WRBTR: '100.00', WMWST: '0.00', DMBTR: '100.00', MWSTS: '0.00', EBELN: '', EBELP: '', MWSKZ: '',
    REBZG: '', WSKTO: '0.00', ...overrides,
  };
}

async function seedLoad(db, { headers = [], open = [], cleared = [] }) {
  const load_id = randomUUID();
  const now = new Date().toISOString();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({ load_id, source: SOURCE, client: CLIENT, loaded_at: now }));
  await db.run(cds.ql.INSERT.into('jod.load.LoadHeader').entries({
    load_id, year: YEAR, client: CLIENT, source: SOURCE, plan: 'test', started_at: now, state: 'complete',
  }));
  await db.run(cds.ql.INSERT.into('jod.load.LoadLog').entries({
    load_id, table_name: 'TCURX', started_at: now, finished_at: now, seconds: 0, slices: 1, retries: 0,
    source_rows: 1, loaded_rows: 1, trimmed_rows: 0, status: 'ok', note: 'test', complete: true,
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries({ load_id, source: SOURCE, CURRKEY: 'JPY', CURRDEC: 0 }));
  const header = (row) => ({
    load_id, source: SOURCE, MANDT: CLIENT, BUKRS: 'S001', BELNR: '1000000001', GJAHR: YEAR,
    BLART: 'KR', BUDAT: '20250115', WAERS: 'EUR', AWTYP: '', AWKEY: '', STBLG: '', XBLNR: '',
    BVORG: '', BKTXT: '', BLDAT: '', TCODE: '', ...row,
  });
  if (headers.length) await db.run(cds.ql.INSERT.into('jod.raw.BKPF').entries(headers.map(header)));
  if (open.length) await db.run(cds.ql.INSERT.into('jod.raw.BSIK').entries(open.map((row) => itemRow(load_id, row))));
  if (cleared.length) await db.run(cds.ql.INSERT.into('jod.raw.BSAK').entries(cleared.map((row) => itemRow(load_id, row))));
  return load_id;
}

function seedFixture(db) {
  return seedLoad(db, {
    headers: [
      { BUKRS: 'S001', BELNR: '1000000001', BUDAT: '20250110', XBLNR: 'INV-1' },
      { BUKRS: 'S001', BELNR: '1000000002', BUDAT: '20250120', XBLNR: 'INV-1' },
      { BUKRS: 'S001', BELNR: '1000000003', BUDAT: '20250201', XBLNR: '' },
      { BUKRS: 'S001', BELNR: '1000000004', BUDAT: '20250205', XBLNR: '' },
      { BUKRS: 'S002', BELNR: '2000000001', BUDAT: '20250210', XBLNR: '', WAERS: 'JPY' },
      { BUKRS: 'S003', BELNR: '3000000001', BUDAT: '20250215', XBLNR: '' },
    ],
    open: [
      { BUKRS: 'S001', BELNR: '1000000001', WRBTR: '100.00' },
      { BUKRS: 'S001', BELNR: '1000000002', WRBTR: '100.00' },
      { BUKRS: 'S001', BELNR: '1000000003', SHKZG: 'S', WRBTR: '40.00' },
      { BUKRS: 'S001', BELNR: '1000000004', UMSKZ: 'A', SHKZG: 'S', WRBTR: '50.00' },
      { BUKRS: 'S002', BELNR: '2000000001', WAERS: 'JPY', UMSKZ: 'A', SHKZG: 'S', WRBTR: '12.00' },
      { BUKRS: 'S003', BELNR: '3000000001', UMSKZ: 'A', SHKZG: 'S', WRBTR: '75.00' },
    ],
  });
}

async function buildStagePublish(db, load_id) {
  const publication = await buildRecoverableMoneyFromLoad(db, load_id, { as_of: AS_OF });
  const staged = await stageRecoverableMoney(db, load_id, publication);
  assert.equal(staged.status, 'checked', staged.problem);
  await publishRecoverableMoney(db, staged.version);
  return { version: staged.version, publication };
}

const byText = (left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right));
const pick = (rows, fields) => rows.map((row) => fields.map((field) => row[field])).sort(byText);

test('Recoverable money service scopes companies to the live publication, pins versions and audits reads', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001', 'S002');
  const auditRows = () => app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));

  for (const entity of ['Coverage', 'Totals', 'Duplicates', 'Credits', 'Advances']) {
    const unpublished = await app.call('viewer', `recoverable-money/${entity}?companies=S001`);
    assert.equal(unpublished.status, 424, JSON.stringify(unpublished.body));
    assert.equal(unpublished.body.error.code, 'SourceNotPublished');
  }
  assert.equal((await auditRows()).length, 0, 'a refused unpublished read leaves no audit row');
  for (const [path, status] of [
    ['recoverable-money/Coverage', 400],
    ['recoverable-money/Coverage?companies=', 400],
    ['recoverable-money/Coverage?companies=S999', 403],
    ['recoverable-money/Totals?companies=S001,S999', 403],
  ]) {
    assert.equal((await app.call('viewer', path)).status, status, path);
  }
  assert.equal((await auditRows()).length, 0, 'an invalid scope leaves no audit row');

  const load_id = await seedFixture(app.db);
  const publication = await buildRecoverableMoneyFromLoad(app.db, load_id, { as_of: AS_OF });
  const staged = await stageRecoverableMoney(app.db, load_id, publication);
  assert.equal(staged.status, 'checked', staged.problem);
  assert.equal((await app.call('viewer', 'recoverable-money/Coverage?companies=S001')).status, 424,
    'a checked but unpublished version is not served');
  await publishRecoverableMoney(app.db, staged.version);
  const version = staged.version;

  const coverage = await app.call('viewer', 'recoverable-money/Coverage?companies=S001');
  assert.equal(coverage.status, 200, JSON.stringify(coverage.body));
  assert.deepEqual(pick(coverage.body.value, ['version', 'company_code', 'as_of', 'duplicate_window_days', 'duplicate_groups',
    'credit_items', 'advance_items']), [
    [version, 'S001', AS_OF, 90, 1, 1, 1],
  ]);

  const totals = await app.call('viewer', 'recoverable-money/Totals?companies=S001');
  assert.equal(totals.status, 200);
  assert.deepEqual(pick(totals.body.value, ['company_code', 'category', 'currency', 'amount_text', 'item_count']), [
    ['S001', 'ADVANCE', 'EUR', '50.00', 1],
    ['S001', 'CREDIT', 'EUR', '40.00', 1],
    ['S001', 'DUPLICATE', 'EUR', '100.00', 1],
  ]);

  const duplicates = await app.call('viewer', 'recoverable-money/Duplicates?companies=S001');
  assert.equal(duplicates.status, 200);
  assert.deepEqual(pick(duplicates.body.value, ['company_code', 'supplier_id', 'invoice_reference', 'currency',
    'document_amount', 'duplicate_amount', 'document_count', 'documents']), [
    ['S001', 'V0001', 'INV-1', 'EUR', '100.00', '100.00', 2, '20251000000001 20251000000002'],
  ]);

  const credits = await app.call('viewer', 'recoverable-money/Credits?companies=S001');
  assert.equal(credits.status, 200);
  assert.deepEqual(pick(credits.body.value, ['company_code', 'document_key', 'line_key', 'supplier_id', 'posting_date',
    'currency', 'amount_text']), [
    ['S001', '20251000000003', '001', 'V0001', '2025-02-01', 'EUR', '40.00'],
  ]);

  const advancesS002 = await app.call('viewer', 'recoverable-money/Advances?companies=S002');
  assert.equal(advancesS002.status, 200);
  assert.deepEqual(pick(advancesS002.body.value, ['company_code', 'document_key', 'supplier_id', 'currency', 'amount_text',
    'special_gl']), [
    ['S002', '20252000000001', 'V0001', 'JPY', '1200', 'A'],
  ]);

  const all = await app.call('viewer', 'recoverable-money/Coverage?companies=all');
  assert.equal(all.status, 200);
  assert.deepEqual([...new Set(all.body.value.map((row) => row.company_code))].sort(), ['S001', 'S002'],
    'S003 is published in the version but the viewer has no grant for it');
  assert.equal((await app.call('viewer', 'recoverable-money/Coverage?companies=S003')).status, 403);

  assert.equal((await app.call('viewer', `recoverable-money/Coverage?companies=S001&expected_version=${version}`)).status, 200);
  assert.equal((await app.call('viewer', 'recoverable-money/Coverage?companies=S001&expected_version=99')).status, 409);
  const later = await app.call('viewer', 'recoverable-money/Duplicates?companies=S001&$skip=1');
  assert.equal(later.status, 400);
  assert.match(later.body.error.message, /expected_version is required/);
  assert.equal((await app.call('viewer',
    `recoverable-money/Duplicates?companies=S001&expected_version=${version}&$skip=0`)).status, 200);

  // A newer published version makes an old pinned read stale and serves the new version.
  const nextLoad = await seedLoad(app.db, {
    headers: [
      { BUKRS: 'S001', BELNR: '1000000099', BUDAT: '20250301', XBLNR: 'NEW' },
      { BUKRS: 'S002', BELNR: '2000000001', BUDAT: '20250210', XBLNR: '', WAERS: 'JPY' },
      { BUKRS: 'S003', BELNR: '3000000001', BUDAT: '20250215', XBLNR: '' },
    ],
    open: [
      { BUKRS: 'S001', BELNR: '1000000099', SHKZG: 'S', WRBTR: '7.00' },
      { BUKRS: 'S002', BELNR: '2000000001', WAERS: 'JPY', UMSKZ: 'A', SHKZG: 'S', WRBTR: '12.00' },
      { BUKRS: 'S003', BELNR: '3000000001', UMSKZ: 'A', SHKZG: 'S', WRBTR: '75.00' },
    ],
  });
  const next = await buildStagePublish(app.db, nextLoad);
  assert.equal(next.version, version + 1);
  const stale = await app.call('viewer', `recoverable-money/Totals?companies=S001&expected_version=${version}`);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.error.code, 'VersionChanged');
  const fresh = await app.call('viewer', `recoverable-money/Totals?companies=S001&expected_version=${next.version}`);
  assert.equal(fresh.status, 200);
  assert.ok(fresh.body.value.every((row) => row.version === next.version));
  assert.deepEqual(pick(fresh.body.value, ['company_code', 'category', 'currency', 'amount_text', 'item_count']), [
    ['S001', 'CREDIT', 'EUR', '7.00', 1],
  ]);

  const trail = await auditRows();
  assert.ok(trail.length >= 5);
  assert.ok(trail.every((event) => event.user_id === 'viewer' && event.subject === 'RecoverableMoneyService.RecoverableMoney'));
  assert.ok(trail.some((event) => event.filter.startsWith('/Coverage?companies=S001')));
  assert.ok(trail.some((event) => event.filter.startsWith('/Totals?companies=S001')));
  assert.ok(trail.some((event) => event.filter.includes(`expected_version=${next.version}`)));
});

test('Recoverable money service exposes no write or export operations and no vendor name fields', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedFixture(app.db);
  await buildStagePublish(app.db, load_id);

  const metadata = await app.call('viewer', 'recoverable-money/$metadata');
  assert.equal(metadata.status, 200);
  assert.doesNotMatch(metadata.body, /<(?:Action|Function)[\s>]/);
  assert.doesNotMatch(metadata.body, /EntityType Name=".*(?:Name|VendorName|SupplierName)/);
  for (const [method, path] of [
    ['POST', 'recoverable-money/Coverage'],
    ['PATCH', "recoverable-money/Totals(version=1,company_code='S001',category='DUPLICATE',currency='EUR')"],
    ['DELETE', "recoverable-money/Duplicates(version=1,company_code='S001',group_no=1)"],
    ['POST', 'recoverable-money/Credits'],
  ]) {
    const response = await app.call('viewer', path, {
      method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}',
    });
    assert.ok(response.status >= 400, `${method} ${path} returned ${response.status}`);
  }
});
