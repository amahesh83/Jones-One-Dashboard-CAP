import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import ReceivedEur, { eurTotalsUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { panelStateForFailure, receivedEventKind } from '../po-overview/procurement-cf.js';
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
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';
import { usePinned } from '../../use-pinned.js';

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
  { key: 'amount_document', label: 'Document amount', amount: true, typed: { role: 'amount', isoField: 'currency_document', companyField: 'company_code', basis: 'DOCUMENT', datesField: 'posting_date' } },
  { key: 'currency_document', label: 'Document currency' },
  { key: 'amount_local', label: 'Local amount', amount: true, typed: { role: 'amount', isoField: 'currency_local', companyField: 'company_code', basis: 'LOCAL', datesField: 'posting_date' } },
  { key: 'currency_local', label: 'Local currency' },
];
// Derived presentation-only column (not an OData field, not sortable server-side).
const EVENT_TYPE_COLUMN = {
  key: 'event_type',
  label: 'Event type',
  sortable: false,
  render: (row) => {
    const kind = receivedEventKind(row);
    return <span data-event-kind={kind.key}>{kind.label}</span>;
  },
};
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
  const dates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'all posting dates';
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
  const mapped = EVENTS_COLUMNS.map((column) => {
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
  // Event type sits next to the posting date so movements and reversals/credits
  // are distinct at a glance; references stay in the PO/receipt document columns.
  mapped.splice(2, 0, EVENT_TYPE_COLUMN);
  return mapped;
}

function RowDrawer({ row, onClose, onSlice }) {
  const kind = receivedEventKind(row);
  const amountNode = (value, currency, basis, label) => (currency
    ? <ReportNumber value={value === null || value === undefined || value === '' ? null : String(value)} role="amount" iso={currency} company={row.company_code ?? undefined} basis={basis} label={label} />
    : '—');
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Posting date', datedText(row.posting_date ?? '—')],
    ['Event type', kind.label],
    ['PO document', row.document_key ?? '—'],
    ['PO line', row.line_key ?? '—'],
    ['Year', row.year_key ?? '—'],
    ['Receipt document', row.receipt_key ?? '—'],
    ['Receipt line', row.receipt_line ?? '—'],
    ['Account assignment', row.account_assignment ?? '—'],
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
          <div><span>Document amount</span><b>{amountNode(row.amount_document, row.currency_document, 'DOCUMENT', 'Document amount')}</b></div>
          <div><span>Company local amount</span><b>{amountNode(row.amount_local, row.currency_local, 'LOCAL', 'Company local amount')}</b></div>
        </div>
        <p className="received-drawer-note">Values are shown exactly as returned for this {kind.label.toLowerCase()} receipt event. Document and local currency amounts stay separate; nothing is converted or combined here. Received events are movements of goods value, not payments or paid invoices.</p>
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
  const exporting = useExportRun();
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
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return (
    <div className="received-exports" aria-label="Export received events">
      <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>Export CSV</button>
      <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Export Excel</button>
      {exporting.status}
    </div>
  );
}

function AppliedScope({ view, version }) {
  const origin = useDataOrigin('received');
  return (
    <section className="received-applied-scope panel" aria-label="Applied scope">
      <p className="received-synthetic">{originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
      <p>Applied scope: <strong>{scopeDescription(view)}</strong></p>
      <p>Posting basis: receipt events by effective posting date. Positive amounts are receipt movements; negative amounts are reversals or credits. These are goods receipt movements, not payments, and Received is never relabelled as Paid.</p>
      <p>Received values are shown as individual events. Document currency and local currency stay separate and are never added together. Receipt valuation uses receipt quantity and the current PO price; values are exact service strings.</p>
      <p><strong>Data version:</strong> {version ?? '—'}</p>
    </section>
  );
}

function Headline({ ready, error }) {
  if (!ready) {
    return (
      <span className="txt">
        <span className="cap">Received</span>
        <span className="big">{error ? 'Unavailable' : 'Loading…'}</span>
        <span className="cap">{error ? 'No values are shown until the report loads.' : 'Loading received events…'}</span>
      </span>
    );
  }
  return (
    <span className="txt">
      <span className="cap">Received events</span>
      <span className="big">Events</span>
      <span className="cap">Individual receipt events as returned, by company and posting date. Movements and reversals are distinct events; document and local currency stay separate; no combined figure is returned. Received is not Paid.</span>
    </span>
  );
}

function Page({ view, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('received');
  const preferences = useReportNumberPreferences();
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurRead = useEurRead(eurTotalsUrl(view), eurReload);
  // Nothing published for the selection is said as such, not as a failed check.
  const eurTotals = eurRead.error?.code === 'SourceNotPublished'
    ? { ...eurRead, error: EUR_NOTHING_PUBLISHED } : eurRead;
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
    // In Group EUR nothing in company or document currency is read or shown.
    if (groupEur) return undefined;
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
  }, [view, reload, groupEur]);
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

  // Shared state panel: one distinct worded state at the top of the active
  // panel only; missing/unpublished/version-changed/error are never shown as zero.
  const failurePanel = error
    ? panelStateForFailure(error, {
      subject: 'Received events',
      versionMessage: 'The data version changed while this report was loading or exporting. Previous values are withheld.',
      fallback: `Received events could not be loaded: ${noStop(error.message)}. Change the scope and choose Show again, or refresh the page.`,
      retryLabel: 'Refresh report',
    })
    : null;
  const status = failurePanel ? (
    <ReportStatePanel
      state={failurePanel.state}
      title={failurePanel.title}
      reason={failurePanel.reason}
      hint={failurePanel.state === 'unpublished'
        ? 'Choose a different company scope or posting dates, then choose Show again.'
        : undefined}
      onRetry={failurePanel.retryLabel ? refresh : undefined}
      retryLabel={failurePanel.retryLabel}
      skeleton="panel"
    />
  ) : probe.status === 'loading' ? (
    <ReportStatePanel state="loading" skeleton="table" />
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
    <ReportStatePanel
      state="error"
      title="Version changed"
      reason="The data version changed while this report was loading, paging or exporting. Previous values are withheld."
      retryLabel="Refresh report"
      onRetry={refresh}
    />
  ) : null;
  const exportsPanel = (
    <>
      {status}
      {rowsConflictNotice}
      {dataReady && !rowsConflict && probe.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="received-exports-note">Exports cover the company scope and posting dates in the scope bar above. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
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
      ? <>Source: published receipts · version {probe.version} · Read only · subject to reconciliation</>
      : 'Source: published receipts · version unknown · Read only · subject to reconciliation')
    : 'Source: published receipts · Read only · subject to reconciliation';

  if (groupEur) {
    // A document currency slice belongs to the other view; the company still applies.
    const company = slice?.company_code ?? null;
    return (
      <div className="received-page">
        <ReceivedEur
          view={view}
          totals={eurTotals}
          reload={eurReload}
          onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
          rateChanged={rateChanged}
          onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
          slice={slice}
          preferences={preferences}
          onGroupEurChange={onGroupEurChange}
          onRows={() => setTab('rows')}
          onExports={() => setTab('exports')}
          frame={{
            ariaLabel: 'Received report', reportTitle: 'Received', pinned, onTogglePin: togglePinned,
            backLabel: 'Procurement', backHref: '#/area/procurement', eyebrow: 'Procurement / report',
            question: 'What was received and when?', tab, onTabChange: setTab,
            slice: company ? slice : null, onSliceChange, sliceLabel: company ?? undefined,
          }}
        />
      </div>
    );
  }

  return (
    <div className="received-page">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Received report"
        reportTitle="Received"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Procurement"
        backHref="#/area/procurement"
        eyebrow="Procurement / report"
        definition={RECEIVED_NOTES.definition}
        question="What was received and when?"
        calculation={calculationLines(RECEIVED_NOTES)}
        scopeBar={(
          <>
            <AppliedScope view={view} version={dataReady ? probe.version : null} />
            <EurSwitch value="company" available={Boolean(eurTotals.data)}
              reason={eurTotals.loading ? 'Checking whether EUR is available' : eurReason(eurTotals.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
          </>
        )}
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
    </div>
  );
}

export default { id: 'received', title: 'Received', order: 25, area: 'procurement', kind: 'report', Page };
