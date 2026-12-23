import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import cds from '@sap/cds';
import { loadSynthetic } from '../load/synthetic.ts';
import { buildAllocation, buildAllocationFromLoad } from '../srv/core-allocation.ts';
import { publishAllocation, stageAllocation } from '../srv/allocation-publish.ts';
import { allocatePlanned, applySavedScope, parseSavedScope } from '../srv/measures/allocation.ts';
import { openLedgerInput } from '../srv/core-open-commitment.ts';
import { parseDecimal, toFixedDecimal } from '../srv/measures/decimal.ts';
import { RunProblem } from '../srv/run-problems.ts';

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
    currency: 'XYZ', account_line: '', cost_center: '', wbs_element: '', gl_account: '', anln1: '', anln2: '', aufnr: '',
    nplnr: '', prctr: '', kokrs: '', kblnr: '', kblpos: '', projn: '', kstrg: '', fipos: '', fistl: '', geber: '',
    grant_nbr: '', fkber: '', lstar: '', vbeln: '', vbelp: '', prznr: '', amount: '0.123456789', category: 'PO' };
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

// --- Non-positive chosen shares: aggregate-only diagnostic, refusal unchanged (handover P5) ---
// The purchasing scenario's 4500000001/00010 line splits by QUANTITY over three account rows of
// 33.375 each (company S001); one row's MENGE is mutated per case. The BHD/JPY rate must exist
// for the line to be valued and its EKKN rows read at all.
async function purchasingEkkn(t, mutate, options = {}) {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'purchasing');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300',
    KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  if (options.company) {
    // Relabel the buying company S001 (header and local-currency master) for the recorded BE01 report.
    await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BUKRS: options.company })
      .where({ load_id, MANDT: '300', BUKRS: 'S001' }));
    await db.run(cds.ql.UPDATE('jod.raw.T001').set({ BUKRS: options.company })
      .where({ load_id, MANDT: '300', BUKRS: 'S001' }));
  }
  for (const change of [].concat(mutate ?? [])) {
    const changed = await db.run(cds.ql.UPDATE('jod.raw.EKKN').set(change.set)
      .where({ load_id, MANDT: '300', EBELN: '4500000001', EBELP: '00010', ...(change.zekkn ? { ZEKKN: change.zekkn } : {}) }));
    assert.ok(changed >= 1, 'the account row was updated');
  }
  return { db, load_id };
}

async function allocationRejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return assert.fail('expected the allocation build to refuse');
}

function assertNoKeysOrSharesLeak(message) {
  for (const leak of ['4500000001', '00010', '33.375', '100.125']) {
    assert.ok(!message.includes(leak), `diagnostic must not contain ${leak}: ${message}`);
  }
}

test('an individual zero weight in an otherwise positive active split is allowed and listed', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, { set: { MENGE: '0.000' }, zekkn: '01' });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010');
  const amounts = (basis) => rows.filter((r) => r.basis === basis)
    .sort((a, b) => a.account_line.localeCompare(b.account_line)).map((r) => [r.account_line, r.amount]);
  assert.deepEqual(amounts('DOCUMENT'), [['01', '0.000'], ['02', '50.063'], ['03', '50.062']]);
  assert.deepEqual(amounts('LOCAL'), [['01', '0'], ['02', '500'], ['03', '500']]);
  assert.deepEqual(built.coverage.filter((c) => c.company_code === 'S001')
    .map(({ source_line_count, account_row_count }) => [source_line_count, account_row_count]), [[5, 6]]);
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'zero_share_assignment' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'zero_share_assignment', 1]]);
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
});

test('an all-zero split refuses with the aggregate diagnostic at the VALUE fallback', async (t) => {
  // Every MENGE is zero, so the precedence falls through to VALUE, whose NETWR weights are all zero too.
  const { db, load_id } = await purchasingEkkn(t, { set: { MENGE: '0.000' } });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, 'Allocation: 1 PO line(s) in company S001 has an account line with no positive value share (VALUE split; rows positive 0 / zero 3 / negative 0 / blank 0; total weight zero; line conservation false)');
  assertNoKeysOrSharesLeak(error.message);
});

test('a negative weight in a mixed split refuses with the aggregate diagnostic only', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, { set: { MENGE: '-10.000' }, zekkn: '01' });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, 'Allocation: 1 PO line(s) in company S001 has an account line with no positive quantity share (QUANTITY split; rows positive 2 / zero 0 / negative 1 / blank 0; total weight positive; line conservation true)');
  assertNoKeysOrSharesLeak(error.message);
});

test('a blank chosen weight refuses via the named blank-amount path, not the aggregate diagnostic', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, { set: { MENGE: null }, zekkn: '01' });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
  assert.equal(error.code, 'blank_amount_text');
  assert.equal(error.records.length, 1);
  assert.deepEqual([error.records[0].company_code, error.records[0].table_name, error.records[0].field_name,
    error.records[0].document, error.records[0].item], ['S001', 'EKKN', 'MENGE', '4500000001', '00010-01']);
  assert.doesNotMatch(error.message, /PO line\(s\)/);
});

test('the strict rule refuses any zero or negative account share before rounding at the measure', () => {
  const line = input.lines[0];
  const base = { cost_center: 'CC10', wbs_element: '', gl_account: '600000' };
  const withShares = (shares) => ({ ...line, shares: shares.map((share, index) => ({
    ...base, account_line: String(index + 1).padStart(3, '0'), distribution: 'QUANTITY', share })) });
  assert.throws(() => allocatePlanned([withShares(['1', '0', '1', '1'])], input.options), /positive shares required/);
  assert.throws(() => allocatePlanned([withShares(['1', '-1', '1', '1'])], input.options), /positive shares required/);
  assert.throws(() => allocatePlanned([withShares(['0', '0', '0', '0'])], input.options), /positive shares required/);
});

test('recorded BE01 case: one PO line with a zero and a negative quantity share refuses under the strict rule', async (t) => {
  // Synthetic purchasing fixture relabelled to company BE01 (issue #58): 4500000001/00010 splits by
  // QUANTITY over three account rows; one weight is zero and one is negative, the third is positive.
  const { db, load_id } = await purchasingEkkn(t, [
    { set: { MENGE: '0.000' }, zekkn: '01' },
    { set: { MENGE: '-10.000' }, zekkn: '02' },
  ], { company: 'BE01' });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, 'Allocation: 1 PO line(s) in company BE01 has an account line with no positive quantity share (QUANTITY split; rows positive 1 / zero 1 / negative 1 / blank 0; total weight positive; line conservation true)');
  assertNoKeysOrSharesLeak(error.message);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id }))).length, 0);
});

test('a normal positive split still allocates exactly and conserves every line (FULL-07 case)', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, null);
  // Allocation's source controls: the Committed contributions of its selected PO lines,
  // and the EKKN rows per company (the same shape as test/run-problems.test.js).
  const { ledgerLines, base } = await openLedgerInput(db, load_id, '2026');
  const selected = ledgerLines.filter((line) => line.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(line.item_state));
  const signed = (value, returned, currency) => {
    const amount = parseDecimal(value);
    return toFixedDecimal({ ...amount, coefficient: returned ? -amount.coefficient : amount.coefficient }, base.currency_decimals[currency]);
  };
  const committed = selected.flatMap((line) => [
    { company_code: line.company_code, basis: 'DOCUMENT', currency: line.currency_document, lines: 1,
      total: signed(line.item_state === 'DELETED' ? line.consumed_document : line.net_document, line.return_item === 'Y', line.currency_document) },
    { company_code: line.company_code, basis: 'LOCAL', currency: line.currency_local, lines: 1,
      total: signed(line.item_state === 'DELETED' ? line.consumed_local : line.net_local, line.return_item === 'Y', line.currency_local) },
  ]);
  const documents = [...new Set(selected.map((line) => line.document_key))];
  const ekkn = await db.run(cds.ql.SELECT.from('jod.raw.EKKN').where({ load_id, MANDT: '300', EBELN: { in: documents } }));
  const companyOfLine = new Map(selected.map((line) => [`${line.document_key}\0${line.line_key}`, line.company_code]));
  const sourceAccounts = new Map();
  const assignedLines = new Map();
  for (const row of ekkn) {
    const company = companyOfLine.get(`${row.EBELN}\0${row.EBELP}`);
    if (!company) continue;
    const found = sourceAccounts.get(company) ?? { company_code: company, account_rows: 0, assigned_lines: 0 };
    found.account_rows += 1;
    sourceAccounts.set(company, found);
    assignedLines.set(company, (assignedLines.get(company) ?? new Set()).add(`${row.EBELN}\0${row.EBELP}`));
  }
  for (const [company, lines] of assignedLines) sourceAccounts.get(company).assigned_lines = lines.size;
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, [...sourceAccounts.values()]);
  const of = (po, line, basis) => built.lines.filter((r) => r.document_key === po && r.line_key === line && r.basis === basis)
    .sort((a, b) => a.account_line.localeCompare(b.account_line)).map((r) => [r.account_line, r.amount]);
  // Three equal quantities: 100.125 BHD splits exactly; 1000 JPY leaves 1 over, to the first equal share.
  assert.deepEqual(of('4500000001', '00010', 'DOCUMENT'), [['01', '33.375'], ['02', '33.375'], ['03', '33.375']]);
  assert.deepEqual(of('4500000001', '00010', 'LOCAL'), [['01', '334'], ['02', '333'], ['03', '333']]);
  // Every selected line's allocated shares sum back to the line amount, both bases.
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
});

test('asset, order and network account lines stay allocated and carry their assignment keys', async (t) => {
  for (const [label, extra, expectedFields] of [
    ['asset', { ANLN1: '100000000001', ANLN2: '0000' }, { anln1: '100000000001', anln2: '0000' }],
    ['order', { AUFNR: '40000001' }, { aufnr: '40000001' }],
    ['network', { NPLNR: '50000001' }, { nplnr: '50000001' }],
  ]) {
    const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: '00000000', ...extra }, zekkn: '01' });
    const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
    const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
    const row = built.lines.find((r) => r.document_key === '4500000001' && r.line_key === '00010'
      && r.account_line === '01' && r.basis === 'DOCUMENT');
    assert.ok(row, label);
    assert.equal(row.amount, '33.375', label);
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account], ['', '', '600000'], label);
    assert.deepEqual(Object.fromEntries(Object.keys(expectedFields).map((field) => [field, row[field]])), expectedFields, label);
    const [stored] = await db.run(cds.ql.SELECT.from('jod.core.AllocationLines')
      .where({ load_id, document_key: '4500000001', line_key: '00010', basis: 'DOCUMENT', account_line: '01' }));
    assert.deepEqual(Object.fromEntries(Object.keys(expectedFields).map((field) => [field, stored[field]])), expectedFields, label);
    assert.equal((await stageAllocation(db, load_id, built)).status, 'checked', label);
    const unassigned = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
      .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
    assert.deepEqual(unassigned, [], `${label} has an assignment object, so it is not listed as unassigned`);
    for (const group of built.groups) assert.equal(group.source_total, group.allocated_total, label);
  }
});

test('a GL-only account line with no assignment object is conserved blank and listed as unassigned_account_line', async (t) => {
  // The row carries GL 600000 and non-object CO keys (KOKRS/PRCTR) only: those keys are carried blanked,
  // never guessed as an assignment object.
  const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: '00000000',
    ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '', KOKRS: '1000', PRCTR: 'P100' }, zekkn: '01' });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const run_id = '00000000-0000-4000-8000-000000000011';
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts, run_id);
  const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.account_line === '01');
  assert.deepEqual(rows.map((r) => [r.basis, r.amount]), [['DOCUMENT', '33.375'], ['LOCAL', '334']]);
  for (const row of rows) {
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account, row.anln1, row.anln2, row.aufnr, row.nplnr,
      row.prctr, row.kokrs, row.kblnr, row.kblpos, row.projn, row.kstrg, row.fipos, row.fistl, row.geber,
      row.grant_nbr, row.fkber, row.lstar, row.vbeln, row.vbelp, row.prznr],
    ['', '', '600000', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
  }
  // Conservation unchanged: every group reconciles and the other rows stay allocated as before.
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
  assert.deepEqual(built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.basis === 'DOCUMENT')
    .sort((a, b) => a.account_line.localeCompare(b.account_line)).map((r) => [r.account_line, r.amount]),
  [['01', '33.375'], ['02', '33.375'], ['03', '33.375']]);
  // Counts only: LedgerNotes and DataNotes count the account line under its own code, not a fallback.
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'unassigned_account_line', 1]]);
  const dataNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
  assert.deepEqual(dataNotes.map((n) => [n.company_code, n.table_name, n.field_name, n.outcome, Number(n.items), n.amount_document]),
    [['S001', 'EKKN', 'SAKTO', 'LIST', 1, null]]);
  const problems = await db.run(cds.ql.SELECT.from('jod.load.RunProblems')
    .where({ run_id, measure: 'allocation', code: 'unassigned_account_line' }));
  assert.deepEqual(problems.map((p) => [p.company_code, p.table_name, p.field_name, p.document, p.item, p.outcome]),
    [['S001', 'EKKN', 'SAKTO', '4500000001', '00010-01', 'LIST']]);
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'allocation', reason: 'unclassified_fallback' })), []);
});

test('all-zero assignment keys are blank, not an assignment object: GL-only and NOGL no-object are unassigned', async (t) => {
  for (const [column, value, field] of [
    ['ANLN1', '000000000000', 'anln1'],
    ['AUFNR', '000000000000', 'aufnr'],
    ['NPLNR', '000000000000', 'nplnr'],
    ['PRCTR', '0000000000', 'prctr'],
  ]) {
    const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: '00000000', [column]: value }, zekkn: '01' });
    const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
    const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
    const row = built.lines.find((r) => r.document_key === '4500000001' && r.line_key === '00010'
      && r.account_line === '01' && r.basis === 'DOCUMENT');
    assert.ok(row, column);
    assert.equal(row.amount, '33.375', column);
    assert.equal(row[field], '', `${column} all-zero is blank`);
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account], ['', '', '600000'], column);
    const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
      .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
    assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
      [['S001', 'unassigned_account_line', 1]], `${column} is not accepted as an assignment object`);
    for (const group of built.groups) assert.equal(group.source_total, group.allocated_total, column);
  }
  // All-zero assignment keys with no G/L account have no assignment object either: conserved
  // blank and listed as the same unassigned_account_line exception.
  const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: '00000000',
    ANLN1: '000000000000', ANLN2: '0000', AUFNR: '000000000000', NPLNR: '000000000000', PRCTR: '0000000000',
    SAKTO: '' }, zekkn: '01' });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.account_line === '01');
  assert.deepEqual(rows.map((r) => [r.basis, r.amount]), [['DOCUMENT', '33.375'], ['LOCAL', '334']]);
  for (const row of rows) {
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account, row.anln1, row.anln2, row.aufnr,
      row.nplnr, row.prctr], ['', '', '', '', '', '', '', '']);
  }
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'unassigned_account_line', 1]]);
});

test('a NOGL account line with only a cost centre, order or network is still refused, naming the count and writing nothing', async (t) => {
  for (const [label, fields] of [
    ['order only', { KOSTL: '', PS_PSP_PNR: '00000000', ANLN1: '', ANLN2: '', NPLNR: '', AUFNR: '40000001', SAKTO: '' }],
    ['cost centre only', { KOSTL: 'CC100', PS_PSP_PNR: '', ANLN1: '', ANLN2: '', NPLNR: '', AUFNR: '', SAKTO: '' }],
    ['network only', { KOSTL: '', PS_PSP_PNR: '00000000', ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '50000001', SAKTO: '' }],
  ]) {
    const { db, load_id } = await purchasingEkkn(t, { set: fields, zekkn: '01' });
    const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
    assert.equal(error.message, 'Allocation: 1 account lines have no G/L account', label);
    assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id })), [], label);
    assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes').where({ load_id, measure: 'allocation' })), [], label);
  }
  const measure = input.lines[0];
  for (const fields of [
    { cost_center: '', wbs_element: '', anln1: '', aufnr: '40000001', nplnr: '' },
    { cost_center: 'CC10', wbs_element: '', anln1: '', aufnr: '', nplnr: '' },
    { cost_center: '', wbs_element: '', anln1: '', aufnr: '', nplnr: '50000001' },
  ]) {
    assert.throws(() => allocatePlanned([{ ...measure, shares: measure.shares.map((share, index) => (
      index === 0 ? { ...share, gl_account: '', ...fields } : share)) }], input.options), /invalid account line/);
  }
  for (const fields of [
    { cost_center: '', wbs_element: '', anln1: '', aufnr: '', nplnr: '' },
    { cost_center: '', wbs_element: '', anln1: '000000000000', aufnr: '', nplnr: '' },
    { cost_center: '', wbs_element: '000000000000', anln1: '', aufnr: '', nplnr: '' },
  ]) {
    const allocated = allocatePlanned([{ ...measure, shares: measure.shares.map((share, index) => (
      index === 0 ? { ...share, gl_account: '', ...fields } : share)) }], input.options);
    const first = allocated.find((row) => row.account_line === '001');
    assert.deepEqual([first.gl_account, first.cost_center, first.wbs_element, first.anln1, first.amount],
      ['', '', '', '', '0.04']);
  }
});

test('an asset account line with blank SAKTO is accepted, conserved and carries the asset fields', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: '00000000',
    ANLN1: '100000000001', ANLN2: '0000', AUFNR: '', NPLNR: '', SAKTO: '' }, zekkn: '01' });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.account_line === '01');
  assert.deepEqual(rows.map((r) => [r.basis, r.amount]), [['DOCUMENT', '33.375'], ['LOCAL', '334']]);
  for (const row of rows) {
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account, row.anln1, row.anln2, row.aufnr, row.nplnr],
      ['', '', '', '100000000001', '0000', '', '']);
  }
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
  const [stored] = await db.run(cds.ql.SELECT.from('jod.core.AllocationLines')
    .where({ load_id, document_key: '4500000001', line_key: '00010', basis: 'DOCUMENT', account_line: '01' }));
  assert.deepEqual([stored.gl_account, stored.anln1, stored.anln2], ['', '100000000001', '0000']);
  assert.equal((await stageAllocation(db, load_id, built)).status, 'checked');
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' })), []);
  // The measure-level rule admits the same asset line without a G/L account, conserving the amount.
  const measure = input.lines[0];
  const allocated = allocatePlanned([{ ...measure, shares: measure.shares.map((share, index) => ({
    ...share, ...(index === 0 ? { gl_account: '', cost_center: '', wbs_element: '', anln1: '100000000001', anln2: '0000' } : {}),
  })) }], input.options);
  const first = allocated.find((r) => r.account_line === '001');
  assert.deepEqual([first.gl_account, first.anln1, first.anln2, first.amount], ['', '100000000001', '0000', '0.04']);
  assert.equal(allocated.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0), 10);
});

test('a WBS account line with blank SAKTO is accepted, conserved and carries the WBS fields', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, { set: { KOSTL: '', PS_PSP_PNR: 'P-300-01',
    ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '', SAKTO: '' }, zekkn: '01' });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.account_line === '01');
  assert.deepEqual(rows.map((r) => [r.basis, r.amount]), [['DOCUMENT', '33.375'], ['LOCAL', '334']]);
  for (const row of rows) {
    assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account, row.anln1, row.anln2, row.aufnr, row.nplnr],
      ['', 'P-300-01', '', '', '', '', '']);
  }
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
  const [stored] = await db.run(cds.ql.SELECT.from('jod.core.AllocationLines')
    .where({ load_id, document_key: '4500000001', line_key: '00010', basis: 'DOCUMENT', account_line: '01' }));
  assert.deepEqual([stored.wbs_element, stored.gl_account, stored.anln1], ['P-300-01', '', '']);
  assert.equal((await stageAllocation(db, load_id, built)).status, 'checked');
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' })), []);
  // The measure-level rule admits the same WBS line without a G/L account, conserving the amount.
  const measure = input.lines[0];
  const allocated = allocatePlanned([{ ...measure, shares: measure.shares.map((share, index) => ({
    ...share, ...(index === 0 ? { gl_account: '', cost_center: '', wbs_element: 'P-300-01', anln1: '' } : {}),
  })) }], input.options);
  const first = allocated.find((r) => r.account_line === '001');
  assert.deepEqual([first.gl_account, first.wbs_element, first.anln1, first.amount], ['', 'P-300-01', '', '0.04']);
  assert.equal(allocated.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0), 10);
});

test('blank SAKTO with no object or all-zero keys is unassigned; order, cost centre or network only still refuses', async (t) => {
  for (const [label, fields] of [
    ['no object', { ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '', KOSTL: '', PS_PSP_PNR: '', SAKTO: '' }],
    ['all-zero ANLN1', { ANLN1: '000000000000', ANLN2: '0000', AUFNR: '', NPLNR: '', KOSTL: '', PS_PSP_PNR: '', SAKTO: '' }],
    ['all-zero WBS', { ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '', KOSTL: '', PS_PSP_PNR: '000000000000', SAKTO: '' }],
  ]) {
    const { db, load_id } = await purchasingEkkn(t, { set: fields, zekkn: '01' });
    const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
    const run_id = '00000000-0000-4000-8000-000000000021';
    const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts, run_id);
    const rows = built.lines.filter((r) => r.document_key === '4500000001' && r.line_key === '00010' && r.account_line === '01');
    assert.deepEqual(rows.map((r) => [r.basis, r.amount]), [['DOCUMENT', '33.375'], ['LOCAL', '334']], label);
    for (const row of rows) {
      assert.deepEqual([row.cost_center, row.wbs_element, row.gl_account, row.anln1, row.anln2, row.aufnr, row.nplnr],
        ['', '', '', '', '', '', ''], label);
    }
    for (const group of built.groups) assert.equal(group.source_total, group.allocated_total, label);
    assert.equal((await stageAllocation(db, load_id, built)).status, 'checked', label);
    const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
      .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
    assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
      [['S001', 'unassigned_account_line', 1]], label);
    const dataNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
      .where({ load_id, measure: 'allocation', reason: 'unassigned_account_line' }));
    assert.deepEqual(dataNotes.map((n) => [n.company_code, n.table_name, n.field_name, n.outcome, Number(n.items), n.amount_document]),
      [['S001', 'EKKN', 'SAKTO', 'LIST', 1, null]], label);
    const problems = await db.run(cds.ql.SELECT.from('jod.load.RunProblems')
      .where({ run_id, measure: 'allocation', code: 'unassigned_account_line' }));
    assert.deepEqual(problems.map((p) => [p.company_code, p.table_name, p.field_name, p.document, p.item, p.outcome]),
      [['S001', 'EKKN', 'SAKTO', '4500000001', '00010-01', 'LIST']], label);
  }
  for (const [label, fields] of [
    ['order only', { ANLN1: '', ANLN2: '', AUFNR: '40000001', NPLNR: '', KOSTL: '', PS_PSP_PNR: '', SAKTO: '' }],
    ['cost centre only', { ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '', KOSTL: 'CC100', PS_PSP_PNR: '', SAKTO: '' }],
    ['network only', { ANLN1: '', ANLN2: '', AUFNR: '', NPLNR: '50000001', KOSTL: '', PS_PSP_PNR: '', SAKTO: '' }],
  ]) {
    const { db, load_id } = await purchasingEkkn(t, { set: fields, zekkn: '01' });
    const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
    assert.equal(error.message, 'Allocation: 1 account lines have no G/L account', label);
    assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id })), [], label);
    assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes').where({ load_id, measure: 'allocation' })), [], label);
  }
});

// --- Deleted line with one explicit zero share and proven zero raw history (owner-approved narrow exception) ---
const zeroShareEkkn = (load_id, zekkn, menge, kostl) => ({
  load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: zekkn,
  MENGE: menge, VPROZ: '0.0', NETWR: '0.00', KOSTL: kostl, PS_PSP_PNR: '', SAKTO: '600000',
});
const zeroShareEkbe = (load_id, fields) => ({
  load_id, source: 'synthetic', MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '00',
  GJAHR: '2026', BUZEI: '0001', BUDAT: '20260201', WAERS: 'BHD', WRBTR: '0.00', DMBTR: '0.00',
  HSWAE: 'JPY', BPMNG: '0.000', MENGE: '0.000', ...fields,
});

async function zeroShareDeletedLoad(t, mutate) {
  const model = await cds.load(['db', 'srv']);
  const db = await cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
  db.model = cds.compile.for.nodejs(model);
  t.after(() => db.disconnect());
  const load_id = await loadSynthetic(db, 'purchasing');
  await db.run(cds.ql.INSERT.into('jod.raw.TCURF').entries({ load_id, source: 'synthetic', MANDT: '300',
    KURST: 'M', FCURR: 'BHD', TCURR: 'JPY', GDATU: '79739898', FFACT: 1, TFACT: 1 }));
  await db.run(cds.ql.INSERT.into('jod.raw.EKKN').entries([
    zeroShareEkkn(load_id, '01', '0.000', 'CC100'),
    zeroShareEkkn(load_id, '02', '10.000', 'CC200'),
  ]));
  if (mutate) await mutate(db, load_id);
  return { db, load_id };
}

// Complete history whose receipt leg and invoice leg both net exactly zero in document and local currency:
// the fixture events (receipt +20 BHD, invoice 200.00 BHD / 2.00 JPY) plus matching reversals.
async function zeroNetHistory(db, load_id) {
  await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
    zeroShareEkbe(load_id, { VGABE: '1', BELNR: '5000000901', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
    zeroShareEkbe(load_id, { VGABE: '2', BELNR: '5100000901', SHKZG: 'H', WRBTR: '200.00', DMBTR: '2.00', BPMNG: '20.000', MENGE: '20.000' }),
  ]));
}

async function allocationSourceControls(db, load_id) {
  const { ledgerLines, base } = await openLedgerInput(db, load_id, '2026');
  const selected = ledgerLines.filter((line) => line.document_category === 'PO' && ['ACTIVE', 'DELETED'].includes(line.item_state));
  const signed = (value, returned, currency) => {
    const amount = parseDecimal(value);
    return toFixedDecimal({ ...amount, coefficient: returned ? -amount.coefficient : amount.coefficient }, base.currency_decimals[currency]);
  };
  const committed = selected.flatMap((line) => [
    { company_code: line.company_code, basis: 'DOCUMENT', currency: line.currency_document, lines: 1,
      total: signed(line.item_state === 'DELETED' ? line.consumed_document : line.net_document, line.return_item === 'Y', line.currency_document) },
    { company_code: line.company_code, basis: 'LOCAL', currency: line.currency_local, lines: 1,
      total: signed(line.item_state === 'DELETED' ? line.consumed_local : line.net_local, line.return_item === 'Y', line.currency_local) },
  ]);
  const documents = [...new Set(selected.map((line) => line.document_key))];
  const ekkn = await db.run(cds.ql.SELECT.from('jod.raw.EKKN').where({ load_id, MANDT: '300', EBELN: { in: documents } }));
  const companyOfLine = new Map(selected.map((line) => [`${line.document_key}\0${line.line_key}`, line.company_code]));
  const sourceAccounts = new Map();
  const assignedLines = new Map();
  for (const row of ekkn) {
    const company = companyOfLine.get(`${row.EBELN}\0${row.EBELP}`);
    if (!company) continue;
    const found = sourceAccounts.get(company) ?? { company_code: company, account_rows: 0, assigned_lines: 0 };
    found.account_rows += 1;
    sourceAccounts.set(company, found);
    assignedLines.set(company, (assignedLines.get(company) ?? new Set()).add(`${row.EBELN}\0${row.EBELP}`));
  }
  for (const [company, lines] of assignedLines) sourceAccounts.get(company).assigned_lines = lines.size;
  return { committed, sourceAccounts: [...sourceAccounts.values()] };
}

const zeroShareMessage = 'Allocation: 1 PO line(s) in company S001 has an account line with no positive quantity share (QUANTITY split; rows positive 1 / zero 1 / negative 0 / blank 0; total weight positive; line conservation true)';

test('a deleted line with one explicit zero share and proven zero raw history builds with a zero_value_split LIST note', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, zeroNetHistory);
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  // Both account rows are kept, each allocated zero in both bases; no share split is inferred.
  const rows = built.lines.filter((r) => r.document_key === '4500000002' && r.line_key === '00010');
  const amounts = (basis) => rows.filter((r) => r.basis === basis).sort((a, b) => a.account_line.localeCompare(b.account_line))
    .map((r) => [r.account_line, r.amount]);
  assert.deepEqual(amounts('DOCUMENT'), [['01', '0.000'], ['02', '0.000']]);
  assert.deepEqual(amounts('LOCAL'), [['01', '0'], ['02', '0']]);
  // Both account rows still count in the independent coverage control.
  assert.deepEqual(built.coverage.filter((c) => c.company_code === 'S001')
    .map(({ source_line_count, account_row_count }) => [source_line_count, account_row_count]), [[5, 8]]);
  // A visible data-quality exception is recorded as a LIST note.
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'zero_value_split' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'zero_value_split', 1]]);
  const dataNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'allocation', outcome: 'LIST', reason: 'zero_value_split' }));
  assert.deepEqual(dataNotes.map((n) => [n.company_code, n.table_name, n.field_name, n.reason, Number(n.items)]),
    [['S001', 'EKKN', 'MENGE', 'zero_value_split', 1]]);
  const fallbackNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'allocation', reason: 'unclassified_fallback' }));
  assert.deepEqual(fallbackNotes, [], 'the exception has its own code, not unclassified_fallback');
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
});

test('a proven zero value line with two zero shares beside a positive share still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await zeroNetHistory(db, load_id);
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '0.000' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
    await db.run(cds.ql.INSERT.into('jod.raw.EKKN').entries([zeroShareEkkn(load_id, '03', '10.000', 'CC300')]));
  });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, 'Allocation: 1 PO line(s) in company S001 has an account line with no positive quantity share (QUANTITY split; rows positive 1 / zero 2 / negative 0 / blank 0; total weight positive; line conservation true)');
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id, document_key: '4500000002' })), []);
});

test('an invoice pair whose document legs offset but local legs do not still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
      zeroShareEkbe(load_id, { VGABE: '1', BELNR: '5000000941', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
      zeroShareEkbe(load_id, { VGABE: '2', BELNR: '5100000941', SHKZG: 'H', WRBTR: '200.00', DMBTR: '1.00', BPMNG: '20.000', MENGE: '20.000' }),
    ]));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.history_settled, deleted.received_document, deleted.received_local,
    deleted.invoiced_document, deleted.invoiced_local], ['N', '0.000', '0', '0.000', '100']);
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, zeroShareMessage);
});

test('the zero_value_split record carries the chosen split field for PERCENT and VALUE', async (t) => {
  for (const [label, mutate, expectedField, rowCount] of [
    ['PERCENT', async (db, load_id) => {
      await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ VPROZ: '60.0' })
        .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
      await db.run(cds.ql.INSERT.into('jod.raw.EKKN').entries([
        { ...zeroShareEkkn(load_id, '03', '0.000', 'CC300'), VPROZ: '40.0' },
      ]));
    }, 'VPROZ', 6],
    ['VALUE', async (db, load_id) => {
      await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '0.000' })
        .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010' }));
      await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ NETWR: '10.00' })
        .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
    }, 'NETWR', 4],
  ]) {
    const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
      await zeroNetHistory(db, load_id);
      await mutate(db, load_id);
    });
    const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
    const run_id = `00000000-0000-4000-8000-00000000000${label === 'PERCENT' ? '1' : '2'}`;
    const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts, run_id);
    const rows = built.lines.filter((r) => r.document_key === '4500000002' && r.line_key === '00010');
    assert.equal(rows.length, rowCount, label);
    assert.ok(rows.every((r) => r.amount === '0.000' || r.amount === '0'), label);
    const dataNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
      .where({ load_id, measure: 'allocation', outcome: 'LIST', reason: 'zero_value_split' }));
    assert.deepEqual(dataNotes.map((n) => [n.table_name, n.field_name, Number(n.items)]),
      [['EKKN', expectedField, 1]], label);
    const problems = await db.run(cds.ql.SELECT.from('jod.load.RunProblems')
      .where({ run_id, measure: 'allocation', code: 'zero_value_split' }));
    assert.deepEqual(problems.map((p) => [p.table_name, p.field_name, p.outcome]),
      [['EKKN', expectedField, 'LIST']], label);
  }
});

test('a history with only one leg (receipts or invoices) gives N and refuses', async (t) => {
  for (const [label, mutate] of [
    ['receipts only', async (db, load_id) => {
      await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002', VGABE: '2' }));
      await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
        zeroShareEkbe(load_id, { VGABE: '1', BELNR: '5000000951', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
      ]));
    }],
    ['invoices only', async (db, load_id) => {
      await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002', VGABE: '1' }));
      await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
        zeroShareEkbe(load_id, { VGABE: '2', BELNR: '5100000951', SHKZG: 'H', WRBTR: '200.00', DMBTR: '2.00', BPMNG: '20.000', MENGE: '20.000' }),
      ]));
    }],
  ]) {
    const { db, load_id } = await zeroShareDeletedLoad(t, mutate);
    const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
    const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
    assert.deepEqual([deleted.history_settled, deleted.consumed_document, deleted.consumed_local], ['N', '0.000', '0'], label);
    const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
    assert.equal(error.message, zeroShareMessage, label);
  }
});

test('a negative raw history leg that only floors to zero still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002' }));
    await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
      zeroShareEkbe(load_id, { VGABE: '1', BELNR: '5000000911', SHKZG: 'H', BPMNG: '20.000', MENGE: '20.000' }),
    ]));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.item_state, deleted.consumed_document, deleted.consumed_local, deleted.history_settled],
    ['DELETED', '0.000', '0', 'N']);
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, zeroShareMessage);
});

test('a raw history value that only rounds to zero still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await db.run(cds.ql.UPDATE('jod.raw.EKPO').set({ NETPR: '0.01' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010' }));
    await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002' }));
    // 0.001 BHD * 0.001 quantity = 0.000001 BHD raw: displays as 0.000, but is not exactly zero.
    await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
      zeroShareEkbe(load_id, { VGABE: '1', BELNR: '5000000921', SHKZG: 'S', BPMNG: '0.001', MENGE: '0.001' }),
    ]));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.consumed_document, deleted.consumed_local, deleted.history_settled], ['0.000', '0', 'N']);
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, zeroShareMessage);
});

test('a deleted line with no history still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002' }));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.consumed_document, deleted.consumed_local, deleted.history_settled], ['0.000', '0', '']);
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, zeroShareMessage);
});

test('a nonzero receipt or invoice history leg still refuses', async (t) => {
  for (const [label, event] of [
    ['receipt', { VGABE: '1', BELNR: '5000000931', SHKZG: 'S', BPMNG: '20.000', MENGE: '20.000' }],
    ['invoice', { VGABE: '2', BELNR: '5100000931', SHKZG: 'S', WRBTR: '200.00', DMBTR: '2.00', BPMNG: '20.000', MENGE: '20.000' }],
  ]) {
    const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
      await db.run(cds.ql.DELETE.from('jod.raw.EKBE').where({ load_id, EBELN: '4500000002' }));
      await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([zeroShareEkbe(load_id, event)]));
    });
    const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
    const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
    assert.equal(deleted.history_settled, 'N', label);
    const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
    assert.equal(error.message, zeroShareMessage, label);
  }
});

test('a negative share on a proven zero value line still refuses with the same aggregate diagnostic', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await zeroNetHistory(db, load_id);
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '-10.000' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '01' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '20.000' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
  });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, 'Allocation: 1 PO line(s) in company S001 has an account line with no positive quantity share (QUANTITY split; rows positive 1 / zero 0 / negative 1 / blank 0; total weight positive; line conservation true)');
  assert.ok(!error.message.includes('4500000002') && !error.message.includes('00010'));
});

test('a blank share on a proven zero value line still refuses via the named blank-amount path', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await zeroNetHistory(db, load_id);
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: null })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '01' }));
  });
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.ok(error instanceof RunProblem, `expected a RunProblem, got ${error?.name}: ${error?.message}`);
  assert.equal(error.code, 'blank_amount_text');
  assert.deepEqual([error.records[0].company_code, error.records[0].field_name, error.records[0].document, error.records[0].item],
    ['S001', 'MENGE', '4500000002', '00010-01']);
});

test('a non-deleted line with zero net history is allowed by the weight rule and listed as zero_share_assignment', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await zeroNetHistory(db, load_id);
    await db.run(cds.ql.UPDATE('jod.raw.EKPO').set({ LOEKZ: null })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010' }));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const active = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([active.item_state, active.history_settled], ['ACTIVE', '']);
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000002' && r.line_key === '00010');
  const amounts = (basis) => rows.filter((r) => r.basis === basis)
    .sort((a, b) => a.account_line.localeCompare(b.account_line)).map((r) => [r.account_line, r.amount]);
  assert.deepEqual(amounts('DOCUMENT'), [['01', '0.000'], ['02', '50.000']]);
  assert.deepEqual(amounts('LOCAL'), [['01', '0'], ['02', '500']]);
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'zero_value_split' })), []);
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'zero_share_assignment' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'zero_share_assignment', 1]]);
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
});

// --- Approved rule: explicit zero share beside positive shares on an ACTIVE line (IE01 kept-load shape) ---
async function onlyPurchasingLine(db, load_id, ebeln) {
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'X' }).where({ load_id, MANDT: '300' }));
  await db.run(cds.ql.UPDATE('jod.raw.EKKO').set({ BSTYP: 'F' }).where({ load_id, MANDT: '300', EBELN: ebeln }));
}

test('an active IE01-shape line with percentage weights 0/0 allocates all value to the positive quantity row', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await onlyPurchasingLine(db, load_id, '4500000002');
    await db.run(cds.ql.UPDATE('jod.raw.EKPO').set({ LOEKZ: null })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '0.000', VPROZ: '0.0', NETWR: '0.00' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '01' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '1.000', VPROZ: '0.0', NETWR: '500.00' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
    // Every history posting sits on the positive account row.
    await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ ZEKKN: '02' })
      .where({ load_id, EBELN: '4500000002', EBELP: '00010' }));
  });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  assert.deepEqual(committed.map((r) => [r.company_code, r.basis, r.currency, r.lines, r.total]), [
    ['S001', 'DOCUMENT', 'BHD', 1, '50.000'],
    ['S001', 'LOCAL', 'JPY', 1, '500'],
  ]);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000002' && r.line_key === '00010');
  const amounts = (basis) => rows.filter((r) => r.basis === basis).sort((a, b) => a.account_line.localeCompare(b.account_line))
    .map((r) => [r.account_line, r.amount]);
  assert.deepEqual(amounts('DOCUMENT'), [['01', '0.000'], ['02', '50.000']]);
  assert.deepEqual(amounts('LOCAL'), [['01', '0'], ['02', '500']]);
  // Both account rows are kept in the account-row counts.
  assert.deepEqual(built.coverage.map(({ company_code, source_line_count, account_row_count }) =>
    [company_code, source_line_count, account_row_count]), [['S001', 1, 2]]);
  // A zero_share_assignment LIST exception is recorded.
  const ledgerNotes = await db.run(cds.ql.SELECT.from('jod.core.LedgerNotes')
    .where({ load_id, measure: 'allocation', reason: 'zero_share_assignment' }));
  assert.deepEqual(ledgerNotes.map((n) => [n.company_code, n.reason, Number(n.items)]),
    [['S001', 'zero_share_assignment', 1]]);
  const dataNotes = await db.run(cds.ql.SELECT.from('jod.core.DataNotes')
    .where({ load_id, measure: 'allocation', outcome: 'LIST', reason: 'zero_share_assignment' }));
  assert.deepEqual(dataNotes.map((n) => [n.company_code, n.table_name, n.field_name, Number(n.items)]),
    [['S001', 'EKKN', 'MENGE', 1]]);
  // Planned totals reconcile: the staged DOCUMENT and LOCAL groups equal the supplied source totals.
  const staged = await stageAllocation(db, load_id, built);
  assert.equal(staged.status, 'checked');
  const coverage = await db.run(cds.ql.SELECT.from('jod.mart.AllocationCoverage').where({ version: staged.version }));
  assert.deepEqual(coverage.map((r) => [r.company_code, Number(r.source_line_count), Number(r.account_row_count)]),
    [['S001', 1, 2]]);
  const groups = await db.run(cds.ql.SELECT.from('jod.mart.AllocationGroups').where({ version: staged.version }));
  assert.deepEqual(groups.map((g) => [g.basis, g.currency, Number(g.source_line_count), Number(g.allocated_share_count),
    String(g.source_total), String(g.allocated_total)]).sort(), [
    ['DOCUMENT', 'BHD', 1, 2, '50.000000000', '50.000000000'],
    ['LOCAL', 'JPY', 1, 2, '500.000000000', '500.000000000'],
  ]);
});

test('a zero-share active line admits a blank-GL WBS row at the canonical gate and carries the WBS', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await onlyPurchasingLine(db, load_id, '4500000002');
    await db.run(cds.ql.UPDATE('jod.raw.EKPO').set({ LOEKZ: null })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '0.000', VPROZ: '0.0', NETWR: '0.00',
      KOSTL: '', PS_PSP_PNR: 'P-300-01', SAKTO: '' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '01' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKKN').set({ MENGE: '1.000', VPROZ: '0.0', NETWR: '500.00' })
      .where({ load_id, MANDT: '300', EBELN: '4500000002', EBELP: '00010', ZEKKN: '02' }));
    await db.run(cds.ql.UPDATE('jod.raw.EKBE').set({ ZEKKN: '02' })
      .where({ load_id, EBELN: '4500000002', EBELP: '00010' }));
  });
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  const rows = built.lines.filter((r) => r.document_key === '4500000002' && r.line_key === '00010');
  const zero = rows.find((r) => r.account_line === '01' && r.basis === 'DOCUMENT');
  assert.ok(zero);
  assert.deepEqual([zero.amount, zero.cost_center, zero.wbs_element, zero.gl_account], ['0.000', '', 'P-300-01', '']);
  const amounts = (basis) => rows.filter((r) => r.basis === basis).sort((a, b) => a.account_line.localeCompare(b.account_line))
    .map((r) => [r.account_line, r.amount]);
  assert.deepEqual(amounts('DOCUMENT'), [['01', '0.000'], ['02', '50.000']]);
  assert.deepEqual(amounts('LOCAL'), [['01', '0'], ['02', '500']]);
  for (const group of built.groups) assert.equal(group.source_total, group.allocated_total);
  const [stored] = await db.run(cds.ql.SELECT.from('jod.core.AllocationLines')
    .where({ load_id, document_key: '4500000002', line_key: '00010', basis: 'DOCUMENT', account_line: '01' }));
  assert.deepEqual([stored.wbs_element, stored.gl_account], ['P-300-01', '']);
});

test('a deleted line with a nonzero invoice posting on its zero-share row still refuses', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await zeroNetHistory(db, load_id);
    await db.run(cds.ql.INSERT.into('jod.raw.EKBE').entries([
      zeroShareEkbe(load_id, { ZEKKN: '01', VGABE: '2', BELNR: '5100000961', SHKZG: 'S',
        WRBTR: '100.00', DMBTR: '1.00', BPMNG: '10.000', MENGE: '10.000' }),
    ]));
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.item_state, deleted.history_settled], ['DELETED', 'N']);
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', [], []));
  assert.equal(error.message, zeroShareMessage);
  assert.deepEqual(await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id, document_key: '4500000002' })), []);
});

test('a deleted proven-zero line reconciles zero consumed totals in both bases', async (t) => {
  const { db, load_id } = await zeroShareDeletedLoad(t, async (db, load_id) => {
    await onlyPurchasingLine(db, load_id, '4500000002');
    await zeroNetHistory(db, load_id);
  });
  const { ledgerLines } = await openLedgerInput(db, load_id, '2026');
  const deleted = ledgerLines.find((line) => line.document_key === '4500000002' && line.line_key === '00010');
  assert.deepEqual([deleted.item_state, deleted.consumed_document, deleted.consumed_local], ['DELETED', '0.000', '0']);
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  assert.deepEqual(committed.map((r) => [r.company_code, r.basis, r.currency, r.lines, r.total]), [
    ['S001', 'DOCUMENT', 'BHD', 1, '0.000'],
    ['S001', 'LOCAL', 'JPY', 1, '0'],
  ]);
  const built = await buildAllocationFromLoad(db, load_id, '2026', committed, sourceAccounts);
  assert.deepEqual(built.groups.map((g) => [g.basis, g.currency, g.source_line_count, g.allocated_share_count,
    g.source_total, g.allocated_total]).sort(), [
    ['DOCUMENT', 'BHD', 1, 2, '0.000000000', '0.000000000'],
    ['LOCAL', 'JPY', 1, 2, '0.000000000', '0.000000000'],
  ]);
  const staged = await stageAllocation(db, load_id, built);
  assert.equal(staged.status, 'checked');
  const martGroups = await db.run(cds.ql.SELECT.from('jod.mart.AllocationGroups').where({ version: staged.version }));
  assert.deepEqual(martGroups.map((g) => [g.basis, String(g.source_total), String(g.allocated_total)]).sort(), [
    ['DOCUMENT', '0.000000000', '0.000000000'],
    ['LOCAL', '0.000000000', '0.000000000'],
  ]);
});

test('a company whose count of account-assigned lines differs from the source is refused by name and nothing is built (AUD-09)', async (t) => {
  const { db, load_id } = await purchasingEkkn(t, []);
  const { committed, sourceAccounts } = await allocationSourceControls(db, load_id);
  const [first, ...others] = sourceAccounts;
  const controls = [{ ...first, assigned_lines: first.assigned_lines + 1 }, ...others];
  const error = await allocationRejection(buildAllocationFromLoad(db, load_id, '2026', committed, controls));
  assert.equal(error.message, `Allocation: lines with account assignment differ from the source for: ${first.company_code}`);
  assertNoKeysOrSharesLeak(error.message);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.AllocationLines').where({ load_id }))).length, 0);
  assert.equal((await db.run(cds.ql.SELECT.from('jod.core.AllocationCoverage').where({ load_id }))).length, 0);
});
