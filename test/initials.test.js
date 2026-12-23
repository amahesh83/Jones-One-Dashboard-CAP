// AUD-44: initials come from the signed-in person's own name, or there are none.
import assert from 'node:assert/strict';
import test from 'node:test';
import { initialsFrom } from '../app/dashboard/initials.js';

test('given and family name give their initials, given name first', () => {
  assert.equal(initialsFrom({ givenName: 'Robin', familyName: 'Vale', displayName: 'Vale Robin' }), 'RV');
  assert.equal(initialsFrom({ givenName: 'émile', familyName: "O'Neil" }), 'ÉO');
});

test('the display name is used when one of them is missing', () => {
  assert.equal(initialsFrom({ givenName: 'Robin', familyName: null, displayName: 'Robin Ash Vale' }), 'RV');
  assert.equal(initialsFrom({ displayName: 'Robin Vale (contract)' }), 'RV');
  assert.equal(initialsFrom({ givenName: 'Robin', familyName: null, displayName: null }), 'R');
});

test('no name means no letters', () => {
  for (const mine of [undefined, {}, { givenName: '  ' }, { givenName: null, familyName: null, displayName: null }]) {
    assert.equal(initialsFrom(mine), null);
  }
});
