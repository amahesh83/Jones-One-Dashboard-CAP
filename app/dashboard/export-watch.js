// AUD-74: an export that fails or is refused after the reader has left its report is still said, on whichever page
// they are on by then. While they stay, the report says it itself. A cancelled export says nothing.
const EXPORT_CALL = /(^|\/)odata\/v4\/[a-z-]+\/export[A-Za-z]*\(/;

export const isExportCall = (url) => EXPORT_CALL.test(String(url ?? ''));

// A report's tabs ("#/report/<id>/exports") are the same page.
const pageOf = (hash) => String(hash ?? '').split('?')[0].split('/').slice(0, 3).join('/');

const listeners = new Set();

export function subscribeExportFailures(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Follows one export from the page it was asked for on. `failed` says the failure only if the reader has been
// elsewhere since; coming back does not count, because the report they came back to never asked for this file.
export function followExport(target = globalThis) {
  const from = pageOf(target.location?.hash);
  let left = false;
  const look = () => { if (pageOf(target.location?.hash) !== from) left = true; };
  target.addEventListener?.('hashchange', look);
  const stop = () => target.removeEventListener?.('hashchange', look);
  return {
    stop,
    failed(message) {
      look();
      stop();
      if (!left) return;
      for (const listener of [...listeners]) listener({ page: from, message });
    },
  };
}
