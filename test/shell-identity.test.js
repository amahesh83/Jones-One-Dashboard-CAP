// myAccess signInName and environment (AUD-46, AUD-45): the profile panel says who is signed in, and the screen
// names an environment only when the deployment has named itself.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import cds from '@sap/cds';
import { signInName } from '../srv/companies-service.ts';
import { addUser, startServer } from './server.js';

const users = {
  'ann@example.test': { roles: ['DASH_Viewer'], attr: { email: 'Ann@example.test' } },
  'p000001': { roles: ['DASH_Viewer'] },
};
const { db, call, stop } = await startServer(users, { access: 'table' });
after(stop);
for (const id of Object.keys(users)) await addUser(db, id, 'viewer');

const access = async (user) => {
  const { status, body } = await call(user, 'companies/myAccess()');
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};

test('each caller gets their own sign-in name: the address, else the sign-in id', async () => {
  assert.equal((await access('ann@example.test')).signInName, 'Ann@example.test');
  assert.equal((await access('p000001')).signInName, 'p000001');
  assert.equal(signInName(undefined), null);
  assert.equal(signInName({ id: 'system', _is_privileged: true }), null);
  assert.equal(signInName({ id: 'anonymous', _is_anonymous: true }), null);
});

test('no environment name unless the deployment gives one', async (t) => {
  const before = cds.env.jod?.environment;
  t.after(() => { cds.env.jod = { ...cds.env.jod, environment: before }; });
  for (const [setting, shown] of [[undefined, null], ['', null], ['  ', null], [true, null], [' Development ', 'Development']]) {
    cds.env.jod = { ...cds.env.jod, environment: setting };
    assert.equal((await access('p000001')).environment, shown, JSON.stringify(setting));
  }
});

test('the deployment property cds_jod_environment is that setting', (t) => {
  const before = process.env.cds_jod_environment;
  t.after(() => {
    if (before === undefined) delete process.env.cds_jod_environment;
    else process.env.cds_jod_environment = before;
  });
  process.env.cds_jod_environment = 'Development';
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.equal(cds.env.for('cds', root).jod.environment, 'Development');
});
