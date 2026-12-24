// The report of one load is kept only when its totals tie to its lines. The made-up case of parity/intercompany.
import assert from 'node:assert/strict';
import test from 'node:test';
import cds from '@sap/cds';
import { calculate } from '../parity/intercompany/calculate.js';
import { readCase } from '../parity/intercompany/read.js';
import { storeIntercompany, tieProblems } from '../srv/core-intercompany.ts';

const model = await cds.load('db');
const { SELECT } = cds.ql;
const database = () => cds.deploy(model).to({ kind: 'sqlite', credentials: { url: ':memory:' } });
const result = () => calculate(readCase().input);
const TABLES = ['IntercompanyLines', 'IntercompanyAccounts', 'IntercompanyLinks', 'IntercompanyPairs', 'IntercompanyPoints',
  'IntercompanyExcluded'];
const counts = (db, load_id) => Promise.all(TABLES.map(async (table) =>
  (await db.run(SELECT.from(`jod.core.${table}`).where({ load_id }))).length));

test('every line, account, link, pair, point and excluded item of the case is kept once', async () => {
  const db = await database();
  const calculated = result();
  await storeIntercompany(db, 'made-up-load', calculated);
  assert.deepEqual(await counts(db, 'made-up-load'), [calculated.lines.length, calculated.accounts.length, calculated.links.length,
    calculated.pairs.length, calculated.points.length + calculated.unconfirmed_accounts.length, calculated.excluded.length]);

  const lines = await db.run(SELECT.from('jod.core.IntercompanyLines').where({ load_id: 'made-up-load' }).orderBy('line_no'));
  const linked = lines.find((line) => line.company_code === 'ZA01' && line.document_number === '1900000002');
  assert.equal(linked.match_label, 'REFERENCE');
  const [link] = await db.run(SELECT.from('jod.core.IntercompanyLinks').where({ load_id: 'made-up-load', link_no: linked.link_no }));
  assert.equal(Number(link.difference), 200);
  assert.ok(lines.every((line) => line.eur_eurx === null && line.eur_m === null && line.eur_p === null), 'no EUR amount yet');

  await assert.rejects(storeIntercompany(db, 'made-up-load', result()), /already been built/);
});

test('a total that does not tie to its lines keeps nothing, and the message holds no amount', async () => {
  assert.deepEqual(tieProblems(result()), []);
  const breaks = [
    ['accounts', (value) => { value.accounts[0].amount = '0.01'; }, /^accounts of \S+ \S+ \S+ do not add up$/],
    ['pair', (value) => { value.pairs.find((pair) => pair.bought !== null).bought = '0.01'; }, /^pair \S+ \S+ \S+ does not tie/],
    ['missing side', (value) => { value.pairs.find((pair) => pair.sold === null).sold = '0.00'; }, /^pair /],
    ['link', (value) => { value.links.find((row) => row.difference !== null).difference = '0.01'; }, /^link of \S+ \S+ does not tie/],
  ];
  for (const [name, change, message] of breaks) {
    const broken = result();
    change(broken);
    const problems = tieProblems(broken);
    assert.ok(problems.length >= 1 && problems.every((problem) => !problem.includes('0.01')), name);
    assert.ok(problems.some((problem) => message.test(problem)), `${name}: ${problems}`);
    const db = await database();
    await assert.rejects(storeIntercompany(db, 'made-up-load', broken), /do not tie/);
    assert.deepEqual(await counts(db, 'made-up-load'), [0, 0, 0, 0, 0, 0], name);
  }
});
