// One read for each part of the new Home. Each loads, fails and is retried alone, so one failed answer never
// blanks the page. A version conflict is read again once before the user is asked.
import { useCallback, useEffect, useState } from 'react';
import { dated, text } from '../api.js';
import { read } from '../compare-data.js';
import { isVersionError } from '../compare-model.js';

export function measureUrl(figure, view, eur = false) {
  if (!view?.companies) return null;
  return `${figure.url}(companies=${text(view.companies)}${figure.periodic ? dated(view) : ''}${eur ? ",currency_view='EUR'" : ''})`;
}

const LOADING = { loading: true, data: null, error: null };

// `view` is part of the key on purpose: applying the same choice again reads again, so withdrawn access never
// leaves earlier figures on screen.
export function useMeasure(figure, view, eur = false) {
  const url = measureUrl(figure, view, eur);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState({ view: null, url: null, attempt: 0, state: LOADING });
  useEffect(() => {
    if (!url) return undefined;
    const controller = new globalThis.AbortController();
    const settle = (state) => {
      if (!controller.signal.aborted) setAnswer({ view, url, attempt, state });
    };
    const load = () => read(url, controller.signal);
    load()
      .catch((error) => (isVersionError(error) ? load() : Promise.reject(error)))
      .then((data) => settle({ loading: false, data, error: null }))
      .catch((error) => settle({ loading: false, data: null, error }));
    return () => controller.abort();
  }, [url, view, attempt]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  // An answer for an earlier choice is never shown for this one, not even for one frame.
  const current = answer.view === view && answer.url === url && answer.attempt === attempt;
  return [current ? answer.state : LOADING, retry];
}
