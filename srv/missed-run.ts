/**
 * Decide whether a scheduled run is missed at a supplied check instant.
 * `runStarted` says whether that scheduled run has started by the check instant.
 * Times are caller-supplied Unix epoch milliseconds; no clock or schedule is read.
 */
export function isScheduledRunMissed(dueAtMs: number, checkedAtMs: number, runStarted: boolean): boolean {
  if (!Number.isSafeInteger(dueAtMs) || dueAtMs < 0) throw new Error('Due instant must be non-negative epoch milliseconds');
  if (!Number.isSafeInteger(checkedAtMs) || checkedAtMs < 0) throw new Error('Check instant must be non-negative epoch milliseconds');
  if (typeof runStarted !== 'boolean') throw new Error('Run-started flag must be boolean');
  return !runStarted && checkedAtMs >= dueAtMs;
}
