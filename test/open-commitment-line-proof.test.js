// The line proof of docs/drill-down-pilot-contract.md (P8, section 2.1) and the kept result: the swapped-amount and
// line-proof cases of its section 8, on the hand-written pair of detail-fixture.js. Synthetic data only.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import cds from '@sap/cds';
import { compared, failedCondition, forgetProofs, proofFor, proveLines } from '../srv/open-commitment-detail-check.ts';
import { db, ORDERS, published } from './detail-fixture.js';

const { INSERT, SELECT } = cds.ql;
// Fully invoiced at a local value below its order: nothing open on the document basis, 50 open on the local one.
const H = { document_key: 'H', company_code: 'S001', currency: 'USD', document_date: '2025-12-20', age_days: 11,
  bucket: '0-30', open: 100, invoiced: 150 };

const perRequest = (load, over = {}) => failedCondition(db, { ...load.clicked, ...over });
const proven = async (load, options) => (await proveLines(db, load.clicked, options)).failed;
/** Each of the two lines takes the other's value of the field. */
async function swap(load, first, second, field) {
  const [a, b] = [await load.lineOf(first), await load.lineOf(second)];
  assert.notEqual(Number(a[field]), Number(b[field]), 'a swap must change something');
  await load.line(first, { [field]: b[field] });
  await load.line(second, { [field]: a[field] });
}
/** P1 to P7 hold on every basis and currency asked, and the proof does not. */
async function onlyTheProofSees(load, message) {
  for (const over of [{}, { basis: 'LOCAL', currency: 'GBP' }]) assert.equal(await perRequest(load, over), null, message);
  assert.equal(await proven(load), 'P8', message);
}

test('an unchanged pair is proven, in one batch or several, also where most order lines have nothing open', async () => {
  assert.equal(await proven(await published([...ORDERS, H])), null);
  const closed = Array.from({ length: 30 }, (_, i) => ({ ...H, document_key: `Z${100 + i}`, open: 0, invoiced: undefined }));
  const load = await published([...ORDERS, ...closed]);
  for (const batch of [1, 2, 7, 500]) {
    assert.deepEqual(await proveLines(db, load.clicked, { batch }), { failed: null, lines: 36 }, `batch ${batch}`);
  }
});

test('two different amounts swapped inside one band pass P1 to P7 and are seen by the proof', async () => {
  const load = await published();
  await swap(load, 'A', 'F', 'open_document');
  await swap(load, 'A', 'F', 'open_local');
  await onlyTheProofSees(load);
});

test('a zero and a non-zero amount swapped on one basis only are seen, on either basis', async () => {
  for (const field of ['open_document', 'open_local']) {
    const load = await published([...ORDERS, H]);
    await swap(load, 'H', 'F', field);
    await onlyTheProofSees(load, field);
  }
});

test('a line and an equal return missing from the lines, the counts and the groups alike are seen', async () => {
  const whole = await published();
  const load = await published(ORDERS);
  // As if the build had never met C and D: every published figure agrees with the four lines left.
  await load.drop('jod.core.CommitmentAgeingLines', { document_key: { in: ['C', 'D'] } });
  await load.change('jod.core.CommitmentAgeingCoverage', { included_lines: 4 }, { company_code: 'S001' });
  const usd = { company_code: 'S001', currency: 'USD', basis: 'DOCUMENT', bucket: '0-30' };
  await load.change('jod.core.CommitmentAgeingGroups', { lines: 2 }, usd);
  await load.change('jod.core.CommitmentAgeingGroups', { lines: 3 }, { ...usd, basis: 'LOCAL', currency: 'GBP' });
  await onlyTheProofSees(load);
  assert.equal(await proven(whole), null);
});

test('a stored line that the rules leave out, or the ledger lists or refuses, is not proven', async () => {
  for (const [name, entity, set] of [
    ['no invoice expected', 'jod.raw.EKPO', { REPOS: '' }],
    ['deleted', 'jod.raw.EKPO', { LOEKZ: 'L' }],
    ['finally invoiced', 'jod.raw.EKPO', { EREKZ: 'X' }],
    ['listed: no rate on the order', 'jod.raw.EKKO', { WKURS: 0 }],
    ['refused: an indicator that cannot be read', 'jod.raw.EKPO', { LOEKZ: 'Z' }],
    ['another net value in RAW', 'jod.raw.EKPO', { NETWR: '100.01' }],
  ]) {
    const load = await published();
    await load.change(entity, set, { EBELN: 'A' });
    assert.equal(await proven(load), 'P8', name);
  }
});

test('the population is the orders of the load\'s year, walked from RAW', async () => {
  // A line of the company that was never stored.
  const missed = await published();
  await db.run(INSERT.into('jod.raw.EKPO').entries({ load_id: missed.load_id, source: 'synthetic', MANDT: '300',
    EBELN: 'B', EBELP: '00020', NETWR: '5', NETPR: '5', PEINH: 1, LOEKZ: '', RETPO: '', ELIKZ: '', EREKZ: '', REPOS: 'X' }));
  for (const batch of [1, 3, 500]) assert.equal(await proven(missed, { batch }), 'P8', `batch ${batch}`);

  // An order of another year is not walked: it may be open in RAW, but a stored line for it fails.
  const older = { ...H, document_key: 'Y', invoiced: undefined, document_date: '2024-12-20', age_days: 376, bucket: '91+' };
  const unpublished = await published([...ORDERS, { ...older, open: 0 }]);
  assert.equal(await proven(unpublished), null);
  const stored = await published([...ORDERS, older]);
  assert.equal(await perRequest(stored), null);
  assert.equal(await proven(stored), 'P8');

  const unknown = await published();
  await unknown.drop('jod.load.LoadHeader', {});
  assert.equal(await proven(unknown), 'P8', 'the year of the load is not known');
});

// Through the ledger each line asked for is valued, listed or refused, and the key of TCURF keeps two rates of one date
// out of a load, so the case is made on the comparison itself.
test('a line the ledger gives no outcome for is not proven', () => {
  const rules = { categories: ['PO'], included_states: ['ACTIVE'] };
  const none = { lines: [], excluded: [], refused: [], tooMuchHistory: false };
  assert.equal(compared(0, [], [none], rules), 0);
  assert.equal(compared(1, [], [none], rules), null);
});

test('a batch with too much history is halved, and one line over the limit is not proven', async () => {
  const two = [...ORDERS, H, { ...H, document_key: 'I' }];
  assert.equal(await proven(await published(two), { historyLimit: 1 }), null);
  const load = await published([...ORDERS, H]);
  await db.run(INSERT.into('jod.raw.EKBE').entries({ load_id: load.load_id, source: 'synthetic', MANDT: '300', EBELN: 'H',
    EBELP: '00010', ZEKKN: '00', VGABE: '2', GJAHR: '2025', BELNR: '5100000099', BUZEI: '0001', BUDAT: '20251230',
    SHKZG: 'S', WAERS: 'USD', WRBTR: '0', DMBTR: '0', HSWAE: 'GBP', BPMNG: '0', MENGE: '0' }));
  assert.equal(await proven(load), null);
  assert.equal(await proven(load, { historyLimit: 1 }), 'P8');
});

const ask = (load, options) => proofFor(db, load.clicked, options);
// For the cases that hold a proof: a mistake in one must fail it, not leave the whole run waiting.
const HELD = { timeout: 120_000 };
const ran = async (proof) => {
  await proof.done;
  return proof.outcome();
};

test('one proof serves every request of its key until something in the key changes', async (t) => {
  forgetProofs();
  const load = await published();
  const [first, second] = await Promise.all([ask(load), ask(load)]);
  assert.equal(first.done, second.done, 'two requests at once start one');
  assert.equal(first.outcome(), 'RUNNING', 'nothing may be answered while it runs');
  assert.equal(await ran(first), 'PASSED');

  // Kept: the rows are not read again, until the key changes.
  await load.change('jod.raw.EKPO', { NETWR: '1' }, { EBELN: 'A' });
  assert.equal(await ran(await ask(load)), 'PASSED');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 23 * 3_600_000 });
  assert.equal(first.outcome(), 'PASSED');
  t.mock.timers.setTime(Date.now() + 2 * 3_600_000);
  assert.equal(first.outcome(), 'NOT_FINISHED', 'a day later it no longer proves anything');
  assert.equal(await ran(await ask(load)), 'FAILED');
  t.mock.timers.reset();

  for (const [name, change] of [
    ['another loaded_at', () => load.change('jod.raw.Loads', { loaded_at: '2020-01-01T00:00:00Z' })],
    ['another coverage row', () => load.change('jod.core.CommitmentAgeingCoverage', { time_zone: 'Europe/Dublin' })],
  ]) {
    await load.change('jod.raw.EKPO', { NETWR: '100' }, { EBELN: 'A' });
    forgetProofs();
    assert.equal(await ran(await ask(load)), 'PASSED');
    await load.change('jod.raw.EKPO', { NETWR: '1' }, { EBELN: 'A' });
    await change();
    assert.equal(await ran(await ask(load)), 'FAILED', name);
  }
  const elsewhere = await published();
  assert.equal(await ran(await ask(elsewhere)), 'PASSED', 'another load has its own');
});

test('another Open Commitment version on the same load needs a proof of its own', async () => {
  forgetProofs();
  const load = await published();
  assert.equal(await ran(await ask(load)), 'PASSED');
  await load.change('jod.raw.EKPO', { NETWR: '1' }, { EBELN: 'A' });
  const { open } = load.clicked;
  const next = await proofFor(db, { ...load.clicked, open: { ...open, version: open.version + 1 } });
  assert.equal(await ran(next), 'FAILED');
  assert.equal(await ran(await ask(load)), 'PASSED', 'the first key keeps its own result');
});

test('a contradiction fails a passed proof at once, and a forgotten proof proves nothing', async () => {
  forgetProofs();
  const load = await published();
  const proof = await ask(load);
  assert.equal(await ran(proof), 'PASSED');
  proof.contradict();
  assert.equal(proof.outcome(), 'FAILED');
  assert.equal((await ask(load)).outcome(), 'FAILED', 'and stays failed for the next request');
  forgetProofs();
  assert.equal(proof.outcome(), 'NOT_FINISHED', 'as after a restart');
});

test('a run over the time limit, or stopped by an error, proves nothing and is tried again later', async (t) => {
  forgetProofs();
  const load = await published();
  const slow = await ask(load, { batch: 1, timeLimit: 0 });
  assert.equal(await ran(slow), 'NOT_FINISHED');
  assert.equal((await ask(load)).outcome(), 'NOT_FINISHED', 'not tried again at once');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 11 * 60_000 });
  assert.equal(await ran(await ask(load)), 'PASSED');
  t.mock.timers.reset();

  forgetProofs();
  const broken = await published();
  await db.run(`UPDATE jod_core_CommitmentAgeingCoverage SET categories = 'not a list' WHERE load_id = '${broken.load_id}'`);
  assert.equal(await ran(await ask(broken)), 'NOT_FINISHED');
  assert.equal(await ran(await ask(await published())), 'PASSED', 'the next one still runs');
});

test('the proof runs outside the request that asked for it, and logs no order or amount', async (t) => {
  forgetProofs();
  const lines = [];
  t.mock.method(cds.log('drill-down'), 'info', (...args) => lines.push(args.join(' ')));
  const load = await published();
  // The asking transaction is over before the proof has read its first row.
  const proof = await db.tx(async () => ask(load, { batch: 2 }));
  assert.equal(await ran(proof), 'PASSED');
  assert.equal((await db.run(SELECT.from('jod.raw.Loads').where({ load_id: load.load_id }))).length, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^line proof: company S001 PASSED, 6 lines, \d+ ms$/);
});

/**
 * The database for one proof. Its first transaction reads the rows of the key and goes through: `proofFor` answers
 * only after it. Each later one waits where `holds` answers true: before it is made, or with `after`, once its answer
 * is in hand. `reached` settles when the first one waits.
 */
function gated({ after, holds = () => true } = {}) {
  let keyed = false;
  let release;
  let arrive;
  const opened = new Promise((resolve) => { release = resolve; });
  const reached = new Promise((resolve) => { arrive = resolve; });
  const wait = () => { arrive(); return opened; };
  const tx = async (work) => {
    if (!keyed) {
      keyed = true;
      return db.tx(work);
    }
    if (!after) await wait();
    const result = await db.tx(work);
    if (after && holds(result)) await wait();
    return result;
  };
  return { release, reached, db: { run: (query) => db.run(query), tx } };
}

test('a proof is made on the rows its key was made from, whatever changes while it waits', HELD, async (t) => {
  forgetProofs();
  const load = await published();
  const gate = gated();
  t.after(gate.release);
  const proof = await proofFor(gate.db, load.clicked);
  await load.change('jod.core.CommitmentAgeingCoverage', { categories: '["CONTRACT"]' }, { company_code: 'S001' });
  gate.release();
  assert.equal(await ran(proof), 'PASSED');
  assert.equal(await ran(await ask(load)), 'FAILED', 'the changed row is another key, with a proof of its own');
});

test('a contradiction found while the proof runs stands when the run ends', HELD, async (t) => {
  forgetProofs();
  const load = await published();
  const gate = gated();
  t.after(gate.release);
  const proof = await proofFor(gate.db, load.clicked);
  await gate.reached;
  proof.contradict();
  gate.release();
  assert.equal(await ran(proof), 'FAILED');
});

test('work that ends after the time limit ended its run is not used', HELD, async (t) => {
  forgetProofs();
  const load = await published();
  // The last read of the proof, the count of stored lines, after which it asks for no more time.
  const gate = gated({ after: true, holds: (result) => result?.[0]?.lines !== undefined });
  t.after(gate.release);
  // The timer is run by hand, so that a slow machine cannot end the run before its work has got that far.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const proof = await proofFor(gate.db, load.clicked, { timeLimit: 3_600_000 });
  await gate.reached;
  t.mock.timers.tick(3_600_000);
  assert.equal(await ran(proof), 'NOT_FINISHED');
  t.mock.timers.reset();
  gate.release();
  await delay(100);
  assert.equal(proof.outcome(), 'NOT_FINISHED');
});

test('over 200 kept results, finished ones make room and one still running is never dropped', HELD, async (t) => {
  forgetProofs();
  t.mock.method(cds.log('drill-down'), 'info', () => {});
  const old = await ask(await published());
  assert.equal(await ran(old), 'PASSED');
  const load = await published();
  const gate = gated();
  t.after(gate.release);
  const running = await proofFor(gate.db, load.clicked);
  // Companies with no coverage row: each is a key of its own, waiting its turn behind the running one.
  const others = [];
  for (let i = 0; i < 200; i += 1) others.push(await proofFor(db, { ...load.clicked, company_code: `X${i}` }));
  assert.equal(old.outcome(), 'NOT_FINISHED', 'the finished one made room');
  assert.equal(running.outcome(), 'RUNNING');
  assert.equal(others[0].outcome(), 'RUNNING');
  gate.release();
  await others.at(-1).done;
  assert.equal(running.outcome(), 'PASSED');
});

test('proofs run one at a time: the next reads nothing until the one before has ended', HELD, async (t) => {
  forgetProofs();
  t.mock.method(cds.log('drill-down'), 'info', () => {});
  const [first, second] = [await published(), await published()];
  const gate = gated();
  t.after(gate.release);
  const held = await proofFor(gate.db, first.clicked);
  await gate.reached;
  let began = 0;
  const watched = { run: (query) => db.run(query), tx: (work) => { began += 1; return db.tx(work); } };
  const next = await proofFor(watched, second.clicked);
  await delay(200);
  assert.deepEqual([began, next.outcome()], [1, 'RUNNING'], 'only the rows of its key are read');
  gate.release();
  assert.equal(await ran(next), 'PASSED');
  assert.equal(held.outcome(), 'PASSED');
});

test('a read that never returns ends with the time limit, and the next proof still runs', HELD, async (t) => {
  forgetProofs();
  t.mock.method(cds.log('drill-down'), 'info', () => {});
  const [stuck, other] = [await published(), await published()];
  const gate = gated();
  t.after(gate.release);
  const proof = await proofFor(gate.db, stuck.clicked, { timeLimit: 500 });
  const next = await ask(other);
  assert.equal(await ran(proof), 'NOT_FINISHED');
  assert.equal(await ran(next), 'PASSED');
});
