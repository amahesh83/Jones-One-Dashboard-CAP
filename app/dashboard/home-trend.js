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
// arrive added up, so their rows carry no single company code.
export function completeFiscalState(answer, codes, version) {
  const company_code = codes.length === 1 ? codes[0] : '*';
  return {
    data: {
      rows: (answer.rows ?? []).map((row) => ({ ...row, company_code, version })),
      version,
      more: false,
      summed: codes.length > 1,
      notPublished: answer.not_published ?? [],
    },
  };
}

export function useCompleteTrend(fiscalState, codes) {
  const version = fiscalState?.data?.version ?? null;
  const wanted = fiscalState?.data?.more && version !== null && codes.length > 0;
  const url = wanted ? trendUrl(codes, version) : '';
  const [result, setResult] = useState({ url: '', answer: null });

  useEffect(() => {
    if (!url) return undefined;
    const controller = new globalThis.AbortController();
    json(url, { signal: controller.signal })
      .then((answer) => { if (!controller.signal.aborted) setResult({ url, answer }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ url, answer: null }); });
    return () => controller.abort();
  }, [url]);

  return useMemo(() => {
    if (!url) return fiscalState;
    if (result.url !== url) return { loading: true };
    // The paged state still says there is more, so the chart stays withheld.
    return result.answer ? completeFiscalState(result.answer, codes, version) : fiscalState;
  }, [url, result, fiscalState, codes, version]);
}
