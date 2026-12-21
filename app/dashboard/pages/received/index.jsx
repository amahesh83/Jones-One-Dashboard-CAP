import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// The Received page inside ReportFrame: the events table is the shared
// ReportRows component on both Overview (first page) and Rows (full paged
// table), with exports on their own tab. One view stays on one data version;
// if a newer one is live the user is asked to refresh.
//
// The shared rows table has no response hook, so the page establishes the
// displayed version with one bounded Events read ($select=version&$top=1,
// same posting-date range). Every ReportRows query then carries that
// expected_version, so a publish mid-view is refused and withheld.
//
// Slice drill-down: activating a company code (or the slice action in a row's
// drawer) sets a slice of company and document currency, both Events fields,
// so Rows re-queries the server with a $filter on top of the posting-date
// range. The quick chips filter the same two Events fields and edit the same
// applied slice. Clearing the slice restores the unfiltered Events query.
// Exports always cover the full scope. No figure is combined across events,
// companies or currencies: values are shown exactly as returned, event by
// event.
import { useCallback, useEffect, useRef, useState } from 'react';
import { request, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/received/';
const RECEIVED_NOTES = notesFor('received');
const ORDER = [
  'company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key',
  'receipt_line', 'account_assignment',
];
const EVENTS_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'posting_date', label: 'Posting date' },
  { key: 'document_key', label: 'PO document' },
  { key: 'line_key', label: 'PO line' },
  { key: 'year_key', label: 'Year' },
  { key: 'receipt_key', label: 'Receipt document' },
  { key: 'receipt_line', label: 'Receipt line' },
  { key: 'account_assignment', label: 'Account assignment' },
  { key: 'amount_document', label: 'Document amount', amount: true },
  { key: 'currency_document', label: 'Document currency' },
  { key: 'amount_local', label: 'Local amount', amount: true },
  { key: 'currency_local', label: 'Local currency' },
];
// Server-side sort allow-list: only Events fields, with the stable key as tie-break.
const EVENTS_SORT = {
  allowed: EVENTS_COLUMNS.map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'posting_date',
  defaultDirection: 'desc',
  fieldTypes: { posting_date: 'date', amount_document: 'amount', amount_local: 'amount' },
  labels: Object.fromEntries(EVENTS_COLUMNS.map(({ key, label }) => [key, label])),
};
const EVENTS_FILTER_HINT = 'Company and document currency are Events fields, so the server filters '
  + 'rows by them. The posting-date range stays applied to every Rows read.';
const COMPANY = /^[A-Z0-9]{1,4}$/;
const CURRENCY = /^[A-Z]{3}$/;
const EMPTY_MESSAGE = 'No receipt events were returned for this scope. This does not establish that the received total is zero.';

function postingPredicates(view) {
  if (!view.from || !view.to) return [];
  return [`posting_date ge ${view.from}`, `posting_date le ${view.to}`];
}

function versionUrl(view) {
  const predicates = postingPredicates(view);
  const filter = predicates.length ? `&$filter=${encodeURIComponent(predicates.join(' and '))}` : '';
  return `${SERVICE}Events?companies=${encodeURIComponent(view.companies)}&$select=version&$top=1${filter}`;
}

async function readVersion(view, signal) {
  const response = await fetch(versionUrl(view), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const body = await response.json();
  const value = Array.isArray(body?.value) ? body.value : [];
  if (value.length && (value[0]?.version === undefined || value[0]?.version === null)) {
    throw Object.assign(new Error('The service returned receipt events without a version.'), { code: 'VersionChanged' });
  }
  return value.length ? value[0].version : null;
}

function scopeDescription(view) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'all posting dates';
  return `${companies} · posting date ${dates}`;
}

// The quick chips filter the two dimensions the Events entity exposes for
// slicing: company_code and currency_document. Options come only from the
// applied scope, the server rows already shown, and the applied slice, so
// every option is an allow-listed value from this scope.
function eventsFilterFields(view, observed, slice) {
  const companies = new Set();
  if (view.companies !== 'all') {
    String(view.companies).split(',').filter(Boolean).forEach((code) => companies.add(code));
  }
  for (const code of observed.companies ?? []) companies.add(code);
  if (slice?.company_code) companies.add(slice.company_code);
  const currencies = new Set(observed.currencies ?? []);
  if (slice?.currency_document) currencies.add(slice.currency_document);
  return [
    {
      key: 'company_code',
      label: 'Company',
      options: [...companies].filter((value) => COMPANY.test(value)).sort()
        .map((value) => ({ value, label: value })),
      test: (value) => COMPANY.test(value),
      predicate: (value) => `company_code eq ${odataLiteral(value)}`,
    },
    {
      key: 'currency_document',
      label: 'Document currency',
      options: [...currencies].filter((value) => CURRENCY.test(value)).sort()
        .map((value) => ({ value, label: value })),
      test: (value) => CURRENCY.test(value),
      predicate: (value) => `currency_document eq ${odataLiteral(value)}`,
    },
  ];
}

function makeSlice(company_code, currency_document) {
  const cleanCompany = typeof company_code === 'string' && COMPANY.test(company_code) ? company_code : null;
  const cleanCurrency = typeof currency_document === 'string' && CURRENCY.test(currency_document) ? currency_document : null;
  if (!cleanCompany && !cleanCurrency) return null;
  const slice = {};
  if (cleanCompany) slice.company_code = cleanCompany;
  if (cleanCurrency) slice.currency_document = cleanCurrency;
  slice.label = [cleanCompany, cleanCurrency].filter(Boolean).join(' · ');
  return slice;
}

function RowObserver({ row, onObserve }) {
  useEffect(() => { onObserve(row); }, [row, onObserve]);
  return null;
}

// ReportRows owns its request error state (including a 409 VersionChanged on
// paging or sorting) without a callback. Watch its error surface so the
// page can withhold the Exports tab's stale-version export as soon as the
// version conflict is known.
function RowsVersionWatch({ onConflict, children }) {
  const rootRef = useRef(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const check = () => {
      const alert = root.querySelector('.report-rows-error');
      if (alert && alert.textContent.includes('The data has changed since this view was loaded')) onConflict();
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [onConflict]);
  return <div ref={rootRef}>{children}</div>;
}

function eventsColumns(onOpenRow, onSlice, onObserve) {
  return EVENTS_COLUMNS.map((column) => {
    if (column.key === 'company_code') {
      return {
        ...column,
        render: (row) => (
          <>
            <button
              type="button"
              className="linkish received-company-filter"
              title={`Filter rows by company ${row.company_code} and document currency ${row.currency_document}`}
              onClick={(event) => {
                event.stopPropagation();
                onSlice({ company_code: row.company_code, currency_document: row.currency_document });
              }}
            >
              {row.company_code}
            </button>
            <RowObserver row={row} onObserve={onObserve} />
          </>
        ),
      };
    }
    if (column.key === 'document_key') {
      return {
        ...column,
        render: (row) => (
          <button
            type="button"
            className="linkish received-row-open"
            title={`Details for PO document ${row.document_key} receipt ${row.receipt_key}`}
            onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
          >
            {row.document_key}
          </button>
        ),
      };
    }
    return column;
  });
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
            })}
          >
            Filter rows by this company and document currency
          </button>
        )}
      </div>
    </>
  );
}

function Exports({ view, version, generationRef, onError }) {
  async function download(format) {
    const dates = view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : '';
    const startedGeneration = generationRef.current;
    try {
      const response = await request(`${SERVICE}exportEvents(companies=${text(view.companies)}${dates},format='${format}',expected_version=${version})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_received_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return (
    <div className="received-exports" aria-label="Export received events">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </div>
  );
}

function AppliedScope({ view, version }) {
  return (
    <section className="received-applied-scope panel" aria-label="Applied scope">
      <p className="received-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
      <p>Applied scope: <strong>{scopeDescription(view)}</strong></p>
      <p>Received values are shown as individual events. Document currency and local currency stay separate; amounts are exact service strings.</p>
      <p><strong>Data version:</strong> {version ?? '—'}</p>
    </section>
  );
}

function Headline({ ready, error }) {
  if (!ready) {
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
  const [probe, setProbe] = useState({ status: 'loading', version: null, error: null });
  const [actionError, setActionError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const [observed, setObserved] = useState({ companies: [], currencies: [] });
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, EVENTS_SORT));
  const [rowsConflict, setRowsConflict] = useState(false);
  const probeRequest = useRef(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    probeRequest.current = controller;
    setProbe({ status: 'loading', version: null, error: null });
    readVersion(view, controller.signal).then((version) => {
      if (controller.signal.aborted || probeRequest.current !== controller) return;
      setProbe({ status: 'ready', version, error: null });
    }).catch((failure) => {
      if (controller.signal.aborted || failure?.name === 'AbortError' || probeRequest.current !== controller) return;
      setProbe({ status: 'error', version: null, error: failure });
    });
    return () => {
      controller.abort();
      if (probeRequest.current === controller) probeRequest.current = null;
    };
  }, [view, reload]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  const observeRow = useCallback((row) => {
    if (!row) return;
    const company = typeof row.company_code === 'string' && COMPANY.test(row.company_code) ? row.company_code : null;
    const currency = typeof row.currency_document === 'string' && CURRENCY.test(row.currency_document)
      ? row.currency_document : null;
    setObserved((current) => {
      const companies = company && !current.companies.includes(company)
        ? [...current.companies, company].sort() : current.companies;
      const currencies = currency && !current.currencies.includes(currency)
        ? [...current.currencies, currency].sort() : current.currencies;
      if (companies === current.companies && currencies === current.currencies) return current;
      return { companies, currencies };
    });
  }, []);

  function refresh() {
    generationRef.current += 1;
    setActionError(null);
    setRowsConflict(false);
    setSelectedRow(null);
    setObserved({ companies: [], currencies: [] });
    setProbe({ status: 'loading', version: null, error: null });
    setReload((value) => value + 1);
  }

  const noteRowsConflict = useCallback(() => { setRowsConflict(true); }, []);

  function handleError(failure, startedGeneration = generationRef.current) {
    if (startedGeneration !== generationRef.current) return;
    if (failure?.status === 409 || failure?.code === 'VersionChanged') {
      generationRef.current += 1;
      setSelectedRow(null);
    }
    setActionError(failure);
  }

  function applySlice(next) {
    setSelectedRow(null);
    setSlice(makeSlice(next?.company_code, next?.currency_document));
    setTab('rows');
  }

  function onSliceChange(next) {
    setSelectedRow(null);
    setSlice(next ? makeSlice(next.company_code, next.currency_document) : null);
  }

  const filterFields = eventsFilterFields(view, observed, slice);
  const appliedFilters = {
    company_code: slice?.company_code ?? '',
    currency_document: slice?.currency_document ?? '',
  };

  function applyRowFilters(nextFilters) {
    const clean = sanitizeFilters(nextFilters, filterFields);
    setSelectedRow(null);
    setSlice(makeSlice(clean.company_code, clean.currency_document));
  }

  function clearRowFilters() {
    setSelectedRow(null);
    setSlice(null);
  }

  const error = actionError ?? (probe.status === 'error' ? probe.error : null);
  const versionChanged = error?.code === 'VersionChanged';
  const dataReady = probe.status === 'ready' && !versionChanged;
  const versionLine = probe.status === 'ready' ? (
    <p className="received-version">
      {probe.version === null ? 'No event version was returned for this scope.' : `Data version ${probe.version}`}
    </p>
  ) : null;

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
      {versionChanged && <button type="button" onClick={refresh}>Refresh report</button>}
    </p>
  ) : probe.status === 'loading' ? (
    <p role="status" className="received-status">Loading received events… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const basePredicates = postingPredicates(view);
  const renderRows = (paged) => (
    <RowsVersionWatch key={reload} onConflict={noteRowsConflict}>
      <ReportRows
        ariaLabel={paged ? 'Rows' : 'First received events'}
        heading={paged ? 'Rows' : 'First received events'}
        tableLabel="Received events table"
        tableClassName="received-table"
        columns={eventsColumns(setSelectedRow, applySlice, observeRow)}
        rowKey={(row) => `${row.company_code}|${row.posting_date}|${row.document_key}|${row.line_key}|${row.year_key}|${row.receipt_key}|${row.receipt_line}|${row.account_assignment}`}
        service={SERVICE}
        entity="Events"
        params={[
          ['companies', view.companies],
          ['expected_version', probe.version],
        ]}
        basePredicates={basePredicates}
        filterFields={filterFields}
        filters={appliedFilters}
        onApplyFilters={applyRowFilters}
        onClearFilters={clearRowFilters}
        filterHint={EVENTS_FILTER_HINT}
        showFilters={paged}
        sortSpec={EVENTS_SORT}
        sort={rowsSort}
        onSortChange={setRowsSort}
        paged={paged}
        blocked={probe.version === null}
        blockedMessage={EMPTY_MESSAGE}
        emptyMessage={EMPTY_MESSAGE}
        loadingMessage="Loading received events…"
        errorMessage="Received events could not be loaded"
        onRefresh={refresh}
        onOpenRow={setSelectedRow}
        onShowAllRows={paged ? undefined : () => setTab('rows')}
      />
    </RowsVersionWatch>
  );

  const overview = (
    <>
      {status}
      {dataReady && versionLine}
      {dataReady && renderRows(false)}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {dataReady && versionLine}
      {dataReady && renderRows(true)}
    </>
  );
  const rowsConflictNotice = rowsConflict && !error ? (
    <p role="alert" className="received-error">
      The data version changed while this report was loading, paging or exporting. Previous values are withheld.{' '}
      <button type="button" onClick={refresh}>Refresh report</button>
    </p>
  ) : null;
  const exportsPanel = (
    <>
      {status}
      {rowsConflictNotice}
      {dataReady && !rowsConflict && probe.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="received-exports-note">Exports cover the company scope and posting dates in the scope bar above. Rows filters, sort and slice do not change the export. The service caps exports at 5,000 rows; a larger result is refused.</p>
          <Exports view={view} version={probe.version} generationRef={generationRef} onError={handleError} />
        </section>
      ) : dataReady && !rowsConflict ? (
        <p role="status">Exports are available when a versioned event list is shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  const sliceBar = slice ? (
    <span className="received-slice-note">
      Rows are filtered on the server by {slice.company_code && slice.currency_document
        ? 'company and document currency'
        : (slice.company_code ? 'company' : 'document currency')}. Exports are not changed by this slice.
    </span>
  ) : null;
  const footNote = dataReady
    ? (probe.version !== null && probe.version !== undefined
      ? <>Source: ReceivedService · version {probe.version} · Read only · subject to reconciliation</>
      : 'Source: ReceivedService · version unknown · Read only · subject to reconciliation')
    : 'Source: ReceivedService · Read only · subject to reconciliation';

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Received report"
        eyebrow="Procurement / report"
        definition={RECEIVED_NOTES.definition}
        question="What was received and when?"
        calculation={calculationLines(RECEIVED_NOTES)}
        scopeBar={<AppliedScope view={view} version={dataReady ? probe.version : null} />}
        headline={<Headline ready={dataReady} error={error} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={sliceBar}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} onSlice={applySlice} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Received event details"
        footNote={footNote}
      />
    </>
  );
}

export default { id: 'received', title: 'Received', order: 25, area: 'procurement', kind: 'report', Page };
