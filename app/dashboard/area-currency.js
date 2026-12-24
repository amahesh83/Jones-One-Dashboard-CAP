// AUD-48: an area chart shows one currency and one year at a time. It opens on the company's own
// currency and the newest year, not on whichever row the service happened to return first.

const clean = (value) => (typeof value === 'string' ? value.trim().toUpperCase() : '');

export function companyCurrency(companies, code) {
  return clean((companies ?? []).find((company) => company?.code === code)?.currency);
}

// The own currency of the first company (by code) in the chosen scope; '' when none is known.
export function scopeCurrency(companies, viewCompanies) {
  const chosen = !viewCompanies || viewCompanies === 'all' ? null : new Set(String(viewCompanies).split(','));
  const first = (companies ?? [])
    .filter((company) => clean(company?.currency) && (!chosen || chosen.has(company.code)))
    .sort((left, right) => String(left.code).localeCompare(String(right.code)))[0];
  return clean(first?.currency);
}

export function openingCurrency(available, preferred) {
  return preferred && available.includes(preferred) ? preferred : (available[0] ?? '');
}

// Stable: the returned order is kept inside one year.
// Company-currency figures are shown first when there are any (AUD-64, AUD-69);
// document-currency figures only when there is nothing else.
export function companyBasisFirst(rows) {
  const local = rows.filter((row) => row.basis === 'LOCAL');
  return local.length ? local : rows;
}

export function newestYearFirst(rows) {
  return [...rows].sort((left, right) => String(right.fiscal_year ?? '').localeCompare(String(left.fiscal_year ?? '')));
}
