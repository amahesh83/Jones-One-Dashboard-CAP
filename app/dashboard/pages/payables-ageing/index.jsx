import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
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
const COVERAGE_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'age_basis', 'as_of', 'source_rows', 'open_rows', 'cleared_rows', 'eligible_rows', 'zero_open_rows'];
const GROUP_COLUMNS = ['version', 'company_code', 'basis', 'currency', 'bucket', 'age_basis', 'as_of', 'total_text', 'line_count'];
const COVERAGE_ORDER = ['company_code', 'basis', 'currency'];
const GROUP_ORDER = ['company_code', 'basis', 'currency', 'bucket'];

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

function CoverageTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="payables-ageing-status">No coverage rows were returned for this company scope. Empty rows do not establish a zero open position or a published age basis.</p>;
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

function GroupsTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="payables-ageing-status">No age-bucket groups were returned for this company scope. Empty rows do not establish a zero open amount or line count.</p>;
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

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const controllerRef = useRef(null);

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
  const status = error?.code === 'SourceNotPublished' || error?.status === 424
    ? <UnpublishedStatus />
    : error && <p role="alert" className="payables-ageing-error">
      {versionChanged ? 'The publication version changed while this report was loading or paging. Previous values are withheld. '
        : `Payables Ageing could not be loaded: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
    </p>;
  const scopeBar = (
    <section className="payables-ageing-intro" aria-label="Applied scope">
      <p className="payables-ageing-synthetic">Synthetic aggregate publication · not SAP-certified</p>
      <p>This publication stores synthetic aggregate age buckets only. No full as-of reconstruction from cash, credits and clearing events; no due-date ageing; whether AR is in the first finance pack is unclear. Age basis and as-of date are shown verbatim as published, never defaulted or inferred. Currencies and amount bases are never combined; no reporting-currency or group total is shown.</p>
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
        <CoverageTable rows={data.coverage} />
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
        <GroupsTable rows={data.groups} />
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

  return <div className="payables-ageing">
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Payables Ageing report"
      eyebrow="Payables / report"
      definition={PAYABLES_AGEING_NOTES.definition}
      calculation={calculationLines(PAYABLES_AGEING_NOTES)}
      scopeBar={scopeBar}
      headline={(
        <span className="txt">
          <span className="cap">Open supplier invoice age buckets</span>
          <span className="big">—</span>
          <span className="cap">No combined total is calculated; amounts stay separate by company, basis, currency and bucket.</span>
        </span>
      )}
      tab={tab}
      onTabChange={setTab}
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
