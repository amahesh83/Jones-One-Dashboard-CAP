import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
  safeServiceMessage,
} from '../../service-state.js';
import { useEffect, useRef, useState } from 'react';
import { json, request, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, serverOrderBy, sortRows, sortValue } from '../../custom-sort.js';
import { parseSlice, routeTabToHashPart, serializeSlice } from '../../report-slice.js';
import {
  COVERAGE_COUNTS, DPC_ACTIVITY_LABEL, DPC_NOT_CLOSING, DIAGNOSTIC_AMOUNTS, MEASURES,
  coverageDatesFor, dpcAmount, dpcCount,
} from './present.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText, searchable } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { isExportBusy } from '../../export-limits.js';
import DownPaymentEur, { eurTotalsUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/down-payment-chains/';
const DOWN_PAYMENT_SUMMARY_NOTES = notesFor('down-payment-summary');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COLUMNS = {
  Coverage: ['version', 'company_code', 'period_from', 'period_through', 'running_from', 'running_through', 'chain_rows', 'document_rows', 'segment_rows'],
  Groups: ['version', 'company_code', 'currency', 'certified_period', 'certified_running_total', 'awaiting_release', 'released', 'payable',
    'retention_held', 'paid', 'still_to_pay', 'reconciliation_verdict', 'awaiting_ledger', 'awaiting_control', 'awaiting_difference',
    'awaiting_verdict', 'retention_ledger', 'retention_control', 'retention_difference', 'retention_verdict', 'contributing_row_keys'],
};
const COVERAGE_SORT_OPTIONS = [
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'chain_rows', direction: 'desc', label: 'Chains: highest first' },
  { field: 'chain_rows', direction: 'asc', label: 'Chains: lowest first' },
  { field: 'document_rows', direction: 'desc', label: 'Documents: highest first' },
  { field: 'document_rows', direction: 'asc', label: 'Documents: lowest first' },
  { field: 'segment_rows', direction: 'desc', label: 'Segments: highest first' },
  { field: 'segment_rows', direction: 'asc', label: 'Segments: lowest first' },
];
const COVERAGE_DEFAULT_SORT = { field: 'company_code', direction: 'asc' };
const COVERAGE_SORT_FIELDS = ['company_code', 'chain_rows', 'document_rows', 'segment_rows'];
const COVERAGE_FIELD_TYPES = {
  company_code: 'text', chain_rows: 'numeric', document_rows: 'numeric', segment_rows: 'numeric',
  period_from: 'date', period_through: 'date', running_from: 'date', running_through: 'date',
};
const COVERAGE_TIE_BREAKERS = [{ field: 'company_code', direction: 'asc' }];
const GROUP_SORT_OPTIONS = [
  { field: 'still_to_pay', direction: 'desc', label: 'Still to pay: highest first' },
  { field: 'still_to_pay', direction: 'asc', label: 'Still to pay: lowest first' },
  { field: 'certified_period', direction: 'desc', label: 'Certified this period: highest first' },
  { field: 'certified_period', direction: 'asc', label: 'Certified this period: lowest first' },
  { field: 'certified_running_total', direction: 'desc', label: 'Certified running total: highest first' },
  { field: 'certified_running_total', direction: 'asc', label: 'Certified running total: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
];
const GROUP_DEFAULT_SORT = { field: 'still_to_pay', direction: 'desc' };
const GROUP_SORT_FIELDS = ['still_to_pay', 'certified_period', 'certified_running_total', 'company_code', 'currency'];
const GROUP_FIELD_TYPES = {
  still_to_pay: 'amount', certified_period: 'amount', certified_running_total: 'amount',
  company_code: 'text', currency: 'text',
};
const GROUP_TIE_BREAKERS = [
  { field: 'company_code', direction: 'asc' },
  { field: 'currency', direction: 'asc' },
];
const SORT_FIELDS = { Coverage: COVERAGE_SORT_FIELDS, Groups: GROUP_SORT_FIELDS };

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

function listUrl(entity, companies, skip, version, slice, sort) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const fallback = entity === 'Coverage' ? 'company_code' : 'company_code,currency';
  const ties = entity === 'Coverage' ? ['company_code'] : ['company_code', 'currency'];
  const order = serverOrderBy(sort, SORT_FIELDS[entity], ties) || fallback;
  // A slice is one returned group (company and currency are Groups fields), so
  // Rows re-queries Groups on the server with a $filter. Coverage is never filtered.
  const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const filter = slice && entity === 'Groups'
    ? `&$filter=${encodeURIComponent(`company_code eq ${literal(slice.company_code)} and currency eq ${literal(slice.currency)}`)}`
    : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=${encodeURIComponent(order)}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readPage(entity, companies, skip, version, signal, slice, sort) {
  const response = await fetch(listUrl(entity, companies, skip, version, slice, sort), { signal });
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

async function readSnapshot(companies, signal, slice, sorts) {
  let coverage = await readPage('Coverage', companies, 0, null, signal, slice, sorts.Coverage);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, slice, sorts.Groups);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, slice, sorts.Groups);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, slice, sorts.Coverage);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and groups did not come from the same snapshot.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return isVersionChangedFailure(failure);
}

// Dates and identifiers stay verbatim text; every amount and count goes
// through the shared typed exact renderer.
function TextValue({ value }) {
  if (value === null || value === undefined) return <span className="dpc-missing">No value</span>;
  return <>{String(value)}</>;
}

function IdValue({ value }) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return <span className="dpc-missing">No value</span>;
  }
  return <>{String(value)}</>;
}

function AmountValue({ value, iso, company, effectiveDates, label }) {
  const result = dpcAmount(value, { iso, company, effectiveDates, label });
  return <ReportNumber result={result} />;
}

function CountValue({ value, label }) {
  const result = dpcCount(value, { label });
  return <ReportNumber result={result} />;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function TableWrap({ label, children }) {
  return <div className="dpc-table-wrap" role="region" aria-label={label} tabIndex="0" onKeyDown={scrollTableWithKeyboard}>{children}</div>;
}

function CoverageTable({ rows }) {
  if (!rows.length) {
    return <ReportStatePanel state="no-activity" reason="No coverage rows were returned for this company scope; no period or running-total window is available." />;
  }
  return <TableWrap label="Down Payment Chains coverage table">
    <table className="dpc-table">
      <caption className="visually-hidden">Down Payment Chains source coverage and returned period and running-total windows</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Period from</th><th scope="col">Period through</th>
        <th scope="col">Running from</th><th scope="col">Running through</th>
        {COVERAGE_COUNTS.map(([, label]) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.company_code}>
        <th scope="row"><IdValue value={row.company_code} /></th>
        <td><TextValue value={datedText(row.period_from)} /></td><td><TextValue value={datedText(row.period_through)} /></td>
        <td><TextValue value={datedText(row.running_from)} /></td><td><TextValue value={datedText(row.running_through)} /></td>
        {COVERAGE_COUNTS.map(([key, label]) => <td className="dpc-number" key={key}>
          <CountValue value={row[key]} label={label} />
        </td>)}
      </tr>)}</tbody>
    </table>
  </TableWrap>;
}

function AmountTable({ rows, coverageRows }) {
  if (!rows.length) {
    return <ReportStatePanel state="no-activity" reason="No group rows were returned for this company scope; an absent group does not establish a zero amount." />;
  }
  return <TableWrap label="Down Payment Chains amounts table">
    <table className="dpc-table">
      <caption className="visually-hidden">Exact returned period measures and separate Certified running total by company and currency</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th>
        {MEASURES.map(([key, label]) => <th scope="col" key={key} className={key === 'certified_running_total' ? 'dpc-running-head' : undefined}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => {
        const dates = coverageDatesFor(coverageRows, row.company_code);
        return <tr key={`${row.company_code}|${row.currency}`}>
          <th scope="row"><IdValue value={row.company_code} /></th>
          <td><IdValue value={row.currency} /></td>
          {MEASURES.map(([key, label]) => <td className={`dpc-number${key === 'certified_running_total' ? ' dpc-running-cell' : ''}`} key={key}>
            <AmountValue value={row[key]} iso={row.currency} company={row.company_code}
              effectiveDates={dates} label={label} />
          </td>)}
        </tr>;
      })}</tbody>
    </table>
  </TableWrap>;
}

function DiagnosticsTable({ rows, coverageRows }) {
  if (!rows.length) return null;
  return <TableWrap label="Down Payment Chains reconciliation diagnostics table">
    <table className="dpc-table">
      <caption className="visually-hidden">Returned reconciliation verdicts, ledger controls, differences, and contributing row keys by company and currency</caption>
      <thead><tr><th scope="col">Company</th><th scope="col">Currency</th><th scope="col">Reconciliation verdict</th>
        <th scope="col">Awaiting ledger</th><th scope="col">Awaiting control</th><th scope="col">Awaiting difference</th>
        <th scope="col">Awaiting verdict</th><th scope="col">Retention ledger</th><th scope="col">Retention control</th>
        <th scope="col">Retention difference</th><th scope="col">Retention verdict</th><th scope="col">Contributing row keys</th></tr></thead>
      <tbody>{rows.map((row) => {
        const dates = coverageDatesFor(coverageRows, row.company_code);
        const diagnostic = Object.fromEntries(DIAGNOSTIC_AMOUNTS.map(([key]) => [key, row[key]]));
        return <tr key={`${row.company_code}|${row.currency}`}>
          <th scope="row"><IdValue value={row.company_code} /></th>
          <td><IdValue value={row.currency} /></td>
          <td><TextValue value={row.reconciliation_verdict} /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.awaiting_ledger} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Awaiting ledger" /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.awaiting_control} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Awaiting control" /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.awaiting_difference} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Awaiting difference" /></td>
          <td><TextValue value={row.awaiting_verdict} /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.retention_ledger} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Retention ledger" /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.retention_control} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Retention control" /></td>
          <td className="dpc-number"><AmountValue value={diagnostic.retention_difference} iso={row.currency} company={row.company_code} effectiveDates={dates} label="Retention difference" /></td>
          <td><TextValue value={row.retention_verdict} /></td>
          <td><details><summary>Show row keys</summary><code><TextValue value={row.contributing_row_keys} /></code></details></td>
        </tr>;
      })}</tbody>
    </table>
  </TableWrap>;
}

// Bar widths only: the exact returned figure is what is shown and labelled;
// nothing is totalled or converted in the browser.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount ?? ''));
  if (!match) return null;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function sliceMatchesGroup(slice, row) {
  return Boolean(slice) && row.company_code === slice.company_code && row.currency === slice.currency;
}

// Same trimmed-empty rule as identityProblems: a whitespace-only company or
// currency is missing identity, so its bar must not slice the rows.
function hasSliceIdentity(row) {
  const blank = (value) => value === null || value === undefined || String(value).trim() === '';
  return !blank(row.company_code) && !blank(row.currency);
}

function CertifiedChart({ groups, coverageRows, slice, onSlice }) {
  const scale = Math.max(0, ...groups.map((row) => String(row.certified_period ?? '').split('.')[1]?.length ?? 0));
  const magnitudes = groups.map((row) => exactMagnitude(row.certified_period, scale));
  const max = magnitudes.reduce((largest, value) => {
    if (value === null) return largest;
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);
  const width = (value) => {
    if (value === null || max <= 0n) return 0;
    const magnitude = value < 0n ? -value : value;
    return Number((magnitude * 5000n) / max) / 100;
  };
  return (
    <section className="dpc-chart panel" aria-label="Certified this period by company and currency">
      <h2>Certified this period by company and currency</h2>
      <p className="dpc-hint">Each bar is one returned group figure, labelled with its exact value. Activate a bar to filter the rows to that company and currency on the server.</p>
      <div className="dpc-chart-bars" role="group" aria-label="Certified this period bars by company and currency">
        {groups.map((row, index) => {
          const canSlice = hasSliceIdentity(row);
          const resolved = dpcAmount(row.certified_period, {
            iso: row.currency,
            company: row.company_code,
            effectiveDates: coverageDatesFor(coverageRows, row.company_code),
            label: 'Certified this period',
          });
          const visible = resolved.ok ? resolved.display : resolved.stateWord;
          // Accessible name starts with the visible bar label and value
          // (label-content-name-mismatch); the full company, currency, basis,
          // dates, status and exact source follow, then the slice action.
          const barLabel = `${row.company_code ?? '—'} · ${visible}`;
          const ariaLabel = `${barLabel}, Certified this period. ${resolved.ariaLabel}.${canSlice ? ' Filter rows by this company and currency.' : ' Company or currency is missing, so this bar does not filter rows.'}`;
          return (
            <button
              type="button"
              className="dpc-chart-bar"
              key={`${row.company_code}|${row.currency}`}
              aria-label={ariaLabel}
              aria-pressed={sliceMatchesGroup(slice, row)}
              title={ariaLabel}
              onClick={() => { if (canSlice) onSlice({ company_code: row.company_code, currency: row.currency, label: `${row.company_code} · ${row.currency}` }); }}
            >
              <span>{row.company_code} · </span>
              <span className="dpc-chart-track" aria-hidden="true">
                <span className={`dpc-chart-fill${magnitudes[index] !== null && magnitudes[index] < 0n ? ' negative' : ''}`} style={{ width: `${width(magnitudes[index])}%` }} />
              </span>
              <span className="dpc-chart-value">{visible}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Exports({ companies, version, generation, onError }) {
  const exporting = useExportRun();
  async function download(entity, format) {
    const startedGeneration = generation;
    const functionName = entity === 'Coverage' ? 'exportCoverage' : 'exportGroups';
    try {
      const response = await request(`${SERVICE}${functionName}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_down-payment-chains-${entity.toLowerCase()}_v${version}.${format}`);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      onError(failure, startedGeneration);
    }
  }
  return <div className="dpc-exports">
    {['Coverage', 'Groups'].map((entity) => <div role="group" aria-label={`Export Down Payment Chains ${entity.toLowerCase()}`} key={entity}>
      <span>{entity}</span><button type="button" disabled={exporting.running([entity, 'csv'])} onClick={() => exporting.run([entity, 'csv'], () => download(entity, 'csv'))}>CSV</button>
      <button type="button" disabled={exporting.running([entity, 'xlsx'])} onClick={() => exporting.run([entity, 'xlsx'], () => download(entity, 'xlsx'))}>Excel</button>
    </div>)}
    {exporting.status}
  </div>;
}

function rowMatchesSearch(row, needle) {
  if (!needle) return true;
  return Object.values(row).some((value) => searchable(value).includes(needle));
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
  const [error, setError] = useState(null);
  const [errorScope, setErrorScope] = useState('load');
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSliceState] = useState(() => groupSliceFromRoute(routeSlice));
  const [search, setSearch] = useState('');
  const [coverageSortChoice, setCoverageSortChoice] = useState(() => sortValue(COVERAGE_DEFAULT_SORT.field, COVERAGE_DEFAULT_SORT.direction));
  const [groupSortChoice, setGroupSortChoice] = useState(() => sortValue(GROUP_DEFAULT_SORT.field, GROUP_DEFAULT_SORT.direction));
  const [pinned, togglePinned] = usePinned('down-payment-summary');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const coverageSort = parseSortValue(coverageSortChoice, COVERAGE_SORT_OPTIONS, COVERAGE_DEFAULT_SORT);
  const groupSort = parseSortValue(groupSortChoice, GROUP_SORT_OPTIONS, GROUP_DEFAULT_SORT);
  const sortKey = `${sortValue(coverageSort.field, coverageSort.direction)}|${sortValue(groupSort.field, groupSort.direction)}`;
  const sorts = { Coverage: coverageSort, Groups: groupSort };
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
    setData(null); setError(null); setErrorScope('load'); setLoading(null);
    // In Group EUR nothing in document currency is read or shown.
    if (groupEur) return undefined;
    readSnapshot(view.companies, controller.signal, slice, sorts).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure) || isUnpublishedFailure(failure)) generationRef.current += 1;
        setError(failure); setErrorScope('load'); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice, sortKey, groupEur]);

  function handleError(failure, generation = generationRef.current, scope = 'export') {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(failure) || isUnpublishedFailure(failure)) {
      generationRef.current += 1;
      controllerRef.current?.abort();
      setData(null);
    }
    setError(failure);
    setErrorScope(scope);
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const coverage = entity === 'Coverage'; const rows = coverage ? data.coverage : data.groups;
    if (!(coverage ? data.coverageMore : data.groupsMore)) return;
    setLoading(entity); setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal, slice,
        coverage ? coverageSort : groupSort);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return coverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
    } catch (failure) {
      if (!controller.signal.aborted) handleError(failure, generationRef.current, 'page');
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function refresh() {
    generationRef.current += 1;
    setError(null);
    setErrorScope('load');
    setReload((value) => value + 1);
  }
  const versionChanged = isVersionConflict(error);
  const unpublished = isUnpublishedFailure(error);
  const failureKind = error ? classifyServiceFailure(error) : null;
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const versionLine = data ? <p className="dpc-version">{data.version === null
    ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
    : `Data version ${data.version}`}</p> : null;
  const tableHint = <p className="dpc-table-hint">On narrow screens, focus each table and use the arrow keys to reach every column.</p>;
  const needle = search.trim().toLowerCase();
  const sortedCoverage = data
    ? sortRows(data.coverage, coverageSort, COVERAGE_FIELD_TYPES, COVERAGE_TIE_BREAKERS) : [];
  const sortedGroups = data
    ? sortRows(data.groups, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : [];
  const shownCoverage = sortedCoverage.filter((row) => rowMatchesSearch(row, needle));
  const shownGroups = sortedGroups.filter((row) => rowMatchesSearch(row, needle));
  const searchActive = needle !== '';

  // One shared state panel, rendered at the top of the active panel only, so
  // loading, not published, version changed, denied, export/page failure stay
  // distinct and each carries a way to recover. Unavailable states show no
  // values; loaded rows stay visible only for paging/export failures.
  const exportedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const sourceFacts = {
    id: 'published down payments',
    version: data?.version ?? undefined,
    dateBasis: DPC_ACTIVITY_LABEL,
    coverage: data && data.coverage.length
      ? `${datedText(data.coverage[0]?.period_from ?? '?')} to ${datedText(data.coverage[0]?.period_through ?? '?')}`
      : undefined,
  };
  const denied = failureKind === 'access-denied' || failureKind === 'sign-in';
  const refusedState = failureKind === 'sign-in' ? 'sign-in' : 'denied';
  let status = null;
  if (unpublished) {
    status = (
      <>
        <ReportStatePanel
          state="unpublished"
          title="Not published for this selection"
          reason="Missing publication is not an empty result and does not mean zero. Down Payment Chains has no active publication for this company scope. This publication status is shared with the Down Payment Chain List."
          source={{ id: sourceFacts.id }}
        />
        {errorScope !== 'load' && <button type="button" onClick={refresh}>Refresh summary</button>}
      </>
    );
  } else if (error) {
    if (denied) {
      status = <ReportStatePanel state={refusedState} />;
    } else {
      const reason = versionChanged
        ? 'The publication version changed while this summary was loading, paging, or exporting. Previous values and export actions are withheld.'
        : errorScope === 'export'
          ? `Down Payment Chains summary export failed: ${safeServiceMessage(error, 'the export failed')}. Current values remain displayed.`
          : failureMessageFor(error, 'Down Payment Chains summary');
      status = (
        <ReportStatePanel
          state="error"
          title={versionChanged ? 'The publication version changed' : undefined}
          reason={reason}
          source={sourceFacts}
          onRetry={refresh}
          retryLabel={versionChanged ? 'Refresh summary' : 'Retry summary'}
        />
      );
    }
  } else if (!data) {
    status = <ReportStatePanel state="loading" skeleton="panel" />;
  }

  const overview = (
    <>
      {status}
      {data && <>
        {versionLine}
        {data.version === null && (
          <ReportStatePanel
            state="partial"
            reason="Row version missing for this empty scope; publication state and versioned exports are unknown."
          />
        )}
        {tableHint}
        <section className="dpc-section" aria-labelledby="dpc-coverage-heading">
          <div className="dpc-heading"><h2 id="dpc-coverage-heading">Coverage</h2></div>
          <SortByControl
            idPrefix="dpc-coverage-sort"
            label="Sort coverage rows by"
            value={coverageSortChoice}
            onChange={setCoverageSortChoice}
            options={COVERAGE_SORT_OPTIONS}
          />
          <CoverageTable rows={shownCoverage.slice(0, PAGE_SIZE)} />
        </section>
        <section className="dpc-section" aria-labelledby="dpc-groups-heading">
          <div className="dpc-heading"><h2 id="dpc-groups-heading">Groups by company and currency</h2></div>
          <SortByControl
            idPrefix="dpc-groups-sort"
            label="Sort group rows by"
            value={groupSortChoice}
            onChange={setGroupSortChoice}
            options={GROUP_SORT_OPTIONS}
          />
          <h3 className="dpc-subheading">Period measures and Certified running total</h3>
          <AmountTable rows={shownGroups.slice(0, PAGE_SIZE)} coverageRows={data.coverage} />
          {shownGroups.length > 0 && <><h3 className="dpc-subheading">Reconciliation diagnostics</h3><p className="dpc-hint">Unavailable controls and differences remain unavailable; they are not zero. Verdicts and contributing source keys are returned diagnostics.</p>
            <DiagnosticsTable rows={shownGroups.slice(0, PAGE_SIZE)} coverageRows={data.coverage} /></>}
        </section>
      </>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && <>
        {versionLine}
        {data.version === null && (
          <ReportStatePanel
            state="partial"
            reason="Row version missing for this empty scope; publication state and versioned exports are unknown."
          />
        )}
        {tableHint}
        <section className="dpc-section" aria-labelledby="dpc-coverage-heading">
          <div className="dpc-heading"><h2 id="dpc-coverage-heading">Coverage</h2>
            {data.version !== null && data.coverageMore && <button className="dpc-more" type="button" onClick={() => loadMore('Coverage')} disabled={!!loading}>
              {loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
          </div>
          <SortByControl
            idPrefix="dpc-coverage-sort"
            label="Sort coverage rows by"
            value={coverageSortChoice}
            onChange={setCoverageSortChoice}
            options={COVERAGE_SORT_OPTIONS}
          />
          <CoverageTable rows={shownCoverage} />
        </section>
        <section className="dpc-section" aria-labelledby="dpc-groups-heading">
          <div className="dpc-heading"><h2 id="dpc-groups-heading">Groups by company and currency</h2>
            {data.version !== null && data.groupsMore && <button className="dpc-more" type="button" onClick={() => loadMore('Groups')} disabled={!!loading}>
              {loading === 'Groups' ? 'Loading groups…' : 'More groups'}</button>}
          </div>
          <SortByControl
            idPrefix="dpc-groups-sort"
            label="Sort group rows by"
            value={groupSortChoice}
            onChange={setGroupSortChoice}
            options={GROUP_SORT_OPTIONS}
          />
          <h3 className="dpc-subheading">Period measures and Certified running total</h3>
          <AmountTable rows={shownGroups} coverageRows={data.coverage} />
          {shownGroups.length > 0 && <><h3 className="dpc-subheading">Reconciliation diagnostics</h3><p className="dpc-hint">Unavailable controls and differences remain unavailable; they are not zero. Verdicts and contributing source keys are returned diagnostics.</p>
            <DiagnosticsTable rows={shownGroups} coverageRows={data.coverage} /></>}
        </section>
        {loading && <ReportStatePanel state="loading" skeleton="row" />}
      </>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? <>
        <p className="dpc-hint">Exports cover the full company scope. A Rows slice does not change the export.</p>
        <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />
      </> : data ? <ReportStatePanel state="unsupported" reason="Exports are available when a row version was returned for this scope. Without a row version, publication status and versioned exports are unknown." /> : null}
    </>
  );

  let serviceState;
  if (unpublished) serviceState = 'unpublished';
  else if (isVersionConflict(error)) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const returnedCompanies = data && data.version !== null
    ? [...new Set([...data.coverage, ...data.groups].map((row) => row.company_code).filter((code) => code !== null && code !== undefined && String(code).trim() !== ''))]
    : [];
  const coverageInfo = data ? (data.version === null ? {
    note: 'No row version was returned for this empty company scope; publication status is unknown.',
    items: [],
  } : {
    reporting: returnedCompanies.length,
    total: totalCompanies ?? undefined,
    note: 'Coverage period_from to period_through and running_from to running_through are shown per company. Certified running total stays separate from the period measures.',
    items: returnedCompanies.map((code) => {
      const row = data.coverage.find((item) => item.company_code === code);
      return {
        code,
        state: row ? 'ready' : 'partial',
        stateLabel: row ? 'Published' : 'Coverage row not returned',
        detail: row
          ? `Period ${datedText(row.period_from)} to ${datedText(row.period_through)} · Running ${datedText(row.running_from)} to ${datedText(row.running_through)}`
          : 'Measures returned; coverage windows unknown',
      };
    }),
  }) : undefined;

  const figure = data ? (
    <div className="dpc-figure">
      <p className="eyebrow">FY2025 activity · Certified this period</p>
      {data.groups.length === 1 ? (() => {
        const only = data.groups[0];
        const dates = coverageDatesFor(data.coverage, only.company_code);
        return (
          <>
            <p className="dpc-figure-big">
              <AmountValue value={only.certified_period} iso={only.currency} company={only.company_code}
                effectiveDates={dates} label="Certified this period" />
            </p>
            <p className="muted">
              {only.company_code} · Certified running total (separate; never added to the period measures):{' '}
              <AmountValue value={only.certified_running_total} iso={only.currency} company={only.company_code}
                effectiveDates={dates} label="Certified running total" />
            </p>
          </>
        );
      })() : (
        <>
          <p className="dpc-figure-big">
            <CountValue value={String(data.groups.length)} label="Published company/currency groups" />
          </p>
          <p className="muted">published company/currency group{data.groups.length === 1 ? '' : 's'} returned. No combined total is calculated.</p>
        </>
      )}
      <p className="muted">FY2025 activity (1 January to 31 December 2025), not a balance at 31 December 2025. Certified this period and Certified running total are separate; amounts stay separate by company and currency.</p>
    </div>
  ) : null;

  const resultCount = data ? [
    `${shownCoverage.length}${searchActive ? ` of ${data.coverage.length}` : ''} coverage row${shownCoverage.length === 1 ? '' : 's'} loaded${data.coverageMore ? ' (more available)' : ''}`,
    `${shownGroups.length}${searchActive ? ` of ${data.groups.length}` : ''} company/currency group row${shownGroups.length === 1 ? '' : 's'} loaded${data.groupsMore ? ' (more available)' : ''}`,
  ].join(' · ') : null;
  const exportAction = data && data.version !== null
    ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
    : data ? <span className="tag">Export unavailable</span> : null;

  const calculation = [
    ...calculationLines(DOWN_PAYMENT_SUMMARY_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  if (groupEur) {
    return (
      <DownPaymentEur
        view={view}
        totals={eurTotals}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onExports={() => changeTab('exports')}
        frame={{
          ariaLabel: 'Down Payment Chains summary', reportTitle: 'Down Payment Chains', pinned, onTogglePin: togglePinned,
          backLabel: 'Projects & Margins', backHref: '#/area/projects', eyebrow: 'Projects & subcontracts / report',
          availableFilters: ['company_code'], dateSemantics: 'none', periodLabel: 'Dates not applied',
          companyLabel: companyScopeText(view.companies), onOpenCompanyPicker: openScopePicker,
          question: 'How much certified work is still unpaid?', tab, onTabChange: changeTab,
          explore: [{ key: 'dpc-chain-list', label: 'Down Payment Chain List', href: '#/report/dpc-chain-list' }],
        }}
      />
    );
  }

  return (
    <>
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Down Payment Chains summary"
        reportTitle="Down Payment Chains"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Projects & Margins"
        backHref="#/area/projects"
        eyebrow="Projects & subcontracts / report"
        definition={DOWN_PAYMENT_SUMMARY_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Activity window', text: `${DPC_ACTIVITY_LABEL}; ${DPC_NOT_CLOSING}. A closing balance needs a verified SAP opening balance and is out of scope for this report.` },
          { label: 'Coverage windows', text: 'Coverage returns period_from to period_through and running_from to running_through per company; the snapshot version pins Coverage, Groups and exports.' },
          { label: 'Currency basis', text: 'Document currency, separate per company and currency; no basis column. Group EUR is converted by the server and has its own view.' },
          { label: originText(origin, 'Synthetic status', 'Data status'), text: originText(origin, 'Synthetic summary · source mapping unverified · not reconciled or certified to SAP', 'Source mapping unverified · not reconciled or certified to SAP') },
        ]}
        availableFilters={['company_code', 'currency']}
        dateSemantics="none"
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={data && data.version !== null ? data.version : undefined}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodLabel="Dates not applied"
        question="How much certified work is still unpaid?"
        explanation="FY2025 down payment chain activity (1 January to 31 December 2025), not a closing balance: seven signed period measures by company and document currency (certified this period, awaiting release, released, payable, retention held, paid, still to pay), with the Certified running total reported separately and never added. Dates are not taken from the dashboard; the coverage windows and publication version are shown."
        coverage={coverageInfo}
        scopeBar={(
          <section className="dpc-intro scopeband panel" aria-label="Applied scope">
            <p className="dpc-synthetic">{originText(origin, 'Synthetic summary · source mapping unverified · not reconciled or certified to SAP', 'Source mapping unverified · not reconciled or certified to SAP')}</p>
            <p>FY2025 activity: 1 January to 31 December 2025. This is activity in that window, not a balance at 31 December 2025 and not a forecast.</p>
            <p>Dashboard dates ({dates}) are not applied. Coverage shows the returned period and Certified running-total windows.</p>
            <p>Certified this period and Certified running total are separate; the running total is not added to the seven period measures. Amounts stay separate by company and currency.</p>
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
          placeholder: 'Search loaded coverage and group rows',
          hint: 'Searches only the coverage and group rows already loaded on this page; the service has no free-text search contract.',
        }}
        onClearFilters={(searchActive || slice) ? () => { setSearch(''); applySlice(null); } : undefined}
        chart={data && data.groups.length > 0
          ? <CertifiedChart groups={shownGroups.slice(0, PAGE_SIZE)} coverageRows={data.coverage} slice={slice} onSlice={(next) => { setTab('rows'); applySlice(next, 'rows'); }} />
          : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={[
          { key: 'dpc-chain-list', label: 'Down Payment Chain List', href: '#/report/dpc-chain-list' },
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

export default { id: 'down-payment-summary', title: 'Down Payment Chains — FY2025 activity', order: 80, area: 'projects', kind: 'report', Page };
