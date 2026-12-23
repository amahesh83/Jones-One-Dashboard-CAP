// AUD-04: an area chart is one company's. When the page of periods read for the
// area does not hold that company completely, its whole history is read instead.
import { useEffect, useMemo, useState } from 'react';
import { json } from './api.js';
import { fiscalCompanyComplete } from './fiscal-complete.js';
import { useCompleteTrend } from './home-trend.js';

// status: 'complete' with rows, 'loading', 'unpublished' or 'withheld'.
export function companyPeriods(paged, answer, company) {
  if (!paged.data.more) return { status: 'complete', rows: paged.data.rows };
  if (answer.loading) return { status: 'loading', rows: [] };
  if (answer === paged) return { status: 'withheld', rows: [] };
  if (answer.data.noActivity?.includes(company)) return { status: 'no-activity', rows: [] };
  if (answer.data.notPublished.includes(company)) return { status: 'unpublished', rows: [] };
  // 'whole' marks rows that are the company's whole history, not the area's page.
  return { status: 'complete', rows: answer.data.rows, whole: true };
}

export function useCompanyPeriods(rows, pageTop, company) {
  const complete = fiscalCompanyComplete(rows, rows.length >= pageTop, company);
  const codes = useMemo(() => (company ? [company] : []), [company]);
  const paged = useMemo(
    () => ({ data: { rows, version: rows[0]?.version ?? null, more: !complete } }),
    [rows, complete],
  );
  return companyPeriods(paged, useCompleteTrend(paged, codes), company);
}

// The chosen companies, for a list that a full page cannot name by itself.
export function useChosenCodes(companies, needed) {
  const named = companies !== 'all';
  const [mine, setMine] = useState([]);
  useEffect(() => {
    if (!needed || named) return undefined;
    const controller = new globalThis.AbortController();
    json('odata/v4/companies/myCompanies()', { signal: controller.signal })
      .then((body) => setMine((body?.value ?? []).map((company) => company.code)))
      .catch(() => {});
    return () => controller.abort();
  }, [needed, named]);
  if (!needed) return [];
  return named ? String(companies).split(',') : mine;
}
