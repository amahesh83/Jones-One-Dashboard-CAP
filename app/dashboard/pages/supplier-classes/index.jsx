import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor, SUPPLIER_CLASS_ORIGIN_NOTE } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
// Spend by supplier class inside ReportFrame: the applied scope, the selected
// group (chips, class bars and exact table) with its concise figure on
// Overview, the same exact class rows grouped and labelled on Rows, and an
// honest unsupported state on Exports (the service has no class-bucket export;
// the Invoiced export covers invoice Lines).
//
// The summary is read first and supplierSpend is pinned to its version; a
// version conflict withholds previous values. Amounts are shown exactly as
// returned, separate by company, basis and currency, with no browser totals or
// shares. Bar lengths are relative within one group only. The basis control
// selects the first returned group for that basis; it never filters amounts.
import { useEffect, useRef, useState } from 'react';
import { dated, json, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SupplierSpendWindowControls from '../../supplier-spend-window.jsx';
import {
  classifySupplierSpendError, normalizeDate, supplierSpendUrl, supplierWindow, supplierWindowError,
} from '../../supplier-spend-window.js';
import SortByControl from '../../sort-control.jsx';
import { sortRecords } from '../../sort-utils.js';
import { classLabel, postingDates, supplierAmount } from './present.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { isSignInFailure } from '../../service-state.js';
import { datedText } from '../../date-format.js';
import { noStop } from '../../sentence.js';
import SupplierClassesEur, { eurSummaryUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/invoiced/';
const SUPPLIER_CLASSES_NOTES = notesFor('supplier-classes');
const PINS_KEY = 'jod-pinned-reports';

const DEFAULT_GROUP_SORT = { field: 'invoiced', direction: 'desc' };
const GROUP_SORT_OPTIONS = [
  { field: 'invoiced', direction: 'desc', label: 'Invoiced total: highest first' },
  { field: 'invoiced', direction: 'asc', label: 'Invoiced total: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'basis', direction: 'asc', label: 'Basis: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
];
const GROUP_SORT_TYPES = {
  invoiced: 'decimal', company_code: 'text', basis: 'text', currency: 'text',
};
const GROUP_SORT_TIES = ['company_code', 'basis', 'currency'];

const DEFAULT_BUCKET_SORT = { field: 'amount', direction: 'desc' };
const BUCKET_SORT_OPTIONS = [
  { field: 'amount', direction: 'desc', label: 'Amount: highest first' },
  { field: 'amount', direction: 'asc', label: 'Amount: lowest first' },
  { field: 'bucket', direction: 'asc', label: 'Supplier class: A–Z' },
];
const BUCKET_SORT_TYPES = { amount: 'decimal', bucket: 'text' };
const sortedBuckets = (group, sort) => sortRecords(group?.buckets ?? [], sort, BUCKET_SORT_TYPES);

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

function isUnpublished(error) {
  return error?.code === 'SourceNotPublished' || error?.status === 424;
}

function isVersionChanged(error) {
  return error?.code === 'VersionChanged' || error?.status === 409;
}

function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  return basis ?? '—';
}

function bucketLabel(bucket) {
  return classLabel(bucket);
}

function AmountValue({ value, group, effectiveDates, label, state, reason }) {
  return <ReportNumber result={supplierAmount(value, {
    iso: group.currency,
    basis: group.basis,
    company: group.company_code,
    effectiveDates,
    label,
    state,
    reason,
  })} />;
}

function groupKey(group) {
  return `${group.company_code}|${group.basis}|${group.currency}`;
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
    readMyCompanies().then((result) => {
      if (alive && Array.isArray(result?.value)) setTotal(result.value.length);
    }).catch(() => { if (alive) setTotal(null); });
    return () => { alive = false; };
  }, [companies]);
  return total;
}

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

// Exact decimal magnitude for bar widths only; displayed amounts are always the
// service strings verbatim. Unknown shapes return null and draw no bar fill.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount ?? ''));
  if (!match) return null;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(magnitude, maxMagnitude) {
  if (magnitude === null || maxMagnitude === null || maxMagnitude === 0n) return 0;
  const absolute = magnitude < 0n ? -magnitude : magnitude;
  if (absolute === 0n) return 0;
  return Math.max(Number((absolute * 10000n) / maxMagnitude) / 100, 0.5);
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = Math.round(event.currentTarget.clientWidth * 0.8);
  event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? step : -step;
}

function SupplierClassChart({ group, buckets: providedBuckets, effectiveDates }) {
  const buckets = providedBuckets ?? group.buckets ?? [];
  let scale = 0;
  for (const bucket of buckets) {
    const fraction = String(bucket.amount ?? '').split('.')[1]?.length ?? 0;
    if (fraction > scale) scale = fraction;
  }
  let maxMagnitude = null;
  const magnitudes = buckets.map((bucket) => {
    const magnitude = exactMagnitude(bucket.amount, scale);
    if (magnitude !== null) {
      const absolute = magnitude < 0n ? -magnitude : magnitude;
      if (maxMagnitude === null || absolute > maxMagnitude) maxMagnitude = absolute;
    }
    return magnitude;
  });

  return (
    <section className="supplier-classes-chart-card report-chart panel" aria-labelledby="supplier-classes-chart-heading">
      <h2 id="supplier-classes-chart-heading">Amounts by supplier class</h2>
      <p className="supplier-classes-hint">
        Bars compare buckets within this one group only, ordered by the selected supplier-class sort. Exact
        amounts are shown beside each bar, in the legend and in the table below. A supplier class is not a
        line-level filter on the Invoiced service, so bars do not filter rows.
      </p>
      {buckets.length === 0 ? (
        <p role="status" className="supplier-classes-status">No supplier class buckets were returned for this group.</p>
      ) : (
        <>
          <div className="supplier-classes-chart" role="img"
            aria-label={`Supplier class amounts for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}`}>
            {buckets.map((bucket, index) => {
              const label = bucketLabel(bucket.bucket);
              const resolved = supplierAmount(bucket.amount, {
                iso: group.currency, basis: group.basis, company: group.company_code,
                effectiveDates, label,
              });
              const display = resolved.ok ? resolved.display : resolved.stateWord;
              const magnitude = magnitudes[index];
              const width = barWidth(magnitude, maxMagnitude);
              return (
                <div className="supplier-classes-bar-row" key={`${bucket.bucket}|${index}`} data-bucket={bucket.bucket}
                  title={resolved.ok ? `${resolved.display} · exact source ${resolved.sourceValue}` : resolved.ariaLabel}>
                  <span className="supplier-classes-bar-label">{label}</span>
                  <span className="supplier-classes-track" aria-hidden="true">
                    <span className={`supplier-classes-fill${magnitude !== null && magnitude < 0n ? ' negative' : ''}`}
                      style={{ width: `${width}%` }} />
                  </span>
                  <span className="supplier-classes-bar-value">{display}</span>
                </div>
              );
            })}
          </div>
          <ul className="supplier-classes-legend" aria-label="Supplier class legend">
            {buckets.map((bucket, index) => (
              <li key={`${bucket.bucket}|${index}`}>
                <span>{bucketLabel(bucket.bucket)}</span>
                <b><AmountValue value={bucket.amount} group={group} effectiveDates={effectiveDates} label={bucketLabel(bucket.bucket)} /></b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function SupplierClassTable({ group, regionLabel = 'Supplier class amounts table', rows, buckets: providedBuckets, effectiveDates }) {
  const buckets = providedBuckets ?? rows ?? (group.buckets ?? []);
  if (buckets.length === 0) return null;
  return (
    <>
      <p className="supplier-classes-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
      <div className="supplier-classes-table-wrap" role="region" aria-label={regionLabel} tabIndex="0" onKeyDown={scrollTable}>
        <table className="supplier-classes-table">
          <caption className="visually-hidden">
            Exact supplier class amounts for {group.company_code}, {basisLabel(group.basis)} basis, {group.currency}
          </caption>
          <thead>
            <tr>
              <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
              <th scope="col">Supplier class</th><th scope="col">Amount ({group.currency ?? '—'})</th>
              <th scope="col">Invoiced group total</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket, index) => (
              <tr key={`${bucket.bucket}|${index}`} data-bucket={bucket.bucket}>
                <td>{group.company_code ?? '—'}</td>
                <td>{group.basis ?? '—'}</td>
                <td>{group.currency ?? '—'}</td>
                <td>{bucketLabel(bucket.bucket)}</td>
                <td className="amount"><AmountValue value={bucket.amount} group={group} effectiveDates={effectiveDates} label={bucketLabel(bucket.bucket)} /></td>
                <td className="amount"><AmountValue value={group.invoiced} group={group} effectiveDates={effectiveDates} label="Invoiced group total" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function AppliedScope({ view, summary, coverage }) {
  const origin = useDataOrigin('invoiced');
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dateLabel = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All posting dates';
  return (
    <section className="supplier-classes-scope scopeband panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p><strong>Posting dates:</strong> {dateLabel}</p>
      {summary && (
        <p className="supplier-classes-version">
          Data version {summary.version} · supplier-class request pinned to this version · published coverage: {coverage}
        </p>
      )}
      <p className="supplier-classes-synthetic" role="note">{originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
    </section>
  );
}

function groupMatchesSearch(group, needle) {
  if (!needle) return true;
  const parts = [
    group.company_code, group.basis, basisLabel(group.basis), group.currency, group.invoiced,
    ...(group.buckets ?? []).flatMap((bucket) => [bucket.bucket, bucketLabel(bucket.bucket), bucket.amount]),
  ];
  return parts.some((value) => String(value ?? '').toLowerCase().includes(needle));
}

const EMPTY_STATE = { summary: null, spend: null, spendError: null, error: null };

function Page({ view, routeTab = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('invoiced');
  const [state, setState] = useState({ ...EMPTY_STATE, loading: true });
  const [selected, setSelected] = useState(null);
  const [groupSort, setGroupSort] = useState(DEFAULT_GROUP_SORT);
  const [bucketSort, setBucketSort] = useState(DEFAULT_BUCKET_SORT);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [reload, setReload] = useState(0);
  const [pinned, togglePinned] = usePinned('supplier-classes');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const [localRange, setLocalRange] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(() => normalizeDate(view?.from));
  const [draftTo, setDraftTo] = useState(() => normalizeDate(view?.to));
  const [formError, setFormError] = useState('');
  const scopeKey = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}`;
  const activeLocal = localRange?.scope === scopeKey ? localRange : null;
  const windowRange = supplierWindow(view, activeLocal);
  const scopeRef = useRef(scopeKey);
  const preferences = useReportNumberPreferences();
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurRead = useEurRead(eurSummaryUrl(view), eurReload);
  // Nothing published for the selection is said as such, not as a failed check.
  const eurSummary = eurRead.error?.code === 'SourceNotPublished' ? { ...eurRead, error: EUR_NOTHING_PUBLISHED } : eurRead;

  useEffect(() => {
    if (scopeRef.current === scopeKey) return;
    scopeRef.current = scopeKey;
    setLocalRange(null);
    setFormOpen(false);
    setDraftFrom(normalizeDate(view?.from));
    setDraftTo(normalizeDate(view?.to));
    setFormError('');
  }, [scopeKey, view?.from, view?.to]);

  useEffect(() => {
    const next = routeTabOf(routeTab);
    setTab(next ?? 'overview');
  }, [routeTab]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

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
    setLocalRange({ from: candidate.from, to: candidate.to, scope: scopeKey });
    setFormOpen(false);
    setFormError('');
  }

  function cancelForm() {
    setFormOpen(false);
    setFormError('');
  }

  function restoreFullRange() {
    setLocalRange(null);
    setFormOpen(false);
    setFormError('');
  }

  useEffect(() => {
    // In Group EUR nothing in company or document currency is read or shown.
    if (groupEur) {
      setState({ ...EMPTY_STATE, loading: true });
      return undefined;
    }
    if (!windowRange.valid) {
      setState({
        ...EMPTY_STATE,
        loading: false,
        error: new Error(supplierWindowError(windowRange.error, view)),
      });
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    setState({ ...EMPTY_STATE, loading: true });
    const load = async () => {
      let summary;
      try {
        summary = await read(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, controller.signal);
      } catch (failure) {
        if (active && !controller.signal.aborted) setState({ ...EMPTY_STATE, loading: false, error: failure });
        return;
      }
      if (!active || controller.signal.aborted) return;
      try {
        const spend = await read(
          supplierSpendUrl(view.companies, windowRange, summary.version),
          controller.signal,
        );
        if (spend.version !== summary.version) {
          throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
        }
        if (active && !controller.signal.aborted) {
          setState({ summary, spend, spendError: null, error: null, loading: false });
        }
      } catch (failure) {
        if (!active || controller.signal.aborted) return;
        const failureInfo = classifySupplierSpendError(failure);
        if (failureInfo.kind === 'version-changed') {
          setState({ ...EMPTY_STATE, loading: false, error: failure });
        } else {
          setState({ summary, spend: null, spendError: failure, error: null, loading: false });
        }
      }
    };
    load();
    return () => { active = false; controller.abort(); };
  }, [view, reload, windowRange.from, windowRange.to, groupEur]);

  const refresh = () => setReload((value) => value + 1);
  const { summary, spend, spendError, error, loading } = state;
  const groups = spend?.groups ?? [];
  const needle = search.trim().toLowerCase();
  const matchingGroups = groups.filter((group) => groupMatchesSearch(group, needle));
  const visibleGroups = sortRecords(matchingGroups, groupSort, GROUP_SORT_TYPES, GROUP_SORT_TIES);
  // AUD-69: opens on company currency, as the filter says.
  const selectedGroup = visibleGroups.find((group) => groupKey(group) === selected)
    ?? visibleGroups.find((group) => group.basis === 'LOCAL') ?? visibleGroups[0] ?? null;
  const selectedBuckets = selectedGroup ? sortedBuckets(selectedGroup, bucketSort) : [];
  const spendErrorInfo = spendError ? classifySupplierSpendError(spendError) : null;
  const tooManyRows = spendErrorInfo?.kind === 'too-many-rows';
  const coverage = summary?.covered_from && summary?.covered_to
    ? `${datedText(summary.covered_from)} to ${datedText(summary.covered_to)}` : 'unavailable';
  const rowCount = visibleGroups.reduce((count, group) => count + (group.buckets?.length ?? 0), 0);
  const allRowCount = groups.reduce((count, group) => count + (group.buckets?.length ?? 0), 0);

  const basisValue = selectedGroup?.basis === 'LOCAL' ? 'company' : 'document';
  function changeBasis(next) {
    const targetBasis = next === 'document' ? 'DOCUMENT' : 'LOCAL';
    const first = visibleGroups.find((group) => group.basis === targetBasis);
    if (!first) return;
    setSelected(groupKey(first));
  }

  // The supplierSpend read uses the panel's effective windowRange (global range
  // intersected with any local narrowing), so accessible dates must match it.
  // The summary coverage is only a fallback when the request has no dates.
  const effectiveDates = postingDates(windowRange, summary);
  const summarySource = {
    id: 'published invoices',
    version: summary?.version,
    dateBasis: 'Invoice posting date',
    coverage: coverage !== 'unavailable' ? coverage : undefined,
  };
  // Shared state panels, shown at the top of whichever tab is active so a
  // loading, unpublished, partial, truncated, version-changed, denied or error
  // state stays distinct. Values render only for ready/partial data.
  const denied = error && classifySupplierSpendError(error).status === 403;
  const statusBlock = (
    <>
      {loading && <ReportStatePanel state="loading" skeleton="panel" />}

      {!loading && error && isUnpublished(error) && <ReportStatePanel state="unpublished" />}
      {!loading && error && !isUnpublished(error) && denied && <ReportStatePanel state="denied" />}
      {!loading && isSignInFailure(error) && <ReportStatePanel state="sign-in" />}
      {!loading && error && !isUnpublished(error) && !denied && !isSignInFailure(error) && (
        <ReportStatePanel
          state="error"
          reason={isVersionChanged(error)
            ? 'The data version changed before this breakdown loaded. Previous values are withheld.'
            : `Spend by supplier class could not be loaded: ${noStop(error.message)}.`}
          source={summarySource}
          onRetry={refresh}
          retryLabel="Refresh report"
        />
      )}

      {!loading && !error && summary && (
        <>
          {summary.not_published?.length > 0 && (
            <p role="note" className="supplier-classes-hint">Invoiced not published for: {summary.not_published.join(', ')}.</p>
          )}
          {spend?.not_published?.length > 0 && (
            <p role="note" className="supplier-classes-hint">Supplier classes not published for: {spend.not_published.join(', ')}.</p>
          )}
          {summary.readiness === 'partial' && (
            <ReportStatePanel
              state="partial"
              reason={`Partial: the data covers ${coverage}, and you asked for ${view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'all posting dates'}. The amounts below are for the covered dates only.`}
              source={summarySource}
            />
          )}
          {summary.readiness === 'wrong-period' && (
            <ReportStatePanel
              state="empty"
              reason={`No data for these dates. The data covers ${coverage}.`}
              source={summarySource}
            />
          )}
          {summary.readiness === 'no-data' && (
            <ReportStatePanel state="no-activity" reason="No invoices in this selection." source={summarySource} />
          )}

          {tooManyRows && (
            <ReportStatePanel
              state="truncated"
              reason="The supplier-class breakdown is too large for these dates. Invoiced summary totals are unchanged. Narrow the supported posting-date range and retry with the supplier-class dates controls; the dashboard scope is not changed."
              nextStep="Use the supplier-class dates controls to narrow the posting-date range; the dashboard scope is not changed."
              source={summarySource}
            />
          )}
          {!tooManyRows && spendError && spendErrorInfo?.kind === 'unpublished' && <ReportStatePanel state="unpublished" />}
          {!tooManyRows && spendError && spendErrorInfo?.kind !== 'unpublished' && (
            <ReportStatePanel
              state="error"
              reason={`Supplier-class breakdown could not be loaded: ${noStop(spendErrorInfo?.message ?? spendError.message)}. The company scope and data version shown above are unchanged.`}
              source={summarySource}
              onRetry={refresh}
              retryLabel="Refresh report"
            />
          )}

          {!spendError && spend && groups.length === 0 && (
            <ReportStatePanel
              state="empty"
              reason="No supplier class amounts in this scope. An empty result does not establish a zero amount."
              source={summarySource}
            />
          )}
        </>
      )}
    </>
  );

  const originNote = !loading && !error && summary && !spendError && groups.length > 0 && (
    <p role="note" className="supplier-classes-hint">{SUPPLIER_CLASS_ORIGIN_NOTE}</p>
  );

  const overview = (
    <>
      {statusBlock}
      {originNote}
      {!loading && !error && summary && !spendError && groups.length > 0 && (
        <p role="note" className="supplier-classes-hint">
          Each company, basis and currency stays separate here. Group EUR is converted by the server and has its own view.
        </p>
      )}
      {!loading && !error && summary && !spendError && groups.length > 0 && visibleGroups.length === 0 && (
        <p role="status" className="supplier-classes-status">No loaded groups match this search. Search loaded rows only.</p>
      )}
      {!loading && !error && summary && !spendError && selectedGroup && (
        <SupplierClassTable group={selectedGroup} buckets={selectedBuckets} effectiveDates={effectiveDates} />
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {statusBlock}
      {originNote}
      {!loading && !error && summary && !spendError && groups.length > 0 && (
        <>
          <p role="status" className="supplier-classes-hint">
            {needle
              ? `Showing ${rowCount} supplier class row${rowCount === 1 ? '' : 's'} in ${visibleGroups.length} of ${groups.length} groups matching the loaded-row search, ordered by the selected sort.`
              : `Showing ${rowCount} supplier class row${rowCount === 1 ? '' : 's'} in ${groups.length} group${groups.length === 1 ? '' : 's'}, ordered by the selected sort. All rows are shown; there is no paging.`}
          </p>
          {visibleGroups.map((group) => {
            const buckets = sortedBuckets(group, bucketSort);
            return (
              <div className="supplier-classes-row-group" key={groupKey(group)}>
                <h3>{group.company_code} <span aria-hidden="true">·</span> {basisLabel(group.basis)} · {group.currency}</h3>
                <p className="supplier-classes-hint">
                  Invoiced in this group: <strong><AmountValue value={group.invoiced} group={group} effectiveDates={effectiveDates} label="Invoiced group total" /></strong>
                </p>
                <SupplierClassTable
                  group={group}
                  buckets={buckets}
                  effectiveDates={effectiveDates}
                  regionLabel={`Supplier class rows for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}`}
                />
              </div>
            );
          })}
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <section aria-label="Exports">
      <h2>Exports</h2>
      {statusBlock}
      <p role="note" className="supplier-classes-hint">
        Supplier-class buckets have no export function in the Invoiced service. The Invoiced export covers invoice Lines,
        not supplier-class buckets, so no export file is created on this page. Use the Invoiced report&apos;s Exports tab
        for invoice Lines.
      </p>
      <p>
        <a className="btn ghost sm" href="#/report/invoiced">Open the Invoiced report</a>
      </p>
    </section>
  );

  const filterBar = !loading && !error && summary && !spendError && groups.length > 0 ? (
    <div className="supplier-classes-filters">
      <SortByControl idPrefix="supplier-classes-groups" label="Sort groups by"
        options={GROUP_SORT_OPTIONS} value={groupSort} onChange={setGroupSort} />
      <SortByControl idPrefix="supplier-classes-buckets" label="Sort supplier classes by"
        options={BUCKET_SORT_OPTIONS} value={bucketSort} onChange={setBucketSort} />
      <div className="supplier-classes-chips" role="group" aria-label="Supplier class groups by company, basis and currency">
        {visibleGroups.map((group) => {
          const key = groupKey(group);
          const activeGroup = selectedGroup && key === groupKey(selectedGroup);
          return (
            <button key={key} type="button" data-company={group.company_code} data-basis={group.basis}
              data-currency={group.currency} aria-pressed={activeGroup}
              className={`chip${activeGroup ? ' active' : ''}`} onClick={() => setSelected(key)}>
              {group.company_code} · {basisLabel(group.basis)} · {group.currency}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  const figure = !loading && !error && summary && !spendError && selectedGroup ? (
    <div className="supplier-classes-figure">
      <p className="eyebrow">Invoiced total · {selectedGroup.company_code} · {basisLabel(selectedGroup.basis)} · {selectedGroup.currency}</p>
      <p className="supplier-classes-figure-big">
        <AmountValue value={selectedGroup.invoiced} group={selectedGroup} effectiveDates={effectiveDates} label="Invoiced total" />
      </p>
      <p className="muted">
        {basisLabel(selectedGroup.basis)} basis in {selectedGroup.currency} for {selectedGroup.company_code},
        shown exactly as returned for this group.
      </p>
      <p className="muted">One company, basis and currency at a time; no total is combined across currencies or groups.</p>
    </div>
  ) : null;

  const stateMap = {
    ready: 'ready', partial: 'partial', 'no-data': 'no-activity', 'wrong-period': 'outside-period',
  };
  let serviceState;
  if (error && isUnpublished(error)) serviceState = 'unpublished';
  else if (error && isVersionChanged(error)) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!summary) serviceState = 'loading';
  else if (tooManyRows) serviceState = 'partial';
  else if (spendError) serviceState = isUnpublished(spendError) ? 'unpublished' : 'error';
  else serviceState = stateMap[summary.readiness] ?? 'unknown';

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const notPublished = [...new Set(summary?.not_published ?? [])];
  const reportingCompanies = totalCompanies !== null && summary
    ? Math.max(0, totalCompanies - notPublished.length)
    : undefined;
  const coverageItems = [];
  if (summary) {
    for (const code of notPublished) {
      coverageItems.push({ code, state: 'unpublished', stateLabel: 'Not published' });
    }
    const totalCodes = [...new Set((summary.totals ?? []).map((item) => item.company_code).filter(Boolean))];
    for (const code of totalCodes) {
      coverageItems.push({
        code,
        state: summary.readiness === 'partial' ? 'partial' : 'ready',
        stateLabel: summary.readiness === 'partial' ? 'Partial coverage' : 'Published',
        detail: summary.covered_from && summary.covered_to ? `${datedText(summary.covered_from)} to ${datedText(summary.covered_to)}` : 'Coverage unavailable',
      });
    }
    for (const code of selectedCodes ?? []) {
      if (notPublished.includes(code) || totalCodes.includes(code)) continue;
      coverageItems.push({
        code,
        state: summary.readiness === 'no-data' ? 'no-data' : 'ready',
        stateLabel: summary.readiness === 'no-data' ? 'No activity' : 'Published',
        detail: summary.covered_from && summary.covered_to ? `${datedText(summary.covered_from)} to ${datedText(summary.covered_to)}` : 'Coverage unavailable',
      });
    }
  }
  const coverageInfo = summary ? {
    reporting: reportingCompanies,
    total: totalCompanies ?? undefined,
    note: summary.readiness === 'partial'
      ? `Partial coverage: the data covers ${coverage}.`
      : `Published data covers ${coverage}.`,
    items: coverageItems,
  } : undefined;

  const periodControl = (
    <button type="button" className="btn ghost sm report-frame-period" onClick={openScopePicker}
      title={view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)} inclusive` : 'All posting dates'}>
      Posting dates: {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'}
    </button>
  );

  const calculation = [
    ...calculationLines(SUPPLIER_CLASSES_NOTES),
    ...(summary ? [{
      label: 'Data version',
      text: coverage !== 'unavailable'
        ? `Data version ${summary.version}, covering ${coverage}.`
        : `Data version ${summary.version}; published coverage is unavailable.`,
    }] : []),
  ];

  const resultCount = !loading && !error && summary && !spendError && groups.length > 0
    ? (needle
      ? `${rowCount} of ${allRowCount} supplier class rows match the loaded-row search`
      : `${allRowCount} supplier class row${allRowCount === 1 ? '' : 's'} in ${groups.length} group${groups.length === 1 ? '' : 's'} loaded`)
    : null;

  const windowControls = (unchangedText) => (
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
      idPrefix="supplier-classes"
      unchangedText={unchangedText}
    />
  );

  if (groupEur) {
    return (
      <SupplierClassesEur
        view={view}
        summary={eurSummary}
        reload={eurReload}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        windowRange={windowRange}
        windowError={windowRange.valid ? '' : supplierWindowError(windowRange.error, view)}
        windowControls={windowControls('The dashboard scope is unchanged.')}
        sortControl={(
          <SortByControl idPrefix="supplier-classes-buckets" label="Sort supplier classes by"
            options={BUCKET_SORT_OPTIONS} value={bucketSort} onChange={setBucketSort} />
        )}
        bucketsOf={(group) => sortedBuckets(group, bucketSort)}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        frame={{
          ariaLabel: 'Spend by supplier class', reportTitle: 'Spend by supplier class', pinned, onTogglePin: togglePinned,
          backLabel: 'Suppliers', backHref: '#/area/suppliers', eyebrow: 'Suppliers / report',
          availableFilters: ['company_code', 'posting_date'], dateSemantics: 'posting-date', from: view.from ?? '', to: view.to ?? '',
          companyLabel: companyScopeText(view.companies), onOpenCompanyPicker: openScopePicker,
          question: 'Which supplier groups account for spend?', tab, onTabChange: changeTab,
          explore: [
            { key: 'supplier-po-counts', label: 'Suppliers by PO count', href: '#/report/supplier-po-counts' },
            { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
          ],
        }}
      />
    );
  }

  return (
    <div className="supplier-classes">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Spend by supplier class"
        reportTitle="Spend by supplier class"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Suppliers"
        backHref="#/area/suppliers"
        eyebrow="Suppliers / report"
        definition={SUPPLIER_CLASSES_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Published coverage', text: coverage !== 'unavailable' ? coverage : 'Unavailable until the Invoiced summary loads' },
          { label: 'Currency basis', text: 'Document and Local bases are returned as separate groups by company and currency. The basis control selects the first returned group for that basis; amounts are never converted or combined.' },
          { label: originText(origin, 'Synthetic status', 'Data status'), text: originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP') },
        ]}
        availableFilters={['company_code', 'posting_date']}
        dateSemantics="posting-date"
        from={view.from ?? ''}
        to={view.to ?? ''}
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={summary?.version}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodControl={periodControl}
        basis={selectedGroup ? basisValue : undefined}
        onBasisChange={selectedGroup ? changeBasis : undefined}
        currencyModes={selectedGroup ? ['DOCUMENT', 'LOCAL'] : undefined}
        question="Which supplier groups account for spend?"
        explanation="Invoiced spend split into six exclusive supplier classes by company, basis and currency. Credits and reversals stay signed and unknown suppliers remain unclassified. Supplier-key mapping is not certified to SAP; amounts are never converted or combined across currencies."
        coverage={coverageInfo}
        scopeBar={(
          <>
            <AppliedScope view={view} summary={summary} coverage={coverage} />
            <EurSwitch value="company" available={Boolean(eurSummary.data)}
              reason={eurSummary.loading ? 'Checking whether EUR is available' : eurReason(eurSummary.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
            {windowControls('The dashboard scope and Invoiced summary still cover the full selection.')}
          </>
        )}
        tab={tab}
        onTabChange={changeTab}
        filterBar={filterBar}
        search={{
          label: 'Search loaded rows',
          value: search,
          onChange: setSearch,
          placeholder: 'Search loaded groups or supplier classes',
          hint: 'Searches only the groups and class buckets loaded on this page.',
        }}
        onClearFilters={search ? () => setSearch('') : undefined}
        chart={!loading && !error && summary && !spendError && selectedGroup
          ? <SupplierClassChart group={selectedGroup} buckets={selectedBuckets} effectiveDates={effectiveDates} />
          : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={summary ? <span className="tag">On-screen only</span> : undefined}
        explore={[
          { key: 'supplier-po-counts', label: 'Suppliers by PO count', href: '#/report/supplier-po-counts' },
          { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={(
          <>
            <span>Source: published invoices</span>
            {summary && <span>Data version {summary.version}</span>}
            <span>Read only · subject to reconciliation</span>
          </>
        )}
      />
    </div>
  );
}

export default { id: 'supplier-classes', title: 'Spend by supplier class', order: 120, area: 'suppliers', kind: 'report', Page };
