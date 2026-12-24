import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFrom } from '../app/dashboard/identity.js';

test('AUD-46: the name, or the sign-in address only when there is no name, and the highest role', () => {
  assert.deepEqual(identityFrom({ displayName: 'Ada Synthetic', signInName: 'ada@example.test', roles: ['DASH_Viewer', 'DASH_Admin'], environment: 'Development' }),
    { environment: 'Development', shownName: 'Ada Synthetic', role: 'Admin' });
  assert.equal(identityFrom({ displayName: null, signInName: 'ada@example.test', roles: ['DASH_Analyst', 'DASH_Technical'] }).shownName, 'ada@example.test');
  assert.equal(identityFrom({ roles: ['DASH_Analyst', 'DASH_Technical'] }).role, 'Technical');
});

test('AUD-45: nothing is shown when the server gives no environment or name', () => {
  assert.deepEqual(identityFrom({ roles: [], environment: '  ', displayName: '', signInName: null }),
    { environment: null, shownName: null, role: null });
  assert.deepEqual(identityFrom(null), { environment: null, shownName: null, role: null });
});
