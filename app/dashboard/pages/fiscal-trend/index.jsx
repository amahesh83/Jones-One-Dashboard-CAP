import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { fiscalCompanyComplete, TREND_WITHHELD_REASON, TREND_WITHHELD_TITLE } from '../../fiscal-complete.js';
import { useEffect, useRef, useState } from 'react';
import { json, text } from '../../api.js';
import { readMyCompanies } from '../../my-companies.js';
import {
  FISCAL_VARIANT_LABEL, periodAmount, periodCount, periodLinesLabel,
} from './present.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { isSignInFailure } from '../../service-state.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';
import FiscalTrendEur, { eurTrendUrl } from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, useEurRead } from '../../eur-figures.jsx';
import { EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { useReportNumberPreferences } from '../../report-values.jsx';

const SERVICE = 'odata/v4/fiscal-periods/';
const FISCAL_TREND_NOTES = notesFor('fiscal-trend');
const PAGE_SIZE = 200;
const PINS_KEY = 'jod-pinned-reports';
const COLUMNS = [
  'version', 'company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines',
];
const ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];
const PERIOD_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'fiscal_year', label: 'Fiscal year' },
  { key: 'fiscal_period', label: 'Period' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'origin', label: 'Origin' },
  {
    key: 'total',
    label: 'Amount',
    amount: true,
    typed: {
      role: 'amount',
      isoField: 'currency',
      basisField: 'basis',
      companyField: 'company_code',
      label: 'Amount',
    },
  },
  {
    key: 'lines',
    label: 'Lines',
    amount: true,
    render: (row) => <ReportNumber result={periodCount(row.lines, { label: 'Lines' })} />,
  },
];
// Server-side sort allow-list for Periods rows: only columns shown in the
// table, with the full Periods key as a stable tie-break.
const PERIODS_SORT = {
  allowed: PERIOD_COLUMNS.map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'fiscal_year',
  defaultDirection: 'desc',
  fieldTypes: {
    fiscal_year: 'date',
    fiscal_period: 'numeric',
    total: 'amount',
    lines: 'count',
  },
  labels: Object.fromEntries(PERIOD_COLUMNS.map(({ key, label }) => [key, label])),
};
const PERIODS_FILTER_FIELDS = [
  {
    key: 'fiscal_year',
    label: 'Fiscal year',
    test: (value) => /^\d{4}$/.test(value),
    predicate: (value) => `fiscal_year eq ${odataLiteral(value)}`,
  },
  {
    key: 'basis',
    label: 'Basis',
    options: [{ value: 'DOCUMENT', label: 'Document' }, { value: 'LOCAL', label: 'Local' }],
    predicate: (value) => `basis eq ${odataLiteral(value)}`,
  },
];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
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

const routeTabOf = (value) => (value === 'rows' || value === 'exports' ? value : null);

function appliedPeriodFilters(filters) {
  const applied = {};
  if (filters.year) applied.fiscal_year = filters.year;
  if (filters.basis && filters.basis !== 'ALL') applied.basis = filters.basis;
  return applied;
}

function collectionUrl(companies, filters, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const predicates = [];
  if (filters.year) predicates.push(`fiscal_year eq '${filters.year}'`);
  if (filters.basis !== 'ALL') predicates.push(`basis eq '${filters.basis}'`);
  const where = predicates.length ? `&$filter=${encodeURIComponent(predicates.join(' and '))}` : '';
  return `${SERVICE}Periods?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${where}`;
}

async function readPage(companies, filters, skip, version, signal) {
  const response = await fetch(collectionUrl(companies, filters, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned fiscal periods from different versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function amountMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function periodLabel(row) {
  return `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`;
}

function isSpecialPeriod(period) {
  return Number(period.fiscal_period) >= 13;
}

function periodTitle(row) {
  const number = Number(row.fiscal_period);
  if (number >= 13) return `${periodLabel(row)} · special period ${number} (no calendar date)`;
  if (number >= 1 && number <= 12) return `${periodLabel(row)} · ${MONTH_NAMES[number - 1]} (K4 mapping)`;
  return `${periodLabel(row)} · period ${number}`;
}

function periodsWithBoundedGaps(periods) {
  const sorted = [...periods].sort((left, right) => left.fiscal_year.localeCompare(right.fiscal_year)
    || left.fiscal_period - right.fiscal_period);
  const result = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const current = sorted[index];
    result.push(current);
    const next = sorted[index + 1];
    if (!next || next.fiscal_year !== current.fiscal_year) continue;
    for (let fiscalPeriod = current.fiscal_period + 1; fiscalPeriod < next.fiscal_period; fiscalPeriod += 1) {
      result.push({ fiscal_year: current.fiscal_year, fiscal_period: fiscalPeriod, unknown: true });
    }
  }
  return result;
}

function seriesFor(rows) {
  const groups = new Map();
  const periodsByCompany = new Map();
  for (const row of rows) {
    const groupKey = [row.company_code, row.basis, row.currency, row.origin].join('|');
    const group = groups.get(groupKey) ?? { company_code: row.company_code, basis: row.basis,
      currency: row.currency, origin: row.origin, rows: [] };
    group.rows.push(row);
    groups.set(groupKey, group);
    const companyPeriods = periodsByCompany.get(row.company_code) ?? new Map();
    companyPeriods.set(`${row.fiscal_year}|${row.fiscal_period}`, row);
    periodsByCompany.set(row.company_code, companyPeriods);
  }
  return [...groups.values()].map((group) => {
    group.rows.sort((left, right) => left.fiscal_year.localeCompare(right.fiscal_year)
      || left.fiscal_period - right.fiscal_period);
    group.periods = periodsWithBoundedGaps([...(periodsByCompany.get(group.company_code)?.values() ?? [])]);
    const scales = group.rows.map(({ total }) => String(total).split('.')[1]?.length ?? 0);
    const scale = Math.max(0, ...scales);
    const magnitudes = group.rows.map(({ total }) => amountMagnitude(total, scale));
    group.maxMagnitude = magnitudes.reduce((largest, value) => {
      const absolute = value < 0n ? -value : value;
      return absolute > largest ? absolute : largest;
    }, 0n);
    group.widths = new Map(group.rows.map((row, index) => {
      const magnitude = magnitudes[index];
      const absolute = magnitude < 0n ? -magnitude : magnitude;
      const width = group.maxMagnitude > 0n ? Number((absolute * 10000n) / group.maxMagnitude) / 100 : 0;
      return [`${row.fiscal_year}|${row.fiscal_period}`, width];
    }));
    group.byPeriod = new Map(group.rows.map((row) => [`${row.fiscal_year}|${row.fiscal_period}`, row]));
    return group;
  });
}

function SeriesChart({ group }) {
  const basis = group.basis === 'LOCAL' ? 'Local' : 'Document';
  const origin = group.origin === 'NON_PO' ? 'No PO' : group.origin;
  const monthly = group.periods.filter((period) => !isSpecialPeriod(period));
  const special = group.periods.filter((period) => isSpecialPeriod(period));
  function periodColumn(period) {
    const key = `${period.fiscal_year}|${period.fiscal_period}`;
    const row = group.byPeriod.get(key);
    if (!row || period.unknown) {
      return (
        <div className="fiscal-trend-column fiscal-trend-gap" key={key} role="img"
          aria-label={`${periodTitle(period)}: No row returned, unknown, not zero`}>
          <span className="fiscal-trend-column-plot" aria-hidden="true">
            <span className="fiscal-trend-gap-mark">gap</span>
          </span>
          <span className="fiscal-trend-column-period">{periodLabel(period)}</span>
          <span className="fiscal-trend-gap-label">No row returned · unknown</span>
        </div>
      );
    }
    const resolved = periodAmount(row.total, {
      iso: row.currency,
      basis: row.basis,
      company: row.company_code,
      fiscalYear: row.fiscal_year,
      fiscalPeriod: row.fiscal_period,
      label: periodTitle(row),
    });
    const display = resolved.ok ? resolved.display : resolved.stateWord;
    const negative = String(row.total).startsWith('-') && row.total !== '0';
    const width = group.widths.get(key) ?? 0;
    const height = width === 0 ? 0 : Math.max(2, width);
    return (
      <div className="fiscal-trend-column" key={key} role="img"
        aria-label={`${periodTitle(row)}: ${resolved.ariaLabel}; ${periodLinesLabel(row.lines)}`}
        title={`${periodLabel(row)}: ${resolved.ok ? resolved.title : resolved.ariaLabel}`}>
        <span className="fiscal-trend-column-plot" aria-hidden="true">
          <span className={`fiscal-trend-column-fill${negative ? ' negative' : ''}`}
            style={{ height: `${height}%` }} />
        </span>
        <span className="fiscal-trend-column-period">{periodLabel(row)}</span>
        <span className="fiscal-trend-column-value">{display}</span>
      </div>
    );
  }
  return (
    <article className="fiscal-trend-series">
      <h3>{group.company_code} <span aria-hidden="true">·</span> {basis} · {group.currency} · {origin}</h3>
      <p className="fiscal-trend-variant">{FISCAL_VARIANT_LABEL} · returned periods only; fiscal and Invoiced calendars are never joined.</p>
      <div className="fiscal-trend-period-block" role="group"
        aria-label={`Returned fiscal period amounts for ${group.company_code}, ${basis} basis, ${group.currency}, ${origin}`}>
        <p className="fiscal-trend-block-label">Fiscal periods 1–12 (monthly, K4)</p>
        {monthly.length > 0 ? (
          <div className="fiscal-trend-columns">{monthly.map((period) => periodColumn(period))}</div>
        ) : (
          <p className="fiscal-trend-empty muted">No numbered monthly period returned.</p>
        )}
        {special.length > 0 && (
          <>
            <p className="fiscal-trend-block-label">Special periods 13–16 (no calendar date)</p>
            <div className="fiscal-trend-columns fiscal-trend-special-columns">
              {special.map((period) => periodColumn(period))}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function AppliedScope({ view, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="fiscal-trend-scope scopeband panel" aria-label="Applied scope">
      <p><strong>Company scope:</strong> {companies}</p>
      <p><strong>Posting dates:</strong> Not applied — fiscal period totals are not filtered by posting date.</p>
      {data?.version !== null && data?.version !== undefined && (
        <span className="fiscal-trend-version">Fiscal periods version {data.version}</span>
      )}
    </section>
  );
}

function Export({ view, version, onError }) {
  const exporting = useExportRun();
  const controllers = useRef(new Set());

  useEffect(() => () => {
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
  }, []);

  async function download(format) {
    const controller = new AbortController();
    controllers.current.add(controller);
    try {
      const response = await fetch(`${SERVICE}exportPeriods(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${version})`, { signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `jod_fiscal-periods_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (!controller.signal.aborted) onError(failure);
    } finally {
      controllers.current.delete(controller);
    }
  }

  return (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="fiscal-trend-export-note">Exports cover the current applied company scope and data version {version}.
        The fiscal-year and amount-basis filters on this page do not change the export.</p>
      <p>
        <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>Export CSV</button>{' '}
        <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Export Excel</button>
      </p>
      {exporting.status}
      <p className="fiscal-trend-export-note">{EXPORT_LIMIT_TEXT}</p>
    </section>
  );
}

function Page({ view, routeTab = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const origin = useDataOrigin('fiscal-periods');
  const [yearDraft, setYearDraft] = useState('');
  const [basisDraft, setBasisDraft] = useState('ALL');
  const [filters, setFilters] = useState({ year: '', basis: 'ALL' });
  const [dataState, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [pinned, togglePinned] = usePinned('fiscal-trend');
  const accessibleTotal = useAccessibleTotal(view.companies);
  const controllerRef = useRef(null);
  const criteriaKey = JSON.stringify([view.companies, filters.year, filters.basis, reload]);
  const preferences = useReportNumberPreferences();
  // Group EUR can be chosen only when the server has it, so company currency asks too.
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  const eurRead = useEurRead(eurTrendUrl(view), eurReload);
  // Nothing published for the selection is said as such, not as a failed check.
  const eurTrend = eurRead.error?.code === 'SourceNotPublished' ? { ...eurRead, error: EUR_NOTHING_PUBLISHED } : eurRead;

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
    controllerRef.current = controller;
    setData(null);
    setError(null);
    // In Group EUR nothing in company or document currency is read or shown.
    if (groupEur) return undefined;
    readPage(view.companies, filters, 0, null, controller.signal).then((first) => {
      if (!controller.signal.aborted) setData({ ...first, rows: first.rows, criteriaKey });
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view.companies, filters, reload, groupEur]);

  const data = dataState && dataState.criteriaKey === criteriaKey ? dataState : null;

  function applyFilters(event) {
    event.preventDefault();
    const year = yearDraft.trim();
    if (year && !/^\d{4}$/.test(year)) {
      setError(new Error('Enter a four-digit fiscal year, or leave it blank for all returned years.'));
      return;
    }
    setError(null);
    setFilters({ year, basis: basisDraft });
  }

  function clearFilters() {
    setYearDraft('');
    setBasisDraft('ALL');
    setError(null);
    setFilters({ year: '', basis: 'ALL' });
  }

  function removeFilter(key) {
    if (key === 'year') {
      setYearDraft('');
      setFilters((current) => ({ ...current, year: '' }));
    } else if (key === 'basis') {
      setBasisDraft('ALL');
      setFilters((current) => ({ ...current, basis: 'ALL' }));
    }
  }

  function handleExportError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  const versionChanged = error?.code === 'VersionChanged' || error?.status === 409;
  const series = data ? seriesFor(data.rows) : [];
  // Only companies whose periods are all loaded are charted (AUD-04).
  const charted = series.filter((group) => fiscalCompanyComplete(data.rows, data.more, group.company_code));
  const sourceFacts = {
    id: 'published fiscal periods',
    version: data?.version ?? undefined,
    dateBasis: 'Fiscal period assignment (K4)',
  };
  const denied = error && (error.status === 403 || error.code === 'AccessDenied');
  const status = error?.code === 'SourceNotPublished' || error?.status === 424 ? <ReportStatePanel state="unpublished" />
    : isSignInFailure(error) ? <ReportStatePanel state="sign-in" />
    : denied ? <ReportStatePanel state="denied" />
      : error ? (
        <ReportStatePanel
          state="error"
          reason={versionChanged
            ? 'The fiscal-period version changed while this report was open. Previous rows are withheld.'
            : `Fiscal periods could not be loaded: ${noStop(error.message)}.`}
          source={sourceFacts}
          onRetry={() => setReload((value) => value + 1)}
          retryLabel={versionChanged ? 'Refresh report' : 'Retry report'}
        />
      ) : null;
  const loadingOrEmpty = (
    <>
      {!data && !error && <ReportStatePanel state="loading" skeleton="panel" />}
      {data && data.rows.length === 0 && (
        <ReportStatePanel
          state={filters.year || filters.basis !== 'ALL' ? 'no-match' : 'no-activity'}
          reason="No fiscal-period rows were returned for this scope. Amounts are unknown, not zero."
          source={sourceFacts}
        />
      )}
    </>
  );
  const rowNote = data && data.rows.length > 0 ? (
    <p className="fiscal-trend-row-note">The fiscal period series uses {data.rows.length} returned period row(s). Missing numbered periods between returned periods in the same fiscal year are shown as unknown; no fiscal-year boundary is inferred, and no total is calculated in this screen.</p>
  ) : null;
  const rowsTable = (paged) => (
    <ReportRows
      ariaLabel="Rows"
      heading="Rows"
      tableLabel="Exact fiscal period rows"
      tableClassName="fiscal-trend-table"
      columns={PERIOD_COLUMNS}
      rowKey={(row) => `${row.version}|${row.company_code}|${row.fiscal_year}|${row.fiscal_period}|${row.basis}|${row.currency}|${row.origin}`}
      service={SERVICE}
      entity="Periods"
      params={[['companies', view.companies], ['expected_version', data.version]]}
      filters={appliedPeriodFilters(filters)}
      filterFields={PERIODS_FILTER_FIELDS}
      sortSpec={PERIODS_SORT}
      paged={paged}
      loadedSearch
      searchPlaceholder="Search loaded fiscal period rows"
      emptyMessage="No fiscal period rows were returned for this selection. Amounts are unknown, not zero."
      loadingMessage="Loading fiscal period rows…"
      errorMessage="Fiscal period rows could not be loaded"
      onRefresh={() => setReload((value) => value + 1)}
      onShowAllRows={paged ? undefined : () => changeTab('rows')}
    />
  );

  const filterBar = (
    <form className="fiscal-trend-filters" onSubmit={applyFilters} aria-label="Fiscal trend filters">
      <label>Fiscal year <input aria-label="Fiscal year" inputMode="numeric" maxLength="4" pattern="[0-9]{4}"
        placeholder="All years" value={yearDraft} onChange={(event) => setYearDraft(event.target.value)} /></label>
      {/* EUR has no document or local basis. */}
      {!groupEur && <label>Amount basis <select aria-label="Amount basis" value={basisDraft} onChange={(event) => setBasisDraft(event.target.value)}>
        <option value="ALL">All bases</option><option value="DOCUMENT">Document</option><option value="LOCAL">Local</option>
      </select></label>}
      <button className="button button-primary" type="submit">Apply filters</button>
      <button className="button" type="button" onClick={clearFilters}>Clear filters</button>
    </form>
  );

  const chips = [
    filters.year && {
      key: 'fiscal_year', text: `Fiscal year: ${filters.year}`,
      onClear: () => removeFilter('year'), clearLabel: 'Remove Fiscal year filter',
    },
    filters.basis !== 'ALL' && {
      key: 'basis', text: `Basis: ${filters.basis === 'DOCUMENT' ? 'Document' : 'Local'}`,
      onClear: () => removeFilter('basis'), clearLabel: 'Remove Basis filter',
    },
  ].filter(Boolean);

  const overview = (
    <>
      {status}
      {loadingOrEmpty}
      <p className="fiscal-trend-note" role="note">
        {originText(origin, 'Synthetic fiscal-period totals', 'Fiscal-period totals', 'Fiscal-period totals, some from synthetic data')}, not certified or reconciled to SAP. The selected dashboard posting-date range does not apply.
        Periods without a returned row are unknown, never zero. Fiscal and Invoiced publications have independent versions.
        Fiscal period mapping K4: periods 1–12 map to calendar months January–December; special periods 13–16 have no dates.
      </p>
      {rowNote}
      {data && data.rows.length > 0 && rowsTable(false)}
    </>
  );

  const rowsPanel = (
    <>
      {status}
      {loadingOrEmpty}
      {data && data.rows.length > 0 && (
        <>
          {rowNote}
          {rowsTable(true)}
        </>
      )}
    </>
  );

  const exportsPanel = (
    <>
      {status}
      {loadingOrEmpty}
      {data && data.version !== null && data.version !== undefined && (
        <Export view={view} version={data.version} onError={handleExportError} />
      )}
      {data && data.rows.length > 0 && (data.version === null || data.version === undefined) && (
        <ReportStatePanel state="unsupported" reason="Exports are available when a fiscal-periods version is shown for this scope." />
      )}
    </>
  );

  let serviceState;
  if (error?.code === 'SourceNotPublished' || error?.status === 424) serviceState = 'unpublished';
  else if (error?.code === 'VersionChanged' || error?.status === 409) serviceState = 'version-changed';
  else if (error) serviceState = 'error';
  else if (!data) serviceState = 'loading';
  else if (data.rows.length === 0) serviceState = filters.year || filters.basis !== 'ALL' ? 'no-match' : 'no-activity';
  else serviceState = 'ready';

  const selectedCodes = view.companies === 'all' ? null : String(view.companies).split(',').filter(Boolean);
  const totalCompanies = view.companies === 'all' ? accessibleTotal : (selectedCodes?.length ?? null);
  const returnedCompanies = data ? [...new Set(data.rows.map((row) => row.company_code).filter(Boolean))] : [];
  const coverageInfo = data ? {
    reporting: returnedCompanies.length,
    total: totalCompanies ?? undefined,
    note: 'Fiscal periods are filtered by company, fiscal year and amount basis; the dashboard date range is not applied.',
    items: returnedCompanies.map((code) => {
      const companyRows = data.rows.filter((row) => row.company_code === code);
      const years = [...new Set(companyRows.map((row) => row.fiscal_year))].sort();
      const periods = companyRows.map((row) => Number(row.fiscal_period)).filter(Number.isFinite);
      return {
        code,
        state: 'ready',
        stateLabel: 'Published',
        detail: `Fiscal year${years.length === 1 ? '' : 's'} ${years.join(', ') || '—'}${periods.length ? ` · periods ${Math.min(...periods)}–${Math.max(...periods)}` : ''}`,
      };
    }),
  } : undefined;

  const figure = data ? (
    <div className="fiscal-trend-figure">
      <p className="eyebrow">Fiscal periods</p>
      <p className="fiscal-trend-figure-big">
        <ReportNumber result={periodCount(data.rows.length, { label: 'Returned fiscal-period rows' })} />
      </p>
      <p className="muted">returned fiscal-period row{data.rows.length === 1 ? '' : 's'} at version {data.version === null || data.version === undefined ? 'unknown' : data.version}</p>
      <p className="muted">One clear series per company, basis, currency and origin, labelled with its {FISCAL_VARIANT_LABEL}. Numbered periods 1–12 follow the K4 calendar mapping; special periods 13–16 are shown separately without dates. Returned periods only: missing periods stay gaps, not zero, and no quarter is invented. No combined total is calculated.</p>
    </div>
  ) : null;

  const resultCount = data ? `${data.rows.length} returned fiscal-period row${data.rows.length === 1 ? '' : 's'} loaded` : null;
  const exportAction = data && data.version !== null && data.version !== undefined
    ? <button type="button" className="btn primary sm" onClick={() => changeTab('exports')}>Export</button>
    : data ? <span className="tag">Export unavailable</span> : null;
  const periodLabel = filters.year ? `Fiscal year ${filters.year}` : 'All fiscal years';
  const returnedYears = [...new Set((data?.rows ?? []).map((row) => row.fiscal_year).filter(Boolean))].sort();
  const explanationYear = filters.year
    ? `Fiscal year ${filters.year}`
    : returnedYears.length > 0
      ? `Returned fiscal years ${returnedYears.join(', ')}`
      : 'Returned fiscal periods';
  const explanation = `${explanationYear} columns per company, basis, currency and origin from the published fiscal-period rows, labelled with the K4 fiscal variant. Numbered periods follow the K4 calendar mapping, special periods 13–16 are kept separate without dates, and missing periods remain gaps. Returned periods only; no proration, invented quarters or joined mismatched fiscal calendars, and no combined total.`;

  const calculation = [
    ...calculationLines(FISCAL_TREND_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  if (groupEur) {
    return (
      <FiscalTrendEur
        view={view}
        trend={eurTrend}
        reload={eurReload}
        onReload={() => { setRateChanged(false); setEurReload((n) => n + 1); }}
        rateChanged={rateChanged}
        onRateChanged={() => { setRateChanged(true); setEurReload((n) => n + 1); }}
        year={filters.year}
        preferences={preferences}
        onGroupEurChange={onGroupEurChange}
        onExports={() => changeTab('exports')}
        frame={{
          ariaLabel: 'Fiscal period trend', reportTitle: 'Fiscal Trend', pinned, onTogglePin: togglePinned,
          backLabel: 'Group finance', backHref: '#/area/group-finance', eyebrow: 'Group finance / report',
          availableFilters: ['company_code', 'fiscal_year'], dateSemantics: 'none', fiscalYear: filters.year || undefined,
          companyLabel: companyScopeText(view.companies), onOpenCompanyPicker: openScopePicker, periodLabel,
          question: 'How did spend change through the year?', tab, onTabChange: changeTab,
          chips: chips.filter((chip) => chip.key === 'fiscal_year'), filterBar,
          onClearFilters: filters.year ? clearFilters : undefined,
          explore: [
            { key: 'invoiced-by-company', label: 'Invoiced by company', href: '#/report/invoiced-by-company' },
            { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
          ],
        }}
      />
    );
  }

  return (
    <div className="fiscal-trend">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Fiscal period trend"
        reportTitle="Fiscal Trend"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Group finance"
        backHref="#/area/group-finance"
        eyebrow="Group finance / report"
        definition={FISCAL_TREND_NOTES.definition}
        calculation={calculation}
        definitionDetails={[
          { label: 'Fiscal calendar', text: 'K4 mapping: fiscal periods 1–12 map to calendar months January–December; special periods 13–16 have no dates and are displayed separately.' },
          { label: 'Gaps', text: 'A numbered period with no returned row is shown as a gap; it is unknown, not zero.' },
          { label: 'Currency basis', text: 'Document and Local bases stay separate and are chosen with the amount basis filter. Group EUR is converted by the server and has its own view.' },
          { label: originText(origin, 'Synthetic status', 'Data status'), text: originText(origin, 'Synthetic fiscal-period totals, not certified or reconciled to SAP.', 'Fiscal-period totals, not certified or reconciled to SAP.', 'Fiscal-period totals, some from synthetic data, not certified or reconciled to SAP.') },
        ]}
        availableFilters={['company_code', 'fiscal_year', 'basis']}
        dateSemantics="none"
        fiscalYear={filters.year || undefined}
        serviceState={serviceState === 'unpublished' ? undefined : serviceState}
        dataVersion={data && data.version !== null ? data.version : undefined}
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        periodLabel={periodLabel}
        question="How did spend change through the year?"
        explanation={explanation}
        coverage={coverageInfo}
        scopeBar={(
          <>
            <AppliedScope view={view} data={data} />
            <EurSwitch value="company" available={Boolean(eurTrend.data)}
              reason={eurTrend.loading ? 'Checking whether EUR is available' : eurReason(eurTrend.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
          </>
        )}
        tab={tab}
        onTabChange={changeTab}
        chips={chips}
        filterBar={filterBar}
        onClearFilters={filters.year || filters.basis !== 'ALL' ? clearFilters : undefined}
        chart={data && data.rows.length > 0 ? (
          <section className="fiscal-trend-chart panel" aria-label="Fiscal period series">
            {charted.length < series.length && (
              <p className="fiscal-trend-note" role="status">
                <strong>{TREND_WITHHELD_TITLE}{charted.length > 0 ? ' for every company' : ''}.</strong>{' '}
                {TREND_WITHHELD_REASON} Narrow the companies, fiscal year or amount basis to complete it.
              </p>
            )}
            <div className="fiscal-trend-series-list">{charted.map((group) => (
              <SeriesChart key={`${group.company_code}|${group.basis}|${group.currency}|${group.origin}`} group={group} />
            ))}</div>
          </section>
        ) : undefined}
        figure={figure}
        resultCount={resultCount}
        exportAction={exportAction}
        explore={[
          { key: 'invoiced-by-company', label: 'Invoiced by company', href: '#/report/invoiced-by-company' },
          { key: 'invoiced', label: 'Invoiced', href: '#/report/invoiced' },
        ]}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: published fiscal periods · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published fiscal periods · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'fiscal-trend', title: 'Fiscal Trend', order: 21, area: 'group-finance', kind: 'report', Page };
