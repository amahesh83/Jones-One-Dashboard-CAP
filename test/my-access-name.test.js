// myAccess givenName, familyName and displayName (AUD-44): the profile circle shows the signed-in person's own
// initials. The name comes from that person's sign-in only and is never made up.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { ownName } from '../srv/companies-service.ts';
import { addUser, startServer } from './server.js';

const person = (attr) => ({ roles: ['DASH_Viewer'], attr });
const users = {
  'ann@example.test': person({ givenName: ' Ann ', familyName: 'Byrne', email: 'ann@example.test' }),
  'bo@example.test': person({ givenName: 'Bo', familyName: 'Lund', email: 'bo@example.test' }),
  // What the sign-in service fills in when the identity provider sends an address and no name.
  'mail.only@example.test': person({ givenName: 'mail.only', familyName: 'example.test', email: 'mail.only@example.test' }),
  'no.name@example.test': person({ email: 'no.name@example.test' }),
};
const { db, call, stop } = await startServer(users, { access: 'table' });
after(stop);
for (const id of Object.keys(users)) await addUser(db, id, 'viewer');

const nameOf = async (user) => {
  const { status, body } = await call(user, 'companies/myAccess()');
  assert.equal(status, 200, JSON.stringify(body));
  return [body.givenName, body.familyName, body.displayName];
};

test('each caller gets their own first and last name, first name first', async () => {
  assert.deepEqual(await nameOf('ann@example.test'), ['Ann', 'Byrne', 'Ann Byrne']);
  assert.deepEqual(await nameOf('bo@example.test'), ['Bo', 'Lund', 'Bo Lund']);
});

test('a sign-in with an address and no name gives no name', async () => {
  assert.deepEqual(await nameOf('mail.only@example.test'), [null, null, null]);
  assert.deepEqual(await nameOf('no.name@example.test'), [null, null, null]);
});

test('a name is never made from an address or a sign-in id', () => {
  const read = (attr) => ownName({ id: 'someone', attr }).displayName;
  // Only one of the two was missing at the identity provider.
  assert.equal(read({ givenName: 'Ann', familyName: 'example.test', email: 'ann.byrne@example.test' }), 'Ann');
  assert.equal(read({ givenName: 'ann.byrne', familyName: 'Byrne', email: 'ann.byrne@example.test' }), 'Byrne');
  // A real first name that is also the address before the @ stays.
  assert.equal(read({ givenName: 'Ann', familyName: 'Byrne', email: 'Ann@example.test' }), 'Ann Byrne');
  assert.equal(read({ givenName: 'ann@example.test', familyName: '  ', logonName: 'ann@example.test' }), null);
  assert.equal(read({ givenName: 7, familyName: null }), null);
  assert.equal(read(undefined), null);
  assert.equal(ownName({ id: 'system', _is_privileged: true, attr: { givenName: 'Ann' } }).displayName, null);
  assert.equal(ownName(undefined).displayName, null);
});
