import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { buildOpenCommitment } from '../srv/core-open-commitment.ts';
import { publishOpenCommitment, stageOpenCommitment } from '../srv/open-commitment-publish.ts';
import { addDecimal, parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { grant, startServer } from './server.js';

const scenario = JSON.parse(readFileSync(new URL('../parity/open-commitment/input/scenario.json', import.meta.url), 'utf8'));
const golden = JSON.parse(readFileSync(new URL('../parity/open-commitment/expected.json', import.meta.url), 'utf8'));

function expectedControls() {
  const grouped = new Map();
  for (const row of golden.groups) {
    const key = [row.company_code, row.basis, row.currency].join('\0');
    const group = grouped.get(key) ?? { company_code: row.company_code, period: 'ALL', basis: row.basis,
      currency: row.currency, lines: 0, total: '0' };
    group.lines += row.row_keys.length;
    group.total = toFixedDecimal(addDecimal(parseDecimal(group.total), parseDecimal(row.total)), 6);
    grouped.set(key, group);
  }
  return [...grouped.values()];
}

async function seedLoad(db, { source = 'synthetic', omitCompany, precisionOverrides = {} } = {}) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source, client: '300', loaded_at: new Date().toISOString(),
  }));
  if (source === 'synthetic') {
    await db.run(cds.ql.INSERT.into('jod.raw.T001').entries(Object.entries(scenario.company_currencies)
      .filter(([BUKRS]) => BUKRS !== omitCompany)
      .map(([BUKRS, WAERS]) => ({ load_id, source, MANDT: '300', BUKRS, WAERS, BUTXT: `Synthetic ${BUKRS}` }))));
    await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(scenario.currency_decimals)
      .map(([CURRKEY, CURRDEC]) => ({ load_id, source, CURRKEY, CURRDEC: precisionOverrides[CURRKEY] ?? CURRDEC }))));
  }
  return load_id;
}

test('Open Commitment builds from canonical synthetic v2 rows, publishes groups, scopes reads and exports', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'S001');
  const load_id = await seedLoad(app.db);
  const options = {
    currency_decimals: scenario.currency_decimals,
    company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: scenario.settings,
    companies: scenario.companies,
  };
  await buildOpenCommitment(app.db, load_id, scenario.rows, options);
  const staged = await stageOpenCommitment(app.db, load_id, expectedControls());
  assert.equal(staged.status, 'checked');
  await publishOpenCommitment(app.db, staged.version);

  const result = await app.call('viewer', 'open-commitment/Groups?companies=S001');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.value.map(({ basis, company_code, currency, category, open_commitment, line_count }) =>
    [basis, company_code, currency, category, open_commitment, line_count]).sort(),
  golden.groups.filter(({ company_code }) => company_code === 'S001').map(({ basis, company_code, currency, category, total, row_keys }) =>
    [basis, company_code, currency, category, toFixedDecimal(parseDecimal(total), 6), row_keys.length]).sort());
  assert.equal((await app.call('viewer', 'open-commitment/Groups?companies=S002')).status, 403);

  const exported = await app.call('viewer', "open-commitment/exportGroups(companies='S001',format='csv',expected_version=1)?$format=json");
  assert.equal(exported.status, 200, JSON.stringify(exported.body));
  const csv = exported.bytes.toString('utf8');
  assert.match(csv, /S001,DOCUMENT,BHD,PO,90\.125,9/);
  assert.match(csv, /S001,LOCAL,JPY,PO,12500,10/);
  assert.doesNotMatch(csv, /S002/);
});

test('Open Commitment refuses a non-synthetic load without writing groups', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const load_id = await seedLoad(app.db, { source: 'sap' });
  await assert.rejects(buildOpenCommitment(app.db, load_id, scenario.rows, {}), /synthetic canonical ledger only/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.OpenCommitmentGroups').where({ load_id }));
  assert.equal(rows.length, 0);
});

test('Open Commitment refuses canonical rows when load masters disagree or the input is date-bounded', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  const options = {
    currency_decimals: scenario.currency_decimals, company_currencies: scenario.company_currencies,
    controls: scenario.controls.map(([basis, company_code, currency, count, total]) => ({ basis, company_code, currency, count, total })),
    progress_controls: scenario.progress_controls.map(([basis, company_code, currency, received, invoiced]) =>
      ({ basis, company_code, currency, received, invoiced })),
    settings: scenario.settings, companies: scenario.companies,
  };
  const missingCompanyLoad = await seedLoad(app.db, { omitCompany: 'S002' });
  await assert.rejects(buildOpenCommitment(app.db, missingCompanyLoad, scenario.rows, options), /company currency does not match/);
  const precisionLoad = await seedLoad(app.db, { precisionOverrides: { BHD: 2 } });
  await assert.rejects(buildOpenCommitment(app.db, precisionLoad, scenario.rows, options), /precision does not match/);
  const boundedLoad = await seedLoad(app.db);
  await assert.rejects(buildOpenCommitment(app.db, boundedLoad, scenario.rows,
    { ...options, date_from: '2026-01-10', date_to: '2026-01-20' }), /full-period canonical ledger/);
  const rows = await app.db.run(cds.ql.SELECT.from('jod.core.OpenCommitmentGroups'));
  assert.equal(rows.length, 0);
});
