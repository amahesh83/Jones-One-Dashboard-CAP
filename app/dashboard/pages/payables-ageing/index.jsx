import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedState } from '../../report-unpublished.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
} from '../../service-state.js';
import { useEffect, useRef, useState } from 'react';
import { json } from '../../api.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, serverOrderBy, sortRows, sortValue } from '../../custom-sort.js';
import styles from './styles.js';

// Payables Ageing inside ReportFrame: published aggregate coverage on Overview, the exact
// age-bucket groups on Rows, and an honest unsupported state on Exports (the service has no
// export function). Coverage and Groups are read pinned to one publication version with
// 200-row paging. Company, basis and currency filter both Coverage and Groups on the server;
// an age bucket filters Groups only because Coverage has no bucket field. A chart bar applies
// the bar's complete supported company/basis/currency/bucket slice, resets paging, and is
// shown as removable chips. No figure is summed, converted or combined in the browser;
// total_text and line_count are shown exactly as returned, and age_basis/as_of are shown
// verbatim with no default or inference. The measure is a synthetic aggregate publication,
// not SAP-certified.
const SERVICE = 'odata/v4/payables-ageing/';
const PAYABLES_AGEING_NOTES = notesFor('payables-ageing');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COVERAGE_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows', 'cleared_rows', 'eligible_rows', 'zero_open_rows'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'];
const COVERAGE_ORDER = ['company_code', 'basis', 'currency'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'bucket'];
const COVERAGE_SORT_OPTIONS = [
  { field: 'source_rows', direction: 'desc', label: 'Source rows: highest first' },
  { field: 'source_rows', direction: 'asc', label: 'Source rows: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'basis', direction: 'asc', label: 'Basis: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
];
const COVERAGE_DEFAULT_SORT = { field: 'source_rows', direction: 'desc' };
const COVERAGE_SORT_FIELDS = ['source_rows', 'company_code', 'basis', 'currency'];
const COVERAGE_FIELD_TYPES = {
  source_rows: 'numeric', open_rows: 'numeric', cleared_rows: 'numeric', eligible_rows: 'numeric', zero_open_rows: 'numeric',
  company_code: 'text', basis: 'text', currency: 'text', as_of: 'date',
};
const COVERAGE_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'basis', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
];
const GROUP_SORT_OPTIONS = [
  { field: 'total_text', direction: 'desc', label: 'Total: highest first' },
  { field: 'total_text', direction: 'asc', label: 'Total: lowest first' },
  { field: 'line_count', direction: 'desc', label: 'Lines: highest first' },
  { field: 'line_count', direction: 'asc', label: 'Lines: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'basis', direction: 'asc', label: 'Basis: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
  { field: 'bucket', direction: 'asc', label: 'Bucket: A–Z' },
];
const GROUP_DEFAULT_SORT = { field: 'total_text', direction: 'desc' };
const GROUP_SORT_FIELDS = ['total_text', 'line_count', 'company_code', 'basis', 'currency', 'bucket'];
// The server compares total_text as text, not as an exact decimal, so the
// Groups request keeps a stable page order and the loaded rows are sorted
// exactly in the browser (with an honest note while more rows remain).
const GROUP_SERVER_FIELDS = ['line_count', 'company_code', 'basis', 'currency', 'bucket'];
const GROUP_FIELD_TYPES = {
  total_text: 'amount', line_count: 'numeric',
  company_code: 'text', basis: 'text', currency: 'text', bucket: 'text', as_of: 'date',
};
const GROUP_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'basis', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
  { field: 'bucket', direction: 'asc' },
];
const EMPTY_FILTERS = Object.freeze({});
const FILTER_LABELS = Object.freeze({ company_code: 'Company', basis: 'Basis', currency: 'Currency', bucket: 'Age bucket' });
const SLICE_KEYS = ['company_code', 'basis', 'currency', 'bucket'];
const COMPANY_PATTERN = /^[A-Za-z0-9]{1,4}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const BUCKET_PATTERN = /^[A-Za-z0-9+._-]{1,32}$/;

function readPinned(id) {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
    return Array.isArray(raw) && raw.includes(id);
  } catch {
    return false;
  }
}

function usePinned(id) {
  const [pinned, setPinned] = useState(() => readPinned(id));
  function toggle() {
    setPinned((current) => {
      const next = !current;
      try {
        const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
        const list = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : [];
        const updated = next ? [...new Set([id, ...list])] : list.filter((item) => item !== id);
        localStorage.setItem(PINS_KEY, JSON.stringify(updated));
      } catch {
        // Pinning is a harmless display preference only.
      }
      return next;
    });
  }
  return [pinned, toggle];
}

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary')?.click();
}

function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

function useAccessibleTotal(companies) {
  const [total, setTotal] = useState(() => {
    if (!companies) return null;
    if (companies !== 'all') return new Set(String(companies).split(',').filter(Boolean)).size;
    return null;
  });
  useEffect(() => {
    if (!companies) { setTotal(null); return undefined; }
    if (companies !== 'all') {
      setTotal(new Set(String(companies).split(',').filter(Boolean)).size);
      return undefined;
    }
    let alive = true;
    json('odata/v4/companies/myCompanies()').then((result) => {
      if (alive && Array.isArray(result?.value)) setTotal(result.value.length);
    }).catch(() => { if (alive) setTotal(null); });
    return () => { alive = false; };
  }, [companies]);
  return total;
}

function basisLabel(basis) {
  if (basis === 'DOCUMENT') return 'Document';
  if (basis === 'LOCAL') return 'Local';
  return valueText(basis);
}

function filterText(filters, entity) {
  const clean = sanitizeAgeingFilters(filters);
  const parts = [];
  if (clean.company_code) parts.push(`company_code eq '${clean.company_code.replaceAll("'", "''")}'`);
  if (clean.basis) parts.push(`basis eq '${clean.basis}'`);
  if (clean.currency) parts.push(`currency eq '${clean.currency}'`);
  if (entity === 'Groups' && clean.bucket) {
    parts.push(`bucket eq '${clean.bucket.replaceAll("'", "''")}'`);
  }
  return parts.join(' and ');
}

function listUrl(entity, companies, skip, version, filters = EMPTY_FILTERS, sort = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  let order;
  if (entity === 'Coverage') {
    order = serverOrderBy(sort, COVERAGE_SORT_FIELDS, ['company_code', 'basis', 'currency']) || COVERAGE_ORDER.join(',');
  } else if (sort?.field === 'total_text') {
    order = GROUP_ORDER.join(',');
  } else {
    order = serverOrderBy(sort, GROUP_SERVER_FIELDS, ['company_code', 'basis', 'currency', 'bucket']) || GROUP_ORDER.join(',');
  }
  const filter = filterText(filters, entity);
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${encodeURIComponent(order)}&$top=${PAGE_SIZE}&$skip=${skip}`
    + (filter ? `&$filter=${encodeURIComponent(filter)}` : '');
}

async function readPage(entity, companies, skip, version, signal, filters = EMPTY_FILTERS, sort = null) {
  const response = await fetch(listUrl(entity, companies, skip, version, filters, sort), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error(`The service returned an invalid ${entity} response.`);
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
    throw Object.assign(new Error(`The service returned ${entity} rows from different or unknown versions.`), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

async function readSnapshot(companies, signal, filters = EMPTY_FILTERS, pinnedVersion = null, sorts = {}) {
  let coverage;
  let groups;
  let version = pinnedVersion;
  if (version !== null && version !== undefined) {
    coverage = await readPage('Coverage', companies, 0, version, signal, filters, sorts.Coverage);
    groups = await readPage('Groups', companies, 0, version, signal, filters, sorts.Groups);
  } else {
    coverage = await readPage('Coverage', companies, 0, null, signal, filters, sorts.Coverage);
    version = coverage.version;
    if (version !== null) {
      groups = await readPage('Groups', companies, 0, version, signal, filters, sorts.Groups);
    } else {
      groups = await readPage('Groups', companies, 0, null, signal, filters, sorts.Groups);
      version = groups.version;
      if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, filters, sorts.Coverage);
    }
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return isVersionChangedFailure(failure);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function valueText(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function ageBasisText(value) {
  return value === null || value === undefined || value === ''
    ? 'Finance basis decision pending'
    : String(value);
}

function asOfText(value) {
  return valueText(value);
}

function sanitizeAgeingFilters(filters) {
  const clean = {};
  if (typeof filters?.company_code === 'string' && COMPANY_PATTERN.test(filters.company_code)) clean.company_code = filters.company_code;
  if (filters?.basis === 'DOCUMENT' || filters?.basis === 'LOCAL') clean.basis = filters.basis;
  if (typeof filters?.currency === 'string' && CURRENCY_PATTERN.test(filters.currency)) clean.currency = filters.currency;
  if (typeof filters?.bucket === 'string' && BUCKET_PATTERN.test(filters.bucket)) clean.bucket = filters.bucket;
  return clean;
}

function displayFilterValue(key, value) {
  return key === 'basis' ? basisLabel(value) : String(value);
}

function describeSlice(filters) {
  const clean = sanitizeAgeingFilters(filters);
  const parts = SLICE_KEYS.filter((key) => clean[key] !== undefined)
    .map((key) => `${FILTER_LABELS[key]}: ${displayFilterValue(key, clean[key])}`);
  return parts.length ? parts.join(' · ') : 'none';
}

function coverageSliceSentence(filters) {
  const clean = sanitizeAgeingFilters(filters);
  if (!Object.keys(clean).length) return 'No report slice filter is applied.';
  const parts = [];
  if (clean.company_code) parts.push(`company ${clean.company_code}`);
  if (clean.basis) parts.push(`basis ${basisLabel(clean.basis)}`);
  if (clean.currency) parts.push(`currency ${clean.currency}`);
  const bucket = clean.bucket
    ? `; age bucket ${clean.bucket} applies to Groups only because Coverage has no age-bucket field`
    : '';
  return `Applied slice: ${parts.join(' · ')}${bucket}. Coverage rows are filtered on the server by company, basis and currency.`;
}

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(value, max) {
  if (max <= 0n) return 0;
  const magnitude = value < 0n ? -value : value;
  return Number((magnitude * 5000n) / max) / 100;
}

function CoverageTable({ rows, emptyMessage }) {
  if (!rows.length) {
    return <p role="status" className="payables-ageing-status">{emptyMessage ?? 'No coverage rows were returned for this company scope. Empty rows do not establish a zero open position or a published age basis.'}</p>;
  }
  return <>
    <div className="payables-ageing-table-wrap" role="region" aria-label="Payables Ageing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="payables-ageing-table">
        <caption className="visually-hidden">Payables Ageing coverage by company, basis and currency with published age basis, as-of date and row counts</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Age basis</th><th scope="col">As of</th><th scope="col">Source rows</th>
          <th scope="col">Open rows</th><th scope="col">Cleared rows</th><th scope="col">Eligible rows</th>
          <th scope="col">Zero open rows</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.basis)}</td>
          <td>{valueText(row.currency)}</td><td>{ageBasisText(row.age_basis)}</td>
          <td>{asOfText(row.as_of)}</td>
          <td className="amount">{valueText(row.source_rows)}</td>
          <td className="amount">{valueText(row.open_rows)}</td>
          <td className="amount">{valueText(row.cleared_rows)}</td>
          <td className="amount">{valueText(row.eligible_rows)}</td>
          <td className="amount">{valueText(row.zero_open_rows)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows, emptyMessage }) {
  if (!rows.length) {
    return <p role="status" className="payables-ageing-status">{emptyMessage ?? 'No age-bucket groups were returned for this company scope. Empty rows do not establish a zero open amount or line count.'}</p>;
  }
  return <>
    <div className="payables-ageing-table-wrap" role="region" aria-label="Payables Ageing groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="payables-ageing-table">
        <caption className="visually-hidden">Exact published open invoice age buckets and line counts by company, basis, currency and bucket</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Bucket</th><th scope="col">Age basis</th><th scope="col">As of</th>
          <th scope="col">Total</th><th scope="col">Lines</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.bucket}`}>
          <th scope="row">{valueText(row.company_code)}</th><td>{valueText(row.basis)}</td>
          <td>{valueText(row.currency)}</td><td>{valueText(row.bucket)}</td>
          <td>{ageBasisText(row.age_basis)}</td><td>{asOfText(row.as_of)}</td>
          <td className="amount">{valueText(row.total_text)}</td>
          <td className="amount">{valueText(row.line_count)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function groupSeries(groups) {
  const series = [];
  const byKey = new Map();
  for (const row of groups) {
    const key = `${row.company_code ?? ''}|${row.basis ?? ''}|${row.currency ?? ''}`;
    let item = byKey.get(key);
    if (!item) {
      item = {
        key,
        company_code: row.company_code,
        basis: row.basis,
        currency: row.currency,
        age_basis: row.age_basis,
        as_of: row.as_of,
        rows: [],
      };
      byKey.set(key, item);
      series.push(item);
    }
    item.rows.push(row);
  }
  return series;
}

function exactBarSlice(row) {
  const candidate = {
    company_code: row.company_code,
    basis: row.basis,
    currency: row.currency,
    bucket: row.bucket,
  };
  if (SLICE_KEYS.some((key) => typeof candidate[key] !== 'string')) return null;
  const clean = sanitizeAgeingFilters(candidate);
  return SLICE_KEYS.every((key) => clean[key] === candidate[key]) ? clean : null;
}

function sameSlice(filters, slice) {
  const clean = sanitizeAgeingFilters(filters);
  return Boolean(slice) && SLICE_KEYS.every((key) => clean[key] === slice[key]);
}

function AgeingChart({ groups, filters, onSlice }) {
  if (!groups.length) {
    return (
      <section className="report-chart panel" aria-label="Open amount by age bucket chart">
        <div className="report-chart-head"><div><h2>Open amount by age bucket</h2>
          <p className="muted">No published age-bucket groups in this selection.</p></div></div>
        <p className="report-chart-empty muted" role="status">Empty rows do not establish a zero open amount.</p>
      </section>
    );
  }
  const series = groupSeries(groups);
  return (
    <section className="report-chart panel" aria-label="Open amount by age bucket chart">
      <div className="report-chart-head">
        <div>
          <h2>Open amount by age bucket</h2>
          <p className="muted">Exact published open amounts by company, basis, currency and age bucket. Each company, basis and currency group uses its own relative scale; currencies and amount bases are never combined.</p>
        </div>
      </div>
      {series.map((item) => {
        const scale = Math.max(0, ...item.rows.map((row) => String(valueText(row.total_text)).split('.')[1]?.length ?? 0));
        const magnitudes = item.rows.map((row) => exactMagnitude(valueText(row.total_text), scale));
        const max = magnitudes.reduce((largest, value) => {
          const magnitude = value < 0n ? -value : value;
          return magnitude > largest ? magnitude : largest;
        }, 0n);
        return (
          <div className="payables-ageing-chart-series" key={item.key} role="group"
            aria-label={`${valueText(item.company_code)} ${basisLabel(item.basis)} ${valueText(item.currency)} age buckets`}>
            <div className="payables-ageing-chart-series-head">
              <h3>{valueText(item.company_code)} · {basisLabel(item.basis)} · {valueText(item.currency)}</h3>
              <p className="muted">age basis {ageBasisText(item.age_basis)} · as of {asOfText(item.as_of)} · each series uses its own relative scale</p>
            </div>
            <div className="report-chart-bars" role="group"
              aria-label={`${valueText(item.company_code)} ${basisLabel(item.basis)} ${valueText(item.currency)} age bucket bars`}>
              {item.rows.map((row, index) => {
                const amount = valueText(row.total_text);
                const magnitude = magnitudes[index];
                const slice = exactBarSlice(row);
                const active = slice ? sameSlice(filters, slice) : false;
                const ariaLabel = `Filter rows by company ${valueText(row.company_code)}, basis ${basisLabel(row.basis)}, currency ${valueText(row.currency)}, age bucket ${valueText(row.bucket)}. Published ${amount} ${valueText(row.currency)}, ${valueText(row.line_count)} open lines.`;
                const unavailable = slice ? '' : ' This bar cannot filter rows because its company, basis, currency or age bucket is missing or invalid.';
                return (
                  <button
                    type="button"
                    key={`${row.company_code}|${row.basis}|${row.currency}|${row.bucket}|${index}`}
                    className={`rank insightBar report-chart-bar${active ? ' active' : ''}`}
                    aria-pressed={active}
                    disabled={!slice}
                    title={`${ariaLabel}${unavailable}`}
                    onClick={slice ? () => onSlice(slice) : undefined}
                  >
                    <span>{valueText(row.bucket)}</span>
                    <span className="report-chart-bar-track" aria-hidden="true">
                      <i style={{ width: `${barWidth(magnitude, max)}%` }} />
                    </span>
                    <b>{amount} {valueText(row.currency)}</b>
                    <span className="visually-hidden"> — {ariaLabel}{unavailable}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <p className="report-chart-note muted">Exact aggregate totals stay separate by company, basis, currency and age bucket. Select a bucket to filter Coverage and Groups on the server by the complete supported slice; Coverage has no age-bucket field, so the bucket applies to Groups only. With an age-bucket slice active, the chart keeps the loaded pre-bucket groups so another bar replaces the slice.</p>
    </section>
  );
}

function AgeingFilters({ draft, options, onChange, onApply, onClear }) {
  const groups = [
    ['company_code', 'Company', options.companies.map((value) => ({ value, label: value }))],
    ['basis', 'Basis', [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }]],
    ['currency', 'Currency', options.currencies.map((value) => ({ value, label: value }))],
    ['bucket', 'Age bucket', options.buckets.map((value) => ({ value, label: value }))],
  ];
  function toggle(key, value) {
    const next = { ...draft };
    if (next[key] === value) delete next[key];
    else next[key] = value;
    onChange(next);
  }
  return (
    <form className="payables-ageing-filters" onSubmit={(event) => { event.preventDefault(); onApply(draft); }}>
      <fieldset>
        <legend>Supported filters</legend>
        {groups.map(([key, label, list]) => (
          <div className="payables-ageing-filter" key={key} role="group" aria-label={`${label} filter`}>
            <span className="payables-ageing-filter-label">{label}</span>
            {list.length === 0 && <span className="payables-ageing-filter-empty">No values loaded.</span>}
            {list.map((option) => (
              <button
                type="button"
                key={option.value}
                className={`chip${draft[key] === option.value ? ' active' : ''}`}
                aria-pressed={draft[key] === option.value}
                onClick={() => toggle(key, option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        ))}
        <p className="payables-ageing-filter-hint">Company, basis and currency filter Coverage and Groups on the server; an age bucket filters Groups only (Coverage has no bucket field).</p>
      </fieldset>
      <div className="payables-ageing-filter-actions">
        <button type="submit" className="btn primary sm">Apply filters</button>
        <button type="button" className="btn ghost sm" onClick={onClear}>Clear filters</button>
      </div>
    </form>
  );
}

function Page({ view, routeTab = null, onRouteState }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState(() => sanitizeAgeingFilters(EMPTY_FILTERS));
  const [draft, setDraft] = useState(() => sanitizeAgeingFilters(EMPTY_FILTERS));
  const [search, setSearch] = useState('');
  const [coverageSortChoice, setCoverageSortChoice] = useState(() => sortValue(COVERAGE_DEFAULT_SORT.field, COVERAGE_DEFAULT_SORT.direction));
  const [groupSortChoice, setGroupSortChoice] = useState(() => sortValue(GROUP_DEFAULT_SORT.field, GROUP_DEFAULT_SORT.direction));
  const [chartGroups, setChartGroups] = useState(null);
  const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const lastTabRef = useRef(routeTabOf(routeTab));
  const [pinned, togglePinned] = usePinned('payables-ageing');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const versionRef = useRef(null);
  const scopeRef = useRef(view.companies);
  const filterKey = JSON.stringify(filters);
  const coverageSort = parseSortValue(coverageSortChoice, COVERAGE_SORT_OPTIONS, COVERAGE_DEFAULT_SORT);
  const groupSort = parseSortValue(groupSortChoice, GROUP_SORT_OPTIONS, GROUP_DEFAULT_SORT);
  const sortKey = `${sortValue(coverageSort.field, coverageSort.direction)}|${sortValue(groupSort.field, groupSort.direction)}`;
  const sorts = { Coverage: coverageSort, Groups: groupSort };

  useEffect(() => {
    const next = routeTabOf(routeTab);
    if (next === lastTabRef.current) return;
    lastTabRef.current = next;
    setTab(next ?? 'overview');
  }, [routeTab]);

  useEffect(() => {
    setDraft(filters);
  }, [filterKey]);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    if (scopeRef.current !== view.companies) {
      scopeRef.current = view.companies;
      versionRef.current = null;
      setChartGroups(null);
    }
    setData(null);
    setError(null);
    setLoading(null);
    readSnapshot(view.companies, controller.signal, filters, versionRef.current, sorts).then((result) => {
      if (!controller.signal.aborted) {
        versionRef.current = result.version;
        if (filters.bucket === undefined) setChartGroups(result.groups);
        else setChartGroups((current) => current ?? result.groups);
        setData(result);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) versionRef.current = null;
        setChartGroups(null);
        setError(failure);
        if (isVersionConflict(failure)) setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, filterKey, sortKey]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    if (lastTabRef.current === normalized) return;
    lastTabRef.current = normalized;
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  function handleFailure(failure) {
    setError(failure);
    setChartGroups(null);
    if (isVersionConflict(failure)) {
      versionRef.current = null;
      controllerRef.current?.abort();
      setData(null);
    }
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const isCoverage = entity === 'Coverage';
    const rows = isCoverage ? data.coverage : data.groups;
    const hasMore = isCoverage ? data.coverageMore : data.groupsMore;
    if (!hasMore) return;
    setLoading(entity);
    setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, filters,
        isCoverage ? coverageSort : groupSort);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return isCoverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
    } catch (failure) {
      if (!controller.signal.aborted) handleFailure(failure);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function applyFilters(nextFilters, options = {}) {
    const clean = sanitizeAgeingFilters(nextFilters);
    setFilters(clean);
    setDraft(clean);
    setSearch('');
    if (options.toRows) changeTab('rows');
  }

  function clearFilters() {
    setFilters({});
    setDraft({});
    setSearch('');
  }

  function applyBarSlice(slice) {
    const clean = sanitizeAgeingFilters(slice);
    if (clean.company_code === undefined || clean.basis === undefined
      || clean.currency === undefined || clean.bucket === undefined) return;
    setChartGroups((current) => current ?? data?.groups ?? null);
    applyFilters(clean, { toRows: true });
  }

  function clearAll() {
    clearFilters();
  }

  const versionChanged = isVersionConflict(error);
  const failureKind = error ? classifyServiceFailure(error) : null;
  const companies = companyScopeText(view.companies);
  const sliceDescription = describeSlice(filters);
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const status = isUnpublishedFailure(error)
    ? (
      <UnpublishedState
        service="Payables Ageing"
        companies={companies}
        error={error}
        detail="Payables Ageing has no active publication for this company scope. Missing publication is not an empty result and does not mean zero."
      />
    )
    : error && <p role="alert" className="payables-ageing-error">
      {versionChanged ? 'The publication version changed while this report was loading or paging. Previous values are withheld. '
        : `${failureMessageFor(error, 'Payables Ageing')} `}
      {versionChanged
        ? <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>
        : (failureKind !== 'access-denied' && failureKind !== 'sign-in'
          ? <button type="button" onClick={() => setReload((value) => value + 1)}>Retry report</button>
          : null)}
    </p>;
  const scopeBar = (
    <section className="payables-ageing-intro scopeband panel" aria-label="Applied scope">
      <p className="payables-ageing-synthetic">Synthetic aggregate publication · not SAP-certified</p>
      <p>This publication stores synthetic aggregate age buckets only. No full as-of reconstruction from cash, credits and clearing events; no due-date ageing; whether AR is in the first finance pack is unclear. Age basis and as-of date are shown verbatim as published, never defaulted or inferred. Currencies and amount bases are never combined; no reporting-currency or group total is shown. Group EUR unavailable: no approved server-side conversion contract; amounts are never converted or combined in the browser.</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this as-of publication.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      {data && <p className="payables-ageing-version">{data.version === null
        ? 'No row version was returned for this empty company scope; publication state and age basis are unknown.'
        : `Data version ${data.version}`}</p>}
    </section>
  );
  const loadingStatus = !data && !error
    ? <p role="status" className="payables-ageing-status">Loading Payables Ageing publication…</p>
    : null;
  const hasData = Boolean(data);
  const searchNeedle = search.trim().toLowerCase();
  const matchSearch = (row) => {
    if (!searchNeedle) return true;
    return [
      row.company_code, row.basis, row.currency, row.bucket, row.age_basis, row.as_of,
      row.source_rows, row.open_rows, row.cleared_rows, row.eligible_rows, row.zero_open_rows,
      row.total_text, row.line_count,
    ].some((value) => String(value ?? '').toLowerCase().includes(searchNeedle));
  };
  const sortedCoverage = hasData
    ? sortRows(data.coverage, coverageSort, COVERAGE_FIELD_TYPES, COVERAGE_TIE_BREAKERS) : [];
  const sortedGroups = hasData
    ? sortRows(data.groups, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : [];
  const shownCoverage = sortedCoverage.filter(matchSearch);
  const shownGroups = sortedGroups.filter(matchSearch);
  const chartSource = chartGroups ?? data?.groups ?? null;
  const sortedChartGroups = chartSource
    ? sortRows(chartSource, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : null;
  const groupSortPartial = Boolean(data?.groupsMore && groupSort.field === 'total_text');
  const asOfValues = data ? [...new Set([...data.coverage, ...data.groups]
    .map((row) => row.as_of).filter((value) => value !== null && value !== undefined && value !== ''))] : [];
  const ageBasisValues = data ? [...new Set([...data.coverage, ...data.groups]
    .map((row) => row.age_basis).filter((value) => value !== null && value !== undefined && value !== ''))] : [];
  const asOfDescription = asOfValues.length === 1
    ? asOfValues[0]
    : 'as_of per coverage and group row, as published';
  const ageBasisDescription = ageBasisValues.length > 0
    ? (ageBasisValues.length === 1 ? ageBasisValues[0] : 'Per row as published')
    : 'Finance basis decision pending (no age basis published)';
  const asOfDefinition = asOfValues.length > 0
    ? (asOfValues.length === 1 ? asOfValues[0] : 'Per row as published')
    : 'Not returned';

  const options = {
    companies: data ? [...new Set([...data.coverage, ...data.groups]
      .map((row) => row.company_code).filter(Boolean))].sort() : [],
    currencies: data ? [...new Set([...data.coverage, ...data.groups]
      .map((row) => row.currency).filter(Boolean))].sort() : [],
    buckets: data ? [...new Set(data.groups.map((row) => row.bucket).filter(Boolean))].sort() : [],
  };
  for (const [key, optionKey] of [['company_code', 'companies'], ['currency', 'currencies'], ['bucket', 'buckets']]) {
    const value = filters[key];
    if (typeof value === 'string' && !options[optionKey].includes(value)) options[optionKey].push(value);
  }
  for (const optionKey of ['companies', 'currencies', 'buckets']) options[optionKey].sort();
  const appliedChips = Object.entries(filters).map(([key, value]) => ({
    key,
    text: `${FILTER_LABELS[key]}: ${displayFilterValue(key, value)}`,
    onClear: () => applyFilters({ ...filters, [key]: undefined }),
    clearLabel: `Remove ${FILTER_LABELS[key]} filter`,
  }));
  const hasFilters = Object.keys(filters).length > 0;
  const filterBar = (
    <AgeingFilters
      draft={draft}
      options={options}
      onChange={setDraft}
      onApply={(next) => applyFilters(next)}
      onClear={clearFilters}
    />
  );

  const overview = (
    <>
      {status}
      {loadingStatus}
      {data && <section className="payables-ageing-section" aria-labelledby="payables-ageing-coverage-heading">
        <div className="payables-ageing-section-heading">
          <h2 id="payables-ageing-coverage-heading">Coverage by company, basis and currency</h2>
          {data.version !== null && <button type="button" className="payables-ageing-more" onClick={() => loadMore('Coverage')}
            disabled={!data.coverageMore || !!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
        </div>
        <SortByControl
          idPrefix="payables-coverage-sort"
          label="Sort coverage rows by"
          value={coverageSortChoice}
          onChange={setCoverageSortChoice}
          options={COVERAGE_SORT_OPTIONS}
        />
        <p className="payables-ageing-table-hint">Age basis and as-of date are shown exactly as each published row returned them. When no age basis is published the row shows Finance basis decision pending; no age basis is assumed or filled in. Coverage is published by company, basis and currency; {hasFilters ? coverageSliceSentence(filters) : 'age buckets are only in Groups.'}</p>
        <CoverageTable rows={shownCoverage} emptyMessage={data.coverage.length > 0 && searchNeedle
          ? 'No loaded coverage rows match this loaded-row search.'
          : hasFilters
            ? 'No coverage rows were returned for the applied slice. Empty rows do not establish a zero open position or a published age basis.'
            : undefined} />
        {loading && <p role="status" className="payables-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
      </section>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {loadingStatus}
      {data && <section className="payables-ageing-section" aria-labelledby="payables-ageing-groups-heading">
        <div className="payables-ageing-section-heading">
          <h2 id="payables-ageing-groups-heading">Age-bucket groups</h2>
          {data.version !== null && <button type="button" className="payables-ageing-more" onClick={() => loadMore('Groups')}
            disabled={!data.groupsMore || !!loading}>{loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
        </div>
        <SortByControl
          idPrefix="payables-groups-sort"
          label="Sort age-bucket groups by"
          value={groupSortChoice}
          onChange={setGroupSortChoice}
          options={GROUP_SORT_OPTIONS}
        />
        {groupSortPartial && (
          <p role="note" className="payables-ageing-sort-note">
            Total sorting applies to the {data.groups.length} loaded group rows; more rows are available with More groups.
          </p>
        )}
        <p className="payables-ageing-table-hint">Groups by company, basis, currency and bucket. Exact published total_text and line_count are shown as returned; rows are not summed, netted, converted or combined across currencies or buckets. Age basis and as-of date appear verbatim as published.</p>
        <GroupsTable rows={shownGroups} emptyMessage={data.groups.length > 0 && searchNeedle
          ? 'No loaded age-bucket groups match this loaded-row search.'
          : hasFilters
            ? 'No age-bucket groups were returned for the applied slice. Empty rows do not establish a zero open amount or line count.'
            : undefined} />
        {loading && <p role="status" className="payables-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
      </section>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      <section className="payables-ageing-section" aria-label="Exports">
        <h2>Exports</h2>
        <p role="status" className="payables-ageing-status">Exports are not available for Payables Ageing. The PayablesAgeingService declares no export functions, so no CSV or Excel file can be produced from this screen.</p>
        <p className="payables-ageing-table-hint">Applied export scope: company scope {companies}; report filters: {sliceDescription}. No export function exists, so no file is produced and no unfiltered or wider extract is offered.</p>
      </section>
    </>
  );

  const targetCompanies = filters.company_code
    ? [filters.company_code]
    : view.companies === 'all' ? null : String(view.companies ?? '').split(',').filter(Boolean);
  const coverageItems = [];
  if (data && data.version !== null) {
    data.coverage.forEach((row, index) => {
      coverageItems.push({
        code: row.company_code,
        state: row.age_basis ? 'ready' : 'partial',
        stateLabel: row.age_basis ? 'Published' : 'Age basis pending',
        detail: `${basisLabel(row.basis)} · ${row.currency} · age basis ${ageBasisText(row.age_basis)} · as of ${asOfText(row.as_of)} · ${valueText(row.open_rows)} open rows · row ${index + 1}`,
      });
    });
    if (targetCompanies && !data.coverageMore) {
      const seen = new Set(data.coverage.map((row) => row.company_code).filter(Boolean));
      for (const code of targetCompanies) {
        if (seen.has(code)) continue;
        coverageItems.push({
          code,
          state: 'missing',
          stateLabel: 'No coverage row returned',
          detail: `No coverage row was returned for this company in the applied slice${filters.bucket ? ' (Coverage has no age-bucket field)' : ''}; absence does not establish zero or a published age basis.`,
        });
      }
    }
  }
  const coverageReporting = data && data.version !== null
    ? new Set(data.coverage.map((row) => row.company_code).filter(Boolean)).size
    : undefined;
  const totalCompanies = targetCompanies ? targetCompanies.length : accessibleTotal;
  const coverage = data ? (data.version !== null ? {
    reporting: coverageReporting,
    total: totalCompanies || undefined,
    note: `Published aggregate coverage by company, basis and currency with age basis, as-of date and row counts. Age basis and as-of date are shown verbatim as published. ${coverageSliceSentence(filters)}`,
    items: coverageItems,
  } : {
    note: 'No row version was returned for this empty company scope; publication state and age basis are unknown.',
    items: [],
  }) : undefined;

  let serviceState;
  if (isUnpublishedFailure(error)) serviceState = 'unpublished';
  else if (isVersionConflict(error)) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const figure = data ? (
    <div className="payables-ageing-figure">
      <p className="eyebrow">Published age basis</p>
      <p className="payables-ageing-figure-value">{ageBasisDescription}</p>
      <p className="muted">As of: {asOfDescription}</p>
      <p className="muted">Aggregate groups only; no due-date implication. Amounts and bases are never combined.</p>
    </div>
  ) : null;

  const coverageBucketNote = filters.bucket
    ? ' (Coverage has no age-bucket field; bucket applies to Groups only)'
    : '';
  const resultCount = data ? [
    `Loaded: ${shownCoverage.length}${searchNeedle ? ` of ${data.coverage.length}` : ''} coverage rows${coverageBucketNote}${data.coverageMore ? ' (more available)' : ''}`,
    `${shownGroups.length}${searchNeedle ? ` of ${data.groups.length}` : ''} age-bucket groups${data.groupsMore ? ' (more available)' : ''}`,
  ].join(' · ') : null;

  return <div className="payables-ageing">
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Payables Ageing report"
      reportTitle="Payables Ageing"
      pinned={pinned}
      onTogglePin={togglePinned}
      backLabel="Finance & Payables"
      backHref="#/area/payables"
      eyebrow="Payables / report"
      definition={PAYABLES_AGEING_NOTES.definition}
      calculation={calculationLines(PAYABLES_AGEING_NOTES)}
      definitionDetails={[
        { label: 'Age basis', text: ageBasisDescription },
        { label: 'As of', text: asOfDefinition },
        { label: 'Publication', text: 'Synthetic aggregate publication · not SAP-certified' },
      ]}
      availableFilters={['company_code', 'basis', 'currency', 'bucket']}
      dateSemantics="as-of"
      asOf={asOfDescription}
      serviceState={serviceState === 'unpublished' ? undefined : serviceState}
      dataVersion={data?.version ?? undefined}
      companyLabel={companyScopeText(view.companies)}
      onOpenCompanyPicker={openScopePicker}
      currencyModes={['DOCUMENT', 'LOCAL']}
      question="How long have unpaid invoices been open?"
      explanation="Open supplier invoice balances aged by posting date into whole-day buckets. Age does not imply a missed due date. Aggregate groups only; age basis and as-of date are shown verbatim, and bases, currencies and buckets are never combined."
      coverage={coverage}
      scopeBar={scopeBar}
      tab={tab}
      onTabChange={changeTab}
      chips={appliedChips}
      filterBar={filterBar}
      onClearFilters={(appliedChips.length || search || draft.company_code || draft.basis || draft.currency || draft.bucket) ? clearAll : undefined}
      search={{
        label: 'Search loaded rows',
        value: search,
        onChange: setSearch,
        placeholder: 'Search loaded coverage and group rows',
        hint: 'Searches only the rows already loaded on this page; the service has no free-text search contract.',
      }}
      chart={sortedChartGroups ? <AgeingChart groups={sortedChartGroups} filters={filters} onSlice={applyBarSlice} /> : undefined}
      figure={figure}
      resultCount={resultCount}
      exportAction={<span className="tag">On-screen only</span>}
      explore={[
        { key: 'invoice-timing', label: 'Invoice Timing', href: '#/report/invoice-timing' },
        { key: 'paid', label: 'Paid', href: '#/report/paid' },
      ]}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={data && data.version !== null
        ? <>Source: PayablesAgeingService · Synthetic aggregate publication, not SAP-certified · Version {data.version} · Read only · subject to reconciliation</>
        : 'Source: PayablesAgeingService · Synthetic aggregate publication, not SAP-certified · Read only · subject to reconciliation'}
    />
  </div>;
}

export default { id: 'payables-ageing', title: 'Payables Ageing', order: 71, area: 'payables', kind: 'report', Page };
