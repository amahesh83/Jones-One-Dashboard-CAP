// The run lock with a heartbeat. The process that runs a run writes `Runs.heartbeat_at` every minute; a lock whose run has not beaten for
// five minutes belongs to a dead process. Only such a lock is taken over, so several app instances, a separate worker
// and a restarting web app can share one lock without failing each other's live runs (a fixed 12 hours blocked a rerun all day).
import { randomUUID } from 'node:crypto';
import cds from '@sap/cds';
import { logEvent, memoryMb } from './events.ts';

export const HEARTBEAT_MS = 60_000;
export const LOCK_EXPIRY_MS = 5 * 60_000;

// One id per process: the platform's instance id when there is one, plus a random part so a restarted instance is a new owner.
const processId = `${process.env.CF_INSTANCE_GUID ?? process.env.HOSTNAME ?? 'local'}:${randomUUID().slice(0, 8)}`.slice(0, 100);
export const instanceId = (): string => processId;

/** The lock row as read from the database. */
export interface LockRow { run_id: string; since: string }

/** Stale = the run behind the lock has not beaten for the expiry (a run from before the heartbeat existed, or a lock with no run, counts from `since`). */
export function isStale(lock: LockRow, run?: { heartbeat_at?: string | null } | null, now = Date.now(), expiryMs = LOCK_EXPIRY_MS): boolean {
  return now - new Date(run?.heartbeat_at ?? lock.since).getTime() > expiryMs;
}

export interface Heartbeat { stop(): void; lost(): boolean }

/**
 * Starts the heartbeat of a run: writes `Runs.heartbeat_at` every interval (a minute). It also checks that the lock row is still this run's
 * (a read, which never waits for a slice's transaction); if another process took the lock over because our beats did not arrive, `lost()`
 * turns true, the beating stops and `onLost` is called once, so the run stops instead of carrying on as a second runner.
 * A beat that fails (database busy or away) is logged and tried again; it does not stop the run, the expiry decides.
 */
export function startHeartbeat(db: any, run_id: string, onLost?: () => void, intervalMs = HEARTBEAT_MS): Heartbeat {
  const { SELECT, UPDATE } = (cds as any).ql;
  let gone = false;
  const timer = setInterval(() => {
    void (async () => {
      try {
        await db.run(UPDATE('jod.load.Runs').set({ heartbeat_at: new Date().toISOString() }).where({ run_id }));
        logEvent('run.heartbeat', { run_id, ...memoryMb() });
        const [held] = await db.run(SELECT.from('jod.load.RunLock').columns('run_id').where({ name: 'run', run_id }));
        if (!held && !gone) {
          gone = true;
          clearInterval(timer);
          (cds as any).log('run').error('Run lost its lock: another process took it over', { run_id });
          logEvent('run.lost-lock', { run_id }, 'error');
          onLost?.();
        }
      } catch (error) {
        (cds as any).log('run').warn('Heartbeat not written', { run_id, error: error instanceof Error ? error.message : String(error) });
        logEvent('run.heartbeat-failed', { run_id, reason: (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 200) }, 'warn');
      }
    })();
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer), lost: () => gone };
}

/** Thrown when this run's lock is no longer its own. The load stops WITHOUT discarding what it wrote: the process that took over may resume that load. */
export class Fenced extends Error {
  constructor(message = 'Stopped: another process took over the run lock') { super(message); this.name = 'Fenced'; }
}

/**
 * The transactional fence: touches the run's lock row inside the caller's transaction and throws Fenced if the row is not ours. While the
 * transaction is open the row is locked, so a process taking the lock over waits for it. (Liveness is `Runs.heartbeat_at`, a different row,
 * so this lock never holds up the beat.)
 */
export async function fenceLock(tx: any, run_id: string): Promise<void> {
  const { UPDATE } = (cds as any).ql;
  const changed = await tx.run(UPDATE('jod.load.RunLock').set({ owner: instanceId() }).where({ name: 'run', run_id }));
  if (!changed) throw new Fenced();
}
