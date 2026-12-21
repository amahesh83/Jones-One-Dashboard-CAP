import { ReportFrame } from '../../report-frame.jsx';
import { ExportDialog } from '../../export-dialog.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { UnpublishedStatus } from '../../report-status.jsx';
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
import { clearSliceKey, parseSlice, serializeSlice, sliceMonthRange } from '../../report-slice.js';
import SupplierSpendWindowControls from '../../supplier-spend-window.jsx';
import {
  classifySupplierSpendError, normalizeDate, supplierSpendUrl, supplierWindow, supplierWindowError,
} from '../../supplier-spend-window.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const INVOICED_NOTES = notesFor('invoiced');
const PINS_KEY = 'jod-pinned-reports';

const MESSAGES = {
  'wrong-period': (card) => `No data for these dates. The data covers ${card.covered_from} to ${card.covered_to}.`,
  'no-data': () => 'No invoices in this selection.',
};

const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : 'Document');
const originLabel = (origin) => (origin === 'PO' ? 'PO' : origin === 'NON_PO' ? 'No PO' : String(origin ?? 'Unknown'));

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function monthLabel(month) {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month ?? '');
  if (!match) return month ?? '';
  return `${MONTH_NAMES[Number(match[2]) - 1]} ${match[1]}`;
}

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
    json('odata/v4/companies/myCompanies()').then((result) => {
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
          const total = Number(body?.['@odata.count']);
          setCount(Number.isInteger(total) && total >= 0 ? total : null);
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
  return `No invoice lines: ${monthLabel(slice.month)} is outside the selected posting-date range ${view.from} to ${view.to}. The scope is not widened.`;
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

function SupplierClassGroup({ group, onSlice }) {
  const amounts = SUPPLIER_CLASSES.map(([key]) => group.buckets.find((entry) => entry.bucket === key)?.amount ?? '0');
  const scale = Math.max(0, ...amounts.map((amount) => String(amount).split('.')[1]?.length ?? 0));
  const magnitudes = amounts.map((amount) => exactMagnitude(amount, scale));
  const max = magnitudes.reduce((largest, value) => {
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);

  return (
    <article className="supplier-class-group">
      <h3>{group.company_code} <span aria-hidden="true">·</span> {basisLabel(group.basis)} · {group.currency}</h3>
      <div className="supplier-class-chart" role="group"
        aria-label={`Supplier class amounts for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}. Activate a bar to filter rows by this company and currency.`}>
        {SUPPLIER_CLASSES.map(([key, label], index) => {
          const amount = amounts[index];
          const value = magnitudes[index];
          // The accessible name starts with the visible label and amount; the
          // space in the label span below keeps the button text separated too.
          const ariaLabel = `${label} ${amount} ${group.currency}, supplier class, ${group.company_code}, ${basisLabel(group.basis)} basis. Filter rows by this company and currency.`;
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
              <span className="supplier-class-chart-value">{amount}</span>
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
          {SUPPLIER_CLASSES.map(([key, label], index) => (
            <tr key={key}><th scope="row">{label}</th><td className="amount">{amounts[index]}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="supplier-class-total">Invoiced in this group: <strong>{group.invoiced}</strong> {group.currency}</p>
    </article>
  );
}

function SupplierClasses({ view, version, basisFilter, onRefresh, onSlice, localRange, onLocalRangeChange }) {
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
  const groups = allGroups.filter((group) => !basisFilter || group.basis === basisFilter);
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
        <span className="supplier-class-tag">Synthetic calculation</span>
      </div>
      <p className="supplier-class-note" role="note">
        Supplier-key mapping is not certified or reconciled to SAP. Amounts stay separate by company, basis and currency.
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
      {errorInfo?.kind === 'unpublished' ? <UnpublishedStatus /> : errorInfo?.kind === 'version-changed' ? (
        <p role="alert" className="supplier-class-error">
          The data version changed before this breakdown loaded.{' '}
          <button type="button" onClick={onRefresh}>Refresh report</button>
        </p>
      ) : tooManyRows ? (
        <p role="alert" className="supplier-class-error">
          The supplier-class breakdown exceeds the server&apos;s 100,000-row limit for these dates. Invoiced totals and rows are unchanged.{' '}
          {activeLocal ? 'Narrow the supplier-class dates further to load this breakdown.' : 'Narrow the supplier-class dates to load this breakdown.'}
        </p>
      ) : errorInfo ? (
        <p role="alert" className="supplier-class-error">
          Supplier classes could not be loaded: {errorInfo.message}. Change the scope and choose Show again, or refresh the page.
        </p>
      ) : null}
      {loading && !result && !error && <p role="status" className="supplier-class-status">Loading supplier classes…</p>}
      {!loading && result && groups.length === 0 && <p role="status" className="supplier-class-status">
        {allGroups.length > 0 ? 'No supplier class amounts in this basis.' : 'No supplier class amounts in this scope.'}
      </p>}
      {groups.map((group) => (
        <SupplierClassGroup key={`${group.company_code}|${group.basis}|${group.currency}`} group={group} onSlice={onSlice} />
      ))}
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

function CompanyBars({ totals, slice, onSlice }) {
  if (!totals.length) {
    return (
      <section className="company-bars report-chart" aria-label="Invoiced by company">
        <h2>Invoiced by company</h2>
        <p role="status" className="muted">No invoiced totals in this selection. Clear the basis filter or change the scope.</p>
      </section>
    );
  }
  const groups = Map.groupBy(totals, (item) => `${item.basis}|${item.currency}`);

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
                const ariaLabel = `${item.company_code} · ${originLabel(item.origin)} ${item.total} ${item.currency}, ${basisLabel(item.basis)} basis, ${originLabel(item.origin)} source, ${item.lines} lines`;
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
      <p className="company-bars-table-hint">On narrow screens, scroll the exact totals table horizontally to read every amount.</p>
      <div className="company-bars-table-wrap" role="region" aria-label="Exact company totals table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="company-bars-table">
          <caption className="visually-hidden">Exact Invoiced amounts and line counts by company, basis, currency and source</caption>
          <thead><tr><th>Company</th><th>Basis</th><th>Currency</th><th>Source</th><th>Total</th><th>Lines</th></tr></thead>
          <tbody>
            {totals.map((item) => (
              <tr key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}>
                <td>{item.company_code}</td>
                <td>{basisLabel(item.basis)}</td>
                <td>{item.currency}</td>
                <td>{originLabel(item.origin)}</td>
                <td className="amount">{item.total}</td>
                <td className="amount">{item.lines}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Readiness({ card, view }) {
  return (
    <>
      {card.not_published.length > 0 && <p role="note">Not published: {card.not_published.join(', ')}.</p>}
      {card.readiness === 'partial' && (
        <p role="status" className="partial">
          Partial: the data covers {card.covered_from} to {card.covered_to}, and you asked for {view.from} to {view.to}.
          The totals below are for the covered dates only.
        </p>
      )}
      {MESSAGES[card.readiness] && <p role="status">{MESSAGES[card.readiness](card)}</p>}
    </>
  );
}

function AppliedScope({ view, card, activeBasis }) {
  const companies = companyScopeText(view.companies);
  const dates = view.from && view.to ? `${view.from} to ${view.to} (inclusive)` : 'All posting dates';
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
      <p><strong>Data version:</strong> {card ? card.version : '—'}</p>
      <p><strong>Data covers:</strong> {card ? `${card.covered_from} to ${card.covered_to}` : '—'}</p>
      <p className="invoiced-scope-group">Group EUR unavailable: no approved server-side conversion contract; amounts are never converted or combined in the browser.</p>
    </section>
  );
}

const LINES_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'posting_date', label: 'Posted' },
  { key: 'document_key', label: 'Document' },
  { key: 'line_key', label: 'Line' },
  { key: 'net_document', label: 'Amount', amount: true },
  { key: 'currency_document', label: 'Currency' },
  { key: 'net_local', label: 'Local amount', amount: true },
  { key: 'currency_local', label: 'Local' },
];

// A Document or Local currency view shows only that basis's amount and
// currency columns; with no basis selected both bases stay separate columns.
function linesColumnsForBasis(basis) {
  if (basis === 'DOCUMENT') {
    return LINES_COLUMNS.filter(({ key }) => key !== 'net_local' && key !== 'currency_local');
  }
  if (basis === 'LOCAL') {
    return LINES_COLUMNS.filter(({ key }) => key !== 'net_document' && key !== 'currency_document');
  }
  return LINES_COLUMNS;
}

// Server-side sort allow-list: only Lines fields, with the stable key as tie-break.
function linesSortFor(columns) {
  return {
    allowed: columns.map(({ key }) => key),
    tieBreakers: ['company_code', 'posting_date', 'document_key', 'line_key'],
    defaultField: 'posting_date',
    defaultDirection: 'desc',
    fieldTypes: {
      posting_date: 'date',
      net_document: 'amount',
      net_local: 'amount',
      document_key: 'text',
      line_key: 'text',
    },
    labels: Object.fromEntries(columns.map(({ key, label }) => [key, label])),
  };
}
const LINES_SORT = linesSortFor(LINES_COLUMNS);

const LINES_FILTER_HINT = 'Basis chooses which currency column the Currency filter matches: '
  + 'Document basis matches currency_document, Local basis matches currency_local. '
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

function RowDrawer({ row, onClose, basis = null }) {
  const amount = (value, currency) => (value === undefined || value === null || !currency ? '—' : `${value} ${currency}`);
  const amountFacts = basis === 'DOCUMENT'
    ? [['Net document', amount(row.net_document, row.currency_document)]]
    : basis === 'LOCAL'
      ? [['Net local', amount(row.net_local, row.currency_local)]]
      : [
        ['Net document', amount(row.net_document, row.currency_document)],
        ['Net local', amount(row.net_local, row.currency_local)],
      ];
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Posting date', row.posting_date ?? '—'],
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
  view, version, onError, activeBasis = null, coverageNote, unpublishedCompanies, isoCurrencies,
  appliedFilters, exclusions, rowCount,
}) {
  const [openFormat, setOpenFormat] = useState(null);

  async function download(format, signal) {
    onError(null);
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
          dateRange={view.from && view.to ? `${view.from} to ${view.to} inclusive` : 'All posting dates'}
          version={version}
          basis={basisText}
          isoCurrencies={isoCurrencies}
          appliedFilters={appliedFilters}
          exclusions={exclusions}
          rowCount={rowCount}
          rowLimit={5000}
          initialFormat={openFormat}
          onDownload={download}
          onError={onError}
          onClose={() => setOpenFormat(null)}
        />
      )}
    </section>
  );
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSlice] = useState(() => sliceFromRoute(routeSlice));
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
  // Document currency selected in the shell filters is applied as the Document
  // basis; a slice basis chosen on the report takes precedence. With Company
  // currency (the default view) both returned bases stay separate, as before.
  const activeBasis = slice?.basis ?? (view.currency === 'document' ? 'DOCUMENT' : null);
  const activeColumns = linesColumnsForBasis(activeBasis);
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
    load();
    return () => summaryRequest.current?.abort();
  }, []);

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
  const changed = error?.code === 'VersionChanged';
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, version changed, error) is distinct
  // and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope or posting dates, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert">
      {changed ? 'The data has changed since this view was loaded. Refresh to load the latest version. ' : `${error.message} `}
      <button type="button" onClick={load}>Refresh</button>
    </p>
  ) : !card ? (
    <p role="status">Loading invoiced data… If this does not finish, change the scope and choose Show again.</p>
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
        <span className="invoiced-slice-note">Rows are filtered on the server by company and currency. Supplier class is not a Lines field, so rows are not filtered by class.</span>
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
  if (error?.code === 'SourceNotPublished' || error?.status === 424) serviceState = 'unpublished';
  else if (error?.code === 'VersionChanged' || error?.status === 409) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!card) serviceState = 'loading';
  else serviceState = stateMap[card.readiness] ?? 'unknown';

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
        detail: `${card.covered_from} to ${card.covered_to}`,
      });
    }
    for (const code of selectedCodes ?? []) {
      if (notPublished.includes(code) || totalCodes.includes(code)) continue;
      coverageItems.push({
        code,
        state: card.readiness === 'no-data' ? 'no-data' : 'ready',
        stateLabel: card.readiness === 'no-data' ? 'No activity' : 'Published',
        detail: `${card.covered_from} to ${card.covered_to}`,
      });
    }
  }
  const coverage = card ? {
    reporting: reportingCompanies,
    total: totalCompanies ?? undefined,
    note: card.readiness === 'partial'
      ? `Partial coverage: the data covers ${card.covered_from} to ${card.covered_to}.`
      : `Published data covers ${card.covered_from} to ${card.covered_to}.`,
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
      ? `Partial coverage: published data covers ${card.covered_from} to ${card.covered_to}.`
      : `Published data covers ${card.covered_from} to ${card.covered_to}.`)
    : '';

  const figure = card ? (
    <div className="invoiced-figure">
      <p className="eyebrow">Invoiced totals</p>
      {visibleTotals.length === 1 ? (
        <>
          <p className="invoiced-figure-big">{visibleTotals[0].total} <span>{visibleTotals[0].currency}</span></p>
          <p className="muted">{visibleTotals[0].company_code} · {basisLabel(visibleTotals[0].basis)} · {originLabel(visibleTotals[0].origin)} · {visibleTotals[0].lines} lines</p>
        </>
      ) : visibleTotals.length > 1 ? (
        <>
          <p className="invoiced-figure-big">{visibleTotals.length} <span>published total groups</span></p>
          <p className="muted">Exact amounts stay separate by company, basis, currency and origin; no combined total is calculated.</p>
        </>
      ) : (
        <>
          <p className="invoiced-figure-big">—</p>
          <p className="muted">No invoiced totals for this basis in the current selection.</p>
        </>
      )}
      <p className="muted">Group EUR unavailable; currencies are never converted or combined.</p>
    </div>
  ) : null;

  const resultCount = bounds.noOverlap ? '0 invoice lines (month outside the posting-date range)'
    : linesCount !== null ? `${linesCount} invoice line${linesCount === 1 ? '' : 's'} in this selection`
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
      {card && <Readiness card={card} view={view} />}
      {totalsShown && renderRows(false)}
      {card && !totalsShown && outsideMessage && <p role="status">{outsideMessage}</p>}
      {card && (
        <SupplierClasses
          view={view}
          version={card.version}
          basisFilter={activeBasis}
          onRefresh={load}
          onSlice={applySlice}
          localRange={supplierRange}
          onLocalRangeChange={setSupplierRange}
        />
      )}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {totalsShown ? renderRows(true) : card ? (
        outsideMessage
          ? <p role="status">{outsideMessage}</p>
          : <p role="status">No invoice lines in this selection. Clear the slice, or change the scope and choose Show again.</p>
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
          activeBasis={activeBasis}
          coverageNote={exportCoverageNote}
          unpublishedCompanies={notPublished}
          isoCurrencies={exportIsoCurrencies}
          appliedFilters={exportAppliedFilters}
          exclusions={exportExclusions}
          rowCount={exportRowCount}
        />
      ) : card ? (
        <p role="status">Exports are available when invoiced totals are shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  const calculation = card ? [
    ...calculationLines(INVOICED_NOTES),
    { label: 'Data version', text: `Data version ${card.version}, covering ${card.covered_from} to ${card.covered_to}.` },
  ] : undefined;
  const periodControl = (
    <button type="button" className="btn ghost sm report-frame-period" onClick={openScopePicker}
      title={view.from && view.to ? `${view.from} to ${view.to} inclusive` : 'All posting dates'}>
      Posting dates: {view.from && view.to ? `${view.from} to ${view.to}` : 'All dates'}
    </button>
  );
  const explore = [
    { key: 'invoiced-by-company', label: 'Invoiced by company', href: '#/report/invoiced-by-company' },
    { key: 'supplier-classes', label: 'Spend by supplier class', href: '#/report/supplier-classes' },
    { key: 'invoice-timing', label: 'Invoice Timing', href: '#/report/invoice-timing' },
  ];

  return (
    <>
      <style>{styles}</style>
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
        question="Which invoices came through without a PO?"
        explanation="Includes PO, non-PO and unresolved origins; PO and No PO stay separate. Document and local currencies are kept separate and never converted or combined. Choosing Document currency in filters limits totals, chart, supplier classes and row columns to the Document basis; exports still contain both bases."
        coverage={coverage}
        scopeBar={<AppliedScope view={view} card={card} activeBasis={activeBasis} />}
        tab={tab}
        onTabChange={changeTab}
        slice={frameSlice}
        onSliceChange={onSliceChange}
        sliceChips={sliceChips.length ? sliceChips : undefined}
        sliceLabel={frameSlice?.label}
        onClearFilters={slice ? clearAllFilters : undefined}
        filterBar={filterBar}
        chart={card ? <CompanyBars totals={visibleTotals} slice={slice} onSlice={applySlice} /> : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={explore}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} basis={activeBasis} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Invoice line details"
        footNote={card
          ? <>Source: InvoicedService · Data version {card.version} · Read only · subject to reconciliation</>
          : 'Source: InvoicedService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'invoiced', title: 'Invoiced', order: 10, area: 'payables', kind: 'report', Page };
