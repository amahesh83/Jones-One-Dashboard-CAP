import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { chosenBasisFirst, currencyFirst, normalizeSort, odataLiteral, parseCount, sanitizeFilters } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { resolveReportValue } from '../../report-values.js';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import { useLayoutEffect, useRef, useState, useEffect } from 'react';
import { dated, json, request, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import paidStyles from './styles.js';
import {
  basisLabel,
  monthScope,
  paidFailureInfo,
  paidLineColumns,
  partialMonthNotice,
  PAID_EXPORT_DISCLOSURE,
  PAID_LINES_ORDER,
} from './view.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { typedMoney } from '../po-overview/procurement-cf.js';
import { datedText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { isExportBusy } from '../../export-limits.js';
import PaidEur, { eurSummaryUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';

// The Paid page inside ReportFrame: the applied scope, the chart and concise
// figure, the shared rows table (preview on Overview, full paged table on Rows)
// and the exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Paid has no summary read pinning: the first Lines page is unpinned (it reports the
// live version in each row), and later pages, sorts and filters are pinned to
// that version. ReportRows builds every request from fixed params, so this
// page decorates only its own Lines requests: it keeps the first request
// unpinned, adds expected_version to later requests, checks mixed versions,
// and records the version, dimensions and errors the page shows. No extra
// request is made and other service calls pass through untouched. A separate
// read of the existing PaidService.summary supplies the chart, figure and
// coverage only when its version matches the shown Lines version.
//
// Slice drill-down: quick chips set company, basis, currency and entry class,
// all Lines fields, and re-query Lines on the server with a $filter. Clearing
// the slice restores the unfiltered Lines query. Rows are never filtered or
// sorted in the browser and amounts are never summed here: the Paid figure is the
// service's own gross total per company and currency, the same as on Home, and
// Net Paid is withheld. Exports always cover the full company and month scope.
const SERVICE = 'odata/v4/paid/';
const PAID_NOTES = notesFor('paid');
const PINS_KEY = 'jod-pinned-reports';

const LINES_COLUMNS = paidLineColumns();

// Server-side sort allow-list: only Lines fields, with the stable key as tie-break.
const LINES_SORT = {
  allowed: LINES_COLUMNS.map(({ key }) => key),
  tieBreakers: PAID_LINES_ORDER,
  defaultField: 'month',
  defaultDirection: 'desc',
  fieldTypes: { month: 'date', amount: 'amount' },
  labels: Object.fromEntries(LINES_COLUMNS.map(({ key, label }) => [key, label])),
};

const PAID_FILTER_HINT = 'Paid Lines has one currency column per row; Document and Local rows stay separate by basis and currency. '
  + 'Entry class is a Lines field. Filters and sorting are sent to the server; rows are never filtered or sorted in the browser.';

const LINES_EMPTY = 'No Paid rows were returned for this scope. This does not mean that a zero amount was observed.';
const LINES_LOADING = 'Loading Paid rows… If this does not finish, change the scope and choose Show again.';
const EMPTY_SEEN = { companies: [], currencies: [], entry_classes: [] };

function readPinned(id) {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
    return Array.isArray(raw) && raw.includes(id);
  } catch {
    return false;
  }
}

function usePinned(id) {
  const [pinned, setPinned] = useState(() => readPinned(id));
  function toggle() {
    setPinned((current) => {
      const next = !current;
      try {
        const raw = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]');
        const list = Array.isArray(raw) ? raw.filter((item) => typeof item === 'string') : [];
        const updated = next ? [...new Set([id, ...list])] : list.filter((item) => item !== id);
        localStorage.setItem(PINS_KEY, JSON.stringify(updated));
      } catch {
        // Pinning is a harmless display preference only.
      }
      return next;
    });
  }
  return [pinned, toggle];
}

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary')?.click();
}

function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

function useAccessibleTotal(companies) {
  const [total, setTotal] = useState(() => {
    if (!companies) return null;
    if (companies !== 'all') return new Set(String(companies).split(',').filter(Boolean)).size;
    return null;
  });
  useEffect(() => {
    if (!companies) { setTotal(null); return undefined; }
    if (companies !== 'all') {
      setTotal(new Set(String(companies).split(',').filter(Boolean)).size);
      return undefined;
    }
    let alive = true;
    readMyCompanies().then((result) => {
      if (alive && Array.isArray(result?.value)) setTotal(result.value.length);
    }).catch(() => { if (alive) setTotal(null); });
    return () => { alive = false; };
  }, [companies]);
  return total;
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
  const preferences = useReportNumberPreferences();
  const amountNode = row.currency ? (
    <ReportNumber
      value={row.amount ?? null}
      role="amount"
      iso={row.currency}
      basis={row.basis}
      company={row.company_code}
      effectiveDates={row.month}
      label="Amount"
      preferences={preferences}
    />
  ) : (
    <ReportNumber
      value={row.amount ?? null}
      role="amount"
      state={row.amount === undefined || row.amount === null ? 'null' : 'unsupported'}
      reason={row.amount === undefined || row.amount === null ? undefined : 'Currency was not returned for this line.'}
      basis={row.basis}
      company={row.company_code}
      label="Amount"
      preferences={preferences}
    />
  );
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Month', datedText(row.month ?? '—')],
    ['Entry class', row.entry_class ?? '—'],
    ['Basis', row.basis ?? '—'],
    ['Currency', row.currency ?? '—'],
    ['Source year', row.source_year ?? '—'],
    ['Payment key', row.payment_key ?? '—'],
    ['Line key', row.line_key ?? '—'],
    ['Event key', row.event_key ?? '—'],
    ['Amount', amountNode],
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
        <p className="paid-drawer-note">Values are shown exactly as returned for this line. Amounts stay in their own currency and entry class; nothing is converted or totalled here. Invoice minus payment is never used to infer a liability.</p>
      </div>
    </>
  );
}

function AppliedScope({ view, period, versionText }) {
  const companies = companyScopeText(view.companies);
  const appliedMonths = period?.invalid ? 'Invalid date range'
    : period ? `${datedText(period.from)} through ${datedText(period.to)}` : 'All available months (no dashboard date range selected)';
  const partialNotice = partialMonthNotice(view, period);
  return (
    <section className="paid-applied-scope scopeband panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied month scope:</strong> {appliedMonths}</p>
      {partialNotice && <p role="note" className="paid-partial-month">{partialNotice}</p>}
      <p className="paid-scope-basis">Currency basis: Document and local stay separate, by entry class and currency. A dashboard date range applies at month granularity to the months it touches.</p>
      <p>{versionText}</p>
    </section>
  );
}

function Exports({ companies, period, version, onError }) {
  const exporting = useExportRun();
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportLines(companies=${text(companies)},date_from='${period.from}',date_to='${period.to}',format='${format}',expected_version=${version})`);
      await save(response, `jod_paid_v${version}.${format}`);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      onError(failure);
    }
  }
  return (
    <div className="paid-exports" aria-label="Export Paid rows">
      <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>Export CSV</button>
      <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Export Excel</button>
      {exporting.status}
    </div>
  );
}

function PaidChart({ summaryState, summary, currency, slice, onSlice, summaryDates }) {
  const preferences = useReportNumberPreferences();
  if (!summary) {
    const message = summaryState.status === 'error'
      ? `Paid summary is unavailable for the chart: ${summaryState.error?.message ?? 'request failed'}. Rows remain usable.`
      : summaryState.status === 'loading' || summaryState.status === 'idle'
        ? 'Loading the Paid summary for the chart…'
        : 'No matching Paid summary version is loaded for this row view; the chart is withheld rather than mixing versions.';
    return (
      <section className="report-chart panel" aria-label="Paid chart">
        <div className="report-chart-head"><div><h2>Supplier payment lines by company</h2>
          <p className="muted">Paid total class only (VENDOR_PAYMENT); other entry classes stay separate.</p></div></div>
        <ReportStatePanel
          state={summaryState.status === 'error' ? 'error' : summaryState.status === 'loading' || summaryState.status === 'idle' ? 'loading' : 'stale'}
          title={summaryState.status === 'error' ? 'Chart unavailable' : summaryState.status === 'loading' || summaryState.status === 'idle' ? 'Loading chart' : 'Chart withheld'}
          reason={message}
        />
      </section>
    );
  }
  const totals = summary.totals ?? [];
  const visible = chosenBasisFirst(slice?.basis ? totals.filter((item) => item.basis === slice.basis) : totals, currency);
  if (!visible.length) {
    return (
      <section className="report-chart panel" aria-label="Paid chart">
        <div className="report-chart-head"><div><h2>Supplier payment lines by company</h2>
          <p className="muted">Paid total class only (VENDOR_PAYMENT); other entry classes stay separate.</p></div></div>
        <ReportStatePanel
          state="empty"
          title="No matching data"
          reason={`No published Paid total-class groups ${slice?.basis ? `for the ${basisLabel(slice.basis)} basis ` : ''}in this selection.`}
        />
      </section>
    );
  }
  const countResults = visible.map((item) => resolveReportValue(String(item.lines ?? ''), {
    role: 'count',
    company: item.company_code,
    basis: item.basis,
    effectiveDates: summaryDates,
    label: 'Supplier payment lines',
    preferences,
  }));
  const counts = visible.map((item) => Math.max(0, Number(item.lines) || 0));
  const max = Math.max(1, ...counts);
  return (
    <section className="report-chart panel" aria-label="Paid chart">
      <div className="report-chart-head">
        <div>
          <h2>Supplier payment lines by company</h2>
          <p className="muted">Paid total class only (VENDOR_PAYMENT), counted by company, basis and currency; other entry classes stay separate. No amounts are combined across currencies.</p>
        </div>
      </div>
      <div className="report-chart-bars" role="group" aria-label="Supplier payment lines by company bars">
        {visible.map((item, index) => {
          const active = Boolean(slice)
            && slice.company_code === item.company_code
            && slice.basis === item.basis
            && slice.currency === item.currency;
          const count = countResults[index];
          const displayCount = count.ok ? count.display : count.stateWord;
          const singular = String(item.lines) === '1';
          const countText = `${displayCount} vendor payment line${singular ? '' : 's'}`;
          const ariaLabel = `${item.company_code} · ${basisLabel(item.basis)} · ${item.currency}: ${countText} in the Paid total class. ${count.ok ? count.ariaLabel : `${count.stateWord}.`} Filter rows by company, basis and currency.`;
          const width = Math.min(100, Math.round((counts[index] / max) * 10000) / 100);
          return (
            <button
              type="button"
              key={`${item.company_code}|${item.basis}|${item.currency}`}
              className={`rank insightBar report-chart-bar${active ? ' active' : ''}`}
              aria-pressed={active}
              title={ariaLabel}
              onClick={() => onSlice({
                company_code: item.company_code,
                basis: item.basis,
                currency: item.currency,
                label: `${item.company_code} · ${basisLabel(item.basis)} · ${item.currency}`,
              })}
            >
              <span>{item.company_code} · {basisLabel(item.basis)} · {item.currency}</span>
              <span className="report-chart-bar-track" aria-hidden="true">
                <i style={{ width: `${width}%` }} />
              </span>
              <b>{countText}</b>
              <span className="visually-hidden"> — Filter rows by {item.company_code} {basisLabel(item.basis)} {item.currency}: {countText} in the Paid total class.</span>
            </button>
          );
        })}
      </div>
      <p className="report-chart-note muted">Counts are server-returned Paid total-class line counts; no monetary total is calculated or combined here. Select a group to filter the rows on the server by company, basis and currency.</p>
    </section>
  );
}

function Page({ view, routeTab = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('paid');
  const preferences = useReportNumberPreferences();
  const [reload, setReload] = useState(0);
  const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, LINES_SORT));
  const [meta, setMeta] = useState({ status: 'loading', version: null, error: null });
  const [seen, setSeen] = useState(EMPTY_SEEN);
  const [exportError, setExportError] = useState(null);
  const [stale, setStale] = useState(false);
  const [linesCount, setLinesCount] = useState(null);
  const [summaryState, setSummaryState] = useState({ status: 'idle', data: null, error: null });
  const [pinned, togglePinned] = usePinned('paid');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const mountedRef = useRef(false);
  const querySeqRef = useRef(0);
  const pinRef = useRef(null);
  const lastTabRef = useRef(routeTabOf(routeTab));
  const period = monthScope(view);
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurRead = useEurRead(period?.invalid ? null : eurSummaryUrl(view), eurReload);
  // Nothing published for the selection is said as such, not as a failed check.
  const eurSummary = eurRead.error?.code === 'SourceNotPublished'
    ? { ...eurRead, error: EUR_NOTHING_PUBLISHED } : eurRead;
  const scopeKey = `${view.companies}|${view.from ?? ''}|${view.to ?? ''}`;
  const lastScopeRef = useRef(scopeKey);

  useEffect(() => {
    const next = routeTabOf(routeTab);
    if (next === lastTabRef.current) return;
    lastTabRef.current = next;
    setTab(next ?? 'overview');
  }, [routeTab]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    if (lastTabRef.current === normalized) return;
    lastTabRef.current = normalized;
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  function beginQuery() {
    querySeqRef.current += 1;
    pinRef.current = null;
    setMeta({ status: 'loading', version: null, error: null });
    setExportError(null);
    setStale(false);
    setLinesCount(null);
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
        setLinesCount(parseCount(body?.['@odata.count']));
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
      setLinesCount(null);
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

  useEffect(() => {
    // In Group EUR nothing in company currency is read or shown.
    if (groupEur) return undefined;
    const controller = new AbortController();
    setSummaryState({ status: 'loading', data: null, error: null });
    fetch(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
            status: response.status, code: body.error?.code,
          });
        }
        return response.json();
      })
      .then((data) => {
        if (!controller.signal.aborted) setSummaryState({ status: 'ready', data, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted && error?.name !== 'AbortError') {
          setSummaryState({ status: 'error', data: null, error });
        }
      });
    return () => controller.abort();
  }, [view, reload, groupEur]);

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

  function sliceSummary(fields) {
    const clean = {};
    for (const key of ['company_code', 'basis', 'currency', 'entry_class']) {
      if (fields?.[key]) clean[key] = fields[key];
    }
    if (!Object.keys(clean).length) return null;
    clean.label = [clean.company_code, clean.basis, clean.currency, clean.entry_class].filter(Boolean).join(' · ');
    return clean;
  }

  function applySliceFields(fields, options = {}) {
    const next = sliceSummary(fields);
    setSelectedRow(null);
    beginQuery();
    setSlice(next);
    if (options.toRows) changeTab('rows');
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
    changeTab('rows');
  }

  function clearRowFilters() {
    if (!slice) return;
    setSelectedRow(null);
    beginQuery();
    setSlice(null);
  }

  function removeSliceField(field) {
    if (!slice) return;
    const next = { ...slice };
    delete next[field];
    delete next.label;
    applySliceFields(next);
  }

  function changeBasis(next) {
    const basis = next === 'document' ? 'DOCUMENT' : 'LOCAL';
    applySliceFields({ ...slice, basis });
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

  function applyChartSlice(next) {
    applySliceFields(next, { toRows: true });
  }

  function handleExportError(failure) {
    setExportError(failure);
    if (failure?.code === 'VersionChanged') {
      pinRef.current = null;
      setStale(true);
      setMeta({ status: 'error', version: null, error: failure });
    }
  }

  const blocked = Boolean(period?.invalid || stale);
  const exportErrorInfo = paidFailureInfo(exportError);
  const invalidPeriodInfo = period?.invalid ? {
    state: 'error',
    title: 'Invalid date range',
    reason: 'Paid rows could not be loaded: Choose a complete, forward-moving dashboard date range to filter Paid by month. Change the scope and choose Show again, or refresh the page.',
    hint: 'A selected dashboard date range must have both dates and start on or before the end date.',
  } : null;
  const status = exportErrorInfo ? (
    <ReportStatePanel
      {...exportErrorInfo}
      onRetry={exportErrorInfo.state === 'error' ? refreshReport : undefined}
      retryLabel="Refresh"
    >
      {exportErrorInfo.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={refreshReport}>Refresh report</button>
      )}
    </ReportStatePanel>
  ) : invalidPeriodInfo ? (
    <ReportStatePanel {...invalidPeriodInfo} />
  ) : null;
  const linesErrorInfo = meta.status === 'error' && meta.error ? paidFailureInfo(meta.error) : null;
  const linesErrorStatus = linesErrorInfo ? (
    <ReportStatePanel
      {...linesErrorInfo}
      onRetry={linesErrorInfo.state === 'error' ? refreshReport : undefined}
      retryLabel="Refresh"
    >
      {linesErrorInfo.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={refreshReport}>Refresh report</button>
      )}
    </ReportStatePanel>
  ) : null;
  const linesErrorMessage = meta.error?.code === 'SourceNotPublished'
    ? 'Not published for this selection. Missing publication is not an empty result and does not mean zero. Choose a different company scope or posting dates, then choose Show again'
    : 'Paid rows could not be loaded';
  const versionText = stale || meta.status !== 'ready'
    ? 'Data version —'
    : meta.version === null
      ? 'No Paid row version was returned for this scope.'
      : `Data version ${meta.version}`;
  const shownVersion = stale || meta.status !== 'ready' ? null : meta.version;
  const exportable = Boolean(shownVersion !== null && period && !period.invalid && !stale);
  const matchedSummary = summaryState.status === 'ready' && meta.status === 'ready'
    && meta.version !== null && summaryState.data?.version === meta.version
    ? summaryState.data
    : null;
  const summaryForDisplay = matchedSummary;
  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const notPublished = [...new Set(summaryForDisplay?.not_published ?? [])];
  const reportingCompanies = matchedSummary && totalCompanies !== null
    ? Math.max(0, totalCompanies - notPublished.length)
    : undefined;
  const coverageItems = [];
  if (matchedSummary) {
    for (const code of notPublished) {
      coverageItems.push({ code, state: 'unpublished', stateLabel: 'Not published' });
    }
    const totalCodes = [...new Set((matchedSummary.totals ?? []).map((item) => item.company_code).filter(Boolean))];
    for (const code of totalCodes) {
      coverageItems.push({
        code,
        state: 'ready',
        stateLabel: 'Published',
        detail: `${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}`,
      });
    }
    for (const code of selectedCodes ?? []) {
      if (notPublished.includes(code) || totalCodes.includes(code)) continue;
      coverageItems.push({
        code,
        state: 'no-data',
        stateLabel: 'No Paid total-class group returned',
        detail: `${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}`,
      });
    }
  }
  const coverage = matchedSummary ? {
    reporting: reportingCompanies,
    total: totalCompanies ?? undefined,
    note: `Published month coverage: ${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}; Net Paid is withheld.`,
    items: coverageItems,
  } : (summaryState.status === 'ready' && summaryState.data?.version !== meta.version ? {
    note: 'The Paid summary version does not match the shown row version; coverage is withheld rather than mixed.',
    items: [],
  } : undefined);

  let serviceState;
  const activeFailure = paidFailureInfo(exportError ?? (meta.status === 'error' ? meta.error : null));
  if (period?.invalid) serviceState = 'error';
  else if (activeFailure) {
    serviceState = activeFailure.state === 'stale' ? 'version-changed'
      : activeFailure.state === 'denied' ? 'access-denied'
        : activeFailure.state;
  } else if (meta.status !== 'ready') serviceState = 'loading';
  else if (meta.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const sliceChips = [
    slice?.company_code && {
      key: 'company_code', text: `Company: ${slice.company_code}`,
      onRemove: () => removeSliceField('company_code'), removeLabel: 'Remove Company filter',
    },
    slice?.basis && {
      key: 'basis', text: `Basis: ${basisLabel(slice.basis)}`,
      onRemove: () => removeSliceField('basis'), removeLabel: 'Remove Basis filter',
    },
    slice?.currency && {
      key: 'currency', text: `Currency: ${slice.currency}`,
      onRemove: () => removeSliceField('currency'), removeLabel: 'Remove Currency filter',
    },
    slice?.entry_class && {
      key: 'entry_class', text: `Entry class: ${slice.entry_class}`,
      onRemove: () => removeSliceField('entry_class'), removeLabel: 'Remove Entry class filter',
    },
  ].filter(Boolean);

  const renderRows = (paged) => (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Paid rows table"
      tableClassName="plain-table paid-rows-table"
      columns={LINES_COLUMNS}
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
      showFilters
      sortSpec={{ ...LINES_SORT, lead: currencyFirst(view.currency) }}
      sort={rowsSort}
      onSortChange={setRowsSort}
      paged={paged}
      loadedSearch
      searchPlaceholder="Search loaded Paid rows"
      drillLabel="Details"
      drillAriaLabel={(row) => `View details for payment ${row.payment_key} line ${row.line_key}`}
      drillIdentifier={(row) => `${row.payment_key} line ${row.line_key}`}
      emptyMessage={LINES_EMPTY}
      loadingMessage={LINES_LOADING}
      errorMessage={linesErrorMessage}
      onRefresh={refreshReport}
      onOpenRow={setSelectedRow}
      onShowAllRows={paged ? undefined : () => changeTab('rows')}
    />
  );

  const overview = (
    <>
      {status}
      <div className="paid-intro">
        <p className="paid-synthetic">{originText(origin, 'Synthetic implementation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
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
            <p className="paid-export-note">{PAID_EXPORT_DISCLOSURE}</p>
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

  const calculation = [
    ...calculationLines(PAID_NOTES),
    ...(shownVersion !== null ? [{ label: 'Data version', text: `Data version ${shownVersion}.` }] : []),
    {
      label: 'Event month',
      text: 'Payment events are grouped by event month. A partial month cannot be represented; a selected dashboard date range applies to whole months.',
    },
    {
      label: 'Currency',
      text: 'Document and local currencies are kept separate. Group EUR is converted by the server and has its own view; nothing is converted or combined in the browser.',
    },
    {
      label: 'Net Paid and liability',
      text: 'Net Paid is withheld. Invoice minus payment is never used to infer a liability.',
    },
  ];
  const basisValue = slice?.basis === 'DOCUMENT' ? 'document' : 'company';
  const periodControl = (
    <button type="button" className="btn ghost sm report-frame-period" onClick={openScopePicker}
      title={period?.invalid ? 'Invalid date range' : period ? `${datedText(period.from)} through ${datedText(period.to)}` : 'All available months'}>
      Event months: {period?.invalid ? 'Invalid date range' : period ? `${datedText(period.from)} through ${datedText(period.to)}` : 'All months'}
    </button>
  );
  // AUD-77: the same server totals as Home's Paid, in the chosen currency and only for a matching version.
  const figureBasis = slice?.basis ?? (view.currency === 'document' ? 'DOCUMENT' : 'LOCAL');
  const figureTotals = (matchedSummary?.totals ?? []).filter((item) => item.basis === figureBasis
    && (!slice?.company_code || item.company_code === slice.company_code)
    && (!slice?.currency || item.currency === slice.currency));
  const figureEmpty = matchedSummary?.readiness === 'wrong-period'
    ? 'The selected months are outside the published months, so no Paid is shown.'
    : 'No Paid was returned for this selection. This does not mean zero.';
  const figure = (
    <div className="paid-figure">
      <p className="eyebrow">Paid</p>
      {figureTotals.length ? (
        <ul className={`paid-figure-totals${figureTotals.length === 1 ? ' one' : ''}`} aria-label="Paid by company and currency">
          {figureTotals.map((item) => (
            <li key={`${item.company_code}|${item.currency}`}>
              <span>{item.company_code} · {basisLabel(item.basis)}</span>
              <b>{typedMoney(item.total, { iso: item.currency, company: item.company_code, basis: item.basis, preferences }).display}</b>
            </li>
          ))}
        </ul>
      ) : <p className="paid-figure-big">—</p>}
      {matchedSummary && !figureTotals.length ? <p>{figureEmpty}</p> : null}
      {matchedSummary?.readiness === 'partial' ? <p>Only part of the selected months is published.</p> : null}
      <p className="muted">Gross vendor payment amounts (ZP and KZ), with reversals on their own dates. Down payments, non-cash and unclassified amounts are not in it. This is the same figure as Paid on Home.</p>
      <p className="eyebrow">Net Paid withheld</p>
      <p className="muted">Net Paid is withheld until the tax part of each payment can be separated and checked. Invoice minus payment is never used to infer a liability.</p>
      <p className="muted">{matchedSummary
        ? `Version ${matchedSummary.version} · published months ${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}`
        : 'Paid is shown when the Paid summary matches the row version.'}</p>
    </div>
  );
  const rowCountResult = resolveReportValue(String(linesCount ?? ''), { role: 'count', label: 'Payment event rows', preferences });
  const rowCountText = rowCountResult.ok ? rowCountResult.display : rowCountResult.stateWord;
  const resultCount = period?.invalid
    ? 'Row count unavailable: invalid date range'
    : linesCount !== null
      ? `${rowCountText} payment event row${linesCount === 1 ? '' : 's'} in this selection`
      : meta.status === 'ready' ? 'Payment event row count loading…' : null;
  const exportAction = exportable ? (
    <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
  ) : meta.status === 'ready' ? (
    <span className="tag">{!period ? 'Export unavailable · select a date range' : period.invalid ? 'Export unavailable · invalid date range' : 'Export unavailable'}</span>
  ) : null;

  if (groupEur) {
    // Basis and currency belong to company and document currency; the other parts of a slice still apply.
    const eurChips = sliceChips.filter((chip) => ['company_code', 'entry_class'].includes(chip.key));
    return (
      <PaidEur
        view={view}
        period={period}
        summary={eurSummary}
        reload={eurReload}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        slice={slice}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onRows={() => changeTab('rows')}
        onExports={() => changeTab('exports')}
        frame={{
          ariaLabel: 'Paid report', reportTitle: 'Paid', pinned, onTogglePin: togglePinned,
          backLabel: 'Finance & Payables', backHref: '#/area/payables', eyebrow: 'Payables / report',
          availableFilters: ['company_code', 'month', 'entry_class'], dateSemantics: 'event-month',
          from: view.from ?? '', to: view.to ?? '', companyLabel: companyScopeText(view.companies),
          onOpenCompanyPicker: openScopePicker, periodControl, question: 'Which payments were released?',
          tab, onTabChange: changeTab, slice, onSliceChange,
          sliceChips: eurChips.length ? eurChips : undefined, sliceLabel: slice?.label,
          onClearFilters: slice ? () => { beginQuery(); setSlice(null); } : undefined,
          explore: [
            { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
            { key: 'payables-ageing', label: 'Payables Ageing', href: '#/report/payables-ageing' },
          ],
        }}
      />
    );
  }

  return (
    <>
      <style>{paidStyles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Paid report"
        reportTitle="Paid"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Finance & Payables"
        backHref="#/area/payables"
        eyebrow="Payables / report"
        definition={PAID_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Published months', text: matchedSummary ? `${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}` : 'Not available until the matching Paid summary is loaded' },
          { label: 'Partial month', text: partialMonthNotice(view, period) ?? 'The selected dates align to whole event months.' },
          { label: 'Entry classes', text: 'VENDOR_PAYMENT is the Paid total class; NON_CASH_21, UNCLASSIFIED and DOWN_PAYMENT stay as separate classes. ZR clearing groups and open payments on account are excluded; down payments stay separate from Paid.' },
        ]}
        availableFilters={['company_code', 'month', 'basis', 'currency', 'entry_class']}
        dateSemantics="event-month"
        from={view.from ?? ''}
        to={view.to ?? ''}
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={shownVersion ?? undefined}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodControl={periodControl}
        basis={basisValue}
        onBasisChange={changeBasis}
        currencyModes={['DOCUMENT', 'LOCAL']}
        basisNote="Company and document currencies stay separate. The currency button also offers Group EUR, converted by the server, where it has it."
        question="Which payments were released?"
        explanation="Payment events by company, event month, entry class, source year, payment, line and event identity. Entry classes, basis and currencies stay separate; Paid is the gross amount from the service and Net Paid is withheld. Supplier payment lines are VENDOR_PAYMENT; non-cash key 21, unclassified settlements and down payments stay in their own classes and out of Paid. Invoice minus payment is never used to infer a liability."
        coverage={coverage}
        scopeBar={(
          <>
            <AppliedScope view={view} period={period} versionText={versionText} />
            <EurSwitch value="company" available={Boolean(eurSummary.data)}
              reason={eurSummary.loading ? 'Checking whether EUR is available' : eurReason(eurSummary.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
          </>
        )}
        tab={tab}
        onTabChange={changeTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceChips={sliceChips.length ? sliceChips : undefined}
        sliceLabel={slice?.label}
        onClearFilters={slice ? () => {
          setSelectedRow(null);
          beginQuery();
          setSlice(null);
        } : undefined}
        filterBar={slice ? (
          <>
            <span className="paid-slice-note">Rows were re-queried on the server by company, basis, currency and entry class. Clear the slice to restore the full scope.</span>
            <button type="button" className="linkish" onClick={() => onSliceChange(null)}>Clear slice filter</button>
          </>
        ) : null}
        chart={<PaidChart summaryState={summaryState} summary={summaryForDisplay} currency={view.currency}
          slice={slice} onSlice={applyChartSlice}
          summaryDates={matchedSummary ? `${datedText(matchedSummary.covered_from ?? '—')} to ${datedText(matchedSummary.covered_to ?? '—')}` : undefined} />}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={[
          { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
          { key: 'payables-ageing', label: 'Payables Ageing', href: '#/report/payables-ageing' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Paid line details"
        footNote={shownVersion !== null
          ? <>Source: published payments · version {shownVersion} · Read only · subject to reconciliation</>
          : 'Source: published payments · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'paid', title: 'Paid', order: 40, area: 'payables', kind: 'report', Page };
