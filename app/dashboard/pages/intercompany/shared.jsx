// What the views of the intercompany report share: one request, its waiting and failed states, and an amount.
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { errorWords } from './words.js';

export const SERVICE = 'odata/v4/intercompany/';

// One action, run again when `key` changes; no name asks nothing. A late answer changes nothing, and the answer to an
// earlier key is never handed out.
export function useAction(name, body, key) {
  const asked = `${name} ${key}`;
  const waiting = { asked, loading: true, answer: null, error: null };
  const [state, setState] = useState(waiting);
  const [attempt, setAttempt] = useState(0);
  const sent = useRef(body);
  sent.current = body;
  useEffect(() => {
    const controller = new AbortController();
    setState(waiting);
    if (!name) return undefined;
    actionWithCsrf(SERVICE, `${SERVICE}${name}`, sent.current, { signal: controller.signal })
      .then((response) => response.json())
      .then((answer) => { if (!controller.signal.aborted) setState({ asked, loading: false, answer, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ asked, loading: false, answer: null, error }); });
    return () => controller.abort();
  }, [name, key, attempt]);
  return { ...(state.asked === asked ? state : waiting), retry: () => setAttempt((value) => value + 1) };
}

// Reads the overview again and goes back to it: what a view under it needs when a newer version was published.
export const Refresh = createContext(null);
export const isStale = (error) => error.status === 409 || error.code === 'VersionChanged';

export function Answer({ result, children }) {
  const refresh = useContext(Refresh);
  if (result.loading) return <ReportStatePanel state="loading" skeleton="panel" />;
  if (result.error) {
    // Asking again with the old version would be refused again.
    const stale = refresh && isStale(result.error);
    return <ReportStatePanel state="error" reason={errorWords(result.error)} onRetry={stale ? refresh : result.retry}
      retryLabel={stale ? 'Refresh' : 'Retry'} />;
  }
  if (result.answer.state === 'WAITING') {
    return <ReportStatePanel state="error" reason="The totals do not agree with their lines, so nothing is shown."
      onRetry={result.retry} retryLabel="Check again" />;
  }
  return children(result.answer);
}

export function Money({ value, currency, label }) {
  if (value === null || value === undefined) return <span className="intercompany-none">—</span>;
  return <ReportNumber value={value} role="amount" iso={currency} label={label} />;
}
