import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { resolveReportValue } from '../../report-values.js';
import { ReportNumber, useReportNumberPreferences } from '../../report-values.jsx';
// The Invoice Timing page inside ReportFrame: the applied scope, the coverage
// chart, the coverage/results tables and the exports on their own tab.
//
// Slice drill-down: clicking a company sets a slice of that company. Company
// is a field on both Coverage and Groups, so both entities re-query the server
// with a $filter (company_code eq ...) under the same version pinning as
// before. Clearing the slice restores the unfiltered queries — the URLs with
// no slice are exactly the ones this page called before ReportFrame. No other
// dimension is offered as a slice; rows are never filtered in the browser and
// counts are never summed here. Exports always cover the full company scope.
import { useEffect, useRef, useState } from 'react';
import { json, request, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../custom-sort-control.jsx';
import { parseSortValue, serverOrderBy, sortRows, sortValue } from '../../custom-sort.js';
import { parseSlice, serializeSlice } from '../../report-slice.js';
import styles from './styles.js';
import {
  dayPreferences,
  TIMING_EXPORT_DISCLOSURE,
  timingFailureInfo,
  timingValueProps,
} from './view.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { dated } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { isExportBusy } from '../../export-limits.js';
import { EurNoAmounts, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/invoice-timing/';
const TIMING_NOTES = notesFor('invoice-timing');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COLUMNS = {
  Coverage: ['version', 'company_code', 'loaded_at', 'source_invoice_count', 'pair_rows', 'ambiguous_invoices'],
  Groups: ['version', 'company_code', 'metric_revision', 'definition', 'status', 'measured', 'unknown',
    'ambiguous_invoices', 'median_days', 'exception_count', 'earliest_exception_days', 'latest_exception_days'],
};
const COVERAGE_SORT_OPTIONS = [
  { field: 'source_invoice_count', direction: 'desc', label: 'Source invoices: highest first' },
  { field: 'source_invoice_count', direction: 'asc', label: 'Source invoices: lowest first' },
  { field: 'pair_rows', direction: 'desc', label: 'Date-pair rows: highest first' },
  { field: 'pair_rows', direction: 'asc', label: 'Date-pair rows: lowest first' },
  { field: 'ambiguous_invoices', direction: 'desc', label: 'Ambiguous invoices: highest first' },
  { field: 'ambiguous_invoices', direction: 'asc', label: 'Ambiguous invoices: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
];
const COVERAGE_DEFAULT_SORT = { field: 'source_invoice_count', direction: 'desc' };
const COVERAGE_SORT_FIELDS = ['source_invoice_count', 'pair_rows', 'ambiguous_invoices', 'company_code'];
const COVERAGE_FIELD_TYPES = {
  source_invoice_count: 'numeric', pair_rows: 'numeric', ambiguous_invoices: 'numeric', company_code: 'text', loaded_at: 'date',
};
const COVERAGE_TIE_BREAKERS = [{ field: 'company_code', direction: 'asc' }];
const GROUP_SORT_OPTIONS = [
  { field: 'measured', direction: 'desc', label: 'Measured: highest first' },
  { field: 'measured', direction: 'asc', label: 'Measured: lowest first' },
  { field: 'median_days', direction: 'desc', label: 'Median days: highest first' },
  { field: 'median_days', direction: 'asc', label: 'Median days: lowest first' },
  { field: 'exception_count', direction: 'desc', label: 'Exceptions: highest first' },
  { field: 'exception_count', direction: 'asc', label: 'Exceptions: lowest first' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'status', direction: 'asc', label: 'Status: A–Z' },
];
const GROUP_DEFAULT_SORT = { field: 'measured', direction: 'desc' };
const GROUP_SORT_FIELDS = ['measured', 'median_days', 'exception_count', 'company_code', 'status'];
const GROUP_FIELD_TYPES = {
  measured: 'numeric', unknown: 'numeric', ambiguous_invoices: 'numeric', median_days: 'amount',
  exception_count: 'numeric', earliest_exception_days: 'numeric', latest_exception_days: 'numeric',
  company_code: 'text', status: 'text',
};
const GROUP_TIE_BREAKERS = [{ field: 'company_code', direction: 'asc' }];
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

// With no company the URL is unchanged; a slice adds one company predicate.
// Sorting is an allow-listed server $orderby with company_code as the stable tie-break.
function listUrl(entity, companies, skip, version, company, sort) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = company
    ? `&$filter=${encodeURIComponent(`company_code eq '${String(company).replaceAll("'", "''")}'`)}`
    : '';
  const order = serverOrderBy(sort, SORT_FIELDS[entity], ['company_code']) || 'company_code';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS[entity].join(',')}&$orderby=${encodeURIComponent(order)}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readPage(entity, companies, skip, version, signal, company, sort) {
  const response = await fetch(listUrl(entity, companies, skip, version, company, sort), { signal });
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

async function readSnapshot(companies, signal, company, sorts) {
  let coverage = await readPage('Coverage', companies, 0, null, signal, company, sorts.Coverage);
  let version = coverage.version;
  let groups;
  if (version !== null) {
    groups = await readPage('Groups', companies, 0, version, signal, company, sorts.Groups);
  } else {
    groups = await readPage('Groups', companies, 0, null, signal, company, sorts.Groups);
    version = groups.version;
    if (version !== null) coverage = await readPage('Coverage', companies, 0, version, signal, company, sorts.Coverage);
  }
  if ((coverage.version !== null && coverage.version !== version)
    || (groups.version !== null && groups.version !== version)) {
    throw Object.assign(new Error('Coverage and results did not come from the same snapshot.'), { code: 'VersionChanged' });
  }
  return { version, coverage: coverage.rows, coverageMore: coverage.more, groups: groups.rows, groupsMore: groups.more };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function valueText(value) {
  return value === null ? 'Not available' : value === undefined ? 'Not returned' : String(value);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CountValue({ value, label, company, status }) {
  const preferences = useReportNumberPreferences();
  const props = timingValueProps(value, { kind: 'count', label, company, status });
  return <ReportNumber {...props} preferences={preferences} />;
}

function DaysValue({ value, label, company, status }) {
  const preferences = useReportNumberPreferences();
  const props = timingValueProps(value, { kind: 'days', label, company, status });
  return <ReportNumber {...props} preferences={dayPreferences(preferences)} />;
}

function CoverageTable({ rows, onOpenRow, emptyMessage }) {
  if (!rows.length) return <ReportStatePanel state="empty" title="No matching data" reason={emptyMessage ?? 'No coverage rows were returned for this company scope; coverage is unknown, not zero.'} />;
  return <>
    <p className="invoice-timing-hint">The source count is shown separately from paired rows and unscored ambiguous invoices. Source invoices are the coverage denominator.</p>
    <div className="invoice-timing-table-wrap" role="region" aria-label="Invoice Timing coverage table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="invoice-timing-table">
        <caption className="visually-hidden">Invoice Timing publication coverage by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Data loaded at</th><th scope="col">Source invoices</th>
          <th scope="col">Date-pair rows</th><th scope="col">Ambiguous multi-receipt invoices</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${row.company_code}|${index}`}>
          <th scope="row">
            <button
              type="button"
              className="linkish invoice-timing-row-open"
              onClick={() => onOpenRow({ kind: 'Coverage', row })}
            >
              {row.company_code}
            </button>
          </th><td>{valueText(dated(row.loaded_at))}</td>
          <td className="invoice-timing-number"><CountValue value={row.source_invoice_count} label="Source invoices" company={row.company_code} /></td>
          <td className="invoice-timing-number"><CountValue value={row.pair_rows} label="Date-pair rows" company={row.company_code} /></td>
          <td className="invoice-timing-number"><CountValue value={row.ambiguous_invoices} label="Ambiguous multi-receipt invoices" company={row.company_code} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function GroupsTable({ rows, onOpenRow, emptyMessage }) {
  if (!rows.length) return <ReportStatePanel state="empty" title="No matching data" reason={emptyMessage ?? 'No timing results were returned for this company scope; empty results do not establish a zero lag or count.'} />;
  return <>
    <p className="invoice-timing-hint">Ambiguous multi-receipt invoices are counted separately and never scored. Negative exceptions and both signed extremes are shown as returned. No average of company averages is calculated.</p>
    <div className="invoice-timing-table-wrap" role="region" aria-label="Invoice Timing results table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
      <table className="invoice-timing-table">
        <caption className="visually-hidden">Invoice Timing measurements, unknowns, ambiguity and signed exceptions by company</caption>
        <thead><tr><th scope="col">Company</th><th scope="col">Metric revision</th><th scope="col">Definition</th><th scope="col">Status</th>
          <th scope="col">Measured</th><th scope="col">Unknown</th><th scope="col">Ambiguous multi-receipt invoices</th>
          <th scope="col">Median days</th><th scope="col">Negative exceptions</th><th scope="col">Earliest exception (days)</th>
          <th scope="col">Latest exception (days)</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={`${row.company_code}|${index}`}>
          <th scope="row">
            <button
              type="button"
              className="linkish invoice-timing-row-open"
              onClick={() => onOpenRow({ kind: 'Groups', row })}
            >
              {row.company_code}
            </button>
          </th><td>{row.metric_revision}</td><td className="invoice-timing-definition">{row.definition}</td>
          <td>{row.status}</td>
          <td className="invoice-timing-number"><CountValue value={row.measured} label="Measured" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><CountValue value={row.unknown} label="Unknown" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><CountValue value={row.ambiguous_invoices} label="Ambiguous multi-receipt invoices" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><DaysValue value={row.median_days} label="Median days" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><CountValue value={row.exception_count} label="Negative exceptions" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><DaysValue value={row.earliest_exception_days} label="Earliest exception (days)" company={row.company_code} status={row.status} /></td>
          <td className="invoice-timing-number"><DaysValue value={row.latest_exception_days} label="Latest exception (days)" company={row.company_code} status={row.status} /></td>
        </tr>)}</tbody>
      </table>
    </div>
  </>;
}

function RowDrawer({ selected, onClose }) {
  const { kind, row } = selected;
  const facts = kind === 'Coverage' ? [
    ['Company', row.company_code ?? '—'],
    ['Data loaded at', valueText(dated(row.loaded_at))],
    ['Source invoices', <CountValue value={row.source_invoice_count} label="Source invoices" company={row.company_code} />],
    ['Date-pair rows', <CountValue value={row.pair_rows} label="Date-pair rows" company={row.company_code} />],
    ['Ambiguous multi-receipt invoices', <CountValue value={row.ambiguous_invoices} label="Ambiguous multi-receipt invoices" company={row.company_code} />],
  ] : [
    ['Company', row.company_code ?? '—'],
    ['Metric revision', row.metric_revision ?? '—'],
    ['Definition', row.definition ?? '—'],
    ['Status', row.status ?? '—'],
    ['Measured', <CountValue value={row.measured} label="Measured" company={row.company_code} status={row.status} />],
    ['Unknown', <CountValue value={row.unknown} label="Unknown" company={row.company_code} status={row.status} />],
    ['Ambiguous multi-receipt invoices', <CountValue value={row.ambiguous_invoices} label="Ambiguous multi-receipt invoices" company={row.company_code} status={row.status} />],
    ['Median days', <DaysValue value={row.median_days} label="Median days" company={row.company_code} status={row.status} />],
    ['Negative exceptions', <CountValue value={row.exception_count} label="Negative exceptions" company={row.company_code} status={row.status} />],
    ['Earliest exception (days)', <DaysValue value={row.earliest_exception_days} label="Earliest exception (days)" company={row.company_code} status={row.status} />],
    ['Latest exception (days)', <DaysValue value={row.latest_exception_days} label="Latest exception (days)" company={row.company_code} status={row.status} />],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Invoice Timing company</p>
          <h2>{row.company_code}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3>{kind === 'Coverage' ? 'Coverage facts' : 'Result facts'}</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        <p className="invoice-timing-drawer-note">Values are shown exactly as returned for this company. Unknown values stay unknown, never zero; nothing is totalled or averaged here.</p>
      </div>
    </>
  );
}

function TimingChart({ rows, slice, onSlice }) {
  const preferences = useReportNumberPreferences();
  if (!rows.length) {
    return (
      <section className="report-chart panel" aria-label="Invoice Timing by company chart">
        <div className="report-chart-head"><div><h2>Source invoices by company</h2>
          <p className="muted">Counts only; no amounts or currency basis.</p></div></div>
        <ReportStatePanel state="empty" title="No matching data" reason="No coverage rows were returned for this company scope; coverage is unknown, not zero." />
      </section>
    );
  }
  const results = rows.map((row) => ({
    source: resolveReportValue(String(row.source_invoice_count ?? ''), {
      role: 'count', company: row.company_code, label: 'Source invoices', preferences,
    }),
    pairs: resolveReportValue(String(row.pair_rows ?? ''), {
      role: 'count', company: row.company_code, label: 'Date-pair rows', preferences,
    }),
    ambiguous: resolveReportValue(String(row.ambiguous_invoices ?? ''), {
      role: 'count', company: row.company_code, label: 'Ambiguous multi-receipt invoices', preferences,
    }),
  }));
  const counts = rows.map((row) => Math.max(0, Number(row.source_invoice_count) || 0));
  const max = Math.max(1, ...counts);
  return (
    <section className="report-chart panel" aria-label="Invoice Timing by company chart">
      <div className="report-chart-head"><div><h2>Source invoices by company</h2>
        <p className="muted">Counts only; no amounts or currency basis. Select a company to re-query Coverage and results on the server.</p></div></div>
      <div className="report-chart-bars" role="group" aria-label="Source invoices by company bars">
        {rows.map((row, index) => {
          const active = Boolean(slice) && slice.company_code === row.company_code;
          const source = results[index].source;
          const pairs = results[index].pairs;
          const ambiguous = results[index].ambiguous;
          const sourceText = source.ok ? source.display : source.stateWord;
          const pairsText = pairs.ok ? pairs.display : pairs.stateWord;
          const ambiguousText = ambiguous.ok ? ambiguous.display : ambiguous.stateWord;
          const ariaLabel = `Filter rows: company ${row.company_code}, source invoices ${sourceText}, date-pair rows ${pairsText}, ambiguous multi-receipt invoices ${ambiguousText}. ${source.ok ? source.ariaLabel : source.stateWord}. Selecting this company re-queries Coverage and results on the server.`;
          const width = Math.min(100, Math.round((counts[index] / max) * 10000) / 100);
          return (
            <button
              type="button"
              key={row.company_code}
              className={`rank insightBar report-chart-bar${active ? ' active' : ''}`}
              aria-pressed={active}
              title={ariaLabel}
              onClick={() => onSlice({ company_code: row.company_code, label: row.company_code })}
            >
              <span>{row.company_code}</span>
              <span className="report-chart-bar-track" aria-hidden="true">
                <i style={{ width: `${width}%` }} />
              </span>
              <b>{sourceText} source invoices</b>
              <span className="visually-hidden"> — {ariaLabel}</span>
            </button>
          );
        })}
      </div>
      <p className="report-chart-note muted">Selecting a company filters both Coverage and results; counts and days are never totalled or averaged across companies. Ambiguous invoices are unscored, never counted as zero.</p>
    </section>
  );
}

function AppliedScope({ view, data, groupEur, onGroupEurChange }) {
  const companies = companyScopeText(view.companies);
  const dates = view.from && view.to ? `${dated(view.from)} to ${dated(view.to)}` : 'no dashboard dates selected';
  return (
    <section className="invoice-timing-applied-scope scopeband panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p>The dashboard date range ({dates}) is not applied to this report. The data load time appears in Coverage.</p>
      <p className="invoice-timing-scope-basis">Currency basis: none; this report counts invoices and days, separately by company.</p>
      <EurNoAmounts value={groupEur} onChange={onGroupEurChange} />
      <p>{data
        ? (data.version === null
          ? 'No row version was returned for this company scope; publication status and versioned exports are unknown.'
          : `Data version ${data.version}`)
        : 'Data version —'}</p>
      <p><strong>Data loaded:</strong> {data && data.coverage.length
        ? data.coverage.map((row, index) => <span key={`${row.company_code}|${index}`} data-loaded-at={dated(row.loaded_at) || undefined}>
          {index ? '; ' : ''}{row.company_code} loaded at {valueText(dated(row.loaded_at))}</span>)
        : '—'}</p>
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
      await save(response, `jod_invoice-timing-${entity.toLowerCase()}_v${version}.${format}`);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      onError(failure, startedGeneration);
    }
  }
  return <div className="invoice-timing-exports">
    {['Coverage', 'Groups'].map((entity) => <div role="group" aria-label={`Export Invoice Timing ${entity.toLowerCase()}`} key={entity}>
      <span>{entity === 'Groups' ? 'Results' : 'Coverage'}</span>
      <button type="button" disabled={exporting.running([entity, 'csv'])} onClick={() => exporting.run([entity, 'csv'], () => download(entity, 'csv'))}>CSV</button>
      <button type="button" disabled={exporting.running([entity, 'xlsx'])} onClick={() => exporting.run([entity, 'xlsx'], () => download(entity, 'xlsx'))}>Excel</button>
    </div>)}
    {exporting.status}
  </div>;
}

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

function sliceFromRoute(routeSlice) {
  const parsed = parseSlice(routeSlice ?? '');
  return parsed.company ? { company_code: parsed.company, label: parsed.company } : null;
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('invoice-timing');
  const preferences = useReportNumberPreferences();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [slice, setSlice] = useState(() => sliceFromRoute(routeSlice));
  const [selectedRow, setSelectedRow] = useState(null);
  const [search, setSearch] = useState('');
  const [coverageSortChoice, setCoverageSortChoice] = useState(() => sortValue(COVERAGE_DEFAULT_SORT.field, COVERAGE_DEFAULT_SORT.direction));
  const [groupSortChoice, setGroupSortChoice] = useState(() => sortValue(GROUP_DEFAULT_SORT.field, GROUP_DEFAULT_SORT.direction));
  const [pinned, togglePinned] = usePinned('invoice-timing');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const generationRef = useRef(0);
  const lastRouteRef = useRef({ tab: routeTabOf(routeTab), slice: routeSlice ?? null });
  const coverageSort = parseSortValue(coverageSortChoice, COVERAGE_SORT_OPTIONS, COVERAGE_DEFAULT_SORT);
  const groupSort = parseSortValue(groupSortChoice, GROUP_SORT_OPTIONS, GROUP_DEFAULT_SORT);
  const sortKey = `${sortValue(coverageSort.field, coverageSort.direction)}|${sortValue(groupSort.field, groupSort.direction)}`;
  const sorts = { Coverage: coverageSort, Groups: groupSort };

  useEffect(() => {
    const nextTab = routeTabOf(routeTab);
    const nextSlice = routeSlice ?? null;
    const previous = lastRouteRef.current;
    if (previous.tab === nextTab && previous.slice === nextSlice) return;
    lastRouteRef.current = { tab: nextTab, slice: nextSlice };
    setTab(nextTab ?? 'overview');
    setSlice(sliceFromRoute(nextSlice));
    setSelectedRow(null);
  }, [routeTab, routeSlice]);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null); setError(null); setLoading(null);
    readSnapshot(view.companies, controller.signal, slice?.company_code ?? null, sorts).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        if (isVersionConflict(failure)) generationRef.current += 1;
        setError(failure); setData(null);
      }
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice?.company_code, sortKey]);

  function handleError(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    if (isVersionConflict(failure)) generationRef.current += 1;
    setError(failure);
    if (isVersionConflict(failure)) {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  async function loadMore(entity) {
    const controller = controllerRef.current;
    if (!data || data.version === null || loading || !controller || controller.signal.aborted) return;
    const coverage = entity === 'Coverage';
    const rows = coverage ? data.coverage : data.groups;
    if (!(coverage ? data.coverageMore : data.groupsMore)) return;
    setLoading(entity); setError(null);
    try {
      const next = await readPage(entity, view.companies, rows.length, data.version, controller.signal,
        slice?.company_code ?? null, coverage ? coverageSort : groupSort);
      if (!controller.signal.aborted) setData((current) => {
        if (!current || current.version !== next.version) return current;
        return coverage
          ? { ...current, coverage: [...current.coverage, ...next.rows], coverageMore: next.more }
          : { ...current, groups: [...current.groups, ...next.rows], groupsMore: next.more };
      });
    } catch (failure) {
      if (!controller.signal.aborted) handleError(failure);
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  function refresh() {
    generationRef.current += 1;
    setReload((value) => value + 1);
  }

  function updateRoute(nextTab, nextSlice) {
    const normalizedTab = routeTabOf(nextTab);
    const normalizedSlice = nextSlice?.company_code
      ? { company_code: String(nextSlice.company_code), label: String(nextSlice.company_code) }
      : null;
    const serialized = normalizedSlice ? (serializeSlice({ company: normalizedSlice.company_code }) || null) : null;
    const previous = lastRouteRef.current;
    if (previous.tab === normalizedTab && previous.slice === serialized) return;
    lastRouteRef.current = { tab: normalizedTab, slice: serialized };
    setTab(normalizedTab ?? 'overview');
    setSlice(normalizedSlice);
    onRouteState?.({ tab: normalizedTab, slice: serialized });
  }

  function applySlice(next) {
    updateRoute('rows', next);
    setSelectedRow(null);
  }

  function onSliceChange(next) {
    setSelectedRow(null);
    updateRoute(tab, next);
  }

  function changeTab(next) {
    updateRoute(next, slice);
  }

  const versionChanged = isVersionConflict(error);
  const failureInfo = timingFailureInfo(error);
  // One shared state panel, rendered at the top of the active panel only:
  // loading reserves space; unpublished, stale, denied and error stay distinct.
  const status = failureInfo ? (
    <ReportStatePanel
      {...failureInfo}
      onRetry={failureInfo.state === 'error' ? refresh : undefined}
      retryLabel="Retry report"
    >
      {failureInfo.state === 'stale' && (
        <button type="button" className="btn ghost sm" onClick={refresh}>Refresh report</button>
      )}
    </ReportStatePanel>
  ) : !data ? (
    <ReportStatePanel state="loading" skeleton="panel" />
  ) : null;

  const needle = search.trim().toLowerCase();
  const matches = (row) => !needle || [
    row.company_code, row.loaded_at, dated(row.loaded_at), row.metric_revision, row.definition, row.status,
    row.source_invoice_count, row.pair_rows, row.unknown, row.measured, row.ambiguous_invoices,
    row.median_days, row.exception_count, row.earliest_exception_days, row.latest_exception_days,
  ].some((value) => String(value ?? '').toLowerCase().includes(needle));
  const sortedCoverage = data
    ? sortRows(data.coverage, coverageSort, COVERAGE_FIELD_TYPES, COVERAGE_TIE_BREAKERS) : [];
  const sortedGroups = data
    ? sortRows(data.groups, groupSort, GROUP_FIELD_TYPES, GROUP_TIE_BREAKERS) : [];
  const shownCoverage = sortedCoverage.filter(matches);
  const shownGroups = sortedGroups.filter(matches);

  const loadedAtValues = data ? [...new Set(data.coverage
    .map((row) => row.loaded_at).filter((value) => value !== null && value !== undefined && value !== ''))] : [];
  const asOfDescription = loadedAtValues.length === 1
    ? dated(loadedAtValues[0])
    : 'load time per company (Coverage)';
  const coverageSection = (showMore) => (
    <section className="invoice-timing-section" aria-labelledby="invoice-timing-coverage-heading">
      <div className="invoice-timing-heading"><h2 id="invoice-timing-coverage-heading">Coverage</h2>
        {showMore && data.version !== null && data.coverageMore && <button className="invoice-timing-more" type="button"
          onClick={() => loadMore('Coverage')} disabled={!!loading}>{loading === 'Coverage' ? 'Loading coverage…' : 'More coverage'}</button>}
      </div>
      <SortByControl
        idPrefix="timing-coverage-sort"
        label="Sort coverage rows by"
        value={coverageSortChoice}
        onChange={setCoverageSortChoice}
        options={COVERAGE_SORT_OPTIONS}
      />
      <CoverageTable rows={shownCoverage} onOpenRow={setSelectedRow}
        emptyMessage={data.coverage.length > 0 && needle ? 'No loaded coverage rows match this loaded-row search.' : undefined} />
    </section>
  );
  const groupsSection = (showMore) => (
    <section className="invoice-timing-section" aria-labelledby="invoice-timing-results-heading">
      <div className="invoice-timing-heading"><h2 id="invoice-timing-results-heading">Measured results</h2>
        {showMore && data.version !== null && data.groupsMore && <button className="invoice-timing-more" type="button"
          onClick={() => loadMore('Groups')} disabled={!!loading}>{loading === 'Groups' ? 'Loading results…' : 'More results'}</button>}
      </div>
      <SortByControl
        idPrefix="timing-groups-sort"
        label="Sort results rows by"
        value={groupSortChoice}
        onChange={setGroupSortChoice}
        options={GROUP_SORT_OPTIONS}
      />
      <GroupsTable rows={shownGroups} onOpenRow={setSelectedRow}
        emptyMessage={data.groups.length > 0 && needle ? 'No loaded result rows match this loaded-row search.' : undefined} />
    </section>
  );

  const overview = (
    <>
      {status}
      <div className="invoice-timing-intro">
        <p className="invoice-timing-synthetic">{originText(origin, 'Synthetic publication · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</p>
      </div>
      {data && coverageSection(false)}
      {data && groupsSection(false)}
      {data && (data.coverageMore || data.groupsMore) && (
        <button type="button" className="invoice-timing-more" onClick={() => changeTab('rows')}>View full rows tables</button>
      )}
      {loading && <p role="status" className="invoice-timing-status">Loading more {loading.toLowerCase()} rows…</p>}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && coverageSection(true)}
      {data && groupsSection(true)}
      {loading && <p role="status" className="invoice-timing-status">Loading more {loading.toLowerCase()} rows…</p>}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      <section aria-label="Exports">
        <h2>Exports</h2>
        {data && data.version !== null ? (
          <>
            <p className="invoice-timing-export-note">Exports cover the company scope in the scope bar above. A Rows slice does not change the export.</p>
            <p className="invoice-timing-export-note">{TIMING_EXPORT_DISCLOSURE}</p>
            <Exports companies={view.companies} version={data.version} generation={generationRef.current} onError={handleError} />
          </>
        ) : data ? (
          <p role="status" className="invoice-timing-status">Exports are available when a publication version is returned for this scope. Change the scope and choose Show again.</p>
        ) : null}
      </section>
    </>
  );

  const loadedAt = data?.coverage?.length
    ? data.coverage.map((row) => `${row.company_code} loaded at ${valueText(dated(row.loaded_at))}`).join('; ')
    : null;
  const calculation = [
    ...calculationLines(TIMING_NOTES),
    ...(data && data.version !== null
      ? [{ label: 'Data version', text: `Data version ${data.version}${loadedAt ? `; coverage: ${loadedAt}` : ''}.` }]
      : []),
    {
      label: 'Denominator and scoring',
      text: 'Source invoices in Coverage are the source denominator. Measured pairs are scored; missing-date pairs stay unknown; ambiguous multi-receipt invoices are unscored and excluded. No unscored value is treated as zero days, and no average of company averages is calculated.',
    },
  ];

  const metricRevisions = data ? [...new Set(data.groups.map((row) => row.metric_revision).filter(Boolean))] : [];
  const definitions = data ? [...new Set(data.groups.map((row) => row.definition).filter(Boolean))] : [];
  const selectedCoverage = data && slice
    ? data.coverage.find((row) => row.company_code === slice.company_code) ?? null
    : null;
  const countDisplay = (value) => {
    const result = resolveReportValue(String(value ?? ''), { role: 'count', preferences });
    return result.ok ? result.display : result.stateWord;
  };
  const countCell = (value, label, company) => (
    <CountValue value={value} label={label} company={company} />
  );
  const figure = data ? (
    <div className="invoice-timing-figure">
      <p className="eyebrow">{selectedCoverage ? `${selectedCoverage.company_code} coverage` : 'Invoice Timing coverage'}</p>
      {selectedCoverage ? (
        <>
          <p className="invoice-timing-figure-big">{countCell(selectedCoverage.source_invoice_count, 'Source invoices', selectedCoverage.company_code)} <span>source invoices</span></p>
          <p className="muted">{countCell(selectedCoverage.pair_rows, 'Date-pair rows', selectedCoverage.company_code)} date-pair rows · {countCell(selectedCoverage.ambiguous_invoices, 'Ambiguous multi-receipt invoices', selectedCoverage.company_code)} ambiguous multi-receipt invoices</p>
        </>
      ) : (
        <>
          <p className="invoice-timing-figure-big">{countDisplay(data.coverage.length)} <span>coverage rows loaded</span></p>
          <p className="muted">Loaded at: {loadedAtValues.length ? loadedAtValues.map(dated).join(' · ') : 'Not returned'}{data.coverageMore ? ' · more coverage rows are available' : ''}</p>
        </>
      )}
      <p className="muted">Load time per company is in Coverage. Source invoices are the coverage denominator; ambiguous invoices are unscored and excluded from lag statistics. No unscored value is zero, and no average of company averages is calculated. Counts and days only; no amounts or currency basis.</p>
    </div>
  ) : null;

  const resultCount = data ? [
    `Loaded: ${countDisplay(shownCoverage.length)}${needle ? ` of ${countDisplay(data.coverage.length)}` : ''} coverage rows${data.coverageMore ? ' (more available)' : ''}`,
    `${countDisplay(shownGroups.length)}${needle ? ` of ${countDisplay(data.groups.length)}` : ''} result rows${data.groupsMore ? ' (more available)' : ''}`,
  ].join(' · ') : null;
  const exportAction = data ? (
    data.version !== null
      ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
      : <span className="tag">Export unavailable</span>
  ) : null;

  const coverageItems = data ? data.coverage.map((row, index) => {
    const source = resolveReportValue(String(row.source_invoice_count ?? ''), { role: 'count', preferences });
    const zero = source.ok && source.isZero;
    return {
      key: `${row.company_code}|${index}`,
      code: row.company_code,
      state: row.loaded_at ? (zero ? 'zero' : 'ready') : 'unpublished',
      stateLabel: row.loaded_at
        ? (zero ? 'Published zero' : 'Published')
        : 'Loaded at not returned',
      detail: `loaded at ${valueText(dated(row.loaded_at))} · ${countDisplay(row.source_invoice_count)} source invoices · ${countDisplay(row.pair_rows)} date-pair rows · ${countDisplay(row.ambiguous_invoices)} ambiguous`,
    };
  }) : [];
  const coverageReporting = data ? new Set(data.coverage.map((row) => row.company_code).filter(Boolean)).size : undefined;
  const totalCompanies = view.companies === 'all' ? accessibleTotal : String(view.companies ?? '').split(',').filter(Boolean).length;
  const coverage = data ? (data.version !== null ? {
    reporting: coverageReporting,
    total: totalCompanies || undefined,
    note: 'Load time per company is in Coverage; counts and days only, no currency basis.',
    items: coverageItems,
  } : {
    note: 'No row version was returned for this company scope; coverage is unknown, not zero.',
    items: [],
  }) : undefined;

  let serviceState;
  if (failureInfo?.state === 'unpublished') serviceState = 'unpublished';
  else if (failureInfo?.state === 'stale') serviceState = 'version-changed';
  else if (failureInfo?.state === 'denied') serviceState = 'access-denied';
  else if (failureInfo?.state === 'sign-in') serviceState = 'sign-in';
  else if (failureInfo) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.version === null) serviceState = 'unknown';
  else serviceState = 'ready';

  const sliceChips = slice ? [{
    key: 'company',
    text: `Company: ${slice.company_code}`,
    onRemove: () => onSliceChange(null),
    removeLabel: 'Clear slice filter',
  }] : undefined;

  return <>
    <style>{styles}{eurPartStyles}</style>
    <ReportFrame
      ariaLabel="Invoice Timing report"
      reportTitle="Invoice Timing"
      pinned={pinned}
      onTogglePin={togglePinned}
      backLabel="Finance & Payables"
      backHref="#/area/payables"
      eyebrow="Payables / report"
      definition={TIMING_NOTES.definition}
      calculation={calculation}
      definitionDetails={[
        { label: 'Metric revision', text: metricRevisions.length === 1 ? metricRevisions[0] : (metricRevisions.length > 1 ? 'Per row as published' : 'Not returned') },
        { label: 'Measure definition', text: definitions.length === 1 ? definitions[0] : (definitions.length > 1 ? 'Per row as published' : 'Not returned') },
        { label: 'Source denominator', text: 'Source invoices in Coverage; ambiguous multi-receipt invoices are unscored and excluded; unknown date pairs stay outside the median.' },
        { label: 'Aggregation', text: 'Counts and days are per company only. No total and no average of company averages is calculated.' },
      ]}
      availableFilters={['company_code']}
      dateSemantics="data-load"
      asOf={asOfDescription}
      serviceState={serviceState === 'unpublished' ? undefined : serviceState}
      dataVersion={data?.version ?? undefined}
      companyLabel={companyScopeText(view.companies)}
      onOpenCompanyPicker={openScopePicker}
      currencyModes={[]}
      question="Where are invoices taking longer to process?"
      explanation="Days of lag between an unambiguous goods receipt posting date and the invoice posting date. Ambiguous multi-receipt invoices are unscored and counted separately; missing dates stay unknown, never zero. Counts and days are shown per company against the source invoice denominator, never totalled, averaged across companies or given a currency basis."
      coverage={coverage}
      scopeBar={<AppliedScope view={view} data={data} groupEur={groupEur} onGroupEurChange={onGroupEurChange} />}
      tab={tab}
      onTabChange={changeTab}
      slice={slice}
      onSliceChange={onSliceChange}
      sliceChips={sliceChips}
      sliceLabel={slice?.label}
      onClearFilters={slice ? () => onSliceChange(null) : undefined}
      search={{
        label: 'Search loaded rows',
        value: search,
        onChange: setSearch,
        placeholder: 'Search loaded coverage and result rows',
        hint: 'Searches only the rows already loaded on this page; the service has no free-text search contract.',
      }}
      filterBar={slice ? (
        <span className="invoice-timing-slice-note">Rows were re-queried on the server with a company filter for coverage and results. Clear the slice to restore the full scope.</span>
      ) : null}
      chart={data ? <TimingChart rows={sortedCoverage} slice={slice} onSlice={applySlice} /> : undefined}
      figure={figure}
      resultCount={resultCount}
      exportAction={exportAction}
      explore={[
        { key: 'payables-ageing', label: 'Payables Ageing', href: '#/report/payables-ageing' },
        { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
      ]}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      drawer={selectedRow ? <RowDrawer selected={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
      onCloseDrawer={() => setSelectedRow(null)}
      drawerLabel="Invoice Timing company details"
      footNote={data?.version !== null && data?.version !== undefined
        ? <>Source: published invoice timing · version {data.version} · Read only · subject to reconciliation</>
        : 'Source: published invoice timing · Read only · subject to reconciliation'}
    />
  </>;
}

export default { id: 'invoice-timing', title: 'Invoice Timing', order: 70, area: 'payables', kind: 'report', Page };
