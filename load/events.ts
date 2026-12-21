// Run events for the platform log: one JSON object per line on stdout, always with the same keys, so a log service (SAP Cloud Logging)
// can filter and alert on them without parsing sentences. The database stays the record (Runs, RunMeasures, LoadProgress); this is the
// copy that survives a restart and can be searched and alerted on. `cf logs --recent` keeps only a few lines, so it is not enough alone.
//
// Events (field `jod_event`):
//   app.start        the app (or a task) started; many in a short time = a crash loop
//   run.start        a run began                              run.end        a run ended (status, problem, seconds)
//   run.heartbeat    every beat of a running run (memory)     run.lost-lock  another process took the run over
//   run.slice        one load slice finished (rows, seconds, memory)
//   run.measure      one measure finished (status, seconds, memory)
//   run.crash        the process is stopping on an uncaught error (written synchronously, before anything else)
// Never put row data, amounts or names in an event: only counts, names of tables and measures, ids and short reasons.
import { writeSync } from 'node:fs';
import os from 'node:os';

/** Where the current run is, so a crash line can say what the process was doing. One run per process (the lock allows no more). */
export interface RunContext { run_id?: string; load_id?: string; phase?: string; table?: string; slice?: string; measure?: string }
let context: RunContext = {};
export const runContext = {
  get: (): RunContext => ({ ...context }),
  set: (patch: RunContext): void => { context = { ...context, ...patch }; },
  clear: (): void => { context = {}; },
};

export interface Memory { rss_mb: number; heap_mb: number; peak_rss_mb: number }

/** Memory of this process in whole MB. `peak_rss_mb` is the highest resident size since the process started. */
export function memoryMb(): Memory {
  const m = process.memoryUsage();
  return {
    rss_mb: Math.round(m.rss / 1048576),
    heap_mb: Math.round(m.heapUsed / 1048576),
    peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024),  // maxRSS is in kilobytes
  };
}

/** Where lines go. Tests replace `write`; production writes to stdout, where the platform picks it up. */
export const sink = { write: (line: string): void => { process.stdout.write(`${line}\n`); } };
const defaultWrite = sink.write;

const enabled = (): boolean => process.env.JOD_EVENTS === 'on' || (process.env.NODE_ENV === 'production' && process.env.JOD_EVENTS !== 'off');

/** Writes one event line. Never throws: logging must not fail a run. */
export function logEvent(event: string, fields: Record<string, unknown> = {}, level: 'info' | 'warn' | 'error' = 'info'): void {
  if (!enabled() && sink.write === defaultWrite) return;
  try {
    sink.write(JSON.stringify({ jod_event: event, level, ts: new Date().toISOString(), instance: os.hostname(), ...context, ...fields }));
  } catch { /* a log line is never worth a failed run */ }
}

/**
 * The line a crash leaves: written synchronously to stderr (file descriptor 2) so it is out before the process ends, whatever the
 * database does. It carries the run, load, phase and table or measure that were active, the origin and a one-line reason (no stack:
 * the stack goes to the normal log through the uncaught-exception monitor). Never throws.
 */
export function crashLine(error: unknown, origin: string): string {
  const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);
  return JSON.stringify({ jod_event: 'run.crash', level: 'error', ts: new Date().toISOString(), instance: os.hostname(), ...context, origin, reason, ...memoryMb() });
}
export function writeCrashLine(error: unknown, origin: string): void {
  try { writeSync(2, `${crashLine(error, origin)}\n`); } catch { /* nothing more can be done */ }
}
