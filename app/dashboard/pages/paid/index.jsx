import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import paidStyles from './styles.js';

// The Paid page inside ReportFrame: the applied scope, the headline band, the
// shared rows table (preview on Overview, full paged table on Rows) and the
// exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Paid has no summary read: the first Lines page is unpinned (it reports the
// live version in each row), and later pages, sorts and filters are pinned to
// that version. ReportRows builds every request from fixed params, so this
// page decorates only its own Lines requests: it keeps the first request
// unpinned, adds expected_version to later requests, checks mixed versions,
// and records the version, dimensions and errors the page shows. No extra
// request is made and other service calls pass through untouched.
//
// Slice drill-down: quick chips set company, basis, currency and entry class,
// all Lines fields, and re-query Lines on the server with a $filter. Clearing
// the slice restores the unfiltered Lines query. Rows are never filtered or
// sorted in the browser and amounts are never summed here; the headline band
// shows no total because Net Paid is withheld. Exports always cover the full
// company and month scope.
const SERVICE = 'odata/v4/paid/';
const PAID_NOTES = notesFor('paid');

const LINES_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'month', label: 'Month' },
  { key: 'entry_class', label: 'Entry class' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'source_year', label: 'Source year' },
  { key: 'payment_key', label: 'Payment key' },
  { key: 'line_key', label: 'Line key' },
  { key: 'event_key', label: 'Event key' },
  { key: 'amount', label: 'Amount', amount: true },
];

// Server-side sort allow-list: only Lines fields, with the stable key as tie-break.
const LINES_ORDER = [
  'company_code', 'month', 'basis', 'currency', 'entry_class', 'source_year',
  'payment_key', 'line_key', 'event_key',
];
const LINES_SORT = {
  allowed: LINES_COLUMNS.map(({ key }) => key),
  tieBreakers: LINES_ORDER,
  defaultField: 'company_code',
  labels: Object.fromEntries(LINES_COLUMNS.map(({ key, label }) => [key, label])),
};

const PAID_FILTER_HINT = 'Paid Lines has one currency column per row; Document and Local rows stay separate by basis and currency. '
  + 'Entry class is a Lines field. Filters and sorting are sent to the server; rows are never filtered or sorted in the browser.';

const LINES_EMPTY = 'No Paid rows were returned for this scope. This does not mean that a zero amount was observed.';
const LINES_LOADING = 'Loading Paid rows… If this does not finish, change the scope and choose Show again.';
const EMPTY_SEEN = { companies: [], currencies: [], entry_classes: [] };

function monthScope(view) {
  if (!view.from && !view.to) return null;
  if (!view.from || !view.to || view.from > view.to) return { invalid: true };
  return { from: view.from.slice(0, 7), to: view.to.slice(0, 7) };
}

function mergeSeen(current, rows) {
  const companies = new Set(current.companies);
  const currencies = new Set(current.currencies);
  const entryClasses = new Set(current.entry_classes);
  for (const row of rows) {
    if (row.company_code) companies.add(row.company_code);
    if (row.currency) currencies.add(row.currency);
    if (row.entry_class) entryClasses.add(row.entry_class);
  }
  const next = {
    companies: [...companies].sort(),
    currencies: [...currencies].sort(),
    entry_classes: [...entryClasses].sort(),
  };
  return JSON.stringify(next) === JSON.stringify(current) ? current : next;
}

function linesColumns(onOpenRow) {
  return LINES_COLUMNS.map((column) => (column.key !== 'payment_key' ? column : {
    ...column,
    render: (row) => (
      <button
        type="button"
        className="linkish paid-row-open"
        onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
      >
        {row.payment_key}
      </button>
    ),
  }));
}

// Quick chip options are built from the values in the applied scope and the
// rows already returned (plus any applied slice value), so every filter value
// is allow-listed. Currency is the single Lines currency column; it is never
// mapped to an Invoiced-style document/local currency field.
function linesFilterFields(view, seen, slice) {
  const companies = new Set();
  if (view.companies !== 'all') {
    String(view.companies).split(',').filter(Boolean).forEach((code) => companies.add(code));
  }
  for (const code of seen.companies) companies.add(code);
  if (slice?.company_code) companies.add(slice.company_code);
  const currencies = new Set(seen.currencies);
  if (slice?.currency) currencies.add(slice.currency);
  const entryClasses = new Set(seen.entry_classes);
  if (slice?.entry_class) entryClasses.add(slice.entry_class);
  return [
    {
      key: 'company_code',
      label: 'Company',
      options: [...companies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z0-9]{1,4}$/.test(value),
      predicate: (value) => `company_code eq ${odataLiteral(value)}`,
    },
    {
      key: 'basis',
      label: 'Basis',
      options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
      test: (value) => value === 'DOCUMENT' || value === 'LOCAL',
      predicate: (value) => `basis eq ${odataLiteral(value)}`,
    },
    {
      key: 'currency',
      label: 'Currency',
      options: [...currencies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z]{3}$/.test(value),
      predicate: (value) => `currency eq ${odataLiteral(value)}`,
    },
    {
      key: 'entry_class',
      label: 'Entry class',
      options: [...entryClasses].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z0-9_]{1,20}$/.test(value),
      predicate: (value) => `entry_class eq ${odataLiteral(value)}`,
    },
  ];
}

function RowDrawer({ row, onClose }) {
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Month', row.month ?? '—'],
    ['Entry class', row.entry_class ?? '—'],
    ['Basis', row.basis ?? '—'],
    ['Currency', row.currency ?? '—'],
    ['Source year', row.source_year ?? '—'],
    ['Payment key', row.payment_key ?? '—'],
    ['Line key', row.line_key ?? '—'],
    ['Event key', row.event_key ?? '—'],
    ['Amount', row.amount === undefined || row.amount === null ? '—' : `${row.amount} ${row.currency ?? ''}`.trim()],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Paid line</p>
          <h2>{row.payment_key}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3>Line facts</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        <p className="paid-drawer-note">Values are shown exactly as returned for this line. Amounts stay in their own currency and entry class; nothing is converted or totalled here.</p>
      </div>
    </>
  );
}

function Headline({ error }) {
  return (
    <span className="txt">
      <span className="cap">Paid</span>
      <span className="big">—</span>
      <span className="cap paid-headline-note">
        {error?.code === 'VersionChanged'
          ? 'Previous rows are withheld until the report is refreshed.'
          : 'No Paid total is shown here. Amounts are shown exactly as returned in the rows, separately by entry class, basis and currency; Net Paid is withheld.'}
      </span>
    </span>
  );
}

function AppliedScope({ view, period, versionText }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const appliedMonths = period?.invalid ? 'Invalid date range'
    : period ? `${period.from} through ${period.to}` : 'All available months (no dashboard date range selected)';
  return (
    <section className="paid-applied-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied month scope:</strong> {appliedMonths}</p>
      <p className="paid-scope-basis">Currency basis: Document and local stay separate, by entry class and currency. A dashboard date range applies at month granularity to the months it touches.</p>
      <p>{versionText}</p>
    </section>
  );
}

function Exports({ companies, period, version, onError }) {
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportLines(companies=${text(companies)},date_from='${period.from}',date_to='${period.to}',format='${format}',expected_version=${version})`);
      await save(response, `jod_paid_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="paid-exports" aria-label="Export Paid rows">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </div>
  );
}

function Page({ view }) {
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, LINES_SORT));
  const [meta, setMeta] = useState({ status: 'loading', version: null, error: null });
  const [seen, setSeen] = useState(EMPTY_SEEN);
  const [exportError, setExportError] = useState(null);
  const [stale, setStale] = useState(false);
  const mountedRef = useRef(false);
  const querySeqRef = useRef(0);
  const pinRef = useRef(null);
  const period = monthScope(view);
  const scopeKey = `${view.companies}|${view.from ?? ''}|${view.to ?? ''}`;
  const lastScopeRef = useRef(scopeKey);

  function beginQuery() {
    querySeqRef.current += 1;
    pinRef.current = null;
    setMeta({ status: 'loading', version: null, error: null });
    setExportError(null);
    setStale(false);
  }

  function refreshReport() {
    beginQuery();
    setSeen(EMPTY_SEEN);
    setSelectedRow(null);
    setReload((value) => value + 1);
  }

  // Scope changes begin a fresh view: the next Lines read is unpinned again.
  useLayoutEffect(() => {
    if (lastScopeRef.current === scopeKey) return;
    lastScopeRef.current = scopeKey;
    beginQuery();
    setSeen(EMPTY_SEEN);
  }, [scopeKey]);

  // Paid Lines page-scoped request decorator: first page stays unpinned and
  // reports the live version; later requests carry expected_version; mixed
  // versions and error codes become the page's honest states.
  useLayoutEffect(() => {
    mountedRef.current = true;
    const originalFetch = globalThis.fetch;
    const paidFetch = async (input, init) => {
      const raw = typeof input === 'string' ? input : null;
      if (!raw || !(raw === `${SERVICE}Lines` || raw.startsWith(`${SERVICE}Lines?`))) {
        return originalFetch(input, init);
      }
      const signal = init?.signal;
      const querySeq = querySeqRef.current;
      let requestInput = input;
      let url;
      try {
        url = new URL(raw, globalThis.location.href);
      } catch {
        return originalFetch(input, init);
      }
      if (!url.searchParams.has('expected_version')
        && pinRef.current?.version !== null && pinRef.current?.version !== undefined) {
        requestInput = `${raw}${raw.includes('?') ? '&' : '?'}expected_version=${encodeURIComponent(String(pinRef.current.version))}`;
      }
      const response = await originalFetch(requestInput, init);
      let body = null;
      try {
        body = await response.clone().json();
      } catch {
        body = null;
      }
      if (!mountedRef.current || signal?.aborted || querySeq !== querySeqRef.current) return response;
      if (response.ok) {
        if (!body || !Array.isArray(body.value)) {
          setMeta({
            status: 'error',
            version: null,
            error: { status: response.status, message: 'The service returned an invalid Paid rows response.' },
          });
          return response;
        }
        const value = body.value;
        const expected = pinRef.current?.version ?? null;
        const rowVersion = expected ?? value[0]?.version ?? null;
        const mismatch = value.length > 0
          && (rowVersion === null || value.some((row) => row.version !== rowVersion));
        if (mismatch) {
          pinRef.current = null;
          const failure = { status: 409, code: 'VersionChanged', message: 'The service returned Paid rows from different versions.' };
          setMeta({ status: 'error', version: null, error: failure });
          return new Response(JSON.stringify({ error: { code: failure.code, message: failure.message } }), {
            status: 409,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (rowVersion !== null) pinRef.current = { version: rowVersion };
        setMeta({ status: 'ready', version: rowVersion, error: null });
        if (value.length > 0) setSeen((current) => mergeSeen(current, value));
        return response;
      }
      const failure = {
        status: response.status,
        code: body?.error?.code,
        message: body?.error?.message ?? `Request failed (${response.status})`,
      };
      const conflict = failure.code === 'VersionChanged' || response.status === 409;
      const unpublished = failure.code === 'SourceNotPublished' || response.status === 424;
      if (conflict) pinRef.current = null;
      setMeta((current) => (conflict || unpublished || current.status !== 'ready'
        ? { status: 'error', version: null, error: failure }
        : { ...current, error: failure }));
      return response;
    };
    globalThis.fetch = paidFetch;
    return () => {
      mountedRef.current = false;
      if (globalThis.fetch === paidFetch) globalThis.fetch = originalFetch;
    };
  }, []);

  const filterFields = linesFilterFields(view, seen, slice);
  const appliedFilters = {
    company_code: slice?.company_code ?? '',
    basis: slice?.basis ?? '',
    currency: slice?.currency ?? '',
    entry_class: slice?.entry_class ?? '',
  };
  const basePredicates = [];
  if (period && !period.invalid) {
    basePredicates.push(`month ge ${odataLiteral(period.from)}`, `month le ${odataLiteral(period.to)}`);
  }

  function applyRowFilters(nextFilters) {
    const clean = sanitizeFilters(nextFilters, filterFields);
    const next = {};
    for (const key of ['company_code', 'basis', 'currency', 'entry_class']) {
      if (clean[key]) next[key] = clean[key];
    }
    const current = [slice?.company_code ?? '', slice?.basis ?? '', slice?.currency ?? '', slice?.entry_class ?? ''];
    const chosen = [next.company_code ?? '', next.basis ?? '', next.currency ?? '', next.entry_class ?? ''];
    if (chosen.every((value, index) => value === current[index])) return;
    const label = [next.company_code, next.basis, next.currency, next.entry_class].filter(Boolean).join(' · ');
    setSelectedRow(null);
    beginQuery();
    setSlice(label ? { ...next, label } : null);
    setTab('rows');
  }

  function clearRowFilters() {
    if (!slice) return;
    setSelectedRow(null);
    beginQuery();
    setSlice(null);
  }

  function onSliceChange(next) {
    if (next) {
      setSlice(next);
      return;
    }
    if (!slice) return;
    setSelectedRow(null);
    beginQuery();
    setSlice(null);
  }

  function handleExportError(failure) {
    setExportError(failure);
    if (failure?.code === 'VersionChanged') {
      pinRef.current = null;
      setStale(true);
      setMeta({ status: 'error', version: null, error: failure });
    }
  }

  const versionChanged = exportError?.code === 'VersionChanged';
  const blocked = Boolean(period?.invalid || stale);
  const status = exportError ? (
    <p role="alert" className="paid-error">
      {versionChanged ? 'The data version changed while this report was loading, paging or exporting. Previous rows are withheld. ' : `Paid rows could not be loaded: ${exportError.message}. `}
      {versionChanged
        ? <button type="button" onClick={refreshReport}>Refresh report</button>
        : 'Change the scope and choose Show again, or refresh the page.'}
    </p>
  ) : period?.invalid ? (
    <p role="alert" className="paid-error">
      Paid rows could not be loaded: Choose a complete, forward-moving dashboard date range to filter Paid by month. Change the scope and choose Show again, or refresh the page.
    </p>
  ) : null;
  const linesErrorStatus = meta.status === 'error' && meta.error ? (
    <p role="alert" className="paid-error">
      {meta.error.code === 'VersionChanged'
        ? <>The data version changed while this report was loading, paging or exporting. Previous rows are withheld. <button type="button" onClick={refreshReport}>Refresh report</button></>
        : meta.error.code === 'SourceNotPublished'
          ? 'Not loaded yet. No published data is available for this selection. Choose a different company scope or posting dates, then choose Show again.'
          : `Paid rows could not be loaded: ${meta.error.message}. Change the scope and choose Show again, or refresh the page.`}
    </p>
  ) : null;
  const linesErrorMessage = meta.error?.code === 'SourceNotPublished'
    ? 'Paid rows could not be loaded. Not loaded yet: no published data is available for this selection. Choose a different company scope or posting dates, then choose Show again'
    : 'Paid rows could not be loaded';
  const versionText = stale || meta.status !== 'ready'
    ? 'Data version —'
    : meta.version === null
      ? 'No Paid row version was returned for this scope.'
      : `Data version ${meta.version}`;
  const shownVersion = stale || meta.status !== 'ready' ? null : meta.version;
  const exportable = Boolean(shownVersion !== null && period && !period.invalid && !stale);

  const renderRows = (paged) => (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Paid rows table"
      tableClassName="plain-table paid-rows-table"
      columns={linesColumns(setSelectedRow)}
      rowKey={(row) => `${row.company_code}|${row.month}|${row.basis}|${row.currency}|${row.entry_class}|${row.source_year}|${row.payment_key}|${row.line_key}|${row.event_key}`}
      service={SERVICE}
      entity="Lines"
      params={[['companies', view.companies]]}
      basePredicates={basePredicates}
      filterFields={filterFields}
      filters={appliedFilters}
      onApplyFilters={applyRowFilters}
      onClearFilters={clearRowFilters}
      filterHint={PAID_FILTER_HINT}
      showFilters={paged}
      sortSpec={LINES_SORT}
      sort={rowsSort}
      onSortChange={setRowsSort}
      paged={paged}
      emptyMessage={LINES_EMPTY}
      loadingMessage={LINES_LOADING}
      errorMessage={linesErrorMessage}
      onRefresh={refreshReport}
      onOpenRow={setSelectedRow}
      onShowAllRows={paged ? undefined : () => setTab('rows')}
    />
  );

  const overview = (
    <>
      {status}
      <div className="paid-intro">
        <p className="paid-synthetic">Synthetic implementation · not certified or reconciled to SAP</p>
        {period && !period.invalid && <p>A selected dashboard date range is applied at month granularity to the months it touches.</p>}
      </div>
      {!blocked && renderRows(false)}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {!blocked && renderRows(true)}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {!exportError && linesErrorStatus}
      <section aria-label="Exports">
        <h2>Exports</h2>
        {exportable ? (
          <>
            <p className="paid-export-note">Exports cover the company scope and month range in the scope bar above. A Rows slice does not change the export.</p>
            <Exports companies={view.companies} period={period} version={shownVersion} onError={handleExportError} />
          </>
        ) : !stale && meta.status === 'ready' ? (
          !period
            ? <p className="paid-export-note">Select a dashboard date range to enable month-scoped CSV and Excel exports.</p>
            : <p role="status" className="paid-status">Exports are available when Paid rows and a data version are shown for this scope. Change the scope and choose Show again.</p>
        ) : null}
      </section>
    </>
  );

  const calculation = shownVersion !== null ? [
    ...calculationLines(PAID_NOTES),
    { label: 'Data version', text: `Data version ${shownVersion}.` },
  ] : undefined;
  const headlineError = exportError ?? (meta.status === 'error' ? meta.error : null);

  return (
    <>
      <style>{paidStyles}</style>
      <ReportFrame
        ariaLabel="Paid report"
        eyebrow="Payables / report"
        definition={PAID_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} period={period} versionText={versionText} />}
        headline={<Headline error={headlineError} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="paid-slice-note">Rows were re-queried on the server by company, basis, currency and entry class. Clear the slice to restore the full scope.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Paid line details"
        footNote={shownVersion !== null
          ? <>Source: PaidService · version {shownVersion} · Read only · subject to reconciliation</>
          : 'Source: PaidService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'paid', title: 'Paid', order: 40, area: 'payables', kind: 'report', Page };
