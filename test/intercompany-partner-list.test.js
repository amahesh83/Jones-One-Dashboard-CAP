// The group partner list: admins only, replaced as a whole from a CSV file, refused as a whole when a line is wrong,
// and every change audited. The numbers and company codes here are made up.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { parsePartnerList, partnerListVersion } from '../srv/intercompany-partner-list.ts';
import { addUser, startServer } from './server.js';

const claim = { roles: ['DASH_Viewer', 'DASH_Admin'] }; // claims that must count for nothing
const { db, call, stop } = await startServer({ root: claim, viewer: claim, tech: claim, nobody: claim }, { access: 'table' });
after(stop);
await addUser(db, 'root', 'admin');
await addUser(db, 'viewer', 'viewer');
await addUser(db, 'tech', 'technical');

const HEAD = 'side,number,company,state';
const file = (...rows) => [HEAD, ...rows].join('\r\n');
const upload = (user, csv) => call(user, 'intercompany-partner-list/upload', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv }),
});
const list = async () => (await call('root', 'intercompany-partner-list/list()')).body.value;
const audit = () => db.run(cds.ql.SELECT.from('jod.audit.Events').where({ action: 'config' }).orderBy('at'));
const FIRST = file('SUPPLIER,700001,ZA01,CONFIRMED', 'customer,zzz2,,proposed', 'SUPPLIER,700003,,OUTSIDE');

test('only an admin may read or replace the list', async () => {
  for (const user of ['viewer', 'tech', 'nobody']) {
    assert.equal((await call(user, 'intercompany-partner-list/list()')).status, 403, user);
    assert.equal((await upload(user, FIRST)).status, 403, user);
  }
  assert.equal((await upload(null, FIRST)).status, 401);
  assert.deepEqual(await list(), []);
  assert.deepEqual(await audit(), []);
});

test('a file replaces the list, keeps who changed what, and is audited without the numbers', async () => {
  const first = (await upload('root', FIRST)).body;
  assert.deepEqual([first.added, first.changed, first.removed], [3, 0, 0]);
  const rows = await list();
  assert.deepEqual(rows.map((row) => [row.side, row.number, row.company, row.state, row.changed_by]), [
    ['CUSTOMER', 'ZZZ2', '', 'PROPOSED', 'root'],
    ['SUPPLIER', '0000700001', 'ZA01', 'CONFIRMED', 'root'],
    ['SUPPLIER', '0000700003', '', 'OUTSIDE', 'root'],
  ]);
  assert.equal(first.version, partnerListVersion(rows));

  await db.run(cds.ql.UPDATE('jod.settings.IntercompanyPartnerList').set({ changed_by: 'earlier' }));
  const second = (await upload('root', file('SUPPLIER,700001,ZB01,CONFIRMED', 'CUSTOMER,ZZZ2,,PROPOSED', 'CUSTOMER,700004,ZA01,CONFIRMED'))).body;
  assert.deepEqual([second.added, second.changed, second.removed], [1, 1, 1]);
  assert.notEqual(second.version, first.version);
  assert.deepEqual((await list()).map((row) => [row.number, row.changed_by]),
    [['0000700004', 'root'], ['ZZZ2', 'earlier'], ['0000700001', 'root']]);

  const events = await audit();
  assert.equal(events.length, 2);
  assert.equal(events[1].subject, 'intercompany-partner-list');
  assert.ok(!/70000|ZZZ2|ZA01|ZB01/.test(events.map((event) => event.filter).join()), 'counts and versions only');
});

test('a note is kept, with its commas, and does not change which version a report was built with', async () => {
  const noted = [`${HEAD},evidence`, 'SUPPLIER,700001,ZA01,CONFIRMED,"named so, and confirmed ""by hand"""', 'CUSTOMER,700002,,PROPOSED,'];
  const rows = parsePartnerList(noted.join('\n'));
  assert.deepEqual(rows.map((row) => row.evidence), ['named so, and confirmed "by hand"', '']);
  const bare = parsePartnerList(file('SUPPLIER,700001,ZA01,CONFIRMED', 'CUSTOMER,700002,,PROPOSED'));
  assert.equal(partnerListVersion(rows), partnerListVersion(bare));
  assert.equal(partnerListVersion([]), '');
});

test('a file with one wrong line changes nothing and names the line, not what it holds', async () => {
  const before = await list();
  const good = 'SUPPLIER,700001,ZA01,CONFIRMED';
  for (const [csv, line] of [
    ['', 1], ['number,side,company,state\n' + good, 1], [HEAD, 2], [file(good, 'VENDOR,700009,ZA01,CONFIRMED'), 3],
    [file('SUPPLIER,70-0009,ZA01,CONFIRMED'), 2], [file('SUPPLIER,70000900009,ZA01,CONFIRMED'), 2],
    [file('SUPPLIER,700009,ZA001,CONFIRMED'), 2], [file('SUPPLIER,700009,ZA01,MAYBE'), 2],
    [file('SUPPLIER,700009,ZA01,OUTSIDE'), 2], [file(good, 'SUPPLIER,0000700001,,PROPOSED'), 3],
    [file('SUPPLIER,700009,ZA01'), 2], [file('SUPPLIER,700009,ZA01,CONFIRMED,note'), 2],
  ]) {
    const { status, body } = await upload('root', csv);
    assert.equal(status, 400, csv);
    assert.match(body.error.message, new RegExp(`^Line ${line}: `), csv);
    assert.ok(!/700009|VENDOR|MAYBE/.test(body.error.message), csv);
  }
  assert.deepEqual(await list(), before);
});
