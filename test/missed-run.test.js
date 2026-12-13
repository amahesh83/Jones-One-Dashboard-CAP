import assert from 'node:assert/strict';
import test from 'node:test';
import { isScheduledRunMissed } from '../srv/missed-run.ts';

test('a run is not missed before its due instant', () => {
  assert.equal(isScheduledRunMissed(1_000, 999, false), false);
});

test('an unstarted run is missed at or after its explicit due instant', () => {
  assert.equal(isScheduledRunMissed(1_000, 1_000, false), true);
  assert.equal(isScheduledRunMissed(1_000, 1_001, false), true);
});

test('a started run is not classified as missed', () => {
  assert.equal(isScheduledRunMissed(1_000, 1_001, true), false);
});

test('explicit instants and the started flag are validated', () => {
  assert.throws(() => isScheduledRunMissed(-1, 1_001, false), /Due instant/);
  assert.throws(() => isScheduledRunMissed(1_000, Number.NaN, false), /Check instant/);
  assert.throws(() => isScheduledRunMissed(1_000, 1_001, undefined), /boolean/);
});
