// The chain-level list behind the Down Payment Chains summary: every published chain of the live version,
// paged, with its separate period measures and Certified running total. Reads are pinned to the version the
// first page returned, so a publication mid-read withholds the rows instead of mixing two versions.
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { RowPartPager, useRowPart } from '../../row-parts.jsx';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import { parseSlice, routeTabToHashPart, serializeSlice } from '../../report-slice.js';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
  safeServiceMessage,
} from '../../service-state.js';
import { useEffect, useRef, useState } from 'react';
import { json, request, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, serverOrderBy, sortRows, sortValue } from '../../custom-sort.js';
import { IDENTITY, identityProblems } from './identity.js';
import { CHAIN_MEASURES, chainAmount, chainCount } from './present.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText, listText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { isExportBusy } from '../../export-limits.js';
import ChainListEur, { eurTotalsUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/down-payment-chains/';
const DPC_CHAIN_LIST_NOTES = notesFor('dpc-chain-list');
const PAGE_SIZE = 200;
// AUD-35: the chart draws the largest few chains per currency; the table has every row.
const CHART_BARS = 10;
const PINS_KEY = 'jod-pinned-reports';
const FIELDS = ['version', 'company_code', 'currency', 'chain_id', 'purchase_order', 'purchase_order_item',
  'vendor_code', 'flags', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
  'retention_held', 'paid', 'still_to_pay', 'contributing_row_keys'];
const FALLBACK_ORDER = 'company_code,currency,chain_id';
const SORT_OPTIONS = [
  { field: 'still_to_pay', direction: 'desc', label: 'Still to pay: highest first' },
  { field: 'still_to_pay', direction: 'asc', label: 'Still to pay: lowest first' },
  { field: 'certified_period', direction: 'desc', label: 'Certified this period: highest first' },
  { field: 'certified_period', direction: 'asc', label: 'Certified this period: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
  { field: 'chain_id', direction: 'asc', label: 'Chain: A–Z' },
];
const DEFAULT_SORT = { field: 'still_to_pay', direction: 'desc' };
const SORT_FIELDS = ['still_to_pay', 'certified_period', 'company_code', 'currency', 'chain_id'];
const SORT_FIELD_TYPES = {
  still_to_pay: 'amount', certified_period: 'amount', certified_running_total: 'amount',
  company_code: 'text', currency: 'text', chain_id: 'text',
};
const SORT_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
  { field: 'chain_id', direction: 'asc' },
];
const SERVER_TIE_FIELDS = ['company_code', 'currency', 'chain_id'];
const MEASURES = CHAIN_MEASURES;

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

function chainUrl(companies, skip, version, slice, sort) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  // A slice is one returned company and currency (both Chains fields), so Rows
  // re-queries the server with a $filter. Sorting is an allow-listed $orderby.
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const filter = slice
    ? `&$filter=${encodeURIComponent(`company_code eq ${literal(slice.company_code)} and currency eq ${literal(slice.currency)}`)}`
    : '';
  const order = serverOrderBy(sort, SORT_FIELDS, SERVER_TIE_FIELDS) || FALLBACK_ORDER;
  return `${SERVICE}Chains?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${FIELDS.join(',')}&$orderby=${encodeURIComponent(order)}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

function conflict(message) {
  return Object.assign(new Error(message), { code: 'VersionChanged' });
}

async function readPage(companies, skip, version, signal, slice, sort) {
  const response = await fetch(chainUrl(companies, skip, version, slice, sort), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error('The service returned an invalid chain response.');
  const rowVersion = version ?? value[0]?.version ?? null;
  if ((value.length && rowVersion === null) || value.some((row) => row.version !== rowVersion)) {
    throw conflict('Chain rows did not come from one known version.');
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function isVersionConflict(failure) {
  return isVersionChangedFailure(failure);
}

function TextValue({ value }) {
  if (value === null || value === undefined) return <span className="dpcl-missing">No value</span>;
  return <>{String(value)}</>;
}

function IdValue({ value }) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return <span className="dpcl-missing">No value</span>;
  }
  return <>{String(value)}</>;
}

function AmountValue({ value, iso, company, label }) {
  return <ReportNumber result={chainAmount(value, { iso, company, label })} />;
}

function CountValue({ value, label }) {
  return <ReportNumber result={chainCount(value, { label })} />;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function rowMatchesSearch(row, needle) {
  if (!needle) return true;
  return [
    ...IDENTITY.map((field) => row[field]),
    row.purchase_order, row.purchase_order_item, row.vendor_code, row.flags,
    ...MEASURES.map(([key]) => row[key]), row.contributing_row_keys,
  ].some((value) => String(value ?? '').toLowerCase().includes(needle));
}

function ChainTable({ rows }) {
  if (!rows.length) {
    return <ReportStatePanel state="no-activity" reason="No chain rows were returned for this company scope. Absence does not establish zero and does not show that nothing awaits release." />;
  }
  return <div className="dpcl-table-wrap" role="region" aria-label="Down Payment Chain List table" tabIndex="0"
    onKeyDown={scrollTableWithKeyboard}>
    <table className="dpcl-table">
      <caption className="visually-hidden">Exact returned chain rows with their period measures, separate Certified running total,
        flags and contributing segment keys</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th><th scope="col">Chain</th>
        <th scope="col">Purchase order</th><th scope="col">PO item</th><th scope="col">Supplier code</th>
        {MEASURES.map(([key, label]) => <th scope="col" key={key} className={key === 'certified_running_total' ? 'dpcl-running-head' : undefined}>{label}</th>)}
        <th scope="col">Flags</th><th scope="col">Row keys</th></tr></thead>
      <tbody>{rows.map((row, index) => <tr key={`${IDENTITY.map((field) => String(row[field])).join('|')}|${index}`}>
        <th scope="row"><IdValue value={row.company_code} /></th><td><IdValue value={row.currency} /></td>
        <td><IdValue value={row.chain_id} /></td><td><IdValue value={row.purchase_order} /></td>
        <td><IdValue value={row.purchase_order_item} /></td><td><IdValue value={row.vendor_code} /></td>
        {MEASURES.map(([key, label]) => <td className={`dpcl-number${key === 'certified_running_total' ? ' dpcl-running-cell' : ''}`} key={key}>
          <AmountValue value={row[key]} iso={row.currency} company={row.company_code} label={label} />
        </td>)}
        <td><details><summary>Show flags</summary><code>{row.flags === null || row.flags === undefined ? <TextValue value={row.flags} /> : listText(row.flags)}</code></details></td>
        <td><details><summary>Show row keys</summary><code><TextValue value={row.contributing_row_keys} /></code></details></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

// Bar widths only: the exact returned figure is what is shown and labelled;
// nothing is totalled or converted in the browser.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount ?? ''));
  if (!match) return null;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function sliceMatchesChain(slice, row) {
  return Boolean(slice) && row.company_code === slice.company_code && row.currency === slice.currency;
}

// Same trimmed-empty rule as identityProblems above: a whitespace-only
// company or currency is missing identity, so its bar must not slice the rows.
function hasSliceIdentity(row) {
  const blank = (value) => value === null || value === undefined || String(value).trim() === '';
  return !blank(row.company_code) && !blank(row.currency);
}

function CertifiedChart({ rows, slice, onSlice }) {
  const scale = Math.max(0, ...rows.map((row) => String(row.certified_period ?? '').split('.')[1]?.length ?? 0));
  const magnitudes = rows.map((row) => exactMagnitude(row.certified_period, scale));
  // Amounts in different currencies share no scale: each currency is its own
  // group, measured against its own largest figure (AUD-34).
  const groups = new Map();
  rows.forEach((row, index) => {
    const currency = row.currency ?? '—';
    const group = groups.get(currency) ?? { currency, max: 0n, items: [] };
    const value = magnitudes[index];
    const magnitude = value === null ? 0n : value < 0n ? -value : value;
    if (magnitude > group.max) group.max = magnitude;
    group.items.push({ row, index });
    groups.set(currency, group);
  });
  const size = (index) => {
    const value = magnitudes[index];
    return value === null ? -1n : value < 0n ? -value : value;
  };
  for (const group of groups.values()) {
    group.loaded = group.items.length;
    group.items = [...group.items]
      .sort((a, b) => (size(a.index) === size(b.index) ? a.index - b.index : size(a.index) > size(b.index) ? -1 : 1))
      .slice(0, CHART_BARS);
  }
  const width = (value, max) => {
    if (value === null || max <= 0n) return 0;
    const magnitude = value < 0n ? -value : value;
    return Number((magnitude * 5000n) / max) / 100;
  };
  return (
    <section className="dpcl-chart panel" aria-label="Certified this period by chain">
      <h2>Certified this period by chain</h2>
      <p className="dpcl-hint">Each bar is one returned chain figure, labelled with its exact value. Bars are compared only within one currency. At most the {CHART_BARS} largest loaded chains of a currency are drawn; the table has every row. Activate a bar to filter the rows to that company and currency on the server.</p>
      <div className="dpcl-chart-bars" role="group" aria-label="Certified this period bars by chain">
        {[...groups.values()].map(({ currency, max, items, loaded }) => (
          <div className="dpcl-chart-group" role="group" aria-label={`${currency} bars`} key={currency}>
            {groups.size > 1 && <h3>{currency}</h3>}
            {loaded > items.length && <p className="dpcl-hint">{currency}: the {items.length} largest of {loaded} loaded chains.</p>}
            {items.map(({ row, index }) => {
              const canSlice = hasSliceIdentity(row);
              const resolved = chainAmount(row.certified_period, {
                iso: row.currency, company: row.company_code, label: 'Certified this period',
              });
              const visible = resolved.ok ? resolved.display : resolved.stateWord;
              // Accessible name starts with the visible bar label and value
              // (label-content-name-mismatch); full company, currency, basis,
              // status and exact source follow, then the slice action.
              const barLabel = `${row.company_code ?? '—'} · ${row.currency ?? '—'} · ${row.chain_id ?? '—'} · ${visible}`;
              const ariaLabel = `${barLabel}, Certified this period. ${resolved.ariaLabel}.${canSlice ? ' Filter rows by this company and currency.' : ' Company or currency is missing, so this bar does not filter rows.'}`;
              return (
                <button
                  type="button"
                  className="dpcl-chart-bar"
                  key={`${IDENTITY.map((field) => String(row[field])).join('|')}|${index}`}
                  aria-label={ariaLabel}
                  aria-pressed={sliceMatchesChain(slice, row)}
                  title={ariaLabel}
                  onClick={() => { if (canSlice) onSlice({ company_code: row.company_code, currency: row.currency, label: `${row.company_code} · ${row.currency}` }); }}
                >
                  <span>{row.company_code} · {row.currency} · {row.chain_id}{' '}</span>
                  <span className="dpcl-chart-track" aria-hidden="true">
                    <span className={`dpcl-chart-fill${magnitudes[index] !== null && magnitudes[index] < 0n ? ' negative' : ''}`} style={{ width: `${width(magnitudes[index], max)}%` }} />
                  </span>
                  <span className="dpcl-chart-value">{visible}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}

function Exports({ companies, version, generation, onError, onStart }) {
  const exporting = useExportRun();
  async function download(format) {
    const started = generation;
    onStart();
    try {
      const response = await request(`${SERVICE}exportChains(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_down-payment-chains_v${version}.${format}`);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      onError(failure, started);
    }
  }
  return <div className="dpcl-exports" role="group" aria-label="Export Down Payment Chain List">
    <span>Chains</span>
    <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>CSV</button>
    <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Excel</button>
    {exporting.status}
  </div>;
}

function groupSliceFromRoute(routeSlice) {
  const parsed = parseSlice(typeof routeSlice === 'string' ? routeSlice : '');
  if (!parsed.company || !parsed.currency) return null;
  return { company_code: parsed.company, currency: parsed.currency, label: `${parsed.company} · ${parsed.currency}` };
}

function groupSliceToRoute(slice) {
  if (!slice || !slice.company_code || !slice.currency) return null;
  return serializeSlice({ company: slice.company_code, currency: slice.currency }) || null;
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('down-payment-chains');
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState(null);
  const [identity, setIdentity] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSliceState] = useState(() => groupSliceFromRoute(routeSlice));
  const [search, setSearch] = useState('');
  const [sortChoice, setSortChoice] = useState(() => sortValue(DEFAULT_SORT.field, DEFAULT_SORT.direction));
  const [pinned, togglePinned] = usePinned('dpc-chain-list');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const sort = parseSortValue(sortChoice, SORT_OPTIONS, DEFAULT_SORT);
  const sortKey = sortValue(sort.field, sort.direction);
  const preferences = useReportNumberPreferences();
  // Group EUR can be chosen only when the server has it, so document currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurRead = useEurRead(eurTotalsUrl(view), eurReload);
  // Nothing published for the selection is said as such, not as a failed check.
  const eurTotals = eurRead.error?.code === 'SourceNotPublished' ? { ...eurRead, error: EUR_NOTHING_PUBLISHED } : eurRead;

  useEffect(() => {
    const next = routeTabOf(routeTab);
    setTab(next ?? 'overview');
  }, [routeTab]);

  useEffect(() => {
    setSliceState(groupSliceFromRoute(routeSlice));
  }, [routeSlice]);

  function applySlice(next, nextTab = tab) {
    setSliceState(next);
    onRouteState?.({ tab: routeTabToHashPart(nextTab), slice: groupSliceToRoute(next) });
  }

  function changeTab(next) {
    const normalized = routeTabOf(next);
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: groupSliceToRoute(slice) });
  }

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setFailure(null); setIdentity(null); setLoadingMore(false);
    // In Group EUR nothing in document currency is read or shown.
    if (groupEur) return undefined;
    readPage(view.companies, 0, null, controller.signal, slice, sort).then((result) => {
      if (controller.signal.aborted) return;
      setIdentity(identityProblems(result.rows));
      setData(result);
    }).catch((error) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(error)) generationRef.current += 1;
        setFailure({ error, kind: 'load' }); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice, sortKey, groupEur]);

  // A conflict or an unpublished source withdraws the loaded rows and the exports. Any other export failure keeps
  // the rows that were loaded from this version, so a failed download cannot hide a valid list.
  function handleError(error, kind, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(error) || isUnpublishedFailure(error)) {
      generationRef.current += 1;
      controllerRef.current?.abort();
      setData(null);
    }
    setFailure({ error, kind });
  }

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data || data.version === null || !data.more || loadingMore || !controller || controller.signal.aborted) return;
    const started = generationRef.current;
    setLoadingMore(true); setFailure(null);
    try {
      const next = await readPage(view.companies, data.rows.length, data.version, controller.signal, slice, sort);
      if (controller.signal.aborted || started !== generationRef.current) return;
      const rows = [...data.rows, ...next.rows];
      setIdentity(identityProblems(rows));
      setData((current) => (!current || current.version !== next.version
        ? current : { ...current, rows, more: next.more }));
      // Show the part where the rows just loaded begin.
      rowsPart.showRow(data.rows.length);
    } catch (error) {
      if (!controller.signal.aborted) handleError(error, 'page', started);
    } finally {
      if (!controller.signal.aborted && started === generationRef.current) setLoadingMore(false);
    }
  }

  function refresh() { generationRef.current += 1; setReload((value) => value + 1); }

  const unpublished = isUnpublishedFailure(failure?.error);
  const versionChanged = isVersionConflict(failure?.error);
  const failureKind = failure ? classifyServiceFailure(failure.error) : null;
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const versionLine = data ? <p className="dpcl-version">{data.version === null
    ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
    : `Data version ${data.version} · first page bounded to ${PAGE_SIZE} rows`}</p> : null;
  const countLine = data ? <p className="dpcl-count">{data.rows.length
    ? `${data.rows.length} chain${data.rows.length === 1 ? '' : 's'} currently loaded; not a total.`
    : 'No rows currently loaded; absence does not establish zero.'}</p> : null;
  const identityLine = identity && (identity.missing.length > 0 || identity.duplicates.length > 0) ? <p role="status" className="dpcl-warning">
    The service returned rows without a complete, unique chain identity
    {identity.missing.length ? ` (${identity.missing.length} row${identity.missing.length === 1 ? '' : 's'} missing
      ${[...new Set(identity.missing)].join('; ')})` : ''}
    {identity.duplicates.length ? ` (repeated chain${identity.duplicates.length === 1 ? '' : 's'} ${identity.duplicates.join(', ')})` : ''}.
    The rows are shown as returned; the list may be incomplete or mixed.
  </p> : null;
  const tableHint = <p className="dpcl-table-hint">On narrow screens, focus the table and use the arrow keys to reach every column.</p>;
  const needle = search.trim().toLowerCase();
  const sortedRows = data ? sortRows(data.rows, sort, SORT_FIELD_TYPES, SORT_TIE_BREAKERS) : [];
  const shownRows = sortedRows.filter((row) => rowMatchesSearch(row, needle));
  const searchActive = needle !== '';
  const partKey = [data?.version, sortKey, needle, slice?.company_code, slice?.currency].join('|');
  const overviewPart = useRowPart(shownRows.slice(0, PAGE_SIZE), partKey);
  const rowsPart = useRowPart(shownRows, partKey);
  // One shared state panel, rendered at the top of the active panel only, so
  // loading, not published, version changed, denied, page or export failure
  // stay distinct and each carries a way to recover. Version changes and
  // unpublished sources withdraw rows; paging/export failures keep loaded rows.
  const denied = failureKind === 'access-denied' || failureKind === 'sign-in';
  const refusedState = failureKind === 'sign-in' ? 'sign-in' : 'denied';
  const sourceFacts = {
    id: 'published down payments',
    version: data?.version ?? undefined,
    dateBasis: 'FY2025 DPC activity (1 January to 31 December 2025)',
  };
  let status = null;
  if (unpublished) {
    status = (
      <>
        <ReportStatePanel
          state="unpublished"
          title="Not published for this selection"
          reason={`Missing publication is not an empty result and does not mean zero. Down Payment Chain List has no active publication for this company scope. This publication status is shared with the Down Payment Chains summary.`}
          source={{ id: sourceFacts.id }}
        />
        {failure.kind !== 'load' && <button type="button" onClick={refresh}>Refresh list</button>}
      </>
    );
  } else if (failure) {
    if (denied) {
      status = <ReportStatePanel state={refusedState} />;
    } else {
      const reason = versionChanged
        ? 'The publication version changed while this chain list was loading, paging, or exporting. Previous rows and export actions are withheld.'
        : failure.kind === 'export'
          ? `The export failed: ${safeServiceMessage(failure.error, 'the export failed')}. The rows loaded from this version remain displayed.`
          : failure.kind === 'page'
            ? `The next page of chains could not be loaded: ${safeServiceMessage(failure.error, 'the next page could not be loaded')}. The rows already loaded remain displayed.`
            : failureMessageFor(failure.error, 'The chain list');
      const retry = failure.kind === 'export' ? () => setFailure(null) : refresh;
      status = (
        <ReportStatePanel
          state="error"
          title={versionChanged ? 'The publication version changed' : undefined}
          reason={reason}
          source={sourceFacts}
          onRetry={retry}
          retryLabel={versionChanged ? 'Refresh list' : failure.kind === 'export' ? 'Dismiss' : 'Retry list'}
        />
      );
    }
  } else if (!data) {
    status = <ReportStatePanel state="loading" skeleton="panel" />;
  }

  const truncatedPanel = data && data.more ? (
    <ReportStatePanel
      state="truncated"
      reason={`${data.rows.length} chain${data.rows.length === 1 ? '' : 's'} loaded from version ${data.version ?? 'unknown'}; not a total. More chains are available.`}
      nextStep={tab === 'rows' ? 'Use More chains to load the next page at the same version.' : 'Open Rows to load the next page.'}
      source={sourceFacts}
    />
  ) : null;

  const overview = (
    <>
      {status}
      {data && <>
        {versionLine}
        {countLine}
        {identityLine}
        {truncatedPanel}
        {tableHint}
        <SortByControl
          idPrefix="dpc-chain-list-sort"
          label="Sort chains by"
          value={sortChoice}
          onChange={setSortChoice}
          options={SORT_OPTIONS}
        />
        <ChainTable rows={overviewPart.rows} />
        <RowPartPager part={overviewPart} noun="Chains" />
        {searchActive && shownRows.length === 0 && data.rows.length > 0 && (
          <ReportStatePanel state="no-match" reason="No loaded rows match this loaded-row search." />
        )}
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && <>
        {versionLine}
        {countLine}
        {identityLine}
        {truncatedPanel}
        {tableHint}
        <SortByControl
          idPrefix="dpc-chain-list-sort"
          label="Sort chains by"
          value={sortChoice}
          onChange={setSortChoice}
          options={SORT_OPTIONS}
        />
        <ChainTable rows={rowsPart.rows} />
        <RowPartPager part={rowsPart} noun="Chains" />
        {data.version !== null && data.more && <button className="dpcl-more" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading chains…' : 'More chains'}</button>}
        {loadingMore && <ReportStatePanel state="loading" skeleton="row" />}
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null && data.rows.length > 0 ? <>
        <p className="dpcl-hint">Exports cover the full company scope. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={data.version}
          generation={generationRef.current} onStart={() => setFailure(null)}
          onError={(error, started) => handleError(error, 'export', started)} />
      </> : data ? <ReportStatePanel state="unsupported" reason="Exports are available when chain rows with a row version are loaded for this scope." /> : null}
    </>
  );

  let serviceState;
  if (unpublished) serviceState = 'unpublished';
  else if (versionChanged) serviceState = 'version-changed';
  else if (failure) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const returnedCompanies = data ? [...new Set(data.rows.map((row) => row.company_code).filter((code) => code !== null && code !== undefined && String(code).trim() !== ''))] : [];
  const coverageInfo = data && data.rows.length > 0 ? {
    reporting: returnedCompanies.length,
    total: totalCompanies ?? undefined,
    note: 'Chains are shown for the applied company scope at one publication version; no date field is carried on chain rows.',
    items: returnedCompanies.map((code) => {
      const companyRows = data.rows.filter((row) => row.company_code === code);
      return {
        code,
        state: 'ready',
        stateLabel: 'Published',
        detail: `${companyRows.length} chain${companyRows.length === 1 ? '' : 's'} loaded`,
      };
    }),
  } : undefined;

  const figure = data ? (
    <div className="dpcl-figure">
      <p className="eyebrow">Chains loaded</p>
      <p className="dpcl-figure-big"><CountValue value={String(shownRows.length)} label="Chain rows loaded" /></p>
      <p className="muted">
        {searchActive ? `of ${data.rows.length} loaded chain rows matching the search` : 'published chain rows loaded in this version; not a total'}
      </p>
      <p className="muted">Certified figures stay with each chain row. Certified this period and Certified running total are separate.</p>
    </div>
  ) : null;

  const resultCount = data ? (
    searchActive
      ? `${shownRows.length} of ${data.rows.length} loaded chain row${data.rows.length === 1 ? '' : 's'} match the loaded-row search`
      : `${data.rows.length} chain row${data.rows.length === 1 ? '' : 's'} loaded from version ${data.version ?? 'unknown'}${data.more ? ' (more available)' : ''}`
  ) : null;
  const exportAction = data && data.version !== null && data.rows.length > 0
    ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
    : data ? <span className="tag">Export unavailable</span> : null;

  const calculation = [
    ...calculationLines(DPC_CHAIN_LIST_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  if (groupEur) {
    return (
      <ChainListEur
        view={view}
        totals={eurTotals}
        reload={eurReload}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onExports={() => changeTab('exports')}
        frame={{
          ariaLabel: 'Down Payment Chain List', reportTitle: 'Down Payment Chain List', pinned, onTogglePin: togglePinned,
          backLabel: 'Projects & Margins', backHref: '#/area/projects', eyebrow: 'Projects & subcontracts / report',
          availableFilters: ['company_code'], dateSemantics: 'none', periodLabel: 'Dates not applied',
          companyLabel: companyScopeText(view.companies), onOpenCompanyPicker: openScopePicker,
          question: 'Which contracts explain the balance?', tab, onTabChange: changeTab,
          explore: [
            { key: 'down-payment-summary', label: 'Down Payment Chains', href: '#/report/down-payment-summary' },
            { key: 'committed', label: 'Committed', href: '#/report/committed' },
          ],
        }}
      />
    );
  }

  return (
    <>
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Down Payment Chain List"
        reportTitle="Down Payment Chain List"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Projects & Margins"
        backHref="#/area/projects"
        eyebrow="Projects & subcontracts / report"
        definition={DPC_CHAIN_LIST_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Chain identity', text: 'Rows are keyed by company_code, currency and chain_id; missing or non-unique identities are flagged and still shown.' },
          { label: 'Dates and currency', text: 'No date applies to the dashboard range. Document currency, separate per company and currency. Group EUR is converted by the server and has its own view.' },
          { label: originText(origin, 'Synthetic status', 'Data status'), text: originText(origin, 'Synthetic list · source mapping unverified · not reconciled or certified to SAP', 'Source mapping unverified · not reconciled or certified to SAP') },
        ]}
        availableFilters={['company_code', 'currency']}
        dateSemantics="none"
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={data && data.version !== null ? data.version : undefined}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodLabel="Dates not applied"
        question="Which contracts explain the balance?"
        explanation="One row per published down payment chain with its seven period measures, separate Certified running total, flags and contributing keys. Rows are keyed by full chain identity; missing fields stay marked rather than inferred."
        coverage={coverageInfo}
        scopeBar={(
          <section className="dpcl-intro scopeband panel" aria-label="Applied scope">
            <p className="dpcl-synthetic">{originText(origin, 'Synthetic list · source mapping unverified · not reconciled or certified to SAP', 'Source mapping unverified · not reconciled or certified to SAP')}</p>
            <p>Dashboard dates ({dates}) are not applied. Each row is one published chain of the live version, with its own
              period measures; the Certified running total is shown separately and is not added to them.</p>
            <p>Supplier codes are shown. Supplier and company names follow the role rule and are not requested by this list.</p>
            <p>Applied company scope: <strong>{companies}</strong></p>
            <EurSwitch value="document" available={Boolean(eurTotals.data)} allowCompany={false} allowDocument
              reason={eurTotals.loading ? 'Checking whether EUR is available' : eurReason(eurTotals.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
          </section>
        )}
        tab={tab}
        onTabChange={changeTab}
        slice={slice}
        onSliceChange={(next) => applySlice(next)}
        sliceLabel={slice?.label}
        search={{
          label: 'Search loaded rows',
          value: search,
          onChange: setSearch,
          placeholder: 'Search loaded chains',
          hint: 'Searches only the chain rows already loaded on this page; the service has no free-text search contract.',
        }}
        onClearFilters={(searchActive || slice) ? () => { setSearch(''); applySlice(null); } : undefined}
        chart={data && shownRows.length > 0
          ? <CertifiedChart rows={shownRows} slice={slice}
            onSlice={(next) => { setTab('rows'); applySlice(next, 'rows'); }} />
          : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={[
          { key: 'down-payment-summary', label: 'Down Payment Chains', href: '#/report/down-payment-summary' },
          { key: 'committed', label: 'Committed', href: '#/report/committed' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: published down payments · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published down payments · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'dpc-chain-list', title: 'Down Payment Chain List', order: 81, area: 'projects', kind: 'report', Page };
