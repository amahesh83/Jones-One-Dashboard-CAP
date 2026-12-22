// Pure presentation helpers for the Payables Ageing report page. Presentation
// only: never sums, converts, infers a due date or labels posting age overdue.

export const AGEING_CONTRACT_FACTS = Object.freeze({
  invoiceAge: 'Invoice age — open since posting date. Age is whole calendar days from invoice posting date to the published as-of date and is never presented as a due date or overdue.',
  specialGl: 'Normal vendor items match FBL1N and form the payable. Standard SAP special G/L items are shown separately and are never counted in the payable or treated as Jones down-payment chains (/SAPPCE DPC tables).',
  dueDate: 'Due-date ageing is unavailable: payment terms, baseline date, net due date and payment block are not loaded. No overdue or payment-blocked amount is claimed.',
  fbl1n: 'FBL1N-equivalent normal-item tie-out uses the published as_of date, posting basis, currency and amount basis. Finance decision 0.9 sets the invoice-age basis with no default; when none is published the page shows Finance basis decision pending.',
});

export const AGEING_EXPORTS_REASON = 'Exports are not available for Payables Ageing. The PayablesAgeingService declares no export functions, so no CSV or Excel file can be produced from this screen. No wider or unfiltered extract is offered.';

export function valueText(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

export function ageBasisText(value) {
  return value === null || value === undefined || value === ''
    ? 'Finance basis decision pending'
    : String(value);
}

export function asOfText(value) {
  return valueText(value);
}

export function ageingFailureInfo(error, safeMessage) {
  if (!error) return null;
  const status = error.status ?? error.statusCode ?? null;
  const code = error.code ?? error.error?.code ?? null;
  if (status === 424 || code === 'SourceNotPublished') {
    return {
      state: 'unpublished',
      title: 'Not published for this selection',
      reason: 'Not published for this selection. Missing publication is not an empty result and does not mean zero.',
    };
  }
  if (status === 409 || code === 'VersionChanged') {
    return {
      state: 'stale',
      title: 'Stale data',
      reason: 'The publication version changed while this report was loading or paging. Previous values are withheld pending refresh.',
      hint: 'Refresh the report to load the latest publication version.',
    };
  }
  if (status === 403 || code === 'Forbidden' || code === 'AccessDenied') {
    return { state: 'denied', title: 'Access denied' };
  }
  const kind = error.kind ?? '';
  if (kind === 'sign-in' || status === 401) {
    return {
      state: 'denied',
      title: 'Sign-in required',
      reason: 'Sign-in is required before Payables Ageing can be shown.',
    };
  }
  return {
    state: 'error',
    title: 'Could not load',
    reason: safeMessage || 'Payables Ageing could not be loaded from the service.',
    hint: 'Retry once the service recovers, or change the scope and choose Show again.',
  };
}

// Typed props for group total_text: exact canonical decimal string with ISO,
// basis, company and the published as-of date. Missing age basis keeps the
// exact value but marks the limitation.
export function groupAmountProps(row) {
  const valueState = row?.age_basis ? undefined : 'partial';
  return {
    value: row?.total_text ?? null,
    role: 'amount',
    iso: row?.currency || null,
    basis: row?.basis,
    company: row?.company_code,
    effectiveDates: row?.as_of ? `as of ${row.as_of}` : undefined,
    state: valueState,
    reason: row?.age_basis ? undefined : 'Finance decision 0.9 has not set the invoice-age basis; the age basis is not assumed.',
    label: 'Open amount',
  };
}

// Typed props for a whole count such as source_rows or line_count.
export function countProps(value, { label, company, asOf } = {}) {
  return {
    value: value === null || value === undefined ? null : String(value),
    role: 'count',
    state: value === null || value === undefined ? 'null' : undefined,
    label,
    company,
    effectiveDates: asOf ? `as of ${asOf}` : undefined,
  };
}
