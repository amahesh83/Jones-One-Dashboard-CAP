import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
// The Received page inside ReportFrame: the first loaded events on Overview,
// the full paged events table on Rows and the exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Slice drill-down: activating a company code (or the slice action in a row's
// drawer) sets a slice of company and document currency, both Events fields,
// so Rows re-queries the server with a $filter on top of the posting-date
// range. Clearing the slice restores the unfiltered Events query. Exports
// always cover the full scope. No figure is combined across events, companies
// or currencies: values are shown exactly as returned, event by event.
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/received/';
const PAGE_SIZE = 200;
const COLUMNS = [
  'version', 'company_code', 'posting_date', 'document_key', 'line_key', 'year_key',
  'receipt_key', 'receipt_line', 'account_assignment', 'amount_document', 'currency_document',
  'amount_local', 'currency_local',
];
const ORDER = [
  'company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key',
  'receipt_line', 'account_assignment',
];

function eventUrl(view, skip, version, slice) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  if (!slice) {
    const dates = view.from && view.to ? `&$filter=posting_date ge ${view.from} and posting_date le ${view.to}` : '';
    return `${SERVICE}Events?companies=${encodeURIComponent(view.companies)}${expected}`
      + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${dates}`;
  }
  const predicates = [];
  if (view.from) predicates.push(`posting_date ge ${view.from}`, `posting_date le ${view.to}`);
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  predicates.push(`company_code eq ${literal(slice.company_code)}`);
  if (slice.currency_document) predicates.push(`currency_document eq ${literal(slice.currency_document)}`);
  const filter = encodeURIComponent(predicates.join(' and '));
  return `${SERVICE}Events?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}&$filter=${filter}`;
}

async function readEvents(view, skip, version, signal, slice = null) {
  const response = await fetch(eventUrl(view, skip, version, slice), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((event) => event.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned receipt events from different versions.'), { code: 'VersionChanged' });
  }
  return { events: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function scopeDescription(view) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'all posting dates';
  return `${companies} · posting date ${dates}`;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

// The company code and the PO document are buttons: their visible text stays
// exactly the returned value, and the hint above the table explains what
// activating each one does. Row names therefore stay the returned values.
function EventsTable({ events, onOpenRow, onSlice }) {
  if (!events.length) {
    return <p role="status" className="received-status">No receipt events were returned for this scope. This does not establish that the received total is zero.</p>;
  }
  return (
    <>
      <p className="received-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus. Activate a company code to filter rows on the server by that company and document currency; activate a PO document to see its line facts.</p>
      <div className="received-table-wrap" role="region" aria-label="Received events table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="received-table">
          <caption className="visually-hidden">Synthetic goods receipt events with document and local currency amounts shown separately</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Posting date</th><th scope="col">PO document</th>
            <th scope="col">PO line</th><th scope="col">Year</th><th scope="col">Receipt document</th>
            <th scope="col">Receipt line</th><th scope="col">Account assignment</th>
            <th scope="col">Document amount</th><th scope="col">Document currency</th>
            <th scope="col">Local amount</th><th scope="col">Local currency</th>
          </tr></thead>
          <tbody>{events.map((event) => (
            <tr key={`${event.company_code}|${event.document_key}|${event.line_key}|${event.year_key}|${event.receipt_key}|${event.receipt_line}|${event.account_assignment}`}
              onClick={() => onOpenRow?.(event)}>
              <th scope="row">{onSlice ? (
                <button
                  type="button"
                  className="linkish received-company-filter"
                  title={`Filter rows by company ${event.company_code} and document currency ${event.currency_document}`}
                  onClick={(click) => {
                    click.stopPropagation();
                    onSlice({
                      company_code: event.company_code,
                      currency_document: event.currency_document,
                      label: `${event.company_code} · ${event.currency_document}`,
                    });
                  }}
                >
                  {event.company_code}
                </button>
              ) : event.company_code}</th><td>{event.posting_date}</td>
              <td>{onOpenRow ? (
                <button
                  type="button"
                  className="linkish received-row-open"
                  title={`Details for PO document ${event.document_key} receipt ${event.receipt_key}`}
                  onClick={(click) => { click.stopPropagation(); onOpenRow(event); }}
                >
                  {event.document_key}
                </button>
              ) : event.document_key}</td><td>{event.line_key}</td><td>{event.year_key}</td>
              <td>{event.receipt_key}</td><td>{event.receipt_line}</td><td>{event.account_assignment}</td>
              <td className="amount">{event.amount_document}</td><td>{event.currency_document}</td>
              <td className="amount">{event.amount_local}</td><td>{event.currency_local}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function RowDrawer({ row, onClose, onSlice }) {
  const amount = (value, currency) => (value === undefined || value === null || value === '' || !currency ? '—' : `${value} ${currency}`);
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Posting date', row.posting_date ?? '—'],
    ['PO document', row.document_key ?? '—'],
    ['PO line', row.line_key ?? '—'],
    ['Year', row.year_key ?? '—'],
    ['Receipt document', row.receipt_key ?? '—'],
    ['Receipt line', row.receipt_line ?? '—'],
    ['Account assignment', row.account_assignment ?? '—'],
    ['Document amount', amount(row.amount_document, row.currency_document)],
    ['Local amount', amount(row.amount_local, row.currency_local)],
  ];
  const canSlice = Boolean(row.company_code && row.currency_document);
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Received event</p>
          <h2>{row.document_key ?? '—'}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3 className="received-drawer-subheading">Line facts</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        <p className="received-drawer-note">Values are shown exactly as returned for this event. Document and local currency amounts stay separate; nothing is converted or combined here.</p>
        {canSlice && (
          <button
            type="button"
            className="btn received-drawer-slice"
            onClick={() => onSlice({
              company_code: row.company_code,
              currency_document: row.currency_document,
              label: `${row.company_code} · ${row.currency_document}`,
            })}
          >
            Filter rows by this company and document currency
          </button>
        )}
      </div>
    </>
  );
}

function Exports({ view, version, onError }) {
  async function download(format) {
    const dates = view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : '';
    try {
      const response = await request(`${SERVICE}exportEvents(companies=${text(view.companies)}${dates},format='${format}',expected_version=${version})`);
      await save(response, `jod_received_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="received-exports" aria-label="Export received events">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </div>
  );
}

function AppliedScope({ view, data }) {
  return (
    <section className="received-applied-scope panel" aria-label="Applied scope">
      <p className="received-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
      <p>Applied scope: <strong>{scopeDescription(view)}</strong></p>
      <p>Received values are shown as individual events. Document currency and local currency stay separate; amounts are exact service strings.</p>
      <p><strong>Data version:</strong> {data?.version ?? '—'}</p>
    </section>
  );
}

function Headline({ data, error }) {
  if (!data) {
    return (
      <span className="txt">
        <span className="cap">Received</span>
        <span className="big">—</span>
        <span className="cap">{error ? 'No values are shown until the report loads.' : 'Loading received events…'}</span>
      </span>
    );
  }
  return (
    <span className="txt">
      <span className="cap">Received events</span>
      <span className="big">—</span>
      <span className="cap">Individual receipt events as returned, by company and posting date. Document and local currency stay separate; no combined figure is returned.</span>
    </span>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const controllerRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setLoadingMore(false);
    readEvents(view, 0, null, controller.signal, slice).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || loadingMore || !controller || controller.signal.aborted) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await readEvents(view, data.events.length, data.version, controller.signal, slice);
      if (!controller.signal.aborted) {
        setData((current) => current && current.version === next.version
          ? { ...current, events: [...current.events, ...next.events], more: next.more }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure);
        if (failure.code === 'VersionChanged') {
          setData(null);
          controller.abort();
        }
      }
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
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

  const versionChanged = error?.code === 'VersionChanged';
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, version changed, error) is distinct
  // and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope or posting dates, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert" className="received-error">
      {versionChanged ? 'The data version changed while this report was loading or exporting. Previous values are withheld. ' : `Received events could not be loaded: ${error.message}. Change the scope and choose Show again, or refresh the page. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
    </p>
  ) : !data ? (
    <p role="status" className="received-status">Loading received events… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const versionLine = data ? (
    <p className="received-version">{data.version === null ? 'No event version was returned for this scope.' : `Data version ${data.version}`}</p>
  ) : null;
  const preview = data ? data.events.slice(0, PAGE_SIZE) : [];
  const overview = (
    <>
      {status}
      {data && (
        <>
          {versionLine}
          <section aria-label="First received events">
            <h2>First received events</h2>
            {preview.length > 0 && <p>Showing the first {preview.length} {preview.length === 1 ? 'event' : 'events'} currently loaded in service order. The Rows tab shows every loaded event and loads later pages.</p>}
            <EventsTable events={preview} onOpenRow={setSelectedRow} onSlice={applySlice} />
            {preview.length > 0 && (
              <div className="received-overview-actions">
                <button type="button" className="received-more" onClick={() => setTab('rows')}>View full rows table</button>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && (
        <>
          {versionLine}
          <EventsTable events={data.events} onOpenRow={setSelectedRow} onSlice={applySlice} />
          {data.more && <button className="received-more" type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading events…' : 'More events'}
          </button>}
          {loadingMore && <p role="status" className="received-status">Loading more received events…</p>}
        </>
      )}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="received-exports-note">Exports cover the company scope and posting dates in the scope bar above. A Rows slice does not change the export.</p>
          <Exports view={view} version={data.version} onError={handleError} />
        </section>
      ) : data ? (
        <p role="status">Exports are available when a versioned event list is shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Received report"
        eyebrow="Procurement / report"
        definition="Goods receipt events as individual events, with document and local currency amounts shown separately."
        scopeBar={<AppliedScope view={view} data={data} />}
        headline={<Headline data={data} error={error} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="received-slice-note">Rows are filtered on the server by company and document currency. Exports are not changed by this slice.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} onSlice={applySlice} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Received event details"
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: ReceivedService · version {data.version} · Read only · subject to reconciliation</>
          : data
            ? 'Source: ReceivedService · version unknown · Read only · subject to reconciliation'
            : 'Source: ReceivedService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'received', title: 'Received', order: 25, area: 'procurement', kind: 'report', Page };
