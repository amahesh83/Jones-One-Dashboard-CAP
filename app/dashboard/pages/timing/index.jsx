import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoice-timing/';
const PAGE_SIZE = 200;
const COLUMNS = {
  Coverage: ['version', 'company_code', 'loaded_at', 'source_invoice_count', 'pair_rows', 'ambiguous_invoices'],
  Groups: ['version', 'company_code', 'metric_revision', 'definition', 'status', 'measured', 'unknown',
    'ambiguous_invoices', 'median_days', 'exception_count', 'earliest_exception_days', 'latest_exception_days'],
};

function listUrl(entity, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=company_code&$top=${PAGE_SIZE}&$skip=${skip}`;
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
    throw Object.assign(new Error(`${entity} rows did not share a known version.`), { code: 'VersionChanged' });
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
    throw Object.assign(new Error('Coverage and results did not come from the same snapshot.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function valueText(value) {
  return value === null ? 'Not available' : value === undefined ? 'Not returned' : String(value);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CoverageTable({ rows }) {
  if (!rows.length) return <p role="status" className="invoice-timing-status">No coverage rows were returned for this company scope; coverage is unknown, not zero.</p>;
  return <>
    <p className="invoice-timing-hint">The source count is shown separately from paired rows and unscored ambiguous invoices.</p>
    <div className="invoice-timing-table-wrap" role="region" aria-label="Invoice Timing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="invoice-timing-table">
        <caption className="visually-hidden">Invoice Timing publication coverage by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Data loaded at</th><th scope="col">Source invoices</th>
          <th scope="col">Date-pair rows</th><th scope="col">Ambiguous multi-receipt invoices</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.company_code}>
          <th scope="row">{row.company_code}</th><td>{valueText(row.loaded_at)}</td>
          <td className="invoice-timing-number">{valueText(row.source_invoice_count)}</td>
          <td className="invoice-timing-number">{valueText(row.pair_rows)}</td>
          <td className="invoice-timing-number">{valueText(row.ambiguous_invoices)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows }) {
  if (!rows.length) return <p role="status" className="invoice-timing-status">No timing results were returned for this company scope; empty results do not establish a zero lag or count.</p>;
  return <>
    <p className="invoice-timing-hint">Ambiguous multi-receipt invoices are counted separately and never scored. Negative exceptions and both signed extremes are shown as returned.</p>
    <div className="invoice-timing-table-wrap" role="region" aria-label="Invoice Timing results table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="invoice-timing-table">
        <caption className="visually-hidden">Invoice Timing measurements, unknowns, ambiguity and signed exceptions by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Metric revision</th><th scope="col">Definition</th><th scope="col">Status</th>
          <th scope="col">Measured</th><th scope="col">Unknown</th><th scope="col">Ambiguous multi-receipt invoices</th>
          <th scope="col">Median days</th><th scope="col">Negative exceptions</th><th scope="col">Earliest exception (days)</th>
          <th scope="col">Latest exception (days)</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.company_code}>
          <th scope="row">{row.company_code}</th><td>{row.metric_revision}</td><td className="invoice-timing-definition">{row.definition}</td>
          <td>{row.status}</td><td className="invoice-timing-number">{valueText(row.measured)}</td>
          <td className="invoice-timing-number">{valueText(row.unknown)}</td><td className="invoice-timing-number">{valueText(row.ambiguous_invoices)}</td>
          <td className="invoice-timing-number">{valueText(row.median_days)}</td><td className="invoice-timing-number">{valueText(row.exception_count)}</td>
          <td className="invoice-timing-number">{valueText(row.earliest_exception_days)}</td>
          <td className="invoice-timing-number">{valueText(row.latest_exception_days)}</td>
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
      await save(response, `jod_invoice-timing-${entity.toLowerCase()}_v${version}.${format}`);
    } catch (failure) { onError(failure, startedGeneration); }
  }
  return <div className="invoice-timing-exports">
    {['Coverage', 'Groups'].map((entity) => <div role="group" aria-label={`Export Invoice Timing ${entity.toLowerCase()}`} key={entity}>
      <span>{entity === 'Groups' ? 'Results' : 'Coverage'}</span>
      <button type="button" onClick={() => download(entity, 'csv')}>CSV</button>
      <button type="button" onClick={() => download(entity, 'xlsx')}>Excel</button>
    </div>)}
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
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setError(null); setLoading(null);
    readSnapshot(view.companies, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) generationRef.current += 1;
        setError(failure); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);

  function handleError(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(failure)) generationRef.current += 1;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const coverage = entity === 'Coverage';
    const rows = coverage ? data.coverage : data.groups;
    if (!(coverage ? data.coverageMore : data.groupsMore)) return;
    setLoading(entity); setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return coverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
    } catch (failure) {
      if (!controller.signal.aborted) handleError(failure);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function refresh() {
    generationRef.current += 1;
    setReload((value) => value + 1);
  }

  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'no dashboard dates selected';
  return <section className="invoice-timing" aria-label="Invoice Timing report">
    <style>{styles}</style>
    <div className="invoice-timing-intro">
      <p className="eyebrow">INVOICE TIMING</p>
      <p className="invoice-timing-synthetic">Synthetic publication · not reconciled or certified to SAP</p>
      <p>Invoice-to-receipt matching is not established. Ambiguous multi-receipt invoices remain unscored and are counted separately.</p>
      <p>The dashboard date range ({dates}) is not applied to this report. The data load timestamp appears in Coverage.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
    </div>
    {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="invoice-timing-error">
      {versionChanged ? 'The publication version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld. '
        : `Invoice Timing could not be loaded or exported: ${error.message}. `}
      <button type="button" onClick={refresh}>{versionChanged ? 'Refresh report' : 'Retry report'}</button>
    </p>}
    {!data && !error && <p role="status" className="invoice-timing-status">Loading Invoice Timing publication…</p>}
    {data && <>
      <p className="invoice-timing-version">{data.version === null
        ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
        : `Data version ${data.version}`}</p>
      <section className="invoice-timing-section" aria-labelledby="invoice-timing-coverage-heading">
        <div className="invoice-timing-heading"><h2 id="invoice-timing-coverage-heading">Coverage</h2>
          {data.version !== null && data.coverageMore && <button className="invoice-timing-more" type="button"
            onClick={() => loadMore('Coverage')} disabled={!!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
        </div>
        <CoverageTable rows={data.coverage} />
      </section>
      <section className="invoice-timing-section" aria-labelledby="invoice-timing-results-heading">
        <div className="invoice-timing-heading"><h2 id="invoice-timing-results-heading">Measured results</h2>
          {data.version !== null && data.groupsMore && <button className="invoice-timing-more" type="button"
            onClick={() => loadMore('Groups')} disabled={!!loading}>{loading === 'Groups' ? 'Loading results…' : 'More results'}</button>}
        </div>
        <GroupsTable rows={data.groups} />
      </section>
      {loading && <p role="status" className="invoice-timing-status">Loading more {loading.toLowerCase()} rows…</p>}
      {data.version !== null && <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />}
    </>}
  </section>;
}

export default { id: 'invoice-timing', title: 'Invoice Timing', order: 70, area: 'payables', kind: 'report', Page };
