import assert from 'node:assert/strict';
import test from 'node:test';

import { noStop } from '../app/dashboard/sentence.js';

// AUD-55: a message that already ends with a full stop must not get a second one.
test('noStop takes the closing full stop off a message so that the sentence around it adds one', () => {
  assert.equal(`${noStop('Narrow the selection.')}.`, 'Narrow the selection.');
  assert.equal(`${noStop('Narrow the selection')}.`, 'Narrow the selection.');
  assert.equal(noStop('More is available.. '), 'More is available');
  assert.equal(noStop('Is version 1.5 loaded?'), 'Is version 1.5 loaded?');
  assert.equal(noStop(undefined), '');
});
