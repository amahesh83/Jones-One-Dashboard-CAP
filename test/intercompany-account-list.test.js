// The intercompany account list: admins only, replaced as a whole from a CSV file, refused as a whole when a line is
// wrong, and every change audited. The charts and account numbers here are made up.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { listVersion, parseList } from '../srv/intercompany-account-list.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, viewer: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'tech', 'technical');

const HEAD = 'chart,account,nature,direction,state';
const file = (...rows) => [HEAD, ...rows].join('\r\n');
const upload = (user, csv) => call(user, 'intercompany-accounts/upload', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv }),
});
const list = async () => (await call('root', 'intercompany-accounts/list()')).body.value;
const audit = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'config' }).orderBy('at'));
const FIRST = file('CHRT,400000,GOODS_SERVICES,,PROPOSED', 'CHRT,800000,dividend,payable,confirmed', 'CHRT,CLR1,CLEARING,,PROPOSED');

test('only an admin may read or replace the list', async () => {
  for (const user of ['viewer', 'tech', 'nobody']) {
    assert.equal((await call(user, 'intercompany-accounts/list()')).status, 403, user);
    assert.equal((await upload(user, FIRST)).status, 403, user);
  }
  assert.equal((await upload(null, FIRST)).status, 401);
  assert.deepEqual(await list(), []);
  assert.deepEqual(await audit(), []);
});

test('a file replaces the list, keeps who changed what, and is audited without account numbers', async () => {
  const first = (await upload('root', FIRST)).body;
  assert.deepEqual([first.added, first.changed, first.removed], [3, 0, 0]);
  const rows = await list();
  assert.deepEqual(rows.map((row) => [row.chart, row.account, row.nature, row.direction, row.state, row.changed_by]), [
    ['CHRT', '0000400000', 'GOODS_SERVICES', '', 'PROPOSED', 'root'],
    ['CHRT', '0000800000', 'DIVIDEND', 'PAYABLE', 'CONFIRMED', 'root'],
    ['CHRT', 'CLR1', 'CLEARING', '', 'PROPOSED', 'root'],
  ]);
  assert.equal(first.version, listVersion(rows));

  await db.run(cds.ql.UPDATE('jod.settings.IntercompanyAccountList').set({ changed_by: 'earlier' }));
  const second = (await upload('root', file('CHRT,400000,GOODS_SERVICES,,CONFIRMED', 'CHRT,CLR1,CLEARING,,PROPOSED', 'CHRT,500000,OTHER,,PROPOSED'))).body;
  assert.deepEqual([second.added, second.changed, second.removed], [1, 1, 1]);
  assert.notEqual(second.version, first.version);
  assert.deepEqual((await list()).map((row) => [row.account, row.changed_by]),
    [['0000400000', 'root'], ['0000500000', 'root'], ['CLR1', 'earlier']]);

  const events = await audit();
  assert.equal(events.length, 2);
  assert.equal(events[1].subject, 'intercompany-account-list');
  assert.ok(!/400000|CHRT|CLR1/.test(events.map((event) => event.filter).join()), 'counts and versions only');

  // The same file again changes and records nothing.
  const again = (await upload('root', file('CHRT,500000,OTHER,,PROPOSED', 'CHRT,CLR1,CLEARING,,PROPOSED', 'CHRT,400000,GOODS_SERVICES,,CONFIRMED'))).body;
  assert.deepEqual([again.added, again.changed, again.removed, again.version], [0, 0, 0, second.version]);
  assert.equal((await audit()).length, 2);
});

test('a file with one wrong line changes nothing and names the line, not what it holds', async () => {
  const before = await list();
  const good = 'CHRT,400000,GOODS_SERVICES,,PROPOSED';
  for (const [csv, line] of [
    ['', 1], ['account,chart,nature,direction,state\n' + good, 1], [HEAD, 2], [file(good, 'CHRT,600000,SALARY,,PROPOSED'), 3],
    [file('CHRT,600000,DIVIDEND,,PROPOSED'), 2], [file('CHRT,600000,OTHER,PAYABLE,PROPOSED'), 2],
    [file('CHRT,600000,OTHER,,MAYBE'), 2], [file('CHART,600000,OTHER,,PROPOSED'), 2], [file('CHRT,6000-00,OTHER,,PROPOSED'), 2],
    [file(good, 'CHRT,0000400000,OTHER,,PROPOSED'), 3], [file('CHRT,600000,OTHER'), 2],
  ]) {
    const { status, body } = await upload('root', csv);
    assert.equal(status, 400, csv);
    assert.match(body.error.message, new RegExp(`^Line ${line}: `), csv);
    assert.ok(!/600000|SALARY|MAYBE/.test(body.error.message), csv);
  }
  assert.deepEqual(await list(), before);
  assert.equal(parseList(`\uFEFF${file(good)}\r\n\r\n`).length, 1, 'a byte order mark and empty last lines are read over');
});

test('the same account in two charts of accounts is two entries, each with its own nature', async () => {
  const { body } = await upload('root', file('CHRT,400000,GOODS_SERVICES,,PROPOSED', 'CHR2,400000,DIVIDEND,PAYABLE,PROPOSED'));
  const rows = await list();
  assert.deepEqual(rows.map((row) => [row.chart, row.account, row.nature, row.direction]), [
    ['CHR2', '0000400000', 'DIVIDEND', 'PAYABLE'],
    ['CHRT', '0000400000', 'GOODS_SERVICES', ''],
  ]);
  assert.equal(body.version, listVersion(rows));
  // Changing one chart leaves the entry of the other as it was.
  const next = (await upload('root', file('CHRT,400000,OTHER,,PROPOSED', 'CHR2,400000,DIVIDEND,PAYABLE,PROPOSED'))).body;
  assert.deepEqual([next.added, next.changed, next.removed], [0, 1, 0]);
  assert.deepEqual((await list()).map((row) => `${row.chart} ${row.nature}`), ['CHR2 DIVIDEND', 'CHRT OTHER']);
});

test('a list of the most accounts is small enough for the service to take', async () => {
  const rows = Array.from({ length: 5000 }, (_, at) => `CHRT,${1000000000 + at},GOODS_SERVICES,,PROPOSED`);
  const { status, body } = await upload('root', file(...rows));
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.added, 5000);
  assert.equal((await upload('root', file(...rows, 'CHRT,1,OTHER,,PROPOSED'))).status, 400);
});
