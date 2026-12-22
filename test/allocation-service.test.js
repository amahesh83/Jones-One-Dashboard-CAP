import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import cds from '@sap/cds';
import { buildAllocation } from '../srv/core-allocation.ts';
import { publishAllocation, stageAllocation } from '../srv/allocation-publish.ts';
import { grant, startServer } from './server.js';

const currencies = { EUR: 2, BHD: 3, JPY: 0 };
const options = { currency_decimals: currencies, rounding: 'HALF_EVEN' };

const sourceLines = [
  { company_code: 'C001', document_key: 'PO1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '0.10', category: 'PO' },
  { company_code: 'C001', document_key: 'PO2', line_key: '20', basis: 'LOCAL', currency: 'JPY', amount: '10', category: 'PO' },
  { company_code: 'C001', document_key: 'PO3', line_key: '30', basis: 'DOCUMENT', currency: 'BHD', amount: '2.000', category: 'PO' },
  { company_code: 'C001', document_key: 'PO4', line_key: '40', basis: 'DOCUMENT', currency: 'EUR', amount: '0.01', category: 'PO' },
  { company_code: 'C001', document_key: 'PO5', line_key: '50', basis: 'DOCUMENT', currency: 'EUR', amount: '1.00', category: 'CONTRACT' },
  { company_code: 'C002', document_key: 'POC1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', amount: '5.00', category: 'PO' },
];

const accountRows = [
  { company_code: 'C001', document_key: 'PO1', line_key: '10', account_line: '001', distribution: 'QUANTITY', share: '1',
    cost_center: 'CC10', wbs_element: '', gl_account: '600000', anln1: '100001', anln2: '0000', aufnr: '400001', prctr: 'PC01' },
  { company_code: 'C001', document_key: 'PO1', line_key: '10', account_line: '002', distribution: 'QUANTITY', share: '1',
    cost_center: 'CC20', wbs_element: '', gl_account: '600000' },
  { company_code: 'C001', document_key: 'PO1', line_key: '10', account_line: '003', distribution: 'QUANTITY', share: '1',
    cost_center: 'CC30', wbs_element: '', gl_account: '600000' },
  { company_code: 'C001', document_key: 'PO1', line_key: '10', account_line: '004', distribution: 'QUANTITY', share: '1',
    cost_center: '', wbs_element: 'WB1', gl_account: '600000' },
  { company_code: 'C001', document_key: 'PO2', line_key: '20', account_line: '001', distribution: 'QUANTITY', share: '1',
    cost_center: 'CC10', wbs_element: '', gl_account: '610000' },
  { company_code: 'C001', document_key: 'PO2', line_key: '20', account_line: '002', distribution: 'QUANTITY', share: '3',
    cost_center: '', wbs_element: 'WB1', gl_account: '610000' },
  { company_code: 'C001', document_key: 'PO4', line_key: '40', account_line: '001', distribution: 'QUANTITY', share: '1',
    cost_center: 'CC10', wbs_element: '', gl_account: '620000' },
  { company_code: 'C001', document_key: 'PO4', line_key: '40', account_line: '002', distribution: 'QUANTITY', share: '99',
    cost_center: 'CC20', wbs_element: '', gl_account: '620000' },
  { company_code: 'C001', document_key: 'PO5', line_key: '50', account_line: '001', distribution: 'SINGLE', share: '1',
    cost_center: '', wbs_element: '', gl_account: '630000' },
  { company_code: 'C002', document_key: 'POC1', line_key: '10', account_line: '001', distribution: 'SINGLE', share: '1',
    cost_center: 'CC90', wbs_element: '', gl_account: '600000' },
];

const controls = {
  companies: [
    { company_code: 'C001', source_line_count: 5, account_row_count: 9 },
    { company_code: 'C002', source_line_count: 1, account_row_count: 1 },
  ],
  source_totals: [
    { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '2.000' },
    { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 3, total: '1.11' },
    { company_code: 'C001', period: 'ALL', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '10' },
    { company_code: 'C002', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '5.00' },
  ],
};

async function seedLoad(db) {
  const load_id = randomUUID();
  await db.run(cds.ql.INSERT.into('jod.raw.Loads').entries({
    load_id, source: 'synthetic', client: '300', loaded_at: new Date().toISOString(),
  }));
  await db.run(cds.ql.INSERT.into('jod.raw.TCURX').entries(Object.entries(currencies).map(([CURRKEY, CURRDEC]) => ({
    load_id, source: 'synthetic', CURRKEY, CURRDEC,
  }))));
  return load_id;
}

async function publish(db) {
  const load_id = await seedLoad(db);
  const built = await buildAllocation(db, load_id, sourceLines, accountRows, options, controls);
  const staged = await stageAllocation(db, load_id, built);
  assert.equal(staged.status, 'checked', staged.problem);
  await publishAllocation(db, staged.version);
  return { version: staged.version, load_id, built };
}

const moneyText = /^-?\d+\.\d{9}$/;
const val = (rows, pick) => rows.map(pick).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test('Allocation service enforces company scope, blocks mixed-currency totals, filters exactly, and returns exact decimal strings', async (t) => {
  const app = await startServer({
    viewer: { roles: ['DASH_Viewer'] },
    limited: { roles: ['DASH_Viewer'] },
  });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C001', 'C002', 'C003');
  await grant(app.db, 'limited', 'C001');
  const auditRows = () => app.db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'query' }));

  for (const path of [
    'allocation/Coverage?companies=C001',
    'allocation/Groups?companies=C001',
    'allocation/Lines?companies=C001',
    "allocation/summary(companies='C001')",
    "allocation/filterOptions(companies='C001')",
  ]) {
    const unpublished = await app.call('viewer', path);
    assert.equal(unpublished.status, 424, `${path}: ${JSON.stringify(unpublished.body)}`);
    assert.equal(unpublished.body.error.code, 'SourceNotPublished');
  }
  assert.equal((await auditRows()).length, 0, 'a refused unpublished read leaves no audit row');

  for (const [path, status] of [
    ['allocation/Coverage', 400],
    ['allocation/Coverage?companies=', 400],
    ['allocation/Coverage?companies=C999', 403],
    ['allocation/Groups?companies=C001,C999', 403],
    ['allocation/Lines?companies=C001,C999', 403],
  ]) {
    assert.equal((await app.call('viewer', path)).status, status, path);
  }
  assert.equal((await app.call(null, 'allocation/Groups?companies=C001')).status, 401);
  assert.equal((await auditRows()).length, 0, 'an invalid scope leaves no audit row');

  const published = await publish(app.db);
  assert.equal(published.version, 1);

  const coverage = await app.call('viewer', 'allocation/Coverage?companies=C001');
  assert.equal(coverage.status, 200, JSON.stringify(coverage.body));
  assert.deepEqual(coverage.body.value.map(({ version, company_code, source_line_count, account_row_count }) =>
    [version, company_code, source_line_count, account_row_count]), [[1, 'C001', 5, 9]]);

  const groups = await app.call('viewer', 'allocation/Groups?companies=C001');
  assert.equal(groups.status, 200, JSON.stringify(groups.body));
  assert.deepEqual(val(groups.body.value, ({ company_code, basis, currency, category, source_line_count, allocated_share_count,
    unassigned_line_count, source_total, allocated_total }) =>
    [company_code, basis, currency, category, source_line_count, allocated_share_count, unassigned_line_count,
      source_total, allocated_total]), [
    ['C001', 'DOCUMENT', 'BHD', 'PO', 1, 1, 1, '2.000000000', '2.000000000'],
    ['C001', 'DOCUMENT', 'EUR', 'CONTRACT', 1, 1, 0, '1.000000000', '1.000000000'],
    ['C001', 'DOCUMENT', 'EUR', 'PO', 2, 6, 0, '0.110000000', '0.110000000'],
    ['C001', 'LOCAL', 'JPY', 'PO', 1, 2, 0, '10.000000000', '10.000000000'],
  ]);
  assert.ok(groups.body.value.every((row) => typeof row.source_total === 'string' && moneyText.test(row.source_total)
    && typeof row.allocated_total === 'string' && moneyText.test(row.allocated_total)), 'totals are exact decimal strings');

  const lines = await app.call('viewer', 'allocation/Lines?companies=C001');
  assert.equal(lines.status, 200, JSON.stringify(lines.body));
  assert.equal(lines.body.value.length, 10, 'ten shares for C001; C002 is not read');
  assert.ok(lines.body.value.every((row) => typeof row.amount === 'string' && moneyText.test(row.amount)));
  const account001 = lines.body.value.find((row) =>
    row.document_key === 'PO1' && row.line_key === '10' && row.basis === 'DOCUMENT' && row.account_line === '001');
  assert.deepEqual({
    cost_center: account001.cost_center, wbs_element: account001.wbs_element, gl_account: account001.gl_account,
    anln1: account001.anln1, anln2: account001.anln2, aufnr: account001.aufnr, nplnr: account001.nplnr,
    prctr: account001.prctr, kokrs: account001.kokrs, kblnr: account001.kblnr, kblpos: account001.kblpos,
    projn: account001.projn, kstrg: account001.kstrg, fipos: account001.fipos, fistl: account001.fistl,
    geber: account001.geber, grant_nbr: account001.grant_nbr, fkber: account001.fkber, lstar: account001.lstar,
    vbeln: account001.vbeln, vbelp: account001.vbelp, prznr: account001.prznr,
  }, {
    cost_center: 'CC10', wbs_element: '', gl_account: '600000', anln1: '100001', anln2: '0000',
    aufnr: '400001', nplnr: '', prctr: 'PC01', kokrs: '', kblnr: '', kblpos: '', projn: '', kstrg: '',
    fipos: '', fistl: '', geber: '', grant_nbr: '', fkber: '', lstar: '', vbeln: '', vbelp: '', prznr: '',
  }, 'carried EKKN assignment fields are returned by their exact column names');

  const unassigned = lines.body.value.find((row) => row.document_key === 'PO3');
  assert.deepEqual([unassigned.account_line, unassigned.amount, unassigned.cost_center, unassigned.wbs_element, unassigned.gl_account],
    ['', '2.000000000', '', '', ''], 'a line with no account lines stays conserved and unassigned');
  const glOnly = lines.body.value.find((row) => row.document_key === 'PO5');
  assert.deepEqual([glOnly.account_line, glOnly.gl_account, glOnly.cost_center, glOnly.anln1, glOnly.aufnr,
    glOnly.nplnr, glOnly.amount], ['001', '630000', '', '', '', '', '1.000000000'],
  'an unassigned_account_line keeps its G/L and blank assignment keys and conserves its amount');
  const zeroShare = lines.body.value.find((row) => row.document_key === 'PO4' && row.account_line === '001');
  assert.equal(zeroShare.amount, '0.000000000', 'a rounded zero share is published exactly');

  const summary = await app.call('viewer', "allocation/summary(companies='C001,C002,C003')");
  assert.equal(summary.status, 200, JSON.stringify(summary.body));
  assert.deepEqual([summary.body.readiness, summary.body.version, summary.body.not_published], ['ready', 1, ['C003']]);
  assert.deepEqual(val(summary.body.totals, ({ company_code, basis, currency, source_line_count,
    allocated_share_count, unassigned_line_count, source_total, allocated_total }) =>
    [company_code, basis, currency, source_line_count, allocated_share_count, unassigned_line_count,
      source_total, allocated_total]), [
    ['C001', 'DOCUMENT', 'BHD', 1, 1, 1, '2.000000000', '2.000000000'],
    ['C001', 'DOCUMENT', 'EUR', 3, 7, 0, '1.110000000', '1.110000000'],
    ['C001', 'LOCAL', 'JPY', 1, 2, 0, '10.000000000', '10.000000000'],
    ['C002', 'DOCUMENT', 'EUR', 1, 1, 0, '5.000000000', '5.000000000'],
  ], 'categories sum only within one company, basis and currency; currencies and companies stay separate');

  const options = await app.call('viewer', "allocation/filterOptions(companies='C001,C002,C003')");
  assert.equal(options.status, 200, JSON.stringify(options.body));
  assert.deepEqual({
    version: options.body.version,
    companies: options.body.companies,
    bases: options.body.bases,
    currencies: options.body.currencies,
    categories: options.body.categories,
  }, {
    version: 1,
    companies: ['C001', 'C002'],
    bases: ['DOCUMENT', 'LOCAL'],
    currencies: ['BHD', 'EUR', 'JPY'],
    categories: ['CONTRACT', 'PO'],
  }, 'distinct filter options cover every published scoped group row');

  const limited = await app.call('limited', 'allocation/Lines?companies=all');
  assert.equal(limited.status, 200);
  assert.deepEqual([...new Set(limited.body.value.map(({ company_code }) => company_code))], ['C001']);
  assert.equal((await app.call('limited', 'allocation/Groups?companies=C002')).status, 403);
  assert.equal((await app.call('limited', "allocation/summary(companies='C002')")).status, 403);
  assert.equal((await app.call('limited', "allocation/filterOptions(companies='C002')")).status, 403);
  const limitedOptions = await app.call('limited', "allocation/filterOptions(companies='C001')");
  assert.equal(limitedOptions.status, 200);
  assert.deepEqual(limitedOptions.body.companies, ['C001']);

  const filteredGroups = await app.call('viewer',
    "allocation/Groups?companies=C001&$filter=company_code eq 'C001' and basis eq 'DOCUMENT' and currency eq 'EUR' and category eq 'PO'");
  assert.equal(filteredGroups.status, 200, JSON.stringify(filteredGroups.body));
  assert.deepEqual(filteredGroups.body.value.map(({ category, source_total }) => [category, source_total]),
    [['PO', '0.110000000']]);
  const filteredLines = await app.call('viewer',
    "allocation/Lines?companies=C001&$filter=category eq 'CONTRACT'");
  assert.equal(filteredLines.status, 200, JSON.stringify(filteredLines.body));
  assert.deepEqual(filteredLines.body.value.map(({ document_key, gl_account, amount }) => [document_key, gl_account, amount]),
    [['PO5', '630000', '1.000000000']]);
  const searched = await app.call('viewer',
    "allocation/Lines?companies=C001&$filter=contains(wbs_element,'WB1')");
  assert.equal(searched.status, 200, JSON.stringify(searched.body));
  assert.deepEqual(searched.body.value.map(({ document_key, wbs_element }) => [document_key, wbs_element]).sort(),
    [['PO1', 'WB1'], ['PO2', 'WB1']]);

  for (const apply of [
    'aggregate(source_total with sum as total)',
    'groupby((company_code,basis),aggregate(source_total with sum as total))',
  ]) {
    const refused = await app.call('viewer', `allocation/Groups?companies=C001&$apply=${apply}`);
    assert.equal(refused.status, 400, `${apply}: ${JSON.stringify(refused.body)}`);
    assert.match(refused.body.error.message, /currency/i);
  }
  const grouped = await app.call('viewer',
    'allocation/Groups?companies=C001&$apply=groupby((company_code,basis,currency),aggregate(source_total with sum as total))');
  assert.equal(grouped.status, 200, JSON.stringify(grouped.body));
  assert.equal(grouped.body.value.length, 3, 'BHD, EUR and JPY remain separate grouped rows');

  const counted = await app.call('viewer', 'allocation/Groups?companies=C001&$count=true&$top=1');
  assert.equal(counted.status, 200);
  assert.equal(counted.body['@odata.count'], 4, 'count is limited to the authorised live version rows');

  assert.equal((await app.call('viewer', 'allocation/Groups?companies=C001&expected_version=2')).status, 409);
  assert.equal((await app.call('viewer', 'allocation/Lines?companies=C001&$skip=1')).status, 400);
  assert.equal((await app.call('viewer', 'allocation/Lines?companies=C001&expected_version=1&$skip=1')).status, 200);
  assert.deepEqual((await app.call('viewer',
    "allocation/Groups?companies=C001&$filter=category eq 'NO_SUCH_CATEGORY'")).body.value, []);

  const trail = await auditRows();
  assert.ok(trail.some((event) => event.user_id === 'viewer' && event.subject === 'AllocationService.Allocation'));
  assert.ok(trail.some((event) => event.user_id === 'viewer' && event.subject === 'AllocationService.summary'));
  assert.ok(trail.some((event) => event.user_id === 'viewer' && event.subject === 'AllocationService.filterOptions'));
});

test('Allocation filterOptions reads distinct values from every scoped published group, not the first 200 rows', async (t) => {
  const app = await startServer({ viewer: { roles: ['DASH_Viewer'] } });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C001');
  const load_id = await seedLoad(app.db);
  const lineCount = 201;
  const bulkLines = Array.from({ length: lineCount }, (_, index) => ({
    company_code: 'C001', document_key: `PO${String(index).padStart(3, '0')}`, line_key: '10',
    basis: 'DOCUMENT', currency: 'EUR', amount: '1.00', category: `CAT${String(index).padStart(3, '0')}`,
  }));
  const bulkAccounts = bulkLines.map((line) => ({
    company_code: 'C001', document_key: line.document_key, line_key: line.line_key,
    account_line: '001', distribution: 'SINGLE', share: '1', cost_center: 'CC01', wbs_element: '', gl_account: '600000',
  }));
  const bulkControls = {
    companies: [{ company_code: 'C001', source_line_count: lineCount, account_row_count: lineCount }],
    source_totals: [{ company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: lineCount, total: '201.00' }],
  };
  const built = await buildAllocation(app.db, load_id, bulkLines, bulkAccounts, options, bulkControls);
  const staged = await stageAllocation(app.db, load_id, built);
  assert.equal(staged.status, 'checked', staged.problem);
  await publishAllocation(app.db, staged.version);

  const groups = await app.call('viewer', 'allocation/Groups?companies=C001&$select=version,company_code,basis,currency,category&$top=200&$skip=0');
  assert.equal(groups.status, 200);
  assert.equal(groups.body.value.length, 200, 'the first page holds only 200 group rows');
  const optionsResponse = await app.call('viewer', "allocation/filterOptions(companies='C001')");
  assert.equal(optionsResponse.status, 200, JSON.stringify(optionsResponse.body));
  assert.equal(optionsResponse.body.categories.length, lineCount, 'all distinct categories are returned');
  assert.equal(optionsResponse.body.categories[0], 'CAT000');
  assert.equal(optionsResponse.body.categories.at(-1), 'CAT200');
  assert.deepEqual([optionsResponse.body.version, optionsResponse.body.companies, optionsResponse.body.bases, optionsResponse.body.currencies],
    [1, ['C001'], ['DOCUMENT'], ['EUR']]);
});

test('Allocation service exports are scoped, version-pinned and carry exact decimal text', async (t) => {
  const app = await startServer({
    viewer: { roles: ['DASH_Viewer'] },
    limited: { roles: ['DASH_Viewer'] },
  });
  t.after(app.stop);
  await grant(app.db, 'viewer', 'C001', 'C002');
  await grant(app.db, 'limited', 'C001');
  const { version } = await publish(app.db);

  const csv = await app.call('viewer', `allocation/exportGroups(companies='C001',format='csv',expected_version=${version})`);
  assert.equal(csv.status, 200, JSON.stringify(csv.body));
  const text = csv.bytes.toString('utf8');
  assert.match(text, /C001,DOCUMENT,BHD,PO,1,1,1,2\.000,2\.000/);
  assert.match(text, /C001,DOCUMENT,EUR,CONTRACT,1,1,0,1\.00,1\.00/);
  assert.doesNotMatch(text, /C002/);

  const lines = await app.call('viewer', `allocation/exportLines(companies='C001',format='csv',expected_version=${version})`);
  assert.equal(lines.status, 200, JSON.stringify(lines.body));
  const lineText = lines.bytes.toString('utf8');
  assert.match(lineText, /C001,PO1,10,DOCUMENT,001,PO,EUR,CC10,,600000,100001,0000,400001/);
  assert.match(lineText, /C001,PO3,30,DOCUMENT,,PO,BHD,/);
  assert.doesNotMatch(lineText, /C002/);

  const coverage = await app.call('viewer', `allocation/exportCoverage(companies='C001',format='csv',expected_version=${version})`);
  assert.equal(coverage.status, 200, JSON.stringify(coverage.body));
  assert.match(coverage.bytes.toString('utf8'), /C001,5,9/);

  assert.equal((await app.call('limited', `allocation/exportGroups(companies='C002',format='csv',expected_version=${version})`)).status, 403);
  assert.equal((await app.call('viewer', `allocation/exportGroups(companies='C001',format='csv',expected_version=2)`)).status, 409);
});
