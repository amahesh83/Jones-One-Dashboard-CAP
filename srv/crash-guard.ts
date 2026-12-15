// When the app dies on an error nobody caught, write the reason where an admin can read it (Runs.problem), then exit.
// Without this the reason lived only in the platform log, which keeps the last few lines (the 15 Dec 2026 first run was lost that way).
import cds from '@sap/cds';
import { failInterruptedRuns } from '../load/run-now.ts';

const describe = (error: unknown): string => {
  const e = error instanceof Error ? error : new Error(String(error));
  // Message first, then as much of the stack as fits Runs.problem (500 characters).
  return `Crashed: ${e.message} | ${(e.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()).join(' <- ')}`.slice(0, 500);
};

/** Marks the run in progress failed with the reason and frees the lock. Never throws. */
export async function recordCrash(db: any, error: unknown): Promise<void> {
  try {
    await failInterruptedRuns(db, describe(error));
  } catch (inner) {
    (cds as any).log('run').error('Could not record the crash', inner);
  }
}

const installed = new WeakSet<object>();

/** Installs the two process handlers, once per process. `proc` and `limitMs` are injectable for the test. */
export function installCrashGuard(db: any, proc: Pick<NodeJS.Process, 'on' | 'exit'> = process, limitMs = 3000): void {
  if (installed.has(proc)) return;
  installed.add(proc);
  let going = false;
  const handle = (kind: string) => (error: unknown) => {
    (cds as any).log('run').error(`App stopping on ${kind}`, error);
    if (going) return;
    going = true;
    // Whatever the database does, the process must end: a process that survives an uncaught error is in an unknown state.
    const timer = setTimeout(() => proc.exit(1), limitMs);
    timer.unref?.();
    void recordCrash(db, error).finally(() => proc.exit(1));
  };
  proc.on('uncaughtException', handle('uncaughtException'));
  proc.on('unhandledRejection', handle('unhandledRejection'));
}
