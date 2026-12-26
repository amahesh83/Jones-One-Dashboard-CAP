import { ReportFrame } from '../../report-frame.jsx';
import { ExportDialog } from '../../export-dialog.jsx';
import { EXPORT_BUSY_TEXT } from '../../export-limits.js';
import { calculationLines, notesFor, SUPPLIER_CLASS_ORIGIN_NOTE } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, parseCount, sanitizeFilters } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { resolveReportValue } from '../../report-values.js';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import { MigrationNote } from '../../migration-note.jsx';
// The Invoiced page inside ReportFrame: the summary card (scope bar, published
// totals, company bars, supplier classes), the rows (first page on Overview,
// the full paged table on Rows) and the exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Slice drill-down: clicking a company bar sets a slice of company, basis,
// currency and origin. Those are Lines fields, so Rows re-queries the server
// with a $filter (basis DOCUMENT filters currency_document, LOCAL filters
// currency_local, mirroring srv/summary.ts). Clicking a supplier-class bar sets
// company, basis and currency the same way; the class itself has no Lines
// field, so it is kept in slice state and shown in the chip but is never used
// to filter rows (and rows are never filtered client-side). Clearing the slice
// restores the unfiltered Lines query. Exports always cover the full scope.
// The tab and the serialized slice live in the hash (routeTab/routeSlice,
// updated through onRouteState) so direct links and Back/Forward restore them.
// A `month` slice key filters Rows on the server by posting date; it is never
// widened past the shell's posting-date range, and a disjoint range shows an
// honest no-match state instead of widening the scope.
import { useEffect, useRef, useState } from 'react';
import { dated, json, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import { clearSliceKey, parseSlice, serializeSlice, sliceMonthRange } from '../../report-slice.js';
import SupplierSpendWindowControls from '../../supplier-spend-window.jsx';
import {
  classifySupplierSpendError, normalizeDate, supplierSpendUrl, supplierWindow, supplierWindowError,
} from '../../supplier-spend-window.js';
import styles from './styles.js';
import InvoicedEur, { eurProbeUrl, eurSummaryUrl } from './eur.jsx';
import { eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { orderSupplierGroups } from './group-order.js';
import {
  basisLabel,
  cardEffectiveDates,
  cardValueState,
  eurSliceExpectation,
  lineColumnsForBasis,
  linesSortFor,
  monthLabel,
  originLabel,
  readinessInfo,
  summaryErrorInfo,
  unresolvedOrigins,
} from './view.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { noStop } from '../../sentence.js';
import { ShortListToggle, shortList } from '../../short-list.jsx';

const SERVICE = 'odata/v4/invoiced/';
const INVOICED_NOTES = notesFor('invoiced');
const PINS_KEY = 'jod-pinned-reports';

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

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

// Result count comes from the server's own $count on the current Lines query;
// the loaded rows are never summed or counted in the browser for this figure.
function useInvoicedLineCount() {
  const [count, setCount] = useState(null);
  useEffect(() => {
    const originalFetch = globalThis.fetch;
    let seq = 0;
    let alive = true;
    const observed = async (input, init) => {
      const raw = typeof input === 'string' ? input : '';
      if (!raw.startsWith(`${SERVICE}Lines?`)) return originalFetch(input, init);
      const id = ++seq;
      const response = await originalFetch(input, init);
      if (response.ok) {
        response.clone().json().then((body) => {
          if (!alive || id !== seq) return;
          setCount(parseCount(body?.['@odata.count']));
        }).catch(() => { if (alive && id === seq) setCount(null); });
      } else if (alive && id === seq) {
        setCount(null);
      }
      return response;
    };
    globalThis.fetch = observed;
    return () => {
      alive = false;
      if (globalThis.fetch === observed) globalThis.fetch = originalFetch;
    };
  }, []);
  return [count, setCount];
}

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

// Local slice fields use company_code (the Lines field name); the hash slice
// uses the typed keys from report-slice.js (company, month, basis, ...).
function sliceToParsed(slice) {
  const value = {};
  if (!slice) return value;
  if (slice.month) value.month = slice.month;
  if (slice.company_code) value.company = slice.company_code;
  if (slice.basis) value.basis = slice.basis;
  if (slice.currency) value.currency = slice.currency;
  if (slice.origin) value.origin = slice.origin;
  if (slice.bucket) value.bucket = slice.bucket;
  return value;
}

function sliceHasDimensions(slice) {
  return Boolean(slice && (slice.company_code || slice.basis || slice.currency || slice.origin || slice.bucket));
}

function sliceLabelOf(slice) {
  if (!slice) return '';
  if (!sliceHasDimensions(slice)) return slice.month ? monthLabel(slice.month) : '';
  const parts = [slice.company_code, slice.basis ? basisLabel(slice.basis) : null, slice.currency];
  if (slice.bucket) {
    parts.push(SUPPLIER_CLASSES.find(([key]) => key === slice.bucket)?.[1] ?? slice.bucket);
  } else if (slice.origin) {
    parts.push(originLabel(slice.origin));
  }
  return parts.filter(Boolean).join(' · ');
}

function sliceFromParsed(parsed) {
  if (!parsed || Object.keys(parsed).length === 0) return null;
  const slice = {};
  if (parsed.month) slice.month = parsed.month;
  if (parsed.company) slice.company_code = parsed.company;
  if (parsed.basis) slice.basis = parsed.basis;
  if (parsed.currency) slice.currency = parsed.currency;
  if (parsed.origin) slice.origin = parsed.origin;
  if (parsed.bucket) slice.bucket = parsed.bucket;
  slice.label = sliceLabelOf(slice);
  return slice;
}

function sliceFromRoute(routeSlice) {
  return sliceFromParsed(parseSlice(routeSlice ?? ''));
}

function normalizeSlice(slice) {
  if (!slice) return null;
  return sliceFromParsed(parseSlice(serializeSlice(sliceToParsed(slice))));
}

function sliceToRoute(slice) {
  if (!slice) return null;
  const serialized = serializeSlice(sliceToParsed(slice));
  return serialized || null;
}

// The posting-date bounds for Rows. A month slice narrows the server filter to
// that month, intersected with the shell's global posting-date range when both
// are present. A disjoint month is flagged instead of ever widening the scope.
function postingBounds(view, slice) {
  if (!slice?.month) {
    return { from: view.from || null, to: view.to || null, noOverlap: false };
  }
  const range = sliceMonthRange(slice.month);
  if (!range) {
    return { from: view.from || null, to: view.to || null, noOverlap: false };
  }
  if (view.from && view.to) {
    if (range.to < view.from || range.from > view.to) {
      return { from: null, to: null, noOverlap: true };
    }
    return {
      from: range.from > view.from ? range.from : view.from,
      to: range.to < view.to ? range.to : view.to,
      noOverlap: false,
    };
  }
  return { from: range.from, to: range.to, noOverlap: false };
}

function noOverlapMessage(view, slice) {
  if (!postingBounds(view, slice).noOverlap) return null;
  return `No invoice lines: ${monthLabel(slice.month)} is outside the selected posting-date range ${datedText(view.from)} to ${datedText(view.to)}. The scope is not widened.`;
}

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(value, max) {
  if (max <= 0n) return 0;
  const magnitude = value < 0n ? -value : value;
  return Number((magnitude * 5000n) / max) / 100;
}

function SupplierClassGroup({ group, onSlice, dates, valueState = 'ready' }) {
  const preferences = useReportNumberPreferences();
  const valueStateProp = valueState === 'partial' ? 'partial' : undefined;
  const values = SUPPLIER_CLASSES.map(([key, label]) => {
    const raw = group.buckets.find((entry) => entry.bucket === key)?.amount;
    return {
      key,
      label,
      raw: raw === undefined ? null : raw,
      result: resolveReportValue(raw === undefined ? null : raw, {
        role: 'amount',
        iso: group.currency,
        basis: group.basis,
        company: group.company_code,
        effectiveDates: dates,
        state: valueStateProp,
        label,
        preferences,
      }),
    };
  });
  const amounts = values.map(({ raw }) => raw ?? '0');
  const scale = Math.max(0, ...amounts.map((amount) => String(amount).split('.')[1]?.length ?? 0));
  const magnitudes = amounts.map((amount) => exactMagnitude(amount, scale));
  const max = magnitudes.reduce((largest, value) => {
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);
  const totalResult = resolveReportValue(group.invoiced, {
    role: 'amount',
    iso: group.currency,
    basis: group.basis,
    company: group.company_code,
    effectiveDates: dates,
    state: valueStateProp,
    label: 'Invoiced in this group',
    preferences,
  });

  return (
    <article className="supplier-class-group" tabIndex={-1}>
      <h3>{group.company_code} <span aria-hidden="true">·</span> {basisLabel(group.basis)} · {group.currency}</h3>
      <div className="supplier-class-chart" role="group"
        aria-label={`Supplier class amounts for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}. Activate a bar to filter rows by this company and currency.`}>
        {values.map(({ key, label, result }, index) => {
          const value = magnitudes[index];
          const display = result.ok ? result.display : result.stateWord;
          const ariaLabel = `${label} ${display}, supplier class, ${group.company_code}, ${basisLabel(group.basis)} basis. ${result.ok ? result.ariaLabel : `${result.stateWord}.`} Filter rows by this company and currency.`;
          return (
            <button
              type="button"
              className="supplier-class-bar-row invoiced-bar"
              key={key}
              data-bucket={key}
              aria-label={ariaLabel}
              title={ariaLabel}
              onClick={() => onSlice({
                company_code: group.company_code,
                basis: group.basis,
                currency: group.currency,
                bucket: key,
                label: `${group.company_code} · ${basisLabel(group.basis)} · ${group.currency} · ${label}`,
              })}
            >
              <span>{label}{' '}</span>
              <span className="supplier-class-track" aria-hidden="true">
                <span className={`supplier-class-fill${value < 0n ? ' negative' : ''}`}
                  style={{ width: `${barWidth(value, max)}%` }} />
              </span>
              <span className="supplier-class-chart-value"><ReportNumber result={result} /></span>
            </button>
          );
        })}
      </div>
      <table className="supplier-class-table">
        <caption className="visually-hidden">
          {group.company_code}, {basisLabel(group.basis)} basis, {group.currency} supplier class amounts
        </caption>
        <thead><tr><th>Supplier class</th><th>Amount ({group.currency})</th></tr></thead>
        <tbody>
          {values.map(({ key, label, result }) => (
            <tr key={key}><th scope="row">{label}</th><td className="amount"><ReportNumber result={result} /></td></tr>
          ))}
        </tbody>
      </table>
      <p className="supplier-class-total">Invoiced in this group: <strong><ReportNumber result={totalResult} /></strong></p>
    </article>
  );
}

// AUD-59: drawing every company and currency made the page over 100 screens tall.
const SUPPLIER_GROUP_STEP = 6;

function SupplierClasses({ view, version, basisFilter, onRefresh, onSlice, localRange, onLocalRangeChange, valueState = 'ready' }) {
  const origin = useDataOrigin('invoiced');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(() => normalizeDate(view?.from));
  const [draftTo, setDraftTo] = useState(() => normalizeDate(view?.to));
  const [formError, setFormError] = useState('');
  const scopeKey = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}`;
  const activeLocal = localRange?.scope === scopeKey ? localRange : null;
  const windowRange = supplierWindow(view, activeLocal);
  const scopeRef = useRef(scopeKey);
  const requestSeq = useRef(0);

  // A changed dashboard scope/date range drops any panel-only narrowing at
  // once (activeLocal is also keyed to scopeKey), so it can never leak into
  // the new scope, Rows or Exports.
  useEffect(() => {
    if (scopeRef.current === scopeKey) return;
    scopeRef.current = scopeKey;
    setFormOpen(false);
    setDraftFrom(normalizeDate(view?.from));
    setDraftTo(normalizeDate(view?.to));
    setFormError('');
  }, [scopeKey, view?.from, view?.to]);

  useEffect(() => {
    if (!windowRange.valid) return undefined;
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    const controller = new globalThis.AbortController();
    let active = true;
    setResult(null);
    setError(null);
    setLoading(true);
    json(supplierSpendUrl(view.companies, windowRange, version), { signal: controller.signal })
      .then((data) => {
        if (!active || controller.signal.aborted || seq !== requestSeq.current) return;
        if (data && data.version !== undefined && String(data.version) !== String(version)) {
          setResult(null);
          setError(Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' }));
        } else {
          setResult(data);
          setError(null);
        }
        setLoading(false);
      })
      .catch((failure) => {
        if (!active || controller.signal.aborted || seq !== requestSeq.current) return;
        setResult(null);
        setError(failure);
        setLoading(false);
      });
    return () => { active = false; controller.abort(); };
  }, [view.companies, windowRange.from, windowRange.to, version]);

  const allGroups = Array.isArray(result?.groups) ? result.groups : [];
  const groups = orderSupplierGroups(allGroups.filter((group) => !basisFilter || group.basis === basisFilter));
  // How far the list is opened belongs to the selection it was opened for.
  const listKey = `${scopeKey}|${basisFilter ?? ''}|${windowRange.from}|${windowRange.to}|${version}`;
  const [opened, setOpened] = useState({ key: listKey, count: SUPPLIER_GROUP_STEP });
  const shown = opened.key === listKey ? opened.count : SUPPLIER_GROUP_STEP;
  const listRef = useRef(null);
  const focusAt = useRef(null);
  useEffect(() => {
    if (focusAt.current === null) return;
    listRef.current?.children[focusAt.current]?.focus();
    focusAt.current = null;
  }, [shown]);
  function showGroups(count) {
    focusAt.current = shown;
    setOpened({ key: listKey, count });
  }
  const errorInfo = error ? classifySupplierSpendError(error) : null;
  const tooManyRows = errorInfo?.kind === 'too-many-rows';

  function openForm() {
    setDraftFrom(windowRange.from || '');
    setDraftTo(windowRange.to || '');
    setFormError('');
    setFormOpen(true);
  }

  function applyDates() {
    const candidate = supplierWindow(view, { from: draftFrom, to: draftTo });
    if (!candidate.valid) {
      setFormError(supplierWindowError(candidate.error, view));
      return;
    }
    onLocalRangeChange({ from: candidate.from, to: candidate.to, scope: scopeKey });
    setFormOpen(false);
    setFormError('');
  }

  function cancelForm() {
    setFormOpen(false);
    setFormError('');
  }

  function restoreFullRange() {
    onLocalRangeChange(null);
    setFormOpen(false);
    setFormError('');
  }

  return (
    <section className="supplier-class-panel" aria-label="Supplier classes">
      <div className="supplier-class-heading">
        <div><p className="eyebrow">INVOICED BREAKDOWN</p><h2>Supplier classes</h2></div>
        <span className="supplier-class-tag">{originText(origin, 'Synthetic calculation', 'Not reconciled to SAP')}</span>
      </div>
      <p className="supplier-class-note" role="note">
        Supplier-key mapping is not certified or reconciled to SAP. Amounts stay separate by company, basis and currency.{' '}
        {SUPPLIER_CLASS_ORIGIN_NOTE}
      </p>
      <SupplierSpendWindowControls
        view={view}
        localRange={activeLocal}
        windowRange={windowRange}
        formOpen={formOpen}
        draftFrom={draftFrom}
        draftTo={draftTo}
        formError={formError}
        onOpen={openForm}
        onChangeFrom={setDraftFrom}
        onChangeTo={setDraftTo}
        onApply={applyDates}
        onCancel={cancelForm}
        onRestore={restoreFullRange}
        idPrefix="invoiced-supplier"
        unchangedText="Invoiced totals, rows, exports and the dashboard scope still cover the full selected range."
      />
      {errorInfo?.kind === 'unpublished' ? (
        <ReportStatePanel state="unpublished" title="Not published for this selection" hint="Supplier-class breakdown is not published for this scope; Invoiced totals and rows are unchanged." />
      ) : errorInfo?.kind === 'version-changed' ? (
        <ReportStatePanel state="stale" title="Stale data" reason="The data version changed before this breakdown loaded; Invoiced totals and rows stay on the shown version.">
          <button type="button" className="btn ghost sm" onClick={onRefresh}>Refresh report</button>
        </ReportStatePanel>
      ) : tooManyRows ? (
        <ReportStatePanel
          state="truncated"
          title="Supplier-class breakdown truncated"
          reason="The supplier-class breakdown is too large for these dates. Invoiced totals and rows are unchanged."
          nextStep={activeLocal ? 'Narrow the supplier-class dates further to load this breakdown.' : 'Narrow the supplier-class dates to load this breakdown.'}
          hint="Only the supplier-class panel is affected; the dashboard scope is not changed."
        />
      ) : errorInfo ? (
        <ReportStatePanel
          state="error"
          title="Could not load"
          reason={`Supplier classes could not be loaded: ${noStop(errorInfo.message)}. Change the scope and choose Show again, or refresh the page.`}
          onRetry={onRefresh}
          retryLabel="Refresh"
        />
      ) : null}
      {loading && !result && !error && <ReportStatePanel state="loading" skeleton="panel" />}
      {!loading && result && groups.length === 0 && (
        <ReportStatePanel
          state="empty"
          title="No matching data"
          reason={allGroups.length > 0 ? 'No supplier class amounts in this basis.' : 'No supplier class amounts in this scope.'}
        />
      )}
      {groups.length > SUPPLIER_GROUP_STEP && (
        <p className="supplier-class-status" role="status">
          Showing {Math.min(shown, groups.length)} of {groups.length} company and currency groups. Company currency comes
          first, then each currency&apos;s largest; amounts in different currencies are not compared.
        </p>
      )}
      <div ref={listRef}>
        {groups.slice(0, shown).map((group) => (
          <SupplierClassGroup
            key={`${group.company_code}|${group.basis}|${group.currency}`}
            group={group}
            onSlice={onSlice}
            dates={windowRange.from && windowRange.to ? `${datedText(windowRange.from)} to ${datedText(windowRange.to)}` : undefined}
            valueState={valueState}
          />
        ))}
      </div>
      {shown < groups.length && (
        <div className="supplier-class-more">
          <button type="button" className="btn ghost sm" onClick={() => showGroups(shown + SUPPLIER_GROUP_STEP)}>
            Show {Math.min(SUPPLIER_GROUP_STEP, groups.length - shown)} more
          </button>
          <button type="button" className="btn ghost sm" onClick={() => showGroups(groups.length)}>Show all {groups.length}</button>
        </div>
      )}
      {result?.not_published?.length > 0 && <p role="note" className="supplier-class-status">Not published for: {result.not_published.join(', ')}.</p>}
    </section>
  );
}

function sliceMatchesTotal(slice, item) {
  // A supplier-class (bucket) slice filters rows only by company and currency,
  // never by origin or class, so it must not mark a company bar or headline
  // figure for one origin as the active slice.
  return Boolean(slice)
    && !slice.bucket
    && item.company_code === slice.company_code
    && item.basis === slice.basis
    && item.currency === slice.currency
    && (!slice.origin || item.origin === slice.origin);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CompanyBars({ totals, slice, onSlice, dates, valueState = 'ready', partialReason }) {
  const preferences = useReportNumberPreferences();
  const [allShown, setAllShown] = useState(false);
  if (!totals.length) {
    return (
      <section className="company-bars report-chart" aria-label="Invoiced by company">
        <h2>Invoiced by company</h2>
        <ReportStatePanel state="empty" title="No matching data" reason="No invoiced totals in this selection. Clear the basis filter or change the scope." />
      </section>
    );
  }
  const stateProp = valueState === 'partial' ? 'partial' : undefined;
  const valueFor = (item) => resolveReportValue(item.total, {
    role: 'amount',
    iso: item.currency,
    basis: item.basis,
    company: item.company_code,
    effectiveDates: dates,
    state: stateProp,
    reason: partialReason,
    label: `Invoiced ${originLabel(item.origin)}`,
    preferences,
  });
  const countFor = (item) => resolveReportValue(String(item.lines ?? ''), {
    role: 'count',
    company: item.company_code,
    effectiveDates: dates,
    state: stateProp,
    label: 'Lines',
    preferences,
  });
  // AUD-59: the chart and its table start with the first companies, the chosen one among them.
  const companies = [...new Set(totals.map((item) => item.company_code))].sort();
  const listed = new Set(allShown ? companies : shortList(companies, (code) => code === slice?.company_code));
  const shownTotals = totals.filter((item) => listed.has(item.company_code));
  const groups = Map.groupBy(shownTotals, (item) => `${item.basis}|${item.currency}`);
  const unresolved = unresolvedOrigins(totals);
  const unresolvedHidden = unresolved.some((item) => !listed.has(item.company_code));

  return (
    <section className="company-bars report-chart" aria-label="Invoiced by company">
      <h2>Invoiced by company</h2>
      <p>Each bar is one invoice source. Company, basis, currency and source remain separate. Activate a bar to filter the rows to that company, currency and source.</p>
      <div className="legend invoiced-chart-legend" role="group" aria-label="Bar colours">
        <div><span className="dot" aria-hidden="true" />PO source</div>
        <div><span className="dot invoiced-legend-nonpo" aria-hidden="true" />No PO source</div>
        <div><span className="dot invoiced-legend-negative" aria-hidden="true" />Negative amount</div>
      </div>
      <div className="company-bars-visual" role="group" aria-label="Company totals with PO and No PO sources shown separately, grouped by basis and currency">
        {[...groups].map(([key, items]) => {
          const [basis, currency] = key.split('|');
          const scale = Math.max(0, ...items.map((item) => String(item.total).split('.')[1]?.length ?? 0));
          const magnitudes = items.map((item) => exactMagnitude(item.total, scale));
          const max = magnitudes.reduce((largest, value) => {
            const magnitude = value < 0n ? -value : value;
            return magnitude > largest ? magnitude : largest;
          }, 0n);
          return (
            <div className="company-bars-group" key={key}>
              <h3>{basisLabel(basis)} · {currency}</h3>
              {items.map((item, index) => {
                const value = magnitudes[index];
                const result = valueFor(item);
                const count = countFor(item);
                const display = result.ok ? result.display : result.stateWord;
                const linesText = count.ok ? count.display : count.stateWord;
                const ariaLabel = `${item.company_code} · ${originLabel(item.origin)} ${display}, ${basisLabel(item.basis)} basis, ${originLabel(item.origin)} source, ${linesText} lines. ${result.ok ? result.ariaLabel : `${result.stateWord}.`}${count.ok ? ` ${count.ariaLabel}.` : ''}`;
                return (
                  <button
                    type="button"
                    className="company-bar-row invoiced-bar"
                    data-origin={item.origin}
                    key={`${item.company_code}|${item.origin}`}
                    aria-label={ariaLabel}
                    aria-pressed={sliceMatchesTotal(slice, item)}
                    title={ariaLabel}
                    onClick={() => onSlice({
                      company_code: item.company_code,
                      basis: item.basis,
                      currency: item.currency,
                      origin: item.origin,
                      label: `${item.company_code} · ${basisLabel(item.basis)} · ${item.currency} · ${originLabel(item.origin)}`,
                    })}
                  >
                    <span>{item.company_code} · {originLabel(item.origin)}</span>
                    <span className="company-bar-track" aria-hidden="true">
                      <span className={`company-bar-fill${value < 0n ? ' negative' : ''}`}
                        style={{ width: `${barWidth(value, max)}%` }} />
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      {unresolved.length > 0 && (
        <p role="note" className="invoiced-unresolved-note">
          Unresolved origins: {unresolved.length} total group{unresolved.length === 1 ? '' : 's'} have an origin other than PO or No PO.
          They are kept apart as Unresolved origin and are never added to PO or No PO.
          {unresolvedHidden && ' Some belong to companies not listed here; show all companies to see them.'}
        </p>
      )}
      <p className="company-bars-table-hint">On narrow screens, scroll the exact totals table horizontally to read every amount.</p>
      <div className="company-bars-table-wrap" role="region" aria-label="Exact company totals table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="company-bars-table">
          <caption className="visually-hidden">Exact Invoiced amounts and line counts by company, basis, currency and source</caption>
          <thead><tr><th>Company</th><th>Basis</th><th>Currency</th><th>Source</th><th>Total</th><th>Lines</th></tr></thead>
          <tbody>
            {shownTotals.map((item) => {
              const result = valueFor(item);
              const count = countFor(item);
              return (
                <tr key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}>
                  <td>{item.company_code}</td>
                  <td>{basisLabel(item.basis)}</td>
                  <td>{item.currency}</td>
                  <td>{originLabel(item.origin)}</td>
                  <td className="amount"><ReportNumber result={result} /></td>
                  <td className="amount"><ReportNumber result={count} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ShortListToggle total={companies.length} expanded={allShown} onChange={setAllShown} order="in order of company code" />
    </section>
  );
}

function AppliedScope({ view, activeBasis }) {
  const companies = companyScopeText(view.companies);
  const dates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} (inclusive)` : 'All posting dates';
  const currencyBasis = activeBasis === 'DOCUMENT'
    ? 'Document currency only — local amounts are hidden in totals, chart, supplier classes and row columns. The summary and export services return both bases and do not accept a basis filter.'
    : activeBasis === 'LOCAL'
      ? 'Local (company) currency only — document amounts are hidden in totals, chart, supplier classes and row columns. The summary and export services return both bases and do not accept a basis filter.'
      : 'Document and local, shown separately per currency.';
  return (
    <section className="invoiced-applied-scope scopeband panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied invoice posting-date range:</strong> {dates}</p>
      <p className="invoiced-scope-basis">The date range applies to invoice posting date.</p>
      <p><strong>Currency basis:</strong> {currencyBasis}</p>
    </section>
  );
}

const LINES_SORT = linesSortFor(lineColumnsForBasis(null));

const LINES_FILTER_HINT = 'Basis chooses which currency column the Currency filter matches: '
  + 'Document basis matches the document currency, Local basis matches the company currency. '
  + 'A supplier-class bucket is not a Lines field, so rows are never filtered by class.';

// Quick chip options are built from values in the applied scope and the summary
// response (plus any applied slice value), so every filter value is allow-listed.
function linesFilterFields(view, card, slice, activeBasis = null) {
  const companies = new Set();
  if (view.companies !== 'all') {
    String(view.companies).split(',').filter(Boolean).forEach((code) => companies.add(code));
  }
  for (const total of card?.totals ?? []) if (total.company_code) companies.add(total.company_code);
  if (slice?.company_code) companies.add(slice.company_code);
  const currencies = new Set();
  for (const total of card?.totals ?? []) {
    if (!activeBasis || total.basis === activeBasis) if (total.currency) currencies.add(total.currency);
  }
  if (slice?.currency) currencies.add(slice.currency);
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
    },
    {
      key: 'currency',
      label: 'Currency',
      options: [...currencies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z]{3}$/.test(value),
      predicate: (value, all) => `${all.basis === 'LOCAL' ? 'currency_local' : 'currency_document'} eq ${odataLiteral(value)}`,
    },
    {
      key: 'origin',
      label: 'Origin',
      options: [{ value: 'PO', label: 'PO' }, { value: 'NON_PO', label: 'No PO' }],
      test: (value) => value === 'PO' || value === 'NON_PO',
      predicate: (value) => `origin eq ${odataLiteral(value)}`,
    },
  ];
}

function RowDrawer({ row, onClose, basis = null, valueState = 'ready', partialReason }) {
  const preferences = useReportNumberPreferences();
  const stateProp = valueState === 'partial' ? 'partial' : undefined;
  const amount = (value, currency, amountBasis, label) => (currency
    ? (
      <ReportNumber
        value={value ?? null}
        role="amount"
        iso={currency}
        basis={amountBasis}
        company={row.company_code}
        effectiveDates={row.posting_date}
        state={stateProp}
        reason={partialReason}
        label={label}
        preferences={preferences}
      />
    )
    : (
      <ReportNumber
        value={value ?? null}
        role="amount"
        state={value === undefined || value === null ? 'null' : 'unsupported'}
        reason={value === undefined || value === null ? undefined : 'Currency was not returned for this line.'}
        basis={amountBasis}
        company={row.company_code}
        label={label}
        preferences={preferences}
      />
    ));
  const amountFacts = basis === 'DOCUMENT'
    ? [['Net document', amount(row.net_document, row.currency_document, 'DOCUMENT', 'Net document')]]
    : basis === 'LOCAL'
      ? [['Net local', amount(row.net_local, row.currency_local, 'LOCAL', 'Net local')]]
      : [
        ['Net document', amount(row.net_document, row.currency_document, 'DOCUMENT', 'Net document')],
        ['Net local', amount(row.net_local, row.currency_local, 'LOCAL', 'Net local')],
      ];
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Posting date', datedText(row.posting_date ?? '—')],
    ['Document', row.document_key ?? '—'],
    ['Line', row.line_key ?? '—'],
    ['Source', row.origin ? originLabel(row.origin) : '—'],
    ['Event kind', row.event_kind ?? '—'],
    ...amountFacts,
    ['Reversal', row.reversal_document ? `${row.reversal_document}/${row.reversal_line}` : '—'],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Invoiced line</p>
          <h2>{row.document_key}</h2>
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
        <p className="invoiced-drawer-note">
          Values are shown exactly as returned for this line.{basis ? ` Only the ${basisLabel(basis)} currency view is shown.` : ''}
          {' '}Amounts stay in their own currency; nothing is converted or totalled here.
        </p>
      </div>
    </>
  );
}

function Export({
  view, version, onError, onBusy, activeBasis = null, coverageNote, unpublishedCompanies, isoCurrencies,
  appliedFilters, exclusions, rowCount,
}) {
  const [openFormat, setOpenFormat] = useState(null);

  async function download(format, signal) {
    onError(null);
    onBusy(false);
    const response = await fetch(`${SERVICE}exportLines(companies=${text(view.companies)},format='${format}',`
      + `expected_version=${version}${dated(view)})`, { signal });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
        status: response.status, code: body.error?.code,
      });
    }
    if (signal.aborted) return;
    await save(response, `jod_invoiced_v${version}.${format}`);
  }

  const basisText = activeBasis === 'DOCUMENT'
    ? 'Document currency view selected; the server export includes both Document and Local currency columns'
    : activeBasis === 'LOCAL'
      ? 'Local currency view selected; the server export includes both Document and Local currency columns'
      : 'Company currency view (Document and Local kept separate); the server export includes both Document and Local currency columns';

  return (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="invoiced-exports-note">
        Exports cover the company scope and posting dates in the scope bar above. A Rows slice does not change the export.
        {' '}The server exports each line with both document and local currency columns and does not accept a currency
        basis filter{activeBasis === 'DOCUMENT' ? ', so the Document currency view does not narrow the exported columns' : activeBasis === 'LOCAL' ? ', so the Local currency view does not narrow the exported columns' : ''}.
        {' '}Choose Export CSV or Export Excel to review the scope and row limit before saving.
      </p>
      <p>
        <button type="button" className="btn primary sm" aria-haspopup="dialog" onClick={() => setOpenFormat('csv')}>Export CSV</button>{' '}
        <button type="button" className="btn ghost sm" aria-haspopup="dialog" onClick={() => setOpenFormat('xlsx')}>Export Excel</button>
      </p>
      {openFormat && (
        <ExportDialog
          reportTitle="Invoiced"
          dataset="Invoiced rows"
          companies={companyScopeText(view.companies)}
          coverageNote={coverageNote}
          unpublishedCompanies={unpublishedCompanies}
          dateRange={view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} inclusive` : 'All posting dates'}
          version={version}
          basis={basisText}
          isoCurrencies={isoCurrencies}
          appliedFilters={appliedFilters}
          exclusions={exclusions}
          rowCount={rowCount}
          initialFormat={openFormat}
          onDownload={download}
          onError={onError}
          onBusyAfterClose={() => onBusy(true)}
          onClose={() => setOpenFormat(null)}
        />
      )}
    </section>
  );
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const preferences = useReportNumberPreferences();
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  // Held here so it shows whichever tab is open when the refusal arrives.
  const [exportBusy, setExportBusy] = useState(false);
  const [run, setRun] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSlice] = useState(() => sliceFromRoute(routeSlice));
  // A Home Group EUR month drill carries the rate type and version it came from; any other view keeps working as before.
  const [eurDrill, setEurDrill] = useState(() => eurSliceExpectation(routeSlice));
  const [supplierRange, setSupplierRange] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const scopeKey = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}`;
  const supplierScopeRef = useRef(scopeKey);
  useEffect(() => {
    if (supplierScopeRef.current === scopeKey) return;
    supplierScopeRef.current = scopeKey;
    setSupplierRange(null);
  }, [scopeKey]);
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, LINES_SORT));
  const [pinned, togglePinned] = usePinned('invoiced');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const [linesCount, setLinesCount] = useInvoicedLineCount();
  const summaryRequest = useRef(null);
  // Never silently fall back to company currency for a Home EUR month drill, even before the shell choice catches up.
  const eurView = groupEur || Boolean(eurDrill);
  useEffect(() => {
    if (eurDrill && !groupEur) onGroupEurChange?.(true);
  }, [eurDrill, groupEur, onGroupEurChange]);
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [eurChangedAt, setEurChangedAt] = useState(null);
  const [rateChanged, setRateChanged] = useState(false);
  const eurUrl = eurView ? eurSummaryUrl(view) : eurProbeUrl(view);
  const eurAsked = `${eurReload} ${eurUrl}`;
  const eurSummary = useEurRead(eurUrl, eurReload);
  const eurStale = eurChangedAt === eurAsked;
  function refreshEur() {
    setRateChanged(false);
    setEurReload((n) => n + 1);
  }
  // Refreshing a Home drill accepts the latest live version rather than keeping the link's version pin.
  function reloadEur() {
    if (eurDrill) {
      setEurDrill(null);
      updateRoute(tab, slice);
    }
    refreshEur();
  }
  function rateTypeChanged() {
    setRateChanged(true);
    setEurReload((n) => n + 1);
  }
  // Document currency selected in the shell filters is applied as the Document
  // basis; a slice basis chosen on the report takes precedence. With Company
  // currency (the default view) both returned bases stay separate, as before.
  const activeBasis = slice?.basis ?? (view.currency === 'document' ? 'DOCUMENT' : null);
  const valueState = cardValueState(card);
  const readiness = readinessInfo(card, view);
  const activeColumns = lineColumnsForBasis(activeBasis, valueState);
  const activeSortSpec = linesSortFor(activeColumns);
  const filterFields = linesFilterFields(view, card, slice, activeBasis);
  // The route values last applied locally or received from the shell; this
  // lets optimistic user changes update without being reverted when the hash
  // catches up, while Back/Forward and direct links still sync local state.
  const lastRouteRef = useRef({ tab: routeTabOf(routeTab), slice: routeSlice ?? null });

  useEffect(() => {
    const nextTab = routeTabOf(routeTab);
    const nextRouteSlice = routeSlice ?? null;
    const previous = lastRouteRef.current;
    if (previous.tab === nextTab && previous.slice === nextRouteSlice) return;
    lastRouteRef.current = { tab: nextTab, slice: nextRouteSlice };
    setTab(nextTab ?? 'overview');
    setSlice(sliceFromRoute(nextRouteSlice));
    setEurDrill(eurSliceExpectation(nextRouteSlice));
    setSelectedRow(null);
  }, [routeTab, routeSlice]);

  async function load() {
    summaryRequest.current?.abort();
    const controller = new AbortController();
    summaryRequest.current = controller;
    setCard(null);
    setError(null);
    try {
      const response = await fetch(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, { signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      const result = await response.json();
      if (controller.signal.aborted || summaryRequest.current !== controller) return;
      setCard(result);
      setRun((n) => n + 1);
    } catch (failure) {
      if (!controller.signal.aborted && summaryRequest.current === controller) setError(failure);
    }
  }
  useEffect(() => {
    // In Group EUR nothing in company currency is read or shown.
    if (!eurView) load();
    return () => summaryRequest.current?.abort();
  }, [eurView]);

  function updateRoute(nextTab, nextSlice) {
    const normalizedTab = routeTabOf(nextTab);
    const normalizedSlice = normalizeSlice(nextSlice);
    const serialized = sliceToRoute(normalizedSlice);
    const previous = lastRouteRef.current;
    if (previous.tab === normalizedTab && previous.slice === serialized) return;
    lastRouteRef.current = { tab: normalizedTab, slice: serialized };
    setTab(normalizedTab ?? 'overview');
    setSlice(normalizedSlice);
    onRouteState?.({ tab: normalizedTab, slice: serialized });
  }

  function applySlice(next) {
    const added = normalizeSlice(next);
    // Keep a month filter already in the slice when a company/class bar is
    // activated; the whole merged slice is serialized into the hash.
    const merged = added && slice?.month ? normalizeSlice({ ...added, month: slice.month }) : added;
    setSelectedRow(null);
    updateRoute('rows', merged);
  }

  function onSliceChange(next) {
    if (!next) setSelectedRow(null);
    updateRoute(tab, next ? normalizeSlice(next) : null);
  }

  function removeSliceField(field) {
    const routeKey = field === 'company_code' ? 'company' : field;
    const parsed = clearSliceKey(sliceToParsed(slice), routeKey);
    setSelectedRow(null);
    updateRoute(tab, Object.keys(parsed).length ? sliceFromParsed(parsed) : null);
  }

  function changeBasis(next) {
    const basis = next === 'document' ? 'DOCUMENT' : 'LOCAL';
    setSelectedRow(null);
    updateRoute(tab, sliceFromParsed({ ...sliceToParsed(slice), basis }));
  }

  function clearAllFilters() {
    setSelectedRow(null);
    updateRoute(tab, null);
  }

  function changeTab(next) {
    updateRoute(next, slice);
  }

  function clearMonth() {
    if (!slice?.month) return;
    const withoutMonth = sliceFromParsed(clearSliceKey(sliceToParsed(slice), 'month'));
    if (!withoutMonth) setSelectedRow(null);
    updateRoute(tab, withoutMonth);
  }

  // Quick chips edit the same slice dimensions the chart bars set, so the route,
  // the chip bar and the Rows query stay one applied state. A month slice is kept.
  function applyRowFilters(nextFilters) {
    const clean = sanitizeFilters(nextFilters, filterFields);
    const next = {};
    if (slice?.month) next.month = slice.month;
    for (const key of ['company_code', 'basis', 'currency', 'origin']) {
      if (clean[key]) next[key] = clean[key];
    }
    setSelectedRow(null);
    updateRoute('rows', Object.keys(next).length ? next : null);
  }

  function clearRowFilters() {
    setSelectedRow(null);
    updateRoute(tab, slice?.month ? { month: slice.month } : null);
  }

  const basisValue = activeBasis === 'DOCUMENT' ? 'document'
    : activeBasis === 'LOCAL' ? 'company'
      : (view.currency === 'document' ? 'document' : 'company');
  const visibleTotals = card ? (activeBasis ? card.totals.filter((item) => item.basis === activeBasis) : card.totals) : [];
  const errorInfo = summaryErrorInfo(error);
  // One shared state panel, rendered at the top of the active panel only:
  // loading reserves space; unpublished, stale, denied and error stay distinct.
  const status = errorInfo ? (
    <ReportStatePanel
      {...errorInfo}
      onRetry={errorInfo.state === 'error' ? load : undefined}
      retryLabel="Refresh"
    >
      {errorInfo.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={load}>Refresh</button>
      )}
    </ReportStatePanel>
  ) : !card ? (
    <ReportStatePanel state="loading" skeleton="panel" />
  ) : null;

  const totalsShown = Boolean(card && card.totals.length > 0);
  const outsideMessage = noOverlapMessage(view, slice);
  const monthText = slice?.month ? monthLabel(slice.month) : null;
  const frameSlice = sliceHasDimensions(slice) ? slice : null;
  const bounds = postingBounds(view, slice);
  useEffect(() => {
    if (bounds.noOverlap) setLinesCount(null);
  }, [bounds.noOverlap, setLinesCount]);
  const basePredicates = [];
  if (!bounds.noOverlap) {
    if (bounds.from) basePredicates.push(`posting_date ge ${bounds.from}`);
    if (bounds.to) basePredicates.push(`posting_date le ${bounds.to}`);
  }
  const appliedFilters = {
    company_code: slice?.company_code ?? '',
    basis: activeBasis ?? '',
    currency: slice?.currency ?? '',
    origin: slice?.origin ?? '',
  };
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
    slice?.origin && {
      key: 'origin', text: `Origin: ${originLabel(slice.origin)}`,
      onRemove: () => removeSliceField('origin'), removeLabel: 'Remove Origin filter',
    },
    slice?.bucket && {
      key: 'bucket',
      text: `Supplier class: ${SUPPLIER_CLASSES.find(([key]) => key === slice.bucket)?.[1] ?? slice.bucket}`,
      onRemove: () => removeSliceField('bucket'), removeLabel: 'Remove Supplier class filter',
    },
  ].filter(Boolean);
  const filterBar = (monthText || slice?.bucket || sliceHasDimensions(slice)) ? (
    <>
      {monthText && (
        <span className="chip active invoiced-month-chip">
          {monthText}
          <button type="button" className="linkish" onClick={clearMonth}>Clear month</button>
        </span>
      )}
      {slice?.bucket && (
        <span className="invoiced-slice-note">{eurView
          ? 'Supplier class is not a field of the lines, so rows are not filtered by class.'
          : 'Rows are filtered on the server by company and currency. Supplier class is not a Lines field, so rows are not filtered by class.'}</span>
      )}
      {sliceHasDimensions(slice) && (
        <button type="button" className="linkish" onClick={clearAllFilters}>Clear slice filter</button>
      )}
    </>
  ) : null;
  const renderRows = (paged) => (
    <ReportRows
      key={run}
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Invoiced rows table"
      tableClassName="plain-table invoiced-rows-table"
      columns={activeColumns}
      rowKey={(row) => `${row.company_code} ${row.document_key} ${row.line_key}`}
      service={SERVICE}
      entity="Lines"
      params={[['companies', view.companies], ['expected_version', card.version]]}
      basePredicates={basePredicates}
      filterFields={filterFields}
      filters={appliedFilters}
      onApplyFilters={applyRowFilters}
      onClearFilters={clearRowFilters}
      filterHint={LINES_FILTER_HINT}
      showFilters
      sortSpec={activeSortSpec}
      sort={rowsSort}
      onSortChange={setRowsSort}
      paged={paged}
      loadedSearch
      searchPlaceholder="Search loaded invoice rows"
      drillLabel="Details"
      drillAriaLabel={(row) => `View details for document ${row.document_key} line ${row.line_key}`}
      drillIdentifier={(row) => `${row.document_key} line ${row.line_key}`}
      blocked={bounds.noOverlap}
      blockedMessage={outsideMessage}
      emptyMessage="No invoice lines in this selection. Clear the slice, or change the scope and choose Show again."
      onRefresh={load}
      onOpenRow={setSelectedRow}
      onShowAllRows={paged ? undefined : () => changeTab('rows')}
    />
  );

  const stateMap = {
    ready: 'ready', partial: 'partial', 'no-data': 'no-activity', 'wrong-period': 'outside-period',
  };
  let serviceState;
  if (errorInfo?.state === 'unpublished') serviceState = 'unpublished';
  else if (errorInfo?.state === 'stale') serviceState = 'version-changed';
  else if (errorInfo?.state === 'denied') serviceState = 'access-denied';
  else if (errorInfo?.state === 'sign-in') serviceState = 'sign-in';
  else if (errorInfo) serviceState = 'error';
  else if (!card) serviceState = 'loading';
  else serviceState = valueState === 'partial' ? 'partial' : (stateMap[card.readiness] ?? 'unknown');

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const notPublished = [...new Set(card?.not_published ?? [])];
  const reportingCompanies = totalCompanies !== null && card
    ? Math.max(0, totalCompanies - notPublished.length)
    : undefined;
  const coverageItems = [];
  if (card) {
    for (const code of notPublished) {
      coverageItems.push({ code, state: 'unpublished', stateLabel: 'Not published' });
    }
    const totalCodes = [...new Set(card.totals.map((item) => item.company_code).filter(Boolean))];
    for (const code of totalCodes) {
      coverageItems.push({
        code,
        state: card.readiness === 'partial' ? 'partial' : 'ready',
        stateLabel: card.readiness === 'partial' ? 'Partial coverage' : 'Published',
        detail: `${datedText(card.covered_from)} to ${datedText(card.covered_to)}`,
      });
    }
    for (const code of selectedCodes ?? []) {
      if (notPublished.includes(code) || totalCodes.includes(code)) continue;
      coverageItems.push({
        code,
        state: card.readiness === 'no-data' ? 'no-data' : 'ready',
        stateLabel: card.readiness === 'no-data' ? 'No activity' : 'Published',
        detail: `${datedText(card.covered_from)} to ${datedText(card.covered_to)}`,
      });
    }
  }
  const coverage = card ? {
    reporting: reportingCompanies,
    total: totalCompanies ?? undefined,
    note: card.readiness === 'partial'
      ? `Partial coverage: the data covers ${datedText(card.covered_from)} to ${datedText(card.covered_to)}.`
      : `Published data covers ${datedText(card.covered_from)} to ${datedText(card.covered_to)}.`,
    items: coverageItems,
  } : undefined;

  const exportIsoCurrencies = card
    ? [...new Set(card.totals.map((item) => item.currency).filter(Boolean))]
    : [];
  const exportAppliedFilters = [
    slice?.company_code && `Company code: ${slice.company_code}`,
    slice?.basis && `Basis: ${basisLabel(slice.basis)}`,
    slice?.currency && `Currency: ${slice.currency}`,
    slice?.origin && `Origin: ${originLabel(slice.origin)}`,
    slice?.month && `Posting month: ${monthLabel(slice.month)}`,
    slice?.bucket && `Supplier class: ${SUPPLIER_CLASSES.find(([key]) => key === slice.bucket)?.[1] ?? slice.bucket}`,
    activeBasis && !slice?.basis && `Currency basis: ${basisLabel(activeBasis)}`,
  ].filter(Boolean).map((entry) => `${entry} (on-screen only; not applied to export)`);
  const exportExclusions = [
    'Rows slice filters, sorting and on-screen search do not narrow the export: the server exports all matching rows in the full company scope.',
    `The server export has no currency basis filter and includes both Document and Local currency columns${activeBasis ? `, even when the ${basisLabel(activeBasis)} currency view is selected` : ''}.`,
    'Supplier class is not a Lines field, so a supplier class slice does not filter exported rows.',
    'Company names are withheld in the export file; only company codes are written.',
    ...(notPublished.length > 0 ? [`Companies not published for this scope are excluded: ${notPublished.join(', ')}.`] : []),
  ];
  const exportRowCount = !bounds.noOverlap && !sliceHasDimensions(slice) && !slice?.month && Number.isInteger(linesCount)
    ? linesCount
    : null;
  const exportCoverageNote = card
    ? (card.readiness === 'partial'
      ? `Partial coverage: published data covers ${datedText(card.covered_from)} to ${datedText(card.covered_to)}.`
      : `Published data covers ${datedText(card.covered_from)} to ${datedText(card.covered_to)}.`)
    : '';

  const figureDates = cardEffectiveDates(card, view);
  const figureState = valueState === 'partial' ? 'partial' : undefined;
  const figureLimitation = readiness?.state === 'partial' ? readiness.reason : undefined;
  const groupCountResult = resolveReportValue(String(visibleTotals.length), {
    role: 'count', label: 'Published total groups', preferences,
  });
  const groupCountText = groupCountResult.ok ? groupCountResult.display : groupCountResult.stateWord;
  const figure = card ? (
    <div className="invoiced-figure">
      <p className="eyebrow">Invoiced totals</p>
      {visibleTotals.length === 1 ? (
        <>
          <p className="invoiced-figure-big">
            <ReportNumber
              value={visibleTotals[0].total}
              role="amount"
              iso={visibleTotals[0].currency}
              basis={visibleTotals[0].basis}
              company={visibleTotals[0].company_code}
              effectiveDates={figureDates}
              state={figureState}
              reason={figureLimitation}
              label="Invoiced total"
              focusable
            />
          </p>
          <p className="muted">
            {visibleTotals[0].company_code} · {basisLabel(visibleTotals[0].basis)} · {originLabel(visibleTotals[0].origin)} ·{' '}
            <ReportNumber value={String(visibleTotals[0].lines ?? '')} role="count" label="Lines" /> lines
          </p>
        </>
      ) : visibleTotals.length > 1 ? (
        <>
          <p className="invoiced-figure-big">{groupCountText} <span>published total groups</span></p>
          <p className="muted">Exact amounts stay separate by company, basis, currency and origin; no combined total is calculated.</p>
        </>
      ) : (
        <ReportStatePanel state="empty" title="No matching data" reason="No invoiced totals for this basis in the current selection." />
      )}
      <MigrationNote entries={card.migration_entries} basis={activeBasis ?? 'LOCAL'}
        companies={visibleTotals.map((item) => item.company_code)} />
      <p className="muted">Company and document currencies are never converted or combined.</p>
    </div>
  ) : null;

  const lineCountResult = resolveReportValue(String(linesCount ?? ''), { role: 'count', label: 'Invoice lines', preferences });
  const lineCountText = lineCountResult.ok ? lineCountResult.display : lineCountResult.stateWord;
  const resultCount = bounds.noOverlap ? '0 invoice lines (month outside the posting-date range)'
    : linesCount !== null ? `${lineCountText} invoice line${linesCount === 1 ? '' : 's'} in this selection`
      : !card ? null
        : card.readiness === 'no-data' ? 'No invoice lines in this selection.'
          : card.readiness === 'wrong-period' ? 'No invoice lines for the selected dates.'
            : totalsShown ? 'Invoice line count loading…' : null;
  const exportAction = card ? (
    totalsShown
      ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
      : <span className="tag">Export unavailable</span>
  ) : null;

  const overview = (
    <>
      {status}
      {card && readiness && <ReportStatePanel {...readiness} />}
      {totalsShown && renderRows(false)}
      {card && !totalsShown && outsideMessage && (
        <ReportStatePanel state="no-match" title="No match" reason={outsideMessage} />
      )}
      {card && (
        <SupplierClasses
          view={view}
          version={card.version}
          basisFilter={activeBasis}
          onRefresh={load}
          onSlice={applySlice}
          localRange={supplierRange}
          onLocalRangeChange={setSupplierRange}
          valueState={valueState}
        />
      )}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {totalsShown ? renderRows(true) : card ? (
        outsideMessage
          ? <ReportStatePanel state="no-match" title="No match" reason={outsideMessage} />
          : <ReportStatePanel state="empty" title="No matching data" reason="No invoice lines in this selection. Clear the slice, or change the scope and choose Show again." />
      ) : null}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {totalsShown ? (
        <Export
          view={view}
          version={card.version}
          onError={setError}
          onBusy={setExportBusy}
          activeBasis={activeBasis}
          coverageNote={exportCoverageNote}
          unpublishedCompanies={notPublished}
          isoCurrencies={exportIsoCurrencies}
          appliedFilters={exportAppliedFilters}
          exclusions={exportExclusions}
          rowCount={exportRowCount}
        />
      ) : card ? (
        <ReportStatePanel state="unsupported" title="Export not available" reason="Exports are available when invoiced totals are shown for this scope. Change the scope and choose Show again." />
      ) : null}
    </>
  );

  const calculation = card ? [
    ...calculationLines(INVOICED_NOTES),
    {
      label: 'Origins',
      text: 'PO and No PO stay separate; an origin outside PO or No PO is shown as Unresolved origin and is never added to PO or No PO.',
    },
    {
      label: 'Currency',
      text: 'Document and local currencies are kept separate. Group EUR is converted by the server and has its own view; nothing is converted or combined in the browser.',
    },
    { label: 'Data version', text: `Data version ${card.version}, covering ${datedText(card.covered_from)} to ${datedText(card.covered_to)}.` },
  ] : undefined;
  const periodControl = (
    <button type="button" className="btn ghost sm report-frame-period" onClick={openScopePicker}
      title={view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} inclusive` : 'All posting dates'}>
      Posting dates: {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'}
    </button>
  );
  const explore = [
    { key: 'invoiced-by-company', label: 'Invoiced by company', href: '#/report/invoiced-by-company' },
    { key: 'supplier-classes', label: 'Spend by supplier class', href: '#/report/supplier-classes' },
    { key: 'invoice-timing', label: 'Invoice Timing', href: '#/report/invoice-timing' },
  ];

  if (eurView) {
    // Basis and currency belong to company and document currency; the other parts of a slice still apply.
    const eurChips = sliceChips.filter((chip) => ['company_code', 'origin'].includes(chip.key));
    return (
      <InvoicedEur
        view={view}
        summary={eurSummary}
        reload={eurReload}
        stale={eurStale}
        drill={eurDrill}
        onReload={reloadEur}
        onVersionChanged={() => setEurChangedAt(eurAsked)}
        rateChanged={rateChanged}
        onRateChanged={rateTypeChanged}
        bounds={bounds}
        outsideMessage={outsideMessage}
        slice={slice}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onMonth={(month) => updateRoute('rows', { ...slice, month })}
        onRows={() => changeTab('rows')}
        onExports={() => changeTab('exports')}
        frame={{
          ariaLabel: 'Invoiced', reportTitle: 'Invoiced', pinned, onTogglePin: togglePinned,
          backLabel: 'Finance & Payables', backHref: '#/area/payables', eyebrow: 'Payables / report',
          availableFilters: ['company_code', 'posting_date', 'origin'], dateSemantics: 'posting-date',
          from: view.from ?? '', to: view.to ?? '', companyLabel: companyScopeText(view.companies),
          onOpenCompanyPicker: openScopePicker, periodControl, question: 'Which invoices came through without a PO?',
          tab, onTabChange: changeTab, slice: frameSlice, onSliceChange,
          sliceChips: eurChips.length ? eurChips : undefined, sliceLabel: frameSlice?.label,
          onClearFilters: slice ? clearAllFilters : undefined, filterBar, explore,
        }}
      />
    );
  }

  return (
    <>
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Invoiced"
        reportTitle="Invoiced"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Finance & Payables"
        backHref="#/area/payables"
        eyebrow="Payables / report"
        definition={INVOICED_NOTES.definition}
        calculation={calculation}
        availableFilters={['company_code', 'posting_date', 'basis', 'currency', 'origin']}
        dateSemantics="posting-date"
        from={view.from ?? ''}
        to={view.to ?? ''}
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={card?.version}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodControl={periodControl}
        basis={basisValue}
        onBasisChange={changeBasis}
        currencyModes={['DOCUMENT', 'LOCAL']}
        basisNote="Company and document currencies stay separate. The currency button also offers Group EUR, converted by the server, where it has it."
        question="Which invoices came through without a PO?"
        explanation="Includes PO, non-PO and unresolved origins; PO and No PO stay separate. Document and local currencies are kept separate and never converted or combined. Choosing Document currency in filters limits totals, chart, supplier classes and row columns to the Document basis; exports still contain both bases."
        coverage={coverage}
        scopeBar={(
          <>
            <AppliedScope view={view} activeBasis={activeBasis} />
            <EurSwitch value="company" available={Boolean(eurSummary.data)}
              reason={eurSummary.loading ? 'Checking whether EUR is available' : eurReason(eurSummary.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
            {exportBusy && <p className="export-run-status" role="status">{EXPORT_BUSY_TEXT}</p>}
          </>
        )}
        tab={tab}
        onTabChange={changeTab}
        slice={frameSlice}
        onSliceChange={onSliceChange}
        sliceChips={sliceChips.length ? sliceChips : undefined}
        sliceLabel={frameSlice?.label}
        onClearFilters={slice ? clearAllFilters : undefined}
        filterBar={filterBar}
        chart={card ? (
          <CompanyBars
            totals={visibleTotals}
            slice={slice}
            onSlice={applySlice}
            dates={figureDates}
            valueState={valueState}
            partialReason={figureLimitation}
          />
        ) : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={explore}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? (
          <RowDrawer
            row={selectedRow}
            onClose={() => setSelectedRow(null)}
            basis={activeBasis}
            valueState={valueState}
            partialReason={figureLimitation}
          />
        ) : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Invoice line details"
        footNote={card
          ? <>Source: published invoices · Data version {card.version} · Read only · subject to reconciliation</>
          : 'Source: published invoices · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'invoiced', title: 'Invoiced', order: 10, area: 'payables', kind: 'report', Page };
