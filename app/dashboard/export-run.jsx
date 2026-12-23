// Exports for a set of export buttons: says that a file is being made, and says plainly when the server has another
// large export in hand. Any other failure stays with the caller. Only the button whose file is being made waits.
import { useRef, useState } from 'react';
import { EXPORT_BUSY_TEXT, EXPORT_WORKING_TEXT, isExportBusy } from './export-limits.js';

const idOf = (key) => [].concat(key).join('-');

export function useExportRun() {
  const [pending, setPending] = useState([]);
  const [busy, setBusy] = useState(false);
  const inHand = useRef(new Set());

  async function run(key, task) {
    const id = idOf(key);
    if (inHand.current.has(id)) return;
    inHand.current.add(id);
    setPending([...inHand.current]);
    setBusy(false);
    try {
      await task();
    } catch (failure) {
      if (!isExportBusy(failure)) throw failure;
      setBusy(true);
    } finally {
      inHand.current.delete(id);
      setPending([...inHand.current]);
    }
  }

  let message = busy ? EXPORT_BUSY_TEXT : '';
  if (pending.length > 0) message = EXPORT_WORKING_TEXT;
  const status = message ? <p className="export-run-status" role="status">{message}</p> : null;
  return { run, status, running: (key) => pending.includes(idOf(key)) };
}
