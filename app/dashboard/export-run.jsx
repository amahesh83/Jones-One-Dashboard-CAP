// One export at a time for a set of export buttons: says that the file is being made, and says plainly when the
// server has another large export in hand. Any other failure stays with the caller.
import { useRef, useState } from 'react';
import { EXPORT_BUSY_TEXT, EXPORT_WORKING_TEXT, isExportBusy } from './export-limits.js';

export function useExportRun() {
  const [state, setState] = useState(null);
  const running = useRef(false);

  async function run(task) {
    if (running.current) return;
    running.current = true;
    setState('working');
    try {
      await task();
      setState(null);
    } catch (failure) {
      if (!isExportBusy(failure)) {
        setState(null);
        throw failure;
      }
      setState('busy');
    } finally {
      running.current = false;
    }
  }

  const status = state && (
    <p className="export-run-status" role="status">{state === 'busy' ? EXPORT_BUSY_TEXT : EXPORT_WORKING_TEXT}</p>
  );
  return { run, status, working: state === 'working' };
}
