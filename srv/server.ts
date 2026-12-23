// Runs when the app starts (cds-serve). Reads every person's role from the app access table (step 2.4).
import cds from '@sap/cds';
import { installAccess } from './access.ts';
import { bootstrapAdmins } from './bootstrap.ts';
import { logEvent } from '../load/events.ts';
import { installCrashGuard } from './crash-guard.ts';
import { discardOrphanLoads, expireUnclaimed, failInterruptedRuns, startSweeper } from '../load/run-now.ts';
import { installQueryOptionGuard } from './query-options.ts';
import { installNoStore } from './no-store.ts';
import { startRetentionSweeper } from './diagnostics-retention.ts';

(cds as any).on('bootstrap', () => {
  installAccess();
  installQueryOptionGuard();
  installNoStore();
});

// Before the first request: with no enabled admin, make the named admins of `jod.admins` the first ones (decision 29).
// Runs in every mode and does nothing once an admin exists. A failure is logged and leaves the app closed, not open.
(cds as any).on('served', async () => {
  try {
    await bootstrapAdmins();
  } catch (error) {
    (cds as any).log('access').error('Bootstrap of the first admins failed', error);
  }
});

// A run lives inside this one process, so a run still marked running now was cut off. Fail it and free the lock at once; remove
// its half-loaded RAW rows in the background (a scan of RAW can take a while and must not hold up the start). Then install the
// crash handlers, so the next crash leaves its reason in Runs.problem.
(cds as any).on('served', async () => {
  const log = (cds as any).log('run');
  try {
    const db = (cds as any).db;
    installCrashGuard(db);
    logEvent('app.start', { pid: process.pid, node: process.version });  // many of these in a short time = a crash loop
    // Only runs whose heartbeat has stopped: a live run on another instance or in a worker keeps going.
    const interrupted = await failInterruptedRuns(db, undefined, { staleOnly: true });
    await expireUnclaimed(db);
    if (interrupted.length) log.warn(`Marked ${interrupted.length} interrupted run(s) failed and freed the lock`);
    // Every start, not only after an interrupted run: RAW left by a run that was failed some other way is removed too.
    // Background and idempotent; a load a live run is writing is never touched (see discardOrphanLoads).
    // And keep sweeping every minute: a run killed hard just before this start is still fresh now and is only found stale later.
    startSweeper(db);
    // Run diagnostics ageing (D6): hourly, unref'd, failures logged not fatal; days read each sweep.
    startRetentionSweeper(db);
    discardOrphanLoads(db).then((ids: string[]) => log.info(`Removed ${ids.length} unfinished load(s) from RAW`), (error: unknown) => log.error('Removing unfinished loads failed', error));
  } catch (error) {
    log.error('Start-up recovery of interrupted runs failed', error);
  }
});
