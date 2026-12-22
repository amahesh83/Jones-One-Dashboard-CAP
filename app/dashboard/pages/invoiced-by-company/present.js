// Pure presentation helpers for Invoiced by company.
// Amounts are exact decimal strings from the Invoiced summary; counts are
// whole integers. Both resolve through the shared typed report value renderer.
import { resolveReportValue } from '../../report-values.js';

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function companyAmount(value, { iso, basis, company, effectiveDates, label, state, reason } = {}) {
  const currency = clean(iso);
  const missingCurrency = !currency;
  return resolveReportValue(value === undefined ? null : value, {
    role: 'amount',
    iso: currency || undefined,
    basis: basis === 'DOCUMENT' || basis === 'LOCAL' ? basis : undefined,
    company: clean(company) || undefined,
    effectiveDates: effectiveDates || undefined,
    label: clean(label) || undefined,
    state: state ?? (missingCurrency ? 'unsupported' : undefined),
    reason: reason ?? (missingCurrency ? 'The currency is missing for this row; the total cannot be shown as a currency amount.' : undefined),
  });
}

export function companyCount(value, { label } = {}) {
  const source = typeof value === 'number'
    ? (Number.isSafeInteger(value) ? String(value) : value)
    : (value === undefined ? null : value);
  return resolveReportValue(source, {
    role: 'count',
    label: clean(label) || undefined,
  });
}

// Keep the visible sort order intact: consecutive rows of one company share a
// company-parent row; a later run of the same company gets its own parent row
// so a global amount sort can interleave companies without losing hierarchy.
export function groupByCompany(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const groups = [];
  for (const row of list) {
    const code = row?.company_code ?? '—';
    const current = groups.at(-1);
    if (current && current.company_code === code) current.rows.push(row);
    else groups.push({ company_code: code, rows: [row] });
  }
  return groups;
}
