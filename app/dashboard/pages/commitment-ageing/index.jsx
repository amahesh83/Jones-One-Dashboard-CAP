import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

// Commitment Ageing inside ReportFrame: snapshot coverage, the age-bucket
// chart and the first loaded groups on Overview; the full coverage and groups
// tables on Rows; coverage and group exports on the Exports tab. The Coverage
// and Groups reads, their shared snapshot version pinning and 200-row paging
// are unchanged. A chart bar is the slice: Groups rows are re-queried on the
// server with a $filter over company_code, basis, currency, category and
// bucket, pinned to the snapshot version, while the snapshot groups stay
// untouched so clearing the slice returns to them. No figure is summed or
// converted in the browser, and currencies are never combined.
const SERVICE = 'odata/v4/commitment-ageing/';
const PAGE_SIZE = 200;
const PREVIEW_ROWS = 10;
const COVERAGE_COLUMNS = ['version', 'company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days', 'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines'];
const COVERAGE_ORDER = ['company_code'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'category', 'bucket'];

function groupsSliceFilter(slice) {
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  return [
    `company_code eq ${literal(slice.company_code)}`,
    `basis eq ${literal(slice.basis)}`,
    `currency eq ${literal(slice.currency)}`,
    `category eq ${literal(slice.category)}`,
    `bucket eq ${literal(slice.bucket)}`,
  ].join(' and ');
}

function listUrl(entity, companies, skip, version, slice = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const columns = entity === 'Coverage' ? COVERAGE_COLUMNS : GROUP_COLUMNS;
  const order = entity === 'Coverage' ? COVERAGE_ORDER : GROUP_ORDER;
  const filter = slice && entity === 'Groups' ? `&$filter=${encodeURIComponent(groupsSliceFilter(slice))}` : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${columns.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readPage(entity, companies, skip, version, signal, slice = null) {
  const response = await fetch(listUrl(entity, companies, skip, version, slice), { signal });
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

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CoverageTable({ rows }) {
  if (!rows.length) return <p role="status" className="commitment-ageing-status">No coverage rows were returned for this company scope. Empty rows do not establish a zero amount or zero line count.</p>;
  return <>
    <p className="commitment-ageing-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
    <div className="commitment-ageing-table-wrap" role="region" aria-label="Commitment Ageing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="commitment-ageing-table">
        <caption className="visually-hidden">Commitment Ageing coverage by company, with workspace date and uncapped line counts</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Business date</th><th scope="col">Time zone</th>
          <th scope="col">Metric revision</th><th scope="col">Look-back days</th><th scope="col">Categories</th>
          <th scope="col">Included states</th><th scope="col">Included lines</th><th scope="col">Outside-window lines</th>
          <th scope="col">Line list truncated</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.company_code}>
          <th scope="row">{row.company_code}</th><td>{row.business_date}</td><td>{row.time_zone}</td><td>{row.metric_revision}</td>
          <td className="amount">{String(row.max_lookback_days)}</td><td>{row.categories}</td><td>{row.included_states}</td>
          <td className="amount">{String(row.included_lines)}</td><td className="amount">{String(row.lines_outside_window)}</td>
          <td>{row.lines_truncated ? 'Yes' : 'No'}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows }) {
  if (!rows.length) return <p role="status" className="commitment-ageing-status">No age-bucket groups were returned for this company scope. Empty rows do not establish a zero commitment amount or line count.</p>;
  return <>
    <p className="commitment-ageing-table-hint">Amounts and line counts remain separate by company, basis, currency, category, and bucket.</p>
    <div className="commitment-ageing-table-wrap" role="region" aria-label="Commitment Ageing groups table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="commitment-ageing-table">
        <caption className="visually-hidden">Exact signed open commitment and line counts by company, basis, currency, category, and age bucket</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
          <th scope="col">Category</th><th scope="col">Age bucket</th><th scope="col">Open commitment</th><th scope="col">Lines</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.category}|${row.bucket}`}>
          <th scope="row">{row.company_code}</th><td>{row.basis}</td><td>{row.currency}</td><td>{row.category}</td><td>{row.bucket}</td>
          <td className="amount">{String(row.open_commitment)}</td><td className="amount">{String(row.lines)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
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
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [sliceRows, setSliceRows] = useState(null);
  const [sliceMore, setSliceMore] = useState(false);
  const [sliceLoading, setSliceLoading] = useState(false);
  const controllerRef = useRef(null);
  const sliceControllerRef = useRef(null);
  const generationRef = useRef(0);
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setLoading(null);
    readSnapshot(view.companies, controller.signal).then((result) => {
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
  }, [view, reload]);

  function handleFailure(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  // A chart slice re-queries Groups on the server with a $filter, pinned to
  // the snapshot version. Coverage and the snapshot groups stay untouched, so
  // clearing the slice returns to the full snapshot groups without a re-read.
  useEffect(() => {
    if (!effectiveSlice) {
      setSliceRows(null);
      setSliceMore(false);
      setSliceLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    sliceControllerRef.current = controller;
    generationRef.current += 1;
    // A new slice must never render the previous slice's rows under its chip:
    // drop slice-scoped rows before the fetch starts so the loading state shows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setError(null);
    readPage('Groups', view.companies, 0, effectiveSlice.version, controller.signal, effectiveSlice).then((result) => {
      if (!controller.signal.aborted) {
        setSliceRows(result.rows);
        setSliceMore(result.more);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setSlice(null);
        setSliceRows(null);
        handleFailure(failure);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSliceLoading(false);
    });
    return () => {
      controller.abort();
      if (sliceControllerRef.current === controller) sliceControllerRef.current = null;
    };
  }, [effectiveSlice]);

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (entity === 'Groups' && effectiveSlice) {
      if (!data || data.version === null || sliceLoading || sliceRows === null || loading || !controller || controller.signal.aborted) return;
      if (!sliceMore) return;
      setSliceLoading(true);
      setError(null);
      try {
        const next = await readPage('Groups', view.companies, sliceRows.length, effectiveSlice.version, controller.signal, effectiveSlice);
        if (!controller.signal.aborted) {
          setSliceRows((current) => (current && current !== null ? [...current, ...next.rows] : current));
          setSliceMore(next.more);
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setSlice(null);
          setSliceRows(null);
          handleFailure(failure);
        }
      } finally {
        if (!controller.signal.aborted) setSliceLoading(false);
      }
      return;
    }
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const isCoverage = entity === 'Coverage';
    const rows = isCoverage ? data.coverage : data.groups;
    const hasMore = isCoverage ? data.coverageMore : data.groupsMore;
    if (!hasMore) return;
    setLoading(entity);
    setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal);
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

  function applySlice(partial) {
    if (data?.version === null || data?.version === undefined) return;
    // Clear the previous slice's rows synchronously with the new slice so the
    // first render under the new chip is the loading state, never stale rows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setSlice({ ...partial, version: data.version, companies: view.companies });
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
    if (!next) {
      setSliceRows(null);
      setSliceMore(false);
      setSliceLoading(false);
    }
  }

  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="commitment-ageing-error">
    {versionChanged ? 'The snapshot version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld. '
      : `Commitment Ageing could not be loaded or exported: ${error.message}. `}
    {versionChanged && <button type="button" onClick={() => { generationRef.current += 1; setSlice(null); setSliceRows(null); setReload((value) => value + 1); }}>Refresh report</button>}
  </p>;
  const scopeBar = (
    <section className="commitment-ageing-intro" aria-label="Applied scope">
      <p className="commitment-ageing-synthetic">Synthetic calculation · not reconciled or certified to SAP</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this age snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <details className="commitment-ageing-details">
        <summary>Age buckets and look-back</summary>
        <p>Buckets are inclusive: 0–30, 31–60, 61–90, and 91+ days. The 730-day look-back reports outside-window lines separately; that count can include future-dated lines as well as older lines.</p>
      </details>
      {data && <p className="commitment-ageing-version">{data.version === null ? 'No row version was returned for this empty scope; values and exports requiring a snapshot version are unavailable.' : `Data version ${data.version}`}</p>}
    </section>
  );
  const overview = (
    <>
      {status}
      {!data && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {data && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2></div>
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded coverage rows; the Rows tab shows every loaded coverage row.</p>
          <CoverageTable rows={data.coverage.slice(0, PREVIEW_ROWS)} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2></div>
          <AgeBucketChart rows={data.groups} more={data.groupsMore} version={data.version}
            onSlice={(partial) => applySlice(partial)} />
          <p className="commitment-ageing-table-hint">Showing the first {PREVIEW_ROWS} loaded groups; the Rows tab shows every loaded group.</p>
          <GroupsTable rows={data.groups.slice(0, PREVIEW_ROWS)} />
          <button className="commitment-ageing-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
        </section>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {data && <>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-coverage-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-coverage-heading">Snapshot coverage</h2>
            {data.version !== null && <button className="commitment-ageing-more" type="button" onClick={() => loadMore('Coverage')}
              disabled={!data.coverageMore || !!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
          </div>
          <CoverageTable rows={data.coverage} />
        </section>
        <section className="commitment-ageing-section" aria-labelledby="commitment-ageing-groups-heading">
          <div className="commitment-ageing-section-heading"><h2 id="commitment-ageing-groups-heading">Open commitment by age bucket</h2>
            {data.version !== null && <button className="commitment-ageing-more" type="button" onClick={() => loadMore('Groups')}
              disabled={!(effectiveSlice ? sliceMore : data.groupsMore) || !!loading || sliceLoading}>{sliceLoading ? 'Loading groups…' : loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
          </div>
          {effectiveSlice && sliceLoading && sliceRows === null
            ? <p role="status" className="commitment-ageing-status">Loading filtered groups…</p>
            : <GroupsTable rows={effectiveSlice ? (sliceRows ?? []) : data.groups} />}
          {sliceLoading && sliceRows !== null && <p role="status" className="commitment-ageing-status">Loading more filtered groups…</p>}
          {loading && <p role="status" className="commitment-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
        </section>
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
      {data?.version !== null && data?.version !== undefined && <>
        <p className="commitment-ageing-table-hint">Exports cover the full snapshot scope above. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleFailure} />
      </>}
      {data && data.version === null && <p role="status" className="commitment-ageing-status">Exports are unavailable without a snapshot version for this scope.</p>}
    </>
  );

  return <div className="commitment-ageing">
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Commitment Ageing report"
      eyebrow="Procurement / report"
      definition="Age is whole calendar days since the PO document date, as of the returned workspace business date and time zone. Returns remain negative; document and local bases and currencies stay separate."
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
      footNote={data && data.version !== null
        ? <>Source: CommitmentAgeingService · Coverage: snapshot coverage by company, as of the returned business date · Version {data.version} · Read only · subject to reconciliation</>
        : 'Source: CommitmentAgeingService · Coverage: snapshot coverage by company, as of the returned business date · Read only · subject to reconciliation'}
    />
  </div>;
}

export default { id: 'commitment-ageing', title: 'Commitment Ageing', order: 50, area: 'procurement', kind: 'report', Page };
