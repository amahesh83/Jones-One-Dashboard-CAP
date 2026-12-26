import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { useEffect, useState } from 'react';
import { json, request, save, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import SortByControl from '../../sort-control.jsx';
import { sortRecords } from '../../sort-utils.js';
import { poCount, serviceCoverage } from './present.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { isSignInFailure } from '../../service-state.js';
import { datedText, searchable } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';
import { EurNoAmounts, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/po-counts/';
const SUPPLIER_PO_COUNTS_NOTES = notesFor('supplier-po-counts');
// AUD-31: the chart and table use every row, so they are read in the largest pages the service gives.
const PAGE_SIZE = 1000;
const CHART_SIZE = 8;
const VISIBLE_ROWS = 20;
const PINS_KEY = 'jod-pinned-reports';

const DEFAULT_SORT = { field: 'po_count', direction: 'desc' };
const PO_SORT_OPTIONS = [
  { field: 'po_count', direction: 'desc', label: 'PO count: highest first' },
  { field: 'po_count', direction: 'asc', label: 'PO count: lowest first' },
  { field: 'vendor_code', direction: 'asc', label: 'Supplier code: A–Z' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
  { field: 'currency', direction: 'asc', label: 'Currency: A–Z' },
  { field: 'date_from', direction: 'desc', label: 'Coverage start: latest first' },
  { field: 'date_from', direction: 'asc', label: 'Coverage start: earliest first' },
];
const PO_SORT_TYPES = {
  po_count: 'integer', vendor_code: 'text', company_code: 'text', currency: 'text', date_from: 'date',
};
const PO_SORT_TIES = ['company_code', 'vendor_code', 'currency', 'date_from'];
const CHART_SORT_TYPES = { po_count: 'integer', company_code: 'text', vendor_code: 'text', currency: 'text' };
const CHART_SORT_TIES = ['company_code', 'vendor_code', 'currency'];

// Presentation window over rows already loaded from the service; it never
// drops records and never triggers a read.
function visibleWindow(rows, requestedPage, size = VISIBLE_ROWS) {
  const list = Array.isArray(rows) ? rows : [];
  const total = list.length;
  const pages = total === 0 ? 0 : Math.ceil(total / size);
  let page = Number.isInteger(requestedPage) && requestedPage >= 0 ? requestedPage : 0;
  if (pages > 0 && page >= pages) page = pages - 1;
  if (pages === 0) page = 0;
  const start = page * size;
  const end = Math.min(total, start + size);
  return {
    rows: list.slice(start, end),
    page,
    pageSize: size,
    total,
    pages,
    rangeStart: total ? start + 1 : 0,
    rangeEnd: total ? end : 0,
    hasPrev: page > 0,
    hasNext: page + 1 < pages,
  };
}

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

// First-read version capture, mirroring the PO counts page: the first page pins
// the version and every later page is read with expected_version.
async function readVendors(companies, signal) {
  const rows = [];
  let skip = 0;
  let version = null;
  while (true) {
    const expected = version === null ? '' : `&expected_version=${version}`;
    const url = `${SERVICE}Vendors?companies=${encodeURIComponent(companies)}${expected}`
      + `&$orderby=${encodeURIComponent('po_count desc,company_code,vendor_code,currency')}&$top=${PAGE_SIZE}&$skip=${skip}`;
    const body = await read(url, signal);
    const { value = [] } = body;
    if (value.length && version === null) version = value[0].version ?? null;
    if (value.some((row) => (row.version ?? null) !== version)) {
      throw Object.assign(new Error('The service returned counts from different versions.'), { code: 'VersionChanged' });
    }
    rows.push(...value);
    // A short page ends the list, unless the service says it cut the page short itself.
    if (!value.length || (value.length < PAGE_SIZE && !body['@odata.nextLink'])) return { rows, version };
    skip += value.length;
  }
}

function countInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function CountValue({ value, label }) {
  return <ReportNumber result={poCount(value, { label })} />;
}

function coverageText(row) {
  const range = serviceCoverage(row);
  return range ? range.replace(' to ', ' – ') : '—';
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = Math.round(event.currentTarget.clientWidth * 0.8);
  event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? step : -step;
}

function rowMatchesSearch(row, needle) {
  if (!needle) return true;
  return [
    row.company_code, row.vendor_code, row.vendor_name, row.currency,
    row.date_from, row.date_to, row.po_count,
  ].some((value) => searchable(value).includes(needle));
}

function CountChart({ rows, currency }) {
  if (!rows.length) return null;
  const rankedRows = sortRecords(rows, DEFAULT_SORT, CHART_SORT_TYPES, CHART_SORT_TIES);
  const chartRows = rankedRows.slice(0, CHART_SIZE);
  let max = null;
  for (const row of chartRows) {
    const count = countInteger(row.po_count);
    if (count !== null && (max === null || count > max)) max = count;
  }
  return (
    <section className="supplier-po-chart-card report-chart panel" aria-labelledby="supplier-po-chart-heading">
      <h2 id="supplier-po-chart-heading">
        Top {chartRows.length} supplier groups for {currency} by PO count (highest first)
      </h2>
      <p className="supplier-po-hint">
        Top {chartRows.length} supplier groups for {currency} ranked by PO count, highest first. Counts are not
        spend; the exact table lists every returned group for this currency.
      </p>
      <div className="supplier-po-chart" role="img"
        aria-label={`Top ${chartRows.length} supplier groups for ${currency} by PO count, highest first`}>
        {chartRows.map((row, index) => {
          const count = countInteger(row.po_count);
          const width = count !== null && max !== null && max > 0n && count > 0n
            ? Math.max(Number((count * 10000n) / max) / 100, 0.5) : 0;
          const label = `${row.company_code ?? '—'} ${row.vendor_code ?? '—'}`;
          const resolved = poCount(row.po_count, { label: 'Distinct ORDERED POs' });
          const display = resolved.ok ? resolved.display : resolved.stateWord;
          const titleParts = [row.company_code, row.vendor_code, row.vendor_name, row.currency]
            .filter((part) => part !== null && part !== undefined && part !== '');
          return (
            <div className="supplier-po-bar-row" key={`${row.company_code}|${row.vendor_code}|${row.currency}|${index}`}
              title={`${titleParts.join(' · ')}: ${resolved.ok ? resolved.accessibleText : resolved.ariaLabel} purchase orders`}>
              <span className="supplier-po-bar-label">{label}</span>
              <span className="supplier-po-track" aria-hidden="true">
                <span className="supplier-po-fill" style={{ width: `${width}%` }} />
              </span>
              <span className="supplier-po-bar-value">{display}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CountsTable({ rows, showVendorName }) {
  if (!rows.length) return null;
  return (
    <>
      <p className="supplier-po-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
      <div className="supplier-po-table-wrap" role="region" aria-label="Supplier PO counts table" tabIndex="0" onKeyDown={scrollTable}>
        <table className="supplier-po-table">
          <caption className="visually-hidden">
            Distinct ORDERED PO counts by company, vendor code and currency with publication coverage
          </caption>
          <thead>
            <tr>
              <th scope="col">Company</th><th scope="col">Supplier code</th>
              {showVendorName && <th scope="col">Supplier name</th>}
              <th scope="col">Currency</th><th scope="col">Service coverage</th><th scope="col">Distinct ORDERED POs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.company_code}|${row.vendor_code}|${row.currency}|${row.date_from}|${row.date_to}|${index}`}>
                <th scope="row">{row.company_code ?? '—'}</th>
                <td>{row.vendor_code ?? '—'}</td>
                {showVendorName && <td>{row.vendor_name ?? '—'}</td>}
                <td>{row.currency ?? '—'}</td>
                <td>{coverageText(row)}</td>
                <td className="amount"><CountValue value={row.po_count} label="Distinct ORDERED POs" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Pager({ windowInfo, onPage }) {
  if (windowInfo.total === 0) return null;
  return (
    <div className="supplier-po-pager" role="group" aria-label="Supplier count pages">
      <button type="button" className="btn ghost sm" disabled={!windowInfo.hasPrev}
        onClick={() => onPage(windowInfo.page - 1)}>Previous page</button>
      <span className="supplier-po-pager-text">
        Page {windowInfo.page + 1} of {Math.max(1, windowInfo.pages)} · rows {windowInfo.rangeStart}–{windowInfo.rangeEnd} of {windowInfo.total}
      </span>
      <button type="button" className="btn ghost sm" disabled={!windowInfo.hasNext}
        onClick={() => onPage(windowInfo.page + 1)}>Next page</button>
    </div>
  );
}

function Exports({ companies, version, onError }) {
  const exporting = useExportRun();
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportVendors(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_po-counts-vendors_v${version}.${format}`);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      onError(failure);
    }
  }
  return (
    <div className="supplier-po-exports" aria-label="Export supplier PO counts">
      <fieldset>
        <legend>Supplier counts</legend>
        {['csv', 'xlsx'].map((format) => (
          <button className="btn sm" type="button" key={format}
            aria-label={`Export ${format === 'csv' ? 'CSV' : 'Excel'} for vendor counts`}
            disabled={exporting.running(format)} onClick={() => exporting.run(format, () => download(format))}>
            Export {format === 'csv' ? 'CSV' : 'Excel'}
          </button>
        ))}
      </fieldset>
      {exporting.status}
      <p>{EXPORT_LIMIT_TEXT}</p>
      <p>Exports include the service publication coverage shown above. The dashboard date range is not applied.</p>
    </div>
  );
}

function AppliedScope({ view, data, groupEur, onGroupEurChange }) {
  const origin = useDataOrigin('po-counts');
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="supplier-po-scope scopeband panel" aria-label="Applied scope">
      <p className="supplier-po-synthetic">{originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p>The selected dashboard date range is not applied to these service counts. Each row shows the service publication coverage used for its values.</p>
      <p>Order status: ORDERED only. The service returns the full returned population highest PO count first before paging; the table defaults to that order, and the sort control changes display order only. Ties are stable by company, vendor code and currency. Counts are never spend or share claims without a validated denominator.</p>
      {data && (
        <p className="supplier-po-version">
          {data.version === null
            ? 'No vendor count rows were returned. Publication state is unknown.'
            : `Data version ${data.version}`}
        </p>
      )}
      <p className="supplier-po-group-note">Currency does not apply to these counts.</p>
      <EurNoAmounts value={groupEur} onChange={onGroupEurChange} />
    </section>
  );
}

function Headline({ data, selectedCurrency, filteredRows }) {
  if (!data || filteredRows.length === 0) {
    return (
      <div className="supplier-po-headline supplier-po-figure">
        <div className="txt">
          <span className="big">—</span>
          <span className="cap">
            {data
              ? 'No vendor count groups in this currency; counts are unknown, not zero.'
              : 'No vendor count figure is shown until the report loads.'}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="supplier-po-headline supplier-po-figure">
      <p className="eyebrow">Supplier PO counts</p>
      <div className="txt">
        <span className="big">{selectedCurrency}</span>
        <span className="cap">
          Distinct ORDERED PO counts by supplier in this currency · {filteredRows.length} returned groups currently loaded — not a total of purchase orders
        </span>
      </div>
      <span className="badge eur">{selectedCurrency}</span>
      <p className="muted">Counts are never summed or ranked into spend. Each row carries its own service publication coverage.</p>
    </div>
  );
}

function Page({ view, routeTab = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('po-counts');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [search, setSearch] = useState('');
  const [windowState, setWindowState] = useState({ key: null, page: 0 });
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [pinned, togglePinned] = usePinned('supplier-po-counts');
  const accessibleTotal = useAccessibleTotal(view.companies);

  useEffect(() => {
    const next = routeTabOf(routeTab);
    setTab(next ?? 'overview');
  }, [routeTab]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    setTab(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setData(null);
    setError(null);
    readVendors(view.companies, controller.signal).then((result) => {
      if (active && !controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (active && !controller.signal.aborted) setError(failure);
    });
    return () => { active = false; controller.abort(); };
  }, [view, reload]);

  function handleError(failure) {
    setError(failure);
    if (isVersionChanged(failure)) setData(null);
  }

  const refresh = () => setReload((value) => value + 1);
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const rows = data?.rows ?? [];
  const currencies = [...new Set(rows.map((row) => row.currency ?? '—'))];
  const selectedCurrency = currencies.includes(selected) ? selected : currencies[0] ?? null;
  const needle = search.trim().toLowerCase();
  const searchedRows = needle ? rows.filter((row) => rowMatchesSearch(row, needle)) : rows;
  const currencyRows = selectedCurrency === null
    ? []
    : searchedRows.filter((row) => (row.currency ?? '—') === selectedCurrency);
  const filteredRows = sortRecords(currencyRows, sort, PO_SORT_TYPES, PO_SORT_TIES);
  const showVendorName = rows.some((row) => row.vendor_name !== null && row.vendor_name !== undefined && row.vendor_name !== '');
  const windowKey = `${selectedCurrency ?? ''}|${needle}|${sort.field}:${sort.direction}`;
  const windowPage = windowState.key === windowKey ? windowState.page : 0;
  const windowInfo = visibleWindow(filteredRows, windowPage, VISIBLE_ROWS);
  function goToPage(next) {
    setWindowState({ key: windowKey, page: next });
  }

  // Shared state panels rendered in the active tab panel, so each worded state
  // (loading, unpublished, version changed, denied, error) stays distinct and
  // offers a way to recover. Missing publication and empty results never show 0.
  const sourceFacts = {
    id: 'published PO counts',
    version: data?.version ?? undefined,
    dateBasis: 'Service publication coverage per row',
  };
  const denied = error && (error.status === 403 || error.code === 'AccessDenied');
  const status = error && isUnpublished(error) ? (
    <ReportStatePanel state="unpublished" />
  ) : isSignInFailure(error) ? (
    <ReportStatePanel state="sign-in" />
  ) : error && denied ? (
    <ReportStatePanel state="denied" />
  ) : error ? (
    <ReportStatePanel
      state="error"
      reason={isVersionChanged(error)
        ? 'The data version changed while this report was loading or exporting. The previous values are withheld.'
        : `Suppliers by PO count could not be loaded: ${noStop(error.message)}.`}
      source={sourceFacts}
      onRetry={refresh}
      retryLabel={isVersionChanged(error) ? 'Refresh counts' : 'Retry counts'}
    />
  ) : !data ? (
    <ReportStatePanel state="loading" skeleton="panel" />
  ) : null;

  const emptyStatus = data && rows.length === 0 ? (
    <ReportStatePanel
      state="empty"
      reason="No vendor count groups in this published scope. An empty result does not establish a zero count."
      source={sourceFacts}
    />
  ) : null;

  const rowCount = data && rows.length > 0 ? (
    <div className="supplier-po-row-count-block">
      <p className="supplier-po-row-count">
        Showing {filteredRows.length} of {rows.length} returned vendor count group{rows.length === 1 ? '' : 's'} for {selectedCurrency}.
        All service pages are loaded; counts stay separate by company, vendor and currency.
      </p>
      <p className="supplier-po-order-note">
        Sort changes display order only; all service pages are loaded and purchase order counts are not spend.
        Currency groups stay separate and counts are never summed.
      </p>
    </div>
  ) : null;

  const filterBar = data && rows.length > 0 ? (
    <div className="supplier-po-filters">
      <SortByControl idPrefix="supplier-po-counts-table" options={PO_SORT_OPTIONS} value={sort} onChange={setSort} />
      <div className="supplier-po-chips" role="group" aria-label="Supplier PO count currencies">
        {currencies.map((currency) => (
          <button key={currency} type="button" data-currency={currency} aria-pressed={currency === selectedCurrency}
            className={`chip${currency === selectedCurrency ? ' active' : ''}`} onClick={() => setSelected(currency)}>
            {currency}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const pager = data && rows.length > 0 ? (
    <Pager windowInfo={windowInfo} onPage={goToPage} />
  ) : null;

  const overview = (
    <>
      {status}
      {emptyStatus}
      {data && rows.length > 0 && (
        <>
          {needle && filteredRows.length === 0 && (
            <p role="status" className="supplier-po-status">No loaded rows match this loaded-row search for {selectedCurrency}.</p>
          )}
          <CountsTable rows={windowInfo.rows} showVendorName={showVendorName} />
          {pager}
        </>
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {status}
      {emptyStatus}
      {data && rows.length > 0 && (
        <>
          {rowCount}
          <CountsTable rows={windowInfo.rows} showVendorName={showVendorName} />
          {pager}
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="supplier-po-export-note">
            Exports cover the applied company scope ({appliedCompanies}) at data version {data.version}. The selected
            dashboard date range is not applied, and each exported row carries its service publication coverage. The
            currency chip and loaded-row search do not change the export.
          </p>
          <Exports companies={view.companies} version={data.version} onError={handleError} />
        </section>
      ) : data ? (
        <ReportStatePanel
          state="unsupported"
          reason="Exports are available when vendor count rows are shown for this scope. Publication state is unknown."
        />
      ) : null}
    </>
  );

  const calculation = [
    ...calculationLines(SUPPLIER_PO_COUNTS_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  let serviceState;
  if (error && isUnpublished(error)) serviceState = 'unpublished';
  else if (error && isVersionChanged(error)) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (rows.length === 0) serviceState = 'unknown';
  else serviceState = 'ready';

  const returnedCompanies = [...new Set(rows.map((row) => row.company_code).filter((code) => code !== null && code !== undefined && String(code).trim() !== ''))];
  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const coverageInfo = data && rows.length > 0 ? {
    reporting: returnedCompanies.length,
    total: totalCompanies ?? undefined,
    note: 'Service publication coverage date_from to date_to is shown per row. Currency does not apply to vendor PO counts.',
    items: returnedCompanies.map((code) => {
      const companyRows = rows.filter((row) => row.company_code === code);
      const pairs = [...new Set(companyRows.map((row) => `${datedText(row.date_from)} to ${datedText(row.date_to)}`))];
      return {
        code,
        state: 'ready',
        stateLabel: 'Published',
        detail: pairs.length === 1 ? `Service coverage ${pairs[0]}` : `Per-row service coverage across ${companyRows.length} groups`,
      };
    }),
  } : undefined;

  const resultCount = data && rows.length > 0
    ? `${filteredRows.length}${needle ? ` of ${rows.length}` : ''} returned vendor count group${filteredRows.length === 1 ? '' : 's'} for ${selectedCurrency}`
    : null;
  const exportAction = data && data.version !== null
    ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
    : data ? <span className="tag">Export unavailable</span> : null;

  const periodLabel = 'Dates not applied';

  return (
    <div className="supplier-po-counts">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Suppliers by PO count"
        reportTitle="Suppliers by PO count"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Suppliers"
        backHref="#/area/suppliers"
        eyebrow="Suppliers / report"
        definition={SUPPLIER_PO_COUNTS_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Service coverage', text: 'date_from to date_to per returned vendor row; the dashboard date range is not applied.' },
          { label: 'Currency', text: 'Counts only. Currency does not apply and no amount is calculated.' },
          { label: 'Supplier names', text: 'Supplier names are shown only where your role allows.' },
          { label: originText(origin, 'Synthetic status', 'Data status'), text: originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP') },
        ]}
        availableFilters={['company_code']}
        dateSemantics="none"
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={data && data.version !== null ? data.version : undefined}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodLabel={periodLabel}
        currencyModes={[]}
        question="Which suppliers receive the most orders?"
        explanation="Distinct ORDERED purchase orders counted separately for each company, supplier and currency, with publication coverage shown per row. Counts are not spend and are never added into a total; supplier names are shown only where the service returns them."
        coverage={coverageInfo}
        scopeBar={<AppliedScope view={view} data={data} groupEur={groupEur} onGroupEurChange={onGroupEurChange} />}
        tab={tab}
        onTabChange={changeTab}
        filterBar={filterBar}
        search={{
          label: 'Search loaded rows',
          value: search,
          onChange: setSearch,
          placeholder: 'Search loaded suppliers',
          hint: 'Searches only the vendor rows already loaded from the service; there is no free-text search contract.',
        }}
        onClearFilters={(search || (selected && selected !== currencies[0]))
          ? () => { setSearch(''); setSelected(null); }
          : undefined}
        chart={data && rows.length > 0
          ? <CountChart rows={filteredRows} currency={selectedCurrency} />
          : undefined}
        figure={data ? <Headline data={data} selectedCurrency={selectedCurrency} filteredRows={filteredRows} /> : undefined}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={[
          { key: 'supplier-classes', label: 'Spend by supplier class', href: '#/report/supplier-classes' },
          { key: 'po-counts', label: 'PO counts', href: '#/report/po-counts' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data
          ? (
            <>
              <span>Source: published PO counts</span>
              <span>{data.version === null ? 'Data version unknown' : `Data version ${data.version}`}</span>
              <span>Supplier names are shown only where your role allows</span>
              <span>Read only · subject to reconciliation</span>
            </>
          )
          : 'Source: published PO counts · Supplier names are shown only where your role allows · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'supplier-po-counts', title: 'Suppliers by PO count', order: 121, area: 'suppliers', kind: 'report', Page };
