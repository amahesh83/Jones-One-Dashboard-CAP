// AUD-04: the Home chart may not be drawn from one page of fiscal periods. When
// there are further pages it reads the server's complete answer instead: the
// whole history, pinned to the same publication, companies added up within one
// currency. If that cannot be read, the chart stays withheld.
import { useEffect, useMemo, useState } from 'react';
import { json } from './api.js';

export function trendUrl(codes, version) {
  const choice = encodeURIComponent(codes.join(',').replaceAll("'", "''"));
  return `odata/v4/fiscal-periods/trend(companies='${choice}',expected_version=${version})`;
}

// The complete answer in the shape the chart models read. Several companies
// arrive added up, so their rows carry no single company code, and no basis can
// be chosen per company. The publisher writes both bases for every line.
export function completeFiscalState(answer, codes, version) {
  const company_code = codes.length === 1 ? codes[0] : '*';
  return {
    data: {
      rows: (answer.rows ?? []).map((row) => ({ ...row, company_code, version })),
      version,
      more: false,
      summed: codes.length > 1,
      notPublished: answer.not_published ?? [],
      noActivity: answer.no_activity ?? [],
    },
  };
}

// The chosen companies the periods on hand do not hold. The complete answer names
// them. A single page of periods is everything there is, so a company with no row
// in it is not published.
export function missingCompanies(fiscalState, codes) {
  const data = fiscalState?.data;
  if (!data || data.more) return [];
  if (data.notPublished) return codes.filter((code) => data.notPublished.includes(code));
  const held = new Set((data.rows ?? []).map((row) => row.company_code));
  return codes.filter((code) => !held.has(code));
}

// A combined chart of only some of the chosen companies would pass for all of
// them, so it is withheld and the missing ones are named.
export function withheldFor(missing) {
  return {
    state: 'truncated', stateTitle: 'Trend not shown', rows: [], total: null,
    reason: `Monthly figures are not published for ${missing.join(', ')}, so no combined trend is drawn.`,
  };
}

export function useCompleteTrend(fiscalState, codes) {
  const version = fiscalState?.data?.version ?? null;
  // For several companies, the complete answer also says which of the absent ones have no invoices (AUD-18).
  const absent = codes.length > 1 && missingCompanies(fiscalState, codes).length > 0;
  const wanted = (fiscalState?.data?.more || absent) && version !== null && codes.length > 0;
  const url = wanted ? trendUrl(codes, version) : '';
  const [result, setResult] = useState({ url: '', answer: null });

  useEffect(() => {
    if (!url) return undefined;
    const controller = new globalThis.AbortController();
    json(url, { signal: controller.signal })
      .then((answer) => { if (!controller.signal.aborted) setResult({ url, answer }); })
      .catch((error) => {
        if (controller.signal.aborted) return;
        // One company that is not published is refused outright: say so, not "unreadable".
        const unpublished = error?.status === 424 && codes.length === 1;
        setResult({ url, answer: unpublished ? { rows: [], not_published: codes, no_activity: error.noActivity } : null });
      });
    return () => controller.abort();
  }, [url]);

  return useMemo(() => {
    if (!url) return fiscalState;
    if (result.url !== url) return { loading: true };
    // The paged state still says there is more, so the chart stays withheld.
    return result.answer ? completeFiscalState(result.answer, codes, version) : fiscalState;
  }, [url, result, fiscalState, codes, version]);
}
