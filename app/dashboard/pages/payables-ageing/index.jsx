import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { json } from '../../api.js';
import styles from './styles.js';

// Payables Ageing inside ReportFrame: published aggregate coverage on Overview, the exact
// age-bucket groups on Rows, and an honest unsupported state on Exports (the service has no
// export function). Coverage and Groups are read pinned to one publication version with
// 200-row paging. No figure is summed, converted or combined in the browser; total_text and
// line_count are shown exactly as returned, and age_basis/as_of are shown verbatim with no
// default or inference. The measure is a synthetic aggregate publication, not SAP-certified.
const SERVICE = 'odata/v4/payables-ageing/';
const PAYABLES_AGEING_NOTES = notesFor('payables-ageing');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COVERAGE_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows', 'cleared_rows', 'eligible_rows', 'zero_open_rows'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'];
const COVERAGE_ORDER = ['company_code', 'basis', 'currency'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'bucket'];
const EMPTY_FILTERS = Object.freeze({});
const FILTER_LABELS = Object.freeze({ basis: 'Basis', currency: 'Currency', bucket: 'Age bucket' });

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
  const parts = [];
  if (filters?.basis === 'DOCUMENT' || filters?.basis === 'LOCAL') parts.push(`basis eq '${filters.basis}'`);
  if (typeof filters?.currency === 'string' && /^[A-Z]{3}$/.test(filters.currency)) {
    parts.push(`currency eq '${filters.currency}'`);
  }
  if (entity === 'Groups' && typeof filters?.bucket === 'string'
    && /^[A-Za-z0-9+._-]{1,32}$/.test(filters.bucket)) {
    parts.push(`bucket eq '${filters.bucket.replaceAll("'", "''")}'`);
  }
  return parts.join(' and ');
}

function listUrl(entity, companies, skip, version, filters = EMPTY_FILTERS) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const order = entity === 'Coverage' ? COVERAGE_ORDER : GROUP_ORDER;
  const filter = filterText(filters, entity);
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}`
    + (filter ? `&$filter=${encodeURIComponent(filter)}` : '');
}

async function readPage(entity, companies, skip, version, signal, filters = EMPTY_FILTERS) {
  const response = await fetch(listUrl(entity, companies, skip, version, filters), { signal });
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

async function readSnapshot(companies, signal, filters = EMPTY_FILTERS) {
  let coverage = await readPage('Coverage', companies, 0, null, signal, filters);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, filters);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, filters);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, filters);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same publication version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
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
  if (filters?.basis === 'DOCUMENT' || filters?.basis === 'LOCAL') clean.basis = filters.basis;
  if (typeof filters?.currency === 'string' && /^[A-Z]{3}$/.test(filters.currency)) clean.currency = filters.currency;
  if (typeof filters?.bucket === 'string' && /^[A-Za-z0-9+._-]{1,32}$/.test(filters.bucket)) clean.bucket = filters.bucket;
  return clean;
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

function AgeingChart({ groups, activeBucket, onBucket }) {
  if (!groups.length) {
    return (
      <section className="report-chart panel" aria-label="Open amount by age bucket chart">
        <div className="report-chart-head"><div><h2>Open amount by age bucket</h2>
          <p className="muted">No published age-bucket groups in this selection.</p></div></div>
        <p className="report-chart-empty muted" role="status">Empty rows do not establish a zero open amount.</p>
      </section>
    );
  }
  const first = groups[0];
  const groupKey = `${first.company_code}|${first.basis}|${first.currency}`;
  const rows = groups.filter((row) => `${row.company_code}|${row.basis}|${row.currency}` === groupKey);
  const scale = Math.max(0, ...rows.map((row) => String(valueText(row.total_text)).split('.')[1]?.length ?? 0));
  const magnitudes = rows.map((row) => exactMagnitude(valueText(row.total_text), scale));
  const max = magnitudes.reduce((largest, value) => {
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);

  return (
    <section className="report-chart panel" aria-label="Open amount by age bucket chart">
      <div className="report-chart-head">
        <div>
          <h2>Open amount by age bucket</h2>
          <p className="muted">{first.company_code} · {basisLabel(first.basis)} · {first.currency} · age basis {ageBasisText(first.age_basis)} · as of {asOfText(first.as_of)}</p>
        </div>
      </div>
      <div className="report-chart-bars" role="group" aria-label="Open amount by age bucket bars">
        {rows.map((row, index) => {
          const amount = valueText(row.total_text);
          const magnitude = magnitudes[index];
          const ariaLabel = `${row.bucket} ${amount} ${row.currency} open amount, ${row.company_code} ${basisLabel(row.basis)} age bucket ${row.bucket}: ${valueText(row.line_count)} open lines. Filter rows by this age bucket.`;
          return (
            <button
              type="button"
              key={`${row.bucket}|${index}`}
              className={`rank insightBar report-chart-bar${activeBucket === row.bucket ? ' active' : ''}`}
              aria-pressed={activeBucket === row.bucket}
              title={ariaLabel}
              onClick={() => onBucket(row.bucket)}
            >
              <span>{valueText(row.bucket)}</span>
              <span className="report-chart-bar-track" aria-hidden="true">
                <i style={{ width: `${barWidth(magnitude, max)}%` }} />
              </span>
              <b>{amount} {row.currency}</b>
              <span className="visually-hidden"> — Filter rows by age bucket {valueText(row.bucket)} for {row.company_code} {basisLabel(row.basis)} {row.currency}: {amount} {row.currency}, {valueText(row.line_count)} open lines.</span>
            </button>
          );
        })}
      </div>
      <p className="report-chart-note muted">Showing {first.company_code} · {basisLabel(first.basis)} · {first.currency} only; exact aggregate totals stay separate by company, basis, currency and bucket. Select a bucket to filter the age-bucket rows.</p>
    </section>
  );
}

function AgeingFilters({ draft, options, onChange, onApply, onClear }) {
  const groups = [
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
        <p className="payables-ageing-filter-hint">Basis and currency filter Coverage and Groups on the server; an age bucket filters Groups only (Coverage has no bucket field).</p>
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
  const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const lastTabRef = useRef(routeTabOf(routeTab));
  const [pinned, togglePinned] = usePinned('payables-ageing');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const filterKey = JSON.stringify(filters);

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
    setData(null);
    setError(null);
    setLoading(null);
    readSnapshot(view.companies, controller.signal, filters).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setError(failure);
        if (isVersionConflict(failure)) setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, filterKey]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    if (lastTabRef.current === normalized) return;
    lastTabRef.current = normalized;
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  function handleFailure(failure) {
    setError(failure);
    if (isVersionConflict(failure)) {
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
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, filters);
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

  function applyBucket(bucket) {
    const next = { ...filters };
    if (next.bucket === bucket) delete next.bucket;
    else next.bucket = bucket;
    applyFilters(next, { toRows: true });
  }

  function clearAll() {
    clearFilters();
  }

  const versionChanged = isVersionConflict(error);
  const companies = companyScopeText(view.companies);
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const status = error?.code === 'SourceNotPublished' || error?.status === 424
    ? <UnpublishedStatus />
    : error && <p role="alert" className="payables-ageing-error">
      {versionChanged ? 'The publication version changed while this report was loading or paging. Previous values are withheld. '
        : `Payables Ageing could not be loaded: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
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
  const shownCoverage = hasData ? data.coverage.filter(matchSearch) : [];
  const shownGroups = hasData ? data.groups.filter(matchSearch) : [];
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
    currencies: data ? [...new Set([...data.coverage, ...data.groups]
      .map((row) => row.currency).filter(Boolean))].sort() : [],
    buckets: data ? [...new Set(data.groups.map((row) => row.bucket).filter(Boolean))].sort() : [],
  };
  const appliedChips = Object.entries(filters).map(([key, value]) => ({
    key,
    text: `${FILTER_LABELS[key]}: ${key === 'basis' ? basisLabel(value) : value}`,
    onClear: () => applyFilters({ ...filters, [key]: undefined }),
    clearLabel: `Remove ${FILTER_LABELS[key]} filter`,
  }));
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
        <p className="payables-ageing-table-hint">Age basis and as-of date are shown exactly as each published row returned them. When no age basis is published the row shows Finance basis decision pending; no age basis is assumed or filled in.</p>
        <CoverageTable rows={shownCoverage} emptyMessage={data.coverage.length > 0 && searchNeedle
          ? 'No loaded coverage rows match this loaded-row search.'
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
        <p className="payables-ageing-table-hint">Groups by company, basis, currency and bucket. Exact published total_text and line_count are shown as returned; rows are not summed, netted, converted or combined across currencies or buckets. Age basis and as-of date appear verbatim as published.</p>
        <GroupsTable rows={shownGroups} emptyMessage={data.groups.length > 0 && searchNeedle
          ? 'No loaded age-bucket groups match this loaded-row search.'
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
      </section>
    </>
  );

  const coverageItems = data ? data.coverage.map((row, index) => ({
    code: row.company_code,
    state: row.age_basis ? 'ready' : 'partial',
    stateLabel: row.age_basis ? 'Published' : 'Age basis pending',
    detail: `${basisLabel(row.basis)} · ${row.currency} · age basis ${ageBasisText(row.age_basis)} · as of ${asOfText(row.as_of)} · ${valueText(row.open_rows)} open rows · row ${index + 1}`,
  })) : [];
  const coverageReporting = data && data.version !== null
    ? new Set(data.coverage.map((row) => row.company_code).filter(Boolean)).size
    : undefined;
  const totalCompanies = view.companies === 'all' ? accessibleTotal : String(view.companies ?? '').split(',').filter(Boolean).length;
  const coverage = data ? (data.version !== null ? {
    reporting: coverageReporting,
    total: totalCompanies || undefined,
    note: 'Published aggregate coverage by company, basis, currency and age bucket; age basis and as-of date are shown verbatim.',
    items: coverageItems,
  } : {
    note: 'No row version was returned for this empty company scope; publication state and age basis are unknown.',
    items: [],
  }) : undefined;

  let serviceState;
  if (error?.code === 'SourceNotPublished' || error?.status === 424) serviceState = 'unpublished';
  else if (error?.code === 'VersionChanged' || error?.status === 409) serviceState = 'version-changed';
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

  const resultCount = data ? [
    `Loaded: ${shownCoverage.length}${searchNeedle ? ` of ${data.coverage.length}` : ''} coverage rows${data.coverageMore ? ' (more available)' : ''}`,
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
      onClearFilters={(appliedChips.length || search || draft.basis || draft.currency || draft.bucket) ? clearAll : undefined}
      search={{
        label: 'Search loaded rows',
        value: search,
        onChange: setSearch,
        placeholder: 'Search loaded coverage and group rows',
        hint: 'Searches only the rows already loaded on this page; the service has no free-text search contract.',
      }}
      chart={data ? <AgeingChart groups={data.groups} activeBucket={filters.bucket ?? null} onBucket={applyBucket} /> : undefined}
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
