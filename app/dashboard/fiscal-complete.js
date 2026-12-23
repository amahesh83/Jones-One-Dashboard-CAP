// A trend is drawn only from complete monthly data (AUD-04).
//
// Every fiscal-period read asks for company_code first in its $orderby, and
// takes one page. When that page is full, the last company on it, and every
// company after it, may be missing rows. Companies before the last one are
// complete, so their own trend can still be drawn.

export const TREND_WITHHELD_TITLE = 'Trend not shown';
export const TREND_WITHHELD_REASON = 'Only part of the monthly data has loaded, so no trend is drawn.';

export function fiscalCompanyComplete(rows, more, company) {
  if (!more) return true;
  const last = rows[rows.length - 1]?.company_code;
  return company !== last && rows.some((row) => row.company_code === company);
}
