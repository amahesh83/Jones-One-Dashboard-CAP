import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/committed/';
const PAGE_SIZE = 200;
const COLUMNS = [
  'version', 'company_code', 'document_key', 'line_key', 'category', 'document_date',
  'amount_document', 'currency_document', 'amount_local', 'currency_local',
];
const ORDER = ['company_code', 'document_date', 'document_key', 'line_key'];

function documentDateScope(view) {
  if (!view.from && !view.to) return null;
  if (!view.from || !view.to || view.from > view.to) return { invalid: true };
  return { from: view.from, to: view.to };
}

function linesUrl(view, period, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = period ? `&$filter=document_date ge ${period.from} and document_date le ${period.to}` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readLines(view, period, skip, version, signal) {
  const response = await fetch(linesUrl(view, period, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error('The service returned an invalid Committed rows response.');
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
    throw Object.assign(new Error('The service returned Committed rows from different or unknown versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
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

function LinesTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="committed-status">No Committed rows were returned for this scope. This does not establish a zero committed amount.</p>;
  }
  return <>
    <p className="committed-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
    <div className="committed-table-wrap" role="region" aria-label="Committed rows table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="committed-table">
        <caption className="visually-hidden">Committed rows by company and inclusive PO document date, with document and local values shown separately</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">PO document date</th><th scope="col">Document key</th>
          <th scope="col">Line key</th><th scope="col">Category</th><th scope="col">Document amount</th>
          <th scope="col">Document currency</th><th scope="col">Local amount</th><th scope="col">Local currency</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={`${row.company_code}|${row.document_date}|${row.document_key}|${row.line_key}`}>
            <th scope="row">{row.company_code}</th><td>{row.document_date}</td><td>{row.document_key}</td><td>{row.line_key}</td>
            <td>{row.category}</td><td className="amount">{row.amount_document}</td><td>{row.currency_document}</td>
            <td className="amount">{row.amount_local}</td><td>{row.currency_local}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  </>;
}

function Exports({ view, period, version, generation, onError }) {
  async function download(format) {
    const startedGeneration = generation;
    try {
      const response = await request(`${SERVICE}exportLines(companies=${text(view.companies)},date_from='${period.from}',date_to='${period.to}',format='${format}',expected_version=${version})`);
      await save(response, `jod_committed_v${version}.${format}`);
    } catch (failure) { onError(failure, startedGeneration); }
  }
  return <div className="committed-exports" aria-label="Export Committed rows">
    <button type="button" onClick={() => download('csv')}>Export CSV</button>
    <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
  </div>;
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const period = documentDateScope(view);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setLoadingMore(false);
    if (period?.invalid) {
      setError(Object.assign(new Error('Choose a complete, forward-moving dashboard date range for PO document dates.'), { code: 'InvalidDateRange' }));
      return () => {
        controller.abort();
        if (controllerRef.current === controller) controllerRef.current = null;
      };
    }
    readLines(view, period, 0, null, controller.signal).then((result) => {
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

  function handleError(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(failure)) generationRef.current += 1;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || data.version === null || loadingMore || !controller || controller.signal.aborted || period?.invalid) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await readLines(view, period, data.rows.length, data.version, controller.signal);
      if (!controller.signal.aborted) {
        setData((current) => current && current.version === next.version
          ? { ...current, rows: [...current.rows, ...next.rows], more: next.more }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        handleError(failure);
        if (isVersionConflict(failure)) controller.abort();
      }
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  const versionChanged = isVersionConflict(error);
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const appliedDates = period?.invalid ? 'Invalid range'
    : period ? `${period.from} to ${period.to} inclusive`
      : 'All available PO document dates (no dashboard date range selected)';
  return <section className="committed-report" aria-label="Committed report">
    <style>{styles}</style>
    <div className="committed-intro">
      <p className="eyebrow">PURCHASE ORDERS</p>
      <p className="committed-synthetic">Synthetic calculation · Finance approval pending · not reconciled to SAP</p>
      <p>The selected date range filters PO document date inclusively, not posting date. Signed document and local amounts are shown separately with their returned currencies; no totals are calculated.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>Applied document-date scope: <strong>{appliedDates}</strong></p>
    </div>
    {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="committed-error">
      {versionChanged ? 'The data version changed while this report was loading, paging, or exporting. Previous rows and actions are withheld. '
        : `Committed rows could not be loaded or exported: ${error.message}. `}
      {versionChanged && <button type="button" onClick={() => { generationRef.current += 1; setReload((value) => value + 1); }}>Refresh report</button>}
    </p>}
    {!data && !error && <p role="status" className="committed-status">Loading Committed rows…</p>}
    {!period && <p className="committed-export-note">Select a complete dashboard date range to enable CSV and Excel exports; exports require both PO document-date boundaries.</p>}
    {data && <>
      <p className="committed-version">{data.version === null ? 'No Committed row version was returned for this empty scope.' : `Data version ${data.version}`}</p>
      <LinesTable rows={data.rows} />
      {data.more && data.version !== null && <button className="committed-more" type="button" onClick={loadMore} disabled={loadingMore}>
        {loadingMore ? 'Loading rows…' : 'More rows'}
      </button>}
      {loadingMore && <p role="status" className="committed-status">Loading more Committed rows…</p>}
      {data.version !== null && period && !period.invalid && <Exports view={view} period={period} version={data.version} generation={generationRef.current} onError={handleError} />}
    </>}
  </section>;
}

export default { id: 'committed', title: 'Committed', order: 60, area: 'procurement', kind: 'report', Page };
