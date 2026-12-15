// The run lock with a heartbeat. The process that runs a run writes `RunLock.heartbeat_at` every minute; a lock whose heartbeat is
// older than five minutes belongs to a dead process. Only such a lock is taken over, so several app instances, a separate worker
// and a restarting web app can share one lock without failing each other's live runs (a fixed 12 hours blocked a rerun all day).
import { randomUUID } from 'node:crypto';
import cds from '@sap/cds';

export const HEARTBEAT_MS = 60_000;
export const LOCK_EXPIRY_MS = 5 * 60_000;

// One id per process: the platform's instance id when there is one, plus a random part so a restarted instance is a new owner.
const processId = `${process.env.CF_INSTANCE_GUID ?? process.env.HOSTNAME ?? 'local'}:${randomUUID().slice(0, 8)}`.slice(0, 100);
export const instanceId = (): string => processId;

/** The lock row as read from the database. A row from before the heartbeat existed has only `since`. */
export interface LockRow { run_id: string; since: string; heartbeat_at?: string | null; owner?: string | null }

export function isStale(lock: LockRow, now = Date.now(), expiryMs = LOCK_EXPIRY_MS): boolean {
  return now - new Date(lock.heartbeat_at ?? lock.since).getTime() > expiryMs;
}

export interface Heartbeat { stop(): void; lost(): boolean }

/**
 * Starts the heartbeat of a run's lock. If the lock row is no longer this run's (another process took it over because our beats did
 * not arrive), `lost()` turns true, the beating stops and `onLost` is called once, so the run can stop instead of carrying on as a second runner.
 * A beat that fails (database busy or away) is logged and tried again; it does not stop the run, the expiry decides.
 */
export function startHeartbeat(db: any, run_id: string, onLost?: () => void, intervalMs = HEARTBEAT_MS): Heartbeat {
  const { UPDATE } = (cds as any).ql;
  let gone = false;
  const timer = setInterval(() => {
    void (async () => {
      try {
        const changed = await db.run(UPDATE('jod.load.RunLock').set({ heartbeat_at: new Date().toISOString() }).where({ name: 'run', run_id }));
        if (!changed && !gone) {
          gone = true;
          clearInterval(timer);
          (cds as any).log('run').error('Run lost its lock: another process took it over', { run_id });
          onLost?.();
        }
      } catch (error) {
        (cds as any).log('run').warn('Heartbeat not written', { run_id, error: error instanceof Error ? error.message : String(error) });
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

/** The transactional fence: touches the run's lock row inside the caller's transaction (also a heartbeat) and throws Fenced if the row is not ours. */
export async function fenceLock(tx: any, run_id: string): Promise<void> {
  const { UPDATE } = (cds as any).ql;
  const changed = await tx.run(UPDATE('jod.load.RunLock').set({ heartbeat_at: new Date().toISOString() }).where({ name: 'run', run_id }));
  if (!changed) throw new Fenced();
}
