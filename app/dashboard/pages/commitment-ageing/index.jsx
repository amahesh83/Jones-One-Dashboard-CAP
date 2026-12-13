import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/commitment-ageing/';
const PAGE_SIZE = 200;
const COVERAGE_COLUMNS = ['version', 'company_code', 'business_date', 'time_zone', 'metric_revision', 'max_lookback_days', 'categories', 'included_states', 'included_lines', 'lines_outside_window', 'lines_truncated'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'category', 'bucket', 'open_commitment', 'lines'];
const COVERAGE_ORDER = ['company_code'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'category', 'bucket'];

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
  const controllerRef = useRef(null);
  const generationRef = useRef(0);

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

  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  return <section className="commitment-ageing" aria-label="Commitment Ageing report">
    <style>{styles}</style>
    <div className="commitment-ageing-intro">
      <p className="eyebrow">PURCHASE ORDERS</p>
      <p className="commitment-ageing-synthetic">Synthetic calculation · not reconciled or certified to SAP</p>
      <p>Age is whole calendar days since the PO document date, as of the returned workspace business date and time zone. Returns remain negative; document and local bases and currencies stay separate.</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this age snapshot.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <details className="commitment-ageing-details">
        <summary>Age buckets and look-back</summary>
        <p>Buckets are inclusive: 0–30, 31–60, 61–90, and 91+ days. The 730-day look-back reports outside-window lines separately; that count can include future-dated lines as well as older lines.</p>
      </details>
    </div>
    {error && <p role="alert" className="commitment-ageing-error">
      {versionChanged ? 'The snapshot version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld. '
        : `Commitment Ageing could not be loaded or exported: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => { generationRef.current += 1; setReload((value) => value + 1); }}>Refresh report</button>}
    </p>}
    {!data && !error && <p role="status" className="commitment-ageing-status">Loading Commitment Ageing snapshot…</p>}
    {data && <>
      <p className="commitment-ageing-version">{data.version === null ? 'No row version was returned for this empty scope; values and exports requiring a snapshot version are unavailable.' : `Data version ${data.version}`}</p>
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
            disabled={!data.groupsMore || !!loading}>{loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
        </div>
        <GroupsTable rows={data.groups} />
      </section>
      {loading && <p role="status" className="commitment-ageing-status">Loading more {loading.toLowerCase()} rows…</p>}
      {data.version !== null && <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleFailure} />}
    </>}
  </section>;
}

export default { id: 'commitment-ageing', title: 'Commitment Ageing', order: 50, Page };
