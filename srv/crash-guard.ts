// When the app dies on an error nobody caught: (1) the full error and stack go to stderr at once, (2) as a best effort the run
// in progress is marked failed with a SHORT reason that an admin can read, (3) the process exits.
// Start-up recovery (`failInterruptedRuns`) never depends on step 2: a hard kill leaves nothing, and recovery handles that too.
import cds from '@sap/cds';
import { writeCrashLine } from '../load/events.ts';
import { instanceId } from '../load/lock.ts';
import { failInterruptedRuns } from '../load/run-now.ts';

/** One line, no stack: `runs()` sends this text to the screen. The stack is in the log. */
const reason = (error: unknown): string => {
  const message = (error instanceof Error ? error.message : String(error)).split('\n')[0].trim();
  return `Crashed: ${message || 'unknown error'}`.slice(0, 200);
};

/** Marks the run THIS process was running failed with the short reason and frees its lock (another instance's run is not touched). Never throws. */
export async function recordCrash(db: any, error: unknown): Promise<void> {
  try {
    await failInterruptedRuns(db, reason(error), { owner: instanceId() });
  } catch (inner) {
    (cds as any).log('run').error('Could not record the crash', inner);
  }
}

const installed = new WeakSet<object>();

/** Installs the process handlers, once per process. `proc` and `limitMs` are injectable for the test. */
export function installCrashGuard(db: any, proc: Pick<NodeJS.Process, 'on' | 'exit'> = process, limitMs = 3000): void {
  if (installed.has(proc)) return;
  installed.add(proc);
  // Synchronous and runs before the exit, so the stack reaches the platform log even if nothing after it gets to run.
  proc.on('uncaughtExceptionMonitor' as any, (error: unknown, origin: string) => {
    // First the one-line JSON (run, load, phase, memory) straight to stderr, then the full stack through the logger.
    writeCrashLine(error, origin);
    (cds as any).log('run').error(`App stopping on ${origin}`, error);
  });
  let going = false;
  const stop = (error: unknown) => {
    if (going) return;
    going = true;
    // Whatever the database does, the process must end: a process that survives an uncaught error is in an unknown state.
    const timer = setTimeout(() => proc.exit(1), limitMs);
    timer.unref?.();
    void recordCrash(db, error).finally(() => proc.exit(1));
  };
  proc.on('uncaughtException', stop);
  proc.on('unhandledRejection', (error: unknown) => {
    writeCrashLine(error, 'unhandledRejection');
    (cds as any).log('run').error('App stopping on unhandledRejection', error);
    stop(error);
  });
}
