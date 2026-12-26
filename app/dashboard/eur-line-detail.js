// The line detail contract in group currency EUR (docs/measures/group-currency.md), read from the row the service
// returned. Pure helpers only: no conversion or addition happens here, and a line without a rate has no EUR amount.
import { eurLineRateText } from './eur-view.js';

const present = (value) => value !== null && value !== undefined && value !== '';

function factorsText(row) {
  const from = row.rate_factor_from;
  const to = row.rate_factor_to;
  if (!present(from) || !present(to)) return '';
  if (Number(from) === 1 && Number(to) === 1) return '';
  return `, factors ${String(from)} to ${String(to)}`;
}

/**
 * Facts for one EUR line's detail: the EUR amount, the original amount and currency, and the rate that was used.
 * `state` is 'ready' or 'no-rate'; a missing amount or rate is never zero or one. `rateType`, `rate` and
 * `rateValidFrom` are '—' / null where no rate was used (an amount already in EUR, or a line that needs no rate).
 */
export function eurLineDetail(row) {
  if (!row || typeof row !== 'object') return null;
  const status = typeof row.eur_status === 'string' ? row.eur_status : '';
  const noRateNeeded = status === 'no_rate_needed';
  const hasAmount = present(row.amount_eur);
  const noRate = !noRateNeeded && (status === 'missing_rate' || !hasAmount);
  const originalCurrency = present(row.original_currency) ? String(row.original_currency) : '';
  const originalAmount = present(row.original_amount) ? String(row.original_amount) : null;
  const alreadyEur = originalCurrency === 'EUR';
  const rateValidFrom = !noRate && !noRateNeeded && !alreadyEur && present(row.rate_valid_from)
    ? String(row.rate_valid_from) : null;
  const rateDate = present(row.eur_date) ? String(row.eur_date) : null;
  let rateType = '—';
  let rate = '—';
  if (noRateNeeded) {
    rateType = 'No rate needed';
  } else if (!noRate && alreadyEur) {
    rateType = eurLineRateText({ rateType: row.rate_type || '', currency: originalCurrency });
  } else if (!noRate) {
    rateType = eurLineRateText({
      rateType: row.rate_type || '',
      usedType: row.rate_type_used || row.rate_type || '',
      currency: originalCurrency,
      fromEur: row.rate_direction === 'opposite',
    }) || '—';
    if (present(row.rate)) rate = `${String(row.rate)}${factorsText(row)}`;
  }
  return {
    state: noRate ? 'no-rate' : 'ready',
    amount: noRate ? null : (hasAmount ? String(row.amount_eur) : null),
    detail: noRateNeeded ? 'No rate needed' : null,
    originalAmount,
    originalCurrency: originalCurrency || null,
    rateType,
    rate: noRate || noRateNeeded || alreadyEur ? '—' : rate,
    rateValidFrom: noRate || noRateNeeded || alreadyEur ? null : rateValidFrom,
    rateDate,
    rateDateSourcePosting: row.eur_date_source === 'posting',
  };
}
