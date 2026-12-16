import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

// Committed inside ReportFrame: the first loaded rows on Overview, the full
// paged rows on Rows, and the exports on their own tab. The Lines read, its
// inclusive PO document-date $filter, version pinning, generation guard and
// 200-row paging are unchanged. A company chip is the slice: Lines rows are
// re-queried on the server with a company_code $filter pinned to the displayed
// version, while the snapshot rows stay untouched so clearing the slice
// returns to them. Committed has no headline total of its own: signed document
// and local amounts stay on each row in their own currency, and nothing is
// summed in the browser.
const SERVICE = 'odata/v4/committed/';
const PAGE_SIZE = 200;
const PREVIEW_ROWS = 10;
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

function linesUrl(view, period, skip, version, slice = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const predicates = [];
  if (period) predicates.push(`document_date ge ${period.from} and document_date le ${period.to}`);
  if (slice) predicates.push(`company_code eq '${String(slice.company_code).replaceAll("'", "''")}'`);
  const filter = predicates.length ? `&$filter=${predicates.join(' and ')}` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readLines(view, period, skip, version, signal, slice = null) {
  const response = await fetch(linesUrl(view, period, skip, version, slice), { signal });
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
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [sliceRows, setSliceRows] = useState(null);
  const [sliceMore, setSliceMore] = useState(false);
  const [sliceLoading, setSliceLoading] = useState(false);
  const controllerRef = useRef(null);
  const sliceControllerRef = useRef(null);
  const generationRef = useRef(0);
  const period = documentDateScope(view);
  const effectiveSlice = slice && slice.companies === view.companies ? slice : null;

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

  // A company slice re-queries Lines on the server with a company_code
  // $filter beside the document-date filter, pinned to the displayed version.
  // The snapshot rows stay untouched, so clearing the slice returns to them.
  useEffect(() => {
    if (!effectiveSlice) {
      setSliceRows(null);
      setSliceMore(false);
      setSliceLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    sliceControllerRef.current = controller;
    // A new slice must never render the previous slice's rows under its chip:
    // drop slice-scoped rows before the fetch starts so the loading state shows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setError(null);
    readLines(view, period, 0, effectiveSlice.version, controller.signal, effectiveSlice).then((result) => {
      if (!controller.signal.aborted) {
        setSliceRows(result.rows);
        setSliceMore(result.more);
      }
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setSlice(null);
        setSliceRows(null);
        handleError(failure);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setSliceLoading(false);
    });
    return () => {
      controller.abort();
      if (sliceControllerRef.current === controller) sliceControllerRef.current = null;
    };
  }, [effectiveSlice]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (effectiveSlice) {
      if (!sliceMore || sliceRows === null || sliceLoading || !controller || controller.signal.aborted || period?.invalid) return;
      setSliceLoading(true);
      setError(null);
      try {
        const next = await readLines(view, period, sliceRows.length, effectiveSlice.version, controller.signal, effectiveSlice);
        if (!controller.signal.aborted) {
          setSliceRows((current) => (current ? [...current, ...next.rows] : current));
          setSliceMore(next.more);
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setSlice(null);
          setSliceRows(null);
          handleError(failure);
        }
      } finally {
        if (!controller.signal.aborted) setSliceLoading(false);
      }
      return;
    }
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

  function applyCompanySlice(companyCode) {
    if (data?.version === null || data?.version === undefined) return;
    // Clear any previous slice's rows synchronously with the new slice so the
    // first render under the new chip is the loading state, never stale rows.
    setSliceRows(null);
    setSliceMore(false);
    setSliceLoading(true);
    setSlice({
      company_code: companyCode,
      version: data.version,
      companies: view.companies,
      label: `Company ${companyCode}`,
    });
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
  const appliedDates = period?.invalid ? 'Invalid range'
    : period ? `${period.from} to ${period.to} inclusive`
      : 'All available PO document dates (no dashboard date range selected)';
  const companyOptions = view.companies === 'all'
    ? [...new Set((data?.rows ?? []).map((row) => row.company_code))]
    : view.companies.split(',');
  const status = error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="committed-error">
    {versionChanged ? 'The data version changed while this report was loading, paging, or exporting. Previous rows and actions are withheld. '
      : `Committed rows could not be loaded or exported: ${error.message}. `}
    {versionChanged && <button type="button" onClick={() => { generationRef.current += 1; setSlice(null); setSliceRows(null); setReload((value) => value + 1); }}>Refresh report</button>}
  </p>;
  const scopeBar = (
    <section className="committed-intro" aria-label="Applied scope">
      <p className="committed-synthetic">Synthetic calculation · Finance approval pending · not reconciled to SAP</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>Applied document-date scope: <strong>{appliedDates}</strong></p>
      {data && <p className="committed-version">{data.version === null ? 'No Committed row version was returned for this empty scope.' : `Data version ${data.version}`}</p>}
    </section>
  );
  const overview = (
    <>
      {status}
      {!data && !error && <p role="status" className="committed-status">Loading Committed rows…</p>}
      {data && <>
        <p className="committed-table-hint">Showing the first {PREVIEW_ROWS} loaded rows; the Rows tab shows every loaded row.</p>
        <LinesTable rows={data.rows.slice(0, PREVIEW_ROWS)} />
        <button className="committed-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="committed-status">Loading Committed rows…</p>}
      {data && (effectiveSlice && sliceLoading && sliceRows === null
        ? <p role="status" className="committed-status">Loading filtered rows…</p>
        : <>
          <LinesTable rows={effectiveSlice ? (sliceRows ?? []) : data.rows} />
          {(effectiveSlice ? sliceMore : data.more) && (effectiveSlice || data.version !== null) && <button className="committed-more" type="button" onClick={loadMore} disabled={loadingMore || sliceLoading}>
            {loadingMore || sliceLoading ? 'Loading rows…' : 'More rows'}
          </button>}
          {loadingMore && <p role="status" className="committed-status">Loading more Committed rows…</p>}
          {sliceLoading && sliceRows !== null && <p role="status" className="committed-status">Loading more filtered rows…</p>}
        </>)}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {!data && !error && <p role="status" className="committed-status">Loading Committed rows…</p>}
      {!period && data && <p className="committed-export-note">Select a complete dashboard date range to enable CSV and Excel exports; exports require both PO document-date boundaries.</p>}
      {data && data.version !== null && period && !period.invalid && <>
        <p className="committed-table-hint">Exports cover the full company and document-date scope above. A Rows slice does not change the export.</p>
        <Exports view={view} period={period} version={data.version} generation={generationRef.current} onError={handleError} />
      </>}
      {data && period && !period.invalid && data.version === null && <p role="status" className="committed-status">Exports are available when a row version is returned for this scope.</p>}
    </>
  );

  return <div className="committed-report">
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Committed report"
      eyebrow="Procurement / report"
      definition="The selected date range filters PO document date inclusively, not posting date. Signed document and local amounts are shown separately with their returned currencies; no totals are calculated."
      scopeBar={scopeBar}
      headline={(
        <span className="txt">
          <span className="cap">Committed</span>
          <span className="big">—</span>
          <span className="cap">No combined total is shown here; signed document and local amounts stay on each row in their own currency.</span>
        </span>
      )}
      tab={tab}
      onTabChange={setTab}
      slice={effectiveSlice}
      onSliceChange={onSliceChange}
      sliceLabel={effectiveSlice?.label}
      filterBar={data && data.version !== null && !effectiveSlice && companyOptions.length > 0 ? (
        <span className="committed-company-chips" role="group" aria-label="Filter rows by company">
          {companyOptions.map((code) => (
            <button key={code} type="button" className="chip" aria-label={`Filter rows by company ${code}`}
              onClick={() => applyCompanySlice(code)}>{code}</button>
          ))}
          {view.companies === 'all' && <span className="committed-slice-note">Company chips come from the loaded rows.</span>}
        </span>
      ) : effectiveSlice ? (
        <span className="committed-slice-note">Rows are filtered on the server by company. Document and local amounts remain separate on each row.</span>
      ) : null}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={data && data.version !== null
        ? <>Source: CommittedService · Coverage: PO document dates · {appliedDates} · Version {data.version} · Read only · subject to reconciliation</>
        : <>Source: CommittedService · Coverage: PO document dates · {appliedDates} · Read only · subject to reconciliation</>}
    />
  </div>;
}

export default { id: 'committed', title: 'Committed', order: 60, area: 'procurement', kind: 'report', Page };
