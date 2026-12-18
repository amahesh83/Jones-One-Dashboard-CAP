import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// The Invoice Timing page inside ReportFrame: the applied scope, the coverage
// headline figures, the coverage/results tables and the exports on their own tab.
//
// Slice drill-down: clicking a company sets a slice of that company. Company
// is a field on both Coverage and Groups, so both entities re-query the server
// with a $filter (company_code eq ...) under the same version pinning as
// before. Clearing the slice restores the unfiltered queries — the URLs with
// no slice are exactly the ones this page called before ReportFrame. No other
// dimension is offered as a slice; rows are never filtered in the browser and
// counts are never summed here. Exports always cover the full company scope.
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoice-timing/';
const TIMING_NOTES = notesFor('invoice-timing');
const PAGE_SIZE = 200;
const COLUMNS = {
  Coverage: ['version', 'company_code', 'loaded_at', 'source_invoice_count', 'pair_rows', 'ambiguous_invoices'],
  Groups: ['version', 'company_code', 'metric_revision', 'definition', 'status', 'measured', 'unknown',
    'ambiguous_invoices', 'median_days', 'exception_count', 'earliest_exception_days', 'latest_exception_days'],
};

// With no company the URL is unchanged; a slice adds one company predicate.
function listUrl(entity, companies, skip, version, company) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = company
    ? `&$filter=${encodeURIComponent(`company_code eq '${String(company).replaceAll("'", "''")}'`)}`
    : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=company_code&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readPage(entity, companies, skip, version, signal, company) {
  const response = await fetch(listUrl(entity, companies, skip, version, company), { signal });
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

async function readSnapshot(companies, signal, company) {
  let coverage = await readPage('Coverage', companies, 0, null, signal, company);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, company);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, company);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, company);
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

function CoverageTable({ rows, onOpenRow }) {
  if (!rows.length) return <p role="status" className="invoice-timing-status">No coverage rows were returned for this company scope; coverage is unknown, not zero.</p>;
  return <>
    <p className="invoice-timing-hint">The source count is shown separately from paired rows and unscored ambiguous invoices.</p>
    <div className="invoice-timing-table-wrap" role="region" aria-label="Invoice Timing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="invoice-timing-table">
        <caption className="visually-hidden">Invoice Timing publication coverage by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Data loaded at</th><th scope="col">Source invoices</th>
          <th scope="col">Date-pair rows</th><th scope="col">Ambiguous multi-receipt invoices</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${row.company_code}|${index}`}>
          <th scope="row">
            <button
              type="button"
              className="linkish invoice-timing-row-open"
              onClick={() => onOpenRow({ kind: 'Coverage', row })}
            >
              {row.company_code}
            </button>
          </th><td>{valueText(row.loaded_at)}</td>
          <td className="invoice-timing-number">{valueText(row.source_invoice_count)}</td>
          <td className="invoice-timing-number">{valueText(row.pair_rows)}</td>
          <td className="invoice-timing-number">{valueText(row.ambiguous_invoices)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows, onOpenRow }) {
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
        <tbody>{rows.map((row, index) => <tr key={`${row.company_code}|${index}`}>
          <th scope="row">
            <button
              type="button"
              className="linkish invoice-timing-row-open"
              onClick={() => onOpenRow({ kind: 'Groups', row })}
            >
              {row.company_code}
            </button>
          </th><td>{row.metric_revision}</td><td className="invoice-timing-definition">{row.definition}</td>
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

function RowDrawer({ selected, onClose }) {
  const { kind, row } = selected;
  const facts = kind === 'Coverage' ? [
    ['Company', row.company_code ?? '—'],
    ['Data loaded at', valueText(row.loaded_at)],
    ['Source invoices', valueText(row.source_invoice_count)],
    ['Date-pair rows', valueText(row.pair_rows)],
    ['Ambiguous multi-receipt invoices', valueText(row.ambiguous_invoices)],
  ] : [
    ['Company', row.company_code ?? '—'],
    ['Metric revision', row.metric_revision ?? '—'],
    ['Definition', row.definition ?? '—'],
    ['Status', row.status ?? '—'],
    ['Measured', valueText(row.measured)],
    ['Unknown', valueText(row.unknown)],
    ['Ambiguous multi-receipt invoices', valueText(row.ambiguous_invoices)],
    ['Median days', valueText(row.median_days)],
    ['Negative exceptions', valueText(row.exception_count)],
    ['Earliest exception (days)', valueText(row.earliest_exception_days)],
    ['Latest exception (days)', valueText(row.latest_exception_days)],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Invoice Timing company</p>
          <h2>{row.company_code}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3>{kind === 'Coverage' ? 'Coverage facts' : 'Result facts'}</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        <p className="invoice-timing-drawer-note">Values are shown exactly as returned for this company. Unknown values stay unknown, never zero; nothing is totalled here.</p>
      </div>
    </>
  );
}

// Slice choices are the companies the service returned coverage for.
// Activating one sets the slice; Coverage and results then come from the
// server $filter query, never from filtering the loaded rows.
function SliceOptions({ rows, slice, onSlice }) {
  if (!rows.length) return null;
  return (
    <section aria-label="Filter Invoice Timing by company">
      <h2>Filter by company</h2>
      <p className="invoice-timing-slice-note">Choose a company. Coverage and results are re-queried on the server with a $filter; they are never filtered in the browser.</p>
      <div className="invoice-timing-slice-options">
        {rows.map((row) => {
          const ariaLabel = `${row.company_code} — Filter rows: company ${row.company_code}, source invoices ${valueText(row.source_invoice_count)}, date-pair rows ${valueText(row.pair_rows)}, ambiguous multi-receipt invoices ${valueText(row.ambiguous_invoices)}`;
          const active = Boolean(slice) && slice.company_code === row.company_code;
          return (
            <button
              type="button"
              key={row.company_code}
              className={`invoice-timing-slice-button${active ? ' active' : ''}`}
              aria-label={ariaLabel}
              aria-pressed={active}
              title={ariaLabel}
              onClick={() => onSlice({
                company_code: row.company_code,
                label: row.company_code,
              })}
            >
              {row.company_code}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Headline({ data, slice, error }) {
  if (!data) {
    return (
      <span className="txt">
        <span className="cap">Invoice Timing coverage</span>
        <span className="big">—</span>
        <span className="cap">{error ? 'No coverage figures until the report loads.' : 'Loading coverage figures…'}</span>
      </span>
    );
  }
  if (!data.coverage.length) {
    return (
      <span className="txt">
        <span className="cap">Invoice Timing coverage</span>
        <span className="big">—</span>
        <span className="cap">No coverage figures in this scope; coverage is unknown, not zero.</span>
      </span>
    );
  }
  return (
    <>
      <span className="txt">
        <span className="cap">Invoice Timing coverage</span>
        <span className="invoice-timing-headline-note">Exact figures as returned, separately by company. Companies are not totalled.</span>
      </span>
      {data.coverage.map((row) => (
        <span
          className={`txt invoice-timing-headline-figure${slice?.company_code === row.company_code ? ' active' : ''}`}
          key={row.company_code}
        >
          <span className="big">{valueText(row.source_invoice_count)}</span>
          <span className="cap">{row.company_code} · source invoices · {valueText(row.pair_rows)} date-pair rows · {valueText(row.ambiguous_invoices)} ambiguous invoices</span>
        </span>
      ))}
    </>
  );
}

function AppliedScope({ view, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'no dashboard dates selected';
  return (
    <section className="invoice-timing-applied-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p>The dashboard date range ({dates}) is not applied to this report. The data load timestamp appears in Coverage.</p>
      <p className="invoice-timing-scope-basis">Currency basis: none; this report counts invoices and days, separately by company.</p>
      <p>{data
        ? (data.version === null
          ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
          : `Data version ${data.version}`)
        : 'Data version —'}</p>
      <p><strong>Data covers:</strong> {data && data.coverage.length
        ? data.coverage.map((row) => `${row.company_code} loaded at ${valueText(row.loaded_at)}`).join('; ')
        : '—'}</p>
    </section>
  );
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
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setError(null); setLoading(null);
    readSnapshot(view.companies, controller.signal, slice?.company_code ?? null).then((result) => {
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
  }, [view, reload, slice]);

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
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, slice?.company_code ?? null);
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

  function applySlice(next) {
    setSlice(next);
    setSelectedRow(null);
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
    if (!next) setSelectedRow(null);
  }

  const versionChanged = isVersionConflict(error);
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, version changed, error) is distinct
  // and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert" className="invoice-timing-error">
      {versionChanged ? 'The publication version changed while this report was loading, paging, or exporting. Previous values and export actions are withheld. '
        : `Invoice Timing could not be loaded or exported: ${error.message}. `}
      {versionChanged ? <button type="button" onClick={refresh}>Refresh report</button>
        : <>Change the scope and choose Show again, or <button type="button" onClick={refresh}>Retry report</button></>}
    </p>
  ) : !data ? (
    <p role="status" className="invoice-timing-status">Loading Invoice Timing publication… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const coverageSection = (showMore) => (
    <section className="invoice-timing-section" aria-labelledby="invoice-timing-coverage-heading">
      <div className="invoice-timing-heading"><h2 id="invoice-timing-coverage-heading">Coverage</h2>
        {showMore && data.version !== null && data.coverageMore && <button className="invoice-timing-more" type="button"
          onClick={() => loadMore('Coverage')} disabled={!!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
      </div>
      <CoverageTable rows={data.coverage} onOpenRow={setSelectedRow} />
    </section>
  );
  const groupsSection = (showMore) => (
    <section className="invoice-timing-section" aria-labelledby="invoice-timing-results-heading">
      <div className="invoice-timing-heading"><h2 id="invoice-timing-results-heading">Measured results</h2>
        {showMore && data.version !== null && data.groupsMore && <button className="invoice-timing-more" type="button"
          onClick={() => loadMore('Groups')} disabled={!!loading}>{loading === 'Groups' ? 'Loading results…' : 'More results'}</button>}
      </div>
      <GroupsTable rows={data.groups} onOpenRow={setSelectedRow} />
    </section>
  );

  const overview = (
    <>
      {status}
      <div className="invoice-timing-intro">
        <p className="invoice-timing-synthetic">Synthetic publication · not reconciled or certified to SAP</p>
      </div>
      {data && <SliceOptions rows={data.coverage} slice={slice} onSlice={applySlice} />}
      {data && coverageSection(false)}
      {data && groupsSection(false)}
      {data && (data.coverageMore || data.groupsMore) && (
        <button type="button" className="invoice-timing-more" onClick={() => setTab('rows')}>View full rows tables</button>
      )}
      {loading && <p role="status" className="invoice-timing-status">Loading more {loading.toLowerCase()} rows…</p>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && coverageSection(true)}
      {data && groupsSection(true)}
      {loading && <p role="status" className="invoice-timing-status">Loading more {loading.toLowerCase()} rows…</p>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      <section aria-label="Exports">
        <h2>Exports</h2>
        {data && data.version !== null ? (
          <>
            <p className="invoice-timing-export-note">Exports cover the company scope in the scope bar above. A Rows slice does not change the export.</p>
            <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />
          </>
        ) : data ? (
          <p role="status" className="invoice-timing-status">Exports are available when a publication version is returned for this scope. Change the scope and choose Show again.</p>
        ) : null}
      </section>
    </>
  );

  const loadedAt = data?.coverage?.length
    ? data.coverage.map((row) => `${row.company_code} loaded at ${valueText(row.loaded_at)}`).join('; ')
    : null;
  const calculation = data && data.version !== null ? [
    ...calculationLines(TIMING_NOTES),
    { label: 'Data version', text: `Data version ${data.version}${loadedAt ? `; coverage: ${loadedAt}` : ''}.` },
  ] : undefined;

  return <>
    <style>{styles}</style>
    <ReportFrame
      ariaLabel="Invoice Timing report"
      eyebrow="Payables / report"
      definition={TIMING_NOTES.definition}
      calculation={calculation}
      scopeBar={<AppliedScope view={view} data={data} />}
      headline={<Headline data={data} slice={slice} error={error} />}
      tab={tab}
      onTabChange={setTab}
      slice={slice}
      onSliceChange={onSliceChange}
      sliceLabel={slice?.label}
      filterBar={slice ? (
        <span className="invoice-timing-slice-note">Rows were re-queried on the server with a company filter for coverage and results. Clear the slice to restore the full scope.</span>
      ) : null}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      drawer={selectedRow ? <RowDrawer selected={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
      onCloseDrawer={() => setSelectedRow(null)}
      drawerLabel="Invoice Timing company details"
      footNote={data?.version !== null && data?.version !== undefined
        ? <>Source: TimingService · version {data.version} · Read only · subject to reconciliation</>
        : 'Source: TimingService · Read only · subject to reconciliation'}
    />
  </>;
}

export default { id: 'invoice-timing', title: 'Invoice Timing', order: 70, area: 'payables', kind: 'report', Page };
