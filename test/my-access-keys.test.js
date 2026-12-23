// myAccess userKey and workspaceKey (#417): the screen files a person's saved preferences under them, so two
// people on one device must never get the same pair, and neither key may carry who the person is.
import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import {
  NUMBER_PREFERENCES_DEFAULTS, readNumberPreferences, writeNumberPreferences,
} from '../app/dashboard/preferences.js';
import { scopeFromAccessPayload } from '../app/dashboard/shell-preferences.js';
import { userKey } from '../srv/companies-service.ts';
import { addUser, grant, startServer } from './server.js';

const ALICE = 'alice@example.test';
const BOB = 'bob@example.test';
const claim = { roles: ['DASH_Viewer'] };
const { db, call, stop } = await startServer({ [ALICE]: claim, [BOB]: claim, off: claim }, { access: 'table' });
after(stop);
await addUser(db, ALICE, 'viewer');
await addUser(db, BOB, 'viewer');
await addUser(db, 'off', 'viewer', false);
await grant(db, ALICE, 'S001');
await grant(db, BOB, 'S001');

const mine = async (user) => {
  const { status, body } = await call(user, 'companies/myAccess()');
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};

function memoryStorage() {
  const items = new Map();
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
}

test('each person gets their own opaque key in one shared workspace', async () => {
  const alice = await mine(ALICE);
  const bob = await mine(BOB);
  assert.match(alice.userKey, /^[0-9a-f]{32}$/);
  assert.match(bob.userKey, /^[0-9a-f]{32}$/);
  assert.notEqual(alice.userKey, bob.userKey);
  assert.deepEqual([alice.workspaceKey, bob.workspaceKey], ['jones-one', 'jones-one']);
  assert.deepEqual(Object.keys(alice).filter((key) => !key.startsWith('@')).sort(), ['displayName', 'environment', 'familyName', 'givenName', 'roles', 'signInName', 'userKey', 'workspaceKey']);
  // The sign-in name is the one field that says who the person is (AUD-46): the caller's own, and nothing else may.
  assert.deepEqual([alice.signInName, bob.signInName], [ALICE, BOB]);
  const rest = JSON.stringify([alice, bob].map((body) => ({ ...body, signInName: null })));
  for (const id of [ALICE, BOB]) assert.equal(rest.includes(id.split('@')[0]), false);
});

test('the key is the same on every read and whatever the role; a new role widens nothing', async (t) => {
  const before = await mine(ALICE);
  const set = (role) => db.run(cds.ql.UPDATE('jod.access.AppUsers').set({ role }).where({ user_id: ALICE }));
  t.after(() => set('viewer'));
  assert.deepEqual(await mine(ALICE), before);
  await set('analyst');
  const raised = await mine(ALICE);
  assert.equal(raised.userKey, before.userKey);
  assert.deepEqual(raised.roles, ['DASH_Viewer', 'DASH_Analyst']);
  assert.deepEqual((await mine(BOB)).roles, ['DASH_Viewer']);
});

test('the key follows the person as the access table matches ids, and there is none without a person', () => {
  assert.equal(userKey({ id: 'Alice@Example.Test' }), userKey({ id: ALICE }));
  // The Kelvin sign is not a K (decision 29), so it is someone else.
  assert.notEqual(userKey({ id: '\u212Aim' }), userKey({ id: 'kim' }));
  for (const user of [undefined, {}, { id: '' }, cds.User.anonymous, cds.User.privileged]) {
    assert.equal(userKey(user), null);
  }
});

test('no key goes to someone who is not signed in or is disabled', async () => {
  for (const [user, status] of [[null, 401], ['off', 403]]) {
    const response = await call(user, 'companies/myAccess()');
    assert.equal(response.status, status);
    assert.equal(JSON.stringify(response.body).includes('userKey'), false);
  }
});

test('on one device, the screen keeps the two people apart and stores nothing without the keys', async () => {
  const storage = memoryStorage();
  const alice = scopeFromAccessPayload(await mine(ALICE));
  const bob = scopeFromAccessPayload(await mine(BOB));
  const changed = { ...NUMBER_PREFERENCES_DEFAULTS, grouping: 'none' };
  assert.notDeepEqual(changed, NUMBER_PREFERENCES_DEFAULTS);

  assert.equal(writeNumberPreferences(storage, changed, alice).written, true);
  assert.deepEqual(readNumberPreferences(storage, alice), changed);
  assert.deepEqual(readNumberPreferences(storage, bob), { ...NUMBER_PREFERENCES_DEFAULTS });
  assert.equal(writeNumberPreferences(storage, NUMBER_PREFERENCES_DEFAULTS, bob).written, true);
  assert.deepEqual(readNumberPreferences(storage, alice), changed);
  for (const key of storage.items.keys()) assert.equal(/alice|bob|example/i.test(key), false, key);

  const unscoped = scopeFromAccessPayload({ roles: ['DASH_Viewer'] });
  assert.equal(unscoped, null);
  assert.equal(writeNumberPreferences(storage, changed, unscoped).written, false);
  assert.equal(storage.items.size, 2);
});
