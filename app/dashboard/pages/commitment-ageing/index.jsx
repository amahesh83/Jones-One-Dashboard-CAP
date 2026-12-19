import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { odataLiteral } from '../../report-rows.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

// Commitment Ageing inside ReportFrame: snapshot coverage, the age-bucket
// chart and the first preview of groups on Overview; the full coverage and
// groups tables on Rows; coverage and group exports on the Exports tab. The
// Coverage and Groups snapshot reads keep their shared snapshot version
// pinning. A chart bar is the slice: Groups rows are re-queried on the server
// with a $filter over company_code, basis, currency, category and bucket,
// pinned to the snapshot version, while the snapshot groups stay untouched so
// clearing the slice returns to them. No figure is summed or converted in the
// browser, and currencies are never combined.
//
// Coverage and Groups tables use the shared ReportRows component: server-side
// allow-listed sorting with stable tie-breaks, scoped paging, aria-sort and a
// truthful count only from @odata.count. The snapshot bootstrap read still
// discovers and pins the version, feeds the chart, and keeps one version for
// every read; the small bridge below serves unchanged first-page reads from
// that snapshot (no extra server call), observes paging/sort/slice responses
// for version conflicts and chart paging state, and keeps stale responses out.
const SERVICE = 'odata/v4/commitment-ageing/';
const COMMITMENT_AGEING_NOTES = notesFor('commitment-ageing');
const PAGE_SIZE = 200;
const ROWS_PAGE_SIZE = 50;
const ROWS_PAGE_SIZES = [25, 50, 100];
const PREVIEW_ROWS = 25;
const COVERAGE_COLUMNS = ['version', 'company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days', 'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines'];
const COVERAGE_ORDER = ['company_code'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'category', 'bucket'];
const COVERAGE_ORDER_CLAUSE = COVERAGE_ORDER.join(',');
const GROUP_ORDER_CLAUSE = GROUP_ORDER.join(',');

function groupsSliceFilter(slice) {
  return [
    `company_code eq ${odataLiteral(slice.company_code)}`,
    `basis eq ${odataLiteral(slice.basis)}`,
    `currency eq ${odataLiteral(slice.currency)}`,
    `category eq ${odataLiteral(slice.category)}`,
    `bucket eq ${odataLiteral(slice.bucket)}`,
  ].join(' and ');
}

function listUrl(entity, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const order = entity === 'Coverage' ? COVERAGE_ORDER : GROUP_ORDER;
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readPage(entity, companies, skip, version, signal) {
  const response = await fetch(listUrl(entity, companies, skip, version), { signal });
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

async function readSnapshot(companies, signal) {
  let coverage = await readPage('Coverage', companies, 0, null, signal);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same snapshot version.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

const COVERAGE_ROWS_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'business_date', label: 'Business date' },
  { key: 'time_zone', label: 'Time zone' },
  { key: 'metric_revision', label: 'Metric revision' },
  { key: 'max_lookback_days', label: 'Look-back days', amount: true, render: (row) => String(row.max_lookback_days) },
  { key: 'categories', label: 'Categories' },
  { key: 'included_states', label: 'Included states' },
  { key: 'included_lines', label: 'Included lines', amount: true, render: (row) => String(row.included_lines) },
  { key: 'lines_outside_window', label: 'Outside-window lines', amount: true, render: (row) => String(row.lines_outside_window) },
  { key: 'lines_truncated', label: 'Line list truncated', render: (row) => (row.lines_truncated ? 'Yes' : 'No') },
];

const GROUP_ROWS_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  { key: 'bucket', label: 'Age bucket' },
  { key: 'open_commitment', label: 'Open commitment', amount: true, render: (row) => String(row.open_commitment) },
  { key: 'lines', label: 'Lines', amount: true, render: (row) => String(row.lines) },
];

const COVERAGE_SORT = {
  allowed: COVERAGE_ROWS_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code'],
  defaultField: 'company_code',
  labels: Object.fromEntries(COVERAGE_ROWS_COLUMNS.map(({ key, label }) => [key, label])),
};

const GROUP_SORT = {
  allowed: GROUP_ROWS_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code', 'basis', 'currency', 'category', 'bucket'],
  defaultField: 'company_code',
  labels: Object.fromEntries(GROUP_ROWS_COLUMNS.map(({ key, label }) => [key, label])),
};

const COVERAGE_DEFAULT_SORT = Object.freeze({ field: 'company_code', direction: 'asc' });
const GROUP_DEFAULT_SORT = Object.freeze({ field: 'company_code', direction: 'asc' });

function rowsParams(companies, version, columns) {
  const params = [['companies', companies]];
  if (version !== null && version !== undefined) params.push(['expected_version', version]);
  params.push(['$select', columns.join(',')]);
  return params;
}

function coverageRowKey(row) {
  return row.company_code;
}

function groupRowKey(row) {
  return `${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}`;
}

function rowsQueryInfo(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.includes('odata/v4/commitment-ageing/')) return null;
  let url;
  try {
    url = new URL(rawUrl, globalThis.location.href);
  } catch {
    return null;
  }
  if (!url.searchParams.has('$count')) return null;
  const path = decodeURIComponent(url.pathname);
  const entity = path.endsWith('/Coverage') ? 'Coverage' : path.endsWith('/Groups') ? 'Groups' : null;
  return entity ? { url, entity } : null;
}

function rowsCacheKey(url) {
  return `${url.origin}${url.pathname}${url.search}`;
}

// A first-page, default-order, unfiltered read is exactly the page already
// returned by the snapshot bootstrap. Serve it from that response so the
// shared table does not repeat the same server read.
function snapshotRowsResponse(info, snapshot) {
  if (!snapshot) return null;
  const params = info.url.searchParams;
  if (params.get('companies') !== snapshot.companies) return null;
  const expected = params.get('expected_version');
  if (snapshot.version === null || snapshot.version === undefined) {
    if (expected !== null) return null;
  } else if (expected !== String(snapshot.version)) {
    return null;
  }
  if (params.get('$skip') !== '0' || params.get('$filter')) return null;
  const order = info.entity === 'Coverage' ? COVERAGE_ORDER_CLAUSE : GROUP_ORDER_CLAUSE;
  if ((params.get('$orderby') ?? '') !== order) return null;
  const rows = info.entity === 'Coverage' ? snapshot.coverage : snapshot.groups;
  if (!Array.isArray(rows)) return null;
  const top = Number(params.get('$top'));
  if (!Number.isInteger(top) || top <= 0) return null;
  return new Response(JSON.stringify({ value: rows.slice(0, top) }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function appendSnapshotPage(current, entity, rows, more) {
  if (!current || current.version === null || current.version === undefined) return null;
  const field = entity === 'Coverage' ? 'coverage' : 'groups';
  const keyOf = entity === 'Coverage' ? coverageRowKey : groupRowKey;
  const existing = Array.isArray(current[field]) ? current[field] : [];
  const seen = new Set(existing.map(keyOf));
  const added = [];
  for (const row of rows) {
    const key = keyOf(row);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(row);
  }
  return {
    ...current,
    [field]: [...existing, ...added],
    [entity === 'Coverage' ? 'coverageMore' : 'groupsMore']: more,
  };
}

function CoverageRows({ view, version, paged, onRefresh }) {
  return (
    <ReportRows
      ariaLabel="Commitment Ageing coverage rows"
      heading=""
      tableLabel="Commitment Ageing coverage table"
      tableClassName="commitment-ageing-table"
      columns={COVERAGE_ROWS_COLUMNS}
      rowKey={coverageRowKey}
      service={SERVICE}
      entity="Coverage"
      params={rowsParams(view.companies, version, COVERAGE_COLUMNS)}
      sortSpec={COVERAGE_SORT}
      defaultSort={COVERAGE_DEFAULT_SORT}
      paged={paged}
      defaultPageSize={paged ? ROWS_PAGE_SIZE : PREVIEW_ROWS}
      pageSizes={paged ? ROWS_PAGE_SIZES : [PREVIEW_ROWS]}
      loadingMessage="Loading coverage rows…"
      errorMessage="Coverage rows could not be loaded"
      emptyMessage="No coverage rows were returned for this company scope. Empty rows do not establish a zero amount or zero line count."
      onRefresh={onRefresh}
    />
  );
}

function GroupsRows({ view, version, slice, paged, onRefresh }) {
  const filtered = Boolean(slice);
  return (
    <ReportRows
      ariaLabel="Commitment Ageing groups rows"
      heading=""
      tableLabel="Commitment Ageing groups table"
      tableClassName="commitment-ageing-table"
      columns={GROUP_ROWS_COLUMNS}
      rowKey={groupRowKey}
      service={SERVICE}
      entity="Groups"
      params={rowsParams(view.companies, version, GROUP_COLUMNS)}
      basePredicates={filtered ? [groupsSliceFilter(slice)] : []}
      sortSpec={GROUP_SORT}
      defaultSort={GROUP_DEFAULT_SORT}
      paged={paged}
      defaultPageSize={paged ? ROWS_PAGE_SIZE : PREVIEW_ROWS}
      pageSizes={paged ? ROWS_PAGE_SIZES : [PREVIEW_ROWS]}
      loadingMessage={filtered ? 'Loading filtered groups…' : 'Loading groups…'}
      errorMessage="Groups rows could not be loaded"
      emptyMessage="No age-bucket groups were returned for this company scope. Empty rows do not establish a zero commitment amount or line count."
      onRefresh={onRefresh}
    />
  );
}

function parseAmountUnits(value) {
  const match = /^(-?)([0-9]+)(?:[.]([0-9]{1,6}))?$/.exec(String(value));
  if (!match) return null;
  const magnitude = BigInt(match[2]) * 1000000n + BigInt((match[3] ?? '').padEnd(6, '0'));
  return match[1] === '-' ? -magnitude : magnitude;
}

function absolute(value) {
  return value < 0n ? -value : value;
}

function percentWidth(value, maximum) {
  if (value === 0n || maximum === 0n) return '0%';
  const hundredths = (absolute(value) * 10000n) / maximum;
  return String(hundredths / 100n) + '.' + String(hundredths % 100n).padStart(2, '0') + '%';
}

// The service orders these key fields before bucket; a key change closes the preceding series.
function bucketSeries(rows) {
  const grouped = [];
  for (const row of rows) {
    const key = JSON.stringify([row.company_code, row.basis, row.currency, row.category]);
    let series = grouped[grouped.length - 1];
    if (!series || series.key !== key) {
      series = { key, company_code: row.company_code, basis: row.basis, currency: row.currency, category: row.category, rows: [] };
      grouped.push(series);
    }
    series.rows.push(row);
  }
  return grouped;
}
function ChartBar({ row, units, maximum, onSlice }) {
  const zero = units === 0n;
  const side = zero ? 'zero' : units < 0n ? 'negative' : 'positive';
  const style = { width: percentWidth(units, maximum), minWidth: zero ? '0px' : '1px' };
  const ariaLabel = `Filter rows: ${row.company_code}, ${row.basis} basis, ${row.currency}, ${row.category} category, ${row.bucket} age bucket, open commitment ${row.open_commitment} ${row.currency}, ${row.lines} lines. Filter age-bucket rows by this company, basis, currency, category and bucket.`;
  return (
    <li className="commitment-ageing-chart-row">
      <span className="commitment-ageing-chart-bucket">{row.bucket}</span>
      <button
        type="button"
        className="commitment-ageing-chart-bar-button"
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => onSlice({
          company_code: row.company_code,
          basis: row.basis,
          currency: row.currency,
          category: row.category,
          bucket: row.bucket,
          label: `${row.company_code} · ${row.basis} · ${row.currency} · ${row.category} · ${row.bucket}`,
        })}
      >
        <span className="commitment-ageing-chart-track" aria-hidden="true">
          <span className="commitment-ageing-chart-slot commitment-ageing-chart-negative">
            {side === 'negative' && <span className="commitment-ageing-chart-bar" style={style} />}
          </span>
          <span className="commitment-ageing-chart-axis" />
          <span className="commitment-ageing-chart-slot commitment-ageing-chart-positive">
            {side === 'positive' && <span className="commitment-ageing-chart-bar" style={style} />}
          </span>
        </span>
      </button>
      <span className="commitment-ageing-chart-amount">{String(row.open_commitment)} {row.currency}</span>
    </li>
  );
}

function AgeBucketChart({ rows, more, version, onSlice }) {
  if (version === null) return null;
  if (!rows.length) {
    return <section className="commitment-ageing-chart" aria-label="Age bucket chart preview">
      <h3>Age-bucket chart preview</h3>
      <p role="status">No age-bucket rows were returned; no chart is drawn and no zero amount is inferred.</p>
    </section>;
  }

  const allSeries = bucketSeries(rows);
  const incomplete = more ? allSeries.pop() : null;
  const preview = allSeries.slice(0, 6);
  const beyondPreview = allSeries.length > preview.length;
  return <section className="commitment-ageing-chart" aria-label="Age bucket chart preview">
    <h3>Age-bucket chart preview</h3>
    <p className="commitment-ageing-chart-note">Version {version}. Showing up to six complete company, basis, currency and category series from the currently loaded Groups rows. Exact values for every loaded group are in the table below; unrequested rows are not represented. Each series uses its own relative scale. Negative amounts extend left and positive amounts extend right; exact signed strings appear beside each bucket. Activate a bar to filter the age-bucket rows to that company, basis, currency, category and bucket.</p>
    {incomplete && <p className="commitment-ageing-chart-note">The final loaded series is omitted while more Groups may exist, because it could continue on the next page.</p>}
    {beyondPreview && <p className="commitment-ageing-chart-note">Additional complete loaded series are omitted from this compact preview and remain in the exact table.</p>}
    {!preview.length && <p role="status">No complete series is shown yet. Load more Groups to determine the final series boundary.</p>}
    <div className="commitment-ageing-chart-series-list">
      {preview.map((series) => {
        const values = series.rows.map((row) => parseAmountUnits(row.open_commitment));
        if (values.some((value) => value === null)) {
          return <p key={JSON.stringify([series.company_code, series.basis, series.currency, series.category])} role="status">Chart unavailable for one series because a returned amount is not an exact decimal string.</p>;
        }
        const maximum = values.reduce((largest, value) => absolute(value) > largest ? absolute(value) : largest, 0n);
        const label = [series.company_code, series.basis, series.currency, series.category].join(' · ');
        return <figure className="commitment-ageing-chart-series" key={JSON.stringify([series.company_code, series.basis, series.currency, series.category])}>
          <figcaption>{label}</figcaption>
          <ul>{series.rows.map((row, index) => <ChartBar key={row.bucket} row={row} units={values[index]} maximum={maximum} onSlice={onSlice} />)}</ul>

        </figure>;
      })}
    </div>
  </section>;
}

function Exports({ companies, version, generation, onError }) {
  async function download(entity, format) {
    const startedGeneration = generation;
    const functionName = entity === 'Coverage' ? 'exportCoverage' : 'exportGroups';
    try {
      const response = await request(`${SERVICE}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_commitment-ageing-${entity.toLowerCase()}_v${version}.${format}`);
    } catch (failure) { onError(failure, startedGeneration); }
  }
  return <div className="commitment-ageing-exports">
    <div role="group" aria-label="Export Commitment Ageing coverage"><span>Coverage</span>
      <button type="button" onClick={() => download('Coverage', 'csv')}>CSV</button>
      <button type="button" onClick={() => download('Coverage', 'xlsx')}>Excel</button></div>
    <div role="group" aria-label="Export Commitment Ageing groups"><span>Age-bucket groups</span>
      <button type="button" onClick={() => download('Groups', 'csv')}>CSV</button>
      <button type="button" onClick={() => download('Groups', 'xlsx')}>Excel</button></div>
  </div>;
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const dataRef = useRef(null);
  const cacheRef = useRef(new Map());
  const handlersRef = useRef({});
  const snapshot = data && data.companies === view.companies ? data : null;
  dataRef.current = snapshot;
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    cacheRef.current.clear();
    dataRef.current = null;
    setData(null);
    setError(null);
    readSnapshot(view.companies, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      const next = { ...result, companies: view.companies };
      dataRef.current = next;
      setData(next);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) {
          dataRef.current = null;
          setData(null);
        }
        setError(failure);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);

  function handleFailure(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort();
      dataRef.current = null;
      setData(null);
    }
  }

  function updateSnapshotFromPage(entity, rows, more) {
    const next = appendSnapshotPage(dataRef.current, entity, rows, more);
    if (!next) return;
    dataRef.current = next;
    setData(next);
  }

  async function observeRowsResponse(info, response) {
    const current = dataRef.current;
    const params = info.url.searchParams;
    const expected = params.get('expected_version');
    const matches = current && (expected === null
      ? current.version === null || current.version === undefined
      : String(current.version) === expected);
    if (response.status === 409) {
      if (!current || !matches) return response;
      const body = await response.clone().json().catch(() => ({}));
      const failure = Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
        status: response.status, code: body.error?.code,
      });
      if (params.get('$filter')) handlersRef.current.onSlice?.(null);
      handlersRef.current.onFailure?.(failure);
      return response;
    }
    if (!response.ok || !current || !matches) return response;
    const bodyText = await response.clone().text();
    let body;
    try {
      body = JSON.parse(bodyText);
    } catch {
      return response;
    }
    const value = Array.isArray(body?.value) ? body.value : [];
    if (current.version !== null && current.version !== undefined
      && value.some((row) => row.version !== current.version)) {
      const failure = Object.assign(
        new Error(`The service returned ${info.entity} rows from different or unknown versions.`),
        { code: 'VersionChanged' },
      );
      if (params.get('$filter')) handlersRef.current.onSlice?.(null);
      handlersRef.current.onFailure?.(failure);
      return new Response(JSON.stringify({ error: { code: 'VersionChanged', message: failure.message } }), {
        status: 409, headers: { 'Content-Type': 'application/json' },
      });
    }
    cacheRef.current.set(rowsCacheKey(info.url), {
      body: bodyText,
      status: response.status,
      headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/json' },
    });
    const order = info.entity === 'Coverage' ? COVERAGE_ORDER_CLAUSE : GROUP_ORDER_CLAUSE;
    const skip = Number(params.get('$skip') ?? 0);
    const top = Number(params.get('$top') ?? 0);
    if ((params.get('$orderby') ?? '') === order && !params.get('$filter')
      && Number.isInteger(skip) && skip > 0 && Number.isInteger(top) && top > 0) {
      handlersRef.current.onPage?.(info.entity, value, value.length === top);
    }
    return response;
  }

  handlersRef.current = {
    onFailure: handleFailure,
    onSlice: setSlice,
    onPage: updateSnapshotFromPage,
  };

  // ReportRows fetches its own scoped query. This page's snapshot tables must
  // keep one version, no duplicated bootstrap read, and conflict withholding:
  // the bridge serves the already-loaded snapshot page, caches identical reads,
  // validates row versions and reports conflicts/paging back to the page.
  useLayoutEffect(() => {
    const originalFetch = globalThis.fetch;
    const wrapped = async (input, init) => {
      const rawUrl = typeof input === 'string' ? input : input?.url ?? '';
      const info = rowsQueryInfo(rawUrl);
      if (!info) return originalFetch(input, init);
      if (init?.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      const cached = cacheRef.current.get(rowsCacheKey(info.url));
      if (cached) {
        return new Response(cached.body, { status: cached.status, headers: cached.headers });
      }
      const synthetic = snapshotRowsResponse(info, dataRef.current);
      if (synthetic) return synthetic;
      const response = await originalFetch(input, init);
      if (init?.signal?.aborted) return response;
      try {
        return await observeRowsResponse(info, response);
      } catch (failure) {
        if (failure?.name === 'AbortError') throw failure;
        return response;
      }
    };
    globalThis.fetch = wrapped;
    return () => {
      if (globalThis.fetch === wrapped) globalThis.fetch = originalFetch;
    };
  }, []);

  function applySlice(partial) {
    if (snapshot?.version === null || snapshot?.version === undefined) return;
    setSlice({ ...partial, version: snapshot.version, companies: view.companies });
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
  }

  function refreshReport() {
    generationRef.current += 1;
    setSlice(null);
    setReload((value) => value + 1);
  }

  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="commitment-ageing-error">
    {versionChanged ? 'The snapshot version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld. '
      : `Commitment Ageing could not be loaded or exported: ${error.message}. `}
    {versionChanged && <button type="button" onClick={refreshReport}>Refresh report</button>}
  </p>;
  const scopeBar = (
    <section className="commitment-ageing-intro" aria-label="Applied scope">
      <p className="commitment-ageing-synthetic">Synthetic calculation · not reconciled or certified to SAP</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this age snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      {snapshot && <p className="commitment-ageing-version">{snapshot.version === null ? 'No row version was returned for this empty scope; values and exports requiring a snapshot version are unavailable.' : `Data version ${snapshot.version}`}</p>}
    </section>
  );
  const overview = (
    <>
      {status}
      {!snapshot && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {snapshot && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2></div>
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded coverage rows; the Rows tab shows every loaded coverage row.</p>
          <CoverageRows key="overview-coverage" view={view} version={snapshot.version} paged={false} onRefresh={refreshReport} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2></div>
          <AgeBucketChart rows={snapshot.groups} more={snapshot.groupsMore} version={snapshot.version}
            onSlice={(partial) => applySlice(partial)} />
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded groups; the Rows tab shows every loaded group.</p>
          <p className="commitment-ageing-table-hint">Amounts and line counts remain separate by company, basis, currency, category, and bucket.</p>
          <GroupsRows key="overview-groups" view={view} version={snapshot.version} slice={null} paged={false} onRefresh={refreshReport} />
          <button className="commitment-ageing-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
        </section>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {!snapshot && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {snapshot && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2></div>
          <CoverageRows key="rows-coverage" view={view} version={snapshot.version} paged onRefresh={refreshReport} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2></div>
          <p className="commitment-ageing-table-hint">Amounts and line counts remain separate by company, basis, currency, category, and bucket.</p>
          <GroupsRows key="rows-groups" view={view} version={snapshot.version} slice={effectiveSlice} paged onRefresh={refreshReport} />
        </section>
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {!snapshot && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {snapshot?.version !== null && snapshot?.version !== undefined && <>
        <p className="commitment-ageing-table-hint">Exports cover the full snapshot scope above. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={snapshot.version} generation={generationRef.current} onError={handleFailure} />
      </>}
      {snapshot && snapshot.version === null && <p role="status" className="commitment-ageing-status">Exports are unavailable without a snapshot version for this scope.</p>}
    </>
  );

  return <div className="commitment-ageing">
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Commitment Ageing report"
      eyebrow="Procurement / report"
      definition={COMMITMENT_AGEING_NOTES.definition}
      calculation={calculationLines(COMMITMENT_AGEING_NOTES)}
      scopeBar={scopeBar}
      headline={(
        <span className="txt">
          <span className="cap">Open commitment by age bucket</span>
          <span className="big">—</span>
          <span className="cap">Amounts stay separate by company, basis, currency, category and bucket; no combined total is calculated.</span>
        </span>
      )}
      tab={tab}
      onTabChange={setTab}
      slice={effectiveSlice}
      onSliceChange={onSliceChange}
      sliceLabel={effectiveSlice?.label}
      filterBar={effectiveSlice ? (
        <span className="commitment-ageing-slice-note">Age-bucket rows are filtered on the server by company, basis, currency, category and bucket. Snapshot coverage is unchanged.</span>
      ) : null}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={snapshot && snapshot.version !== null
        ? <>Source: CommitmentAgeingService · Coverage: snapshot coverage by company, as of the returned business date · Version {snapshot.version} · Read only · subject to reconciliation</>
        : 'Source: CommitmentAgeingService · Coverage: snapshot coverage by company, as of the returned business date · Read only · subject to reconciliation'}
    />
  </div>;
}

export default { id: 'commitment-ageing', title: 'Commitment Ageing', order: 50, area: 'procurement', kind: 'report', Page };
