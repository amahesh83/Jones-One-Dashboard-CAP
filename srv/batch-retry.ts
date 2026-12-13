export type BatchOutcome = 'success' | 'transient_failure' | 'control_total_mismatch';
export type BatchRetryAction = 'complete' | 'retry' | 'stop';

/**
 * Decide what follows a completed attempt. `attempt` is one-based and
 * `maxAttempts` is the caller-configured total; this function owns no clock or I/O.
 */
export function decideBatchRetry(
  outcome: BatchOutcome,
  attempt: number,
  maxAttempts: number,
): BatchRetryAction {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new Error('Attempt must be a positive integer');
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new Error('Maximum attempts must be a positive integer');
  if (attempt > maxAttempts) throw new Error('Attempt exceeds the configured maximum');
  if (outcome === 'success') return 'complete';
  if (outcome === 'control_total_mismatch') return 'stop';
  if (outcome !== 'transient_failure') throw new Error('Batch outcome is unsupported');
  return attempt < maxAttempts ? 'retry' : 'stop';
}
