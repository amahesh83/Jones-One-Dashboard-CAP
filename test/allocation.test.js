import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildAllocation, buildAllocationFromLoad } from '../srv/core-allocation.ts';
import { publishAllocation, stageAllocation } from '../srv/allocation-publish.ts';
import { allocatePlanned, applySavedScope, parseSavedScope } from '../srv/measures/allocation.ts';

const root = new URL('../parity/allocation/', import.meta.url);
const input = JSON.parse(readFileSync(new URL('input.json', root), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('expected.json', root), 'utf8'));
test('planned shares match reference golden and saved scope filters only after allocation', () => {
  const allocated = allocatePlanned(input.lines, input.options);
  assert.deepEqual(allocated, expected.allocated);
  const scoped = applySavedScope(allocated, parseSavedScope(JSON.stringify(input.scope)));
  assert.deepEqual(scoped, expected.scoped);
  assert.equal(scoped[0].amount, '0.02'); // account share, not PO1's unsplit 0.10
  assert.equal(allocated.find(row => row.document_key === 'PO3').amount, '2.000');
});
test('split is once-only, half-even, and remainder follows the largest share then first tie', () => {
  const first = input.lines[0];
  assert.deepEqual(allocatePlanned([first], input.options).map(row => row.amount), ['0.04','0.02','0.02','0.02']);
  const negative = { ...first, amount: '-0.100' };
  assert.deepEqual(allocatePlanned([negative], input.options).map(row => row.amount), ['-0.04','-0.02','-0.02','-0.02']);
  assert.throws(() => allocatePlanned([first, first], input.options), /more than once/);
  assert.throws(() => allocatePlanned([first], { ...input.options, rounding: undefined }), /rounding/);
});
test('a valid empty line selection returns no allocation rows', () => {
  assert.deepEqual(allocatePlanned([], input.options), []);
});
test('saved scopes are strict, versioned, and ALL or ANY across listed dimensions', () => {
  const allocated = allocatePlanned(input.lines, input.options);
  const base = { revision: 'scope-v1', name: 'IT', version: 2, combine: 'ALL', cost_centers: ['CC10'], wbs_elements: [], gl_accounts: ['620000'] };
  assert.deepEqual(applySavedScope(allocated, parseSavedScope(JSON.stringify(base))), []);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, version: 0 })), /scope/);
  for (const version of ['9007199254740992', '9007199254740993']) {
    assert.throws(() => parseSavedScope(`{"revision":"scope-v1","name":"IT","version":${version},"combine":"ALL","cost_centers":["CC10"],"wbs_elements":[],"gl_accounts":["620000"]}`), /scope/);
  }
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: [] , gl_accounts: [] })), /criterion/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, cost_centers: ['CC 10'] })), /scope/);
  assert.throws(() => parseSavedScope(JSON.stringify({ ...base, combine: ['ALL'] })), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, combine: ['ALL'] }), /scope/);
  assert.throws(() => applySavedScope(allocated, { ...base, cost_centers: [], gl_accounts: [] }), /criterion/);
});
test('ANY and ALL differ for the same criteria when only one row matches one criterion', () => {
  const rows = [
    { company_code: 'C001', document_key: 'PO1', line_key: '10', basis: 'DOCUMENT', currency: 'EUR', account_line: '001', cost_center: 'CC10', wbs_element: '', gl_account: '620000', amount: '1.00' },
    { company_code: 'C001', document_key: 'PO2', line_key: '20', basis: 'DOCUMENT', currency: 'EUR', account_line: '001', cost_center: 'CC10', wbs_element: '', gl_account: '610000', amount: '2.00' },
  ];
  const scope = { revision: 'scope-v1', name: 'IT', version: 2, cost_centers: ['CC10'], wbs_elements: [], gl_accounts: ['620000'] };
  assert.deepEqual(applySavedScope(rows, { ...scope, combine: 'ALL' }).map(row => row.amount), ['1.00']);
  assert.deepEqual(applySavedScope(rows, { ...scope, combine: 'ANY' }).map(row => row.amount), ['1.00', '2.00']);
});
test('percentage account splits must total exactly 100 before allocating a PO line', () => {
  assert.throws(() => allocatePlanned([input.incomplete_percentage], input.options), /percent shares must total 100/i);
});
test('rounding remainder goes to the largest share after the first line', () => {
  const line = { ...input.lines[0], amount: '0.01', shares: [
    { account_line: '001', distribution: 'QUANTITY', share: '1', cost_center: 'CC10', wbs_element: '', gl_account: '600000' },
    { account_line: '002', distribution: 'QUANTITY', share: '2', cost_center: 'CC20', wbs_element: '', gl_account: '600000' },
    { account_line: '003', distribution: 'QUANTITY', share: '1', cost_center: 'CC30', wbs_element: '', gl_account: '600000' }
  ] };
  assert.deepEqual(allocatePlanned([line], input.options).map(row => row.amount), ['0.00','0.01','0.00']);
});
test('signed rounding edge cases match the pinned reference, including a scoped positive return share', () => {
  const negative = allocatePlanned([input.sign_rounding.negative], input.options);
  assert.deepEqual(negative.map(row => row.amount), expected.sign_rounding.negative_amounts);
  const firstAccount = parseSavedScope(JSON.stringify(input.sign_rounding.first_account_scope));
  assert.deepEqual(applySavedScope(negative, firstAccount).map(row => row.amount),
    expected.sign_rounding.negative_first_scope_amounts);
  const positive = allocatePlanned([input.sign_rounding.positive], input.options);
  assert.deepEqual(positive.map(row => row.amount), expected.sign_rounding.positive_amounts);
});

test('synthetic canonical allocation stores exact shares and publishes company/basis/currency coverage', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const sourceLines = input.lines.map((line) => ({ company_code: line.company_code, document_key: line.document_key,
    line_key: line.line_key, basis: line.basis, currency: line.currency, amount: line.amount, category: 'PO' }));
  sourceLines.push({ company_code: 'C001', document_key: 'PRECISION', line_key: '01', basis: 'DOCUMENT',
    currency: 'XYZ', amount: '0.123456789', category: 'PO' });
  const accountRows = input.lines.flatMap((line) => line.shares.map((share) => ({
    company_code: line.company_code, document_key: line.document_key, line_key: line.line_key, ...share,
  })));
  const controls = {
    companies: [{ company_code: 'C001', source_line_count: 4, account_row_count: 6 }],
    source_totals: [
      { total: '0.10', currency: 'EUR', lines: 1, basis: 'DOCUMENT', period: 'ALL', company_code: 'C001' },
      { total: '10', currency: 'JPY', lines: 1, basis: 'LOCAL', period: 'ALL', company_code: 'C001' },
      { total: '2.000', currency: 'BHD', lines: 1, basis: 'DOCUMENT', period: 'ALL', company_code: 'C001' },
      { total: '0.123456789', currency: 'XYZ', lines: 1, basis: 'DOCUMENT', period: 'ALL', company_code: 'C001' },
    ],
  };
  const options = { ...input.options, currency_decimals: { ...input.options.currency_decimals, XYZ: 9 } };
  const precisionRow = { company_code: 'C001', document_key: 'PRECISION', line_key: '01', basis: 'DOCUMENT',
    currency: 'XYZ', account_line: '', cost_center: '', wbs_element: '', gl_account: '', amount: '0.123456789', category: 'PO' };
  const built = await buildAllocation(db, load_id, sourceLines, accountRows, options, controls);
  assert.deepEqual(built.lines, [...expected.allocated.map((row) => ({ ...row, category: 'PO' })), precisionRow]);
  assert.deepEqual(built.coverage.map(({ company_code, source_line_count, account_row_count }) =>
    [company_code, source_line_count, account_row_count]), [['C001', 4, 6]]);
  assert.deepEqual(built.groups.map(({ company_code, basis, currency, source_line_count, allocated_share_count, unassigned_line_count }) =>
    [company_code, basis, currency, source_line_count, allocated_share_count, unassigned_line_count]), [
    ['C001', 'DOCUMENT', 'BHD', 1, 1, 1], ['C001', 'DOCUMENT', 'EUR', 1, 4, 0],
    ['C001', 'DOCUMENT', 'XYZ', 1, 1, 1], ['C001', 'LOCAL', 'JPY', 1, 2, 0],
  ]);
  const staged = await stageAllocation(db, load_id, built);
  assert.equal(staged.status, 'checked');
  await publishAllocation(db, staged.version);
  const lines = await db.run(cds.ql.SELECT.from('jod.mart.AllocationLines').where({ version: staged.version }));
  const groups = await db.run(cds.ql.SELECT.from('jod.mart.AllocationGroups').where({ version: staged.version }));
  assert.equal(lines.length, expected.allocated.length + 1);
  assert.equal(groups.length, 4);
  assert.equal(groups.find(({ currency }) => currency === 'BHD').unassigned_line_count, 1);
  assert.equal(String(groups.find(({ currency }) => currency === 'XYZ').allocated_total), '0.123456789');
});

test('an all-listed population is refused by Allocation: no selected PO line to allocate', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'committed');
  // Every PO line is listed (unknown category), so the valued selection is empty. Allocation allocates
  // selected PO lines over their EKKN account rows and does not read EKKN for listed lines: an empty
  // version could not show that the source's account-row controls are covered, so it refuses instead
  // of publishing (the exception report names the listed lines). See docs/po-ledger.md.
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id }));
  await assert.rejects(buildAllocationFromLoad(db, load_id, '2026', [], []), /No PO lines to allocate/);
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id })), []);
});

test('allocation refuses orphan account rows and source-control count mismatches before writing', async (t) => {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'invoiced');
  const sourceLines = input.lines.map((line) => ({ company_code: line.company_code, document_key: line.document_key,
    line_key: line.line_key, basis: line.basis, currency: line.currency, amount: line.amount, category: 'PO' }));
  const accounts = input.lines.flatMap((line) => line.shares.map((share) => ({
    company_code: line.company_code, document_key: line.document_key, line_key: line.line_key, ...share,
  })));
  const controls = {
    companies: [{ company_code: 'C001', source_line_count: 3, account_row_count: 6 }], source_totals: [
      { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'EUR', lines: 1, total: '0.10' },
      { company_code: 'C001', period: 'ALL', basis: 'LOCAL', currency: 'JPY', lines: 1, total: '10' },
      { company_code: 'C001', period: 'ALL', basis: 'DOCUMENT', currency: 'BHD', lines: 1, total: '2.000' },
    ],
  };
  await assert.rejects(buildAllocation(db, load_id, sourceLines, accounts.slice(1), input.options, controls), /account row controls/);
  await assert.rejects(buildAllocation(db, load_id, sourceLines, [...accounts, { ...accounts[0], document_key: 'ORPHAN' }],
    input.options, controls), /no selected PO line/);
  await assert.rejects(buildAllocation(db, load_id, sourceLines, accounts, input.options, { ...controls,
    source_totals: controls.source_totals.map((row, index) => index ? row : { ...row, total: '0.11' }) }), /source totals do not reconcile/);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id }))).length, 0);
});
