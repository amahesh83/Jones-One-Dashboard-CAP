// The order lines below one Open Commitment group (docs/drill-down-pilot-contract.md, sections 4.1, 5.2 and 7):
// what is asked for and what each answer says. Pure functions only. No value a person typed is in any message.

export const ITEM_SORT = {
  allowed: ['document_key', 'document_date', 'age_days', 'open'],
  defaultField: 'document_key',
  defaultDirection: 'asc',
  fieldTypes: { document_date: 'date', age_days: 'amount', open: 'amount' },
  labels: { document_key: 'Order', document_date: 'Order date', age_days: 'Age (days)', open: 'Open' },
};

export const AGE_BANDS = [
  { value: '0-30', label: '0 to 30 days' },
  { value: '31-60', label: '31 to 60 days' },
  { value: '61-90', label: '61 to 90 days' },
  { value: '91-plus', label: 'Over 90 days' },
];

// The address cannot carry a plus sign, so it holds 91-plus; the service knows the band as 91+.
const bandOf = (ageGroup) => (ageGroup === '91-plus' ? '91+' : ageGroup);

const AMOUNT = /^-?\d{1,22}(\.\d{1,6})?$/;
const FIELDS = [
  ['search', 'Order or supplier code starts with', /^[A-Za-z0-9]{1,40}$/, 'letters and digits only'],
  ['supplier_code', 'Supplier code', /^.{1,10}$/, 'up to 10 characters'],
  ['purchasing_group', 'Purchasing group', /^.{1,3}$/, 'up to 3 characters'],
  ['date_from', 'Ordered from', /^\d{4}-\d{2}-\d{2}$/, 'a date'],
  ['date_to', 'Ordered to', /^\d{4}-\d{2}-\d{2}$/, 'a date'],
  ['open_min', 'Open from', AMOUNT, 'a number such as 1500.50'],
  ['open_max', 'Open to', AMOUNT, 'a number such as 1500.50'],
];

export const FILTER_FIELDS = FIELDS.map(([key, label, pattern]) => ({ key, label, test: (value) => pattern.test(value) }));

// The filters as typed, ready to send, or why they cannot be sent.
export function readFilters(draft) {
  const filters = {};
  for (const [key, label, pattern, expected] of FIELDS) {
    const value = String(draft?.[key] ?? '').trim();
    if (!value) continue;
    if (!pattern.test(value)) return { error: `${label}: enter ${expected}.` };
    filters[key] = value;
  }
  if (Boolean(filters.date_from) !== Boolean(filters.date_to)) return { error: 'Enter both order dates, or neither.' };
  return { filters };
}

// With `rateType` the lines are asked for in EUR: the figure is then the company's, whatever basis and currency say.
export function exploreRequest({ companies, group, version, detailVersion, ageGroup, filters, sort, pageSize, marker, rateType }) {
  return {
    companies,
    company_code: group.company_code,
    ...(rateType ? { currency_view: 'EUR', expected_rate_type: rateType } : { basis: group.basis, currency: group.currency }),
    category: 'PO',
    expected_version: version,
    ...(Number.isInteger(detailVersion) ? { expected_detail_version: detailVersion } : {}),
    ...(ageGroup ? { bucket: bandOf(ageGroup) } : {}),
    ...filters,
    sort: `${sort.field} ${sort.direction}`,
    top: pageSize,
    ...(marker ? { marker } : {}),
  };
}

// An expired session, lost access or a changed version: what was typed and shown goes with the answer (section 7).
export function endsView(error) {
  return [401, 403, 409].includes(error?.status) || Boolean(error?.requiresSignIn) || error?.code === 'VersionChanged';
}

export function errorWords(error) {
  const status = error?.status;
  if (status === 401 || error?.requiresSignIn) return 'Sign in again.';
  if (status === 400) return 'Could not show this. Start again from the total.';
  if (status === 403) return 'You do not have access.';
  if (status === 404) return 'This item is not available.';
  if (status === 409) return 'The data has changed. Refresh.';
  if (status === 424) return 'Not published.';
  return 'Could not load. Try again.';
}
