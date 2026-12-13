import assert from 'node:assert/strict';
import test from 'node:test';
import { decideBatchRetry } from '../srv/batch-retry.ts';

test('a transient failure retries only while a configured attempt remains', () => {
  assert.equal(decideBatchRetry('transient_failure', 1, 3), 'retry');
  assert.equal(decideBatchRetry('transient_failure', 2, 3), 'retry');
  assert.equal(decideBatchRetry('transient_failure', 3, 3), 'stop');
});

test('a control-total mismatch stops immediately instead of being retried', () => {
  assert.equal(decideBatchRetry('control_total_mismatch', 1, 3), 'stop');
});

test('a successful attempt completes without retry', () => {
  assert.equal(decideBatchRetry('success', 1, 3), 'complete');
});

test('the attempt bound is required and validated', () => {
  assert.throws(() => decideBatchRetry('transient_failure', 1, undefined), /Maximum attempts/);
  assert.throws(() => decideBatchRetry('transient_failure', 0, 3), /Attempt must/);
  assert.throws(() => decideBatchRetry('transient_failure', 4, 3), /exceeds/);
});
