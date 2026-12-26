// Home: the Jones One target Business overview.
//
// Wired by the shell at the legacy #/home-classic route with the same props as before:
//   <HomePage view onNavigate areas needsYouCount filterBar />
// plus optional onOpenScope/onSelectCompany/pinnedReports for the integration
// lane. The page keeps every existing service read and version rule, adds only
// existing published reads (companies/myCompanies, po-counts/Companies,
// po-counts/Vendors), never converts or adds money in the browser, never
// fabricates a figure for an unpublished measure, and never shows a spurious
// ranking for a single company.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dated, text } from './api.js';
import { readMyCompanies } from './my-companies.js';
import { Icon, openScopeDialog } from './compare-common.jsx';
import {
  OVERVIEW_DEFAULT_ORDER, clearOverviewOrder, loadOverviewOrder, moveOverviewSection,
  normalizeOverviewOrder, saveOverviewOrder, singleCurrencyOrder,
} from './home-layout.js';
import {
  buildCompanies, currencyGroups, explicitCodes, initialCurrency, isUnpublishedError, isVersionError,
  performanceRows, publicationGaps, supplierNarrowSuggestion, supplierRankUrl,
} from './compare-model.js';
import {
  BusinessActivityPanel, FinancialsPanel, IndicatorCards, NeedsAttentionPanel,
  PerformancePanel, PinnedReportsPanel, PublicationCoveragePanel,
  SingleCompanyDetail, TopBusinessExceptions,
} from './compare-panels.jsx';
import {
  CompanyFirstHome, useHomeCompanyUi, useHomeNumberPreferences,
} from './home-company-first.jsx';
import { isSignInFailure, sanitizeServiceError } from './service-state.js';
import { ReportStatePanel } from './report-status.jsx';
import {
  CompanyDrawer, CoverageDialog, CurrencyHelpDialog, DisplaySettingsDialog, ThresholdsDialog,
} from './compare-dialogs.jsx';
import { JoDialog } from './compare-common.jsx';
import styles from './home-styles.js';
import { originText, useDataOrigin } from './data-origin.js';
import { datedText } from './date-format.js';
import { useCompleteTrend } from './home-trend.js';
import { noStop } from './sentence.js';

const SECTION_LABELS = {
  indicators: 'Business indicators',
  activity: 'Activity and priorities',
  financials: 'Company performance',
  coverage: 'Publication coverage',
  pinned: 'Pinned reports',
};
const LAYOUT_NOTE = 'Changes apply only after Save layout.';
const DEFAULT_LAYOUT_NOTE = 'Default order restored in the draft.';

function overviewStorageKey() {
  try {
    const host = globalThis.location?.hostname;
    return `jones-one:v3:home-overview-order:${typeof host === 'string' && host ? host : 'local'}`;
  } catch {
    return 'jones-one:v3:home-overview-order:local';
  }
}

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function periodText(view) {
  return view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates';
}

// --- Home data with per-source refresh --------------------------------------
// Home needs to retry only the source that failed (for example an Invoiced
// 503) without re-requesting unrelated panels. The shared compare-data hook
// refreshes every source at once, so Home keeps its own copy of the same
// published reads and version rules, with one refresh counter per source.
// Cancellation, version pinning, the 200-row entity bound and the
// supplier-range narrow all stay identical to the shared reads.
const HOME_INVOICED = 'odata/v4/invoiced/';
const HOME_PAID = 'odata/v4/paid/';
const HOME_COMMITTED = 'odata/v4/committed/';
const HOME_OPEN_COMMITMENT = 'odata/v4/open-commitment/';
const HOME_FISCAL = 'odata/v4/fiscal-periods/';
const HOME_PO_COUNTS = 'odata/v4/po-counts/';
const HOME_FISCAL_COLUMNS = ['version', 'company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin', 'total', 'lines'];
const HOME_FISCAL_ORDER = ['company_code', 'fiscal_year', 'fiscal_period', 'basis', 'currency', 'origin'];
const HOME_FISCAL_PAGE = 200;
const HOME_ENTITY_PAGE = 200;
const HOME_SOURCE_KEYS = ['companies', 'invoiced', 'paid', 'committed', 'open', 'fiscal', 'poCompanies', 'poVendors'];
const HOME_EMPTY_VERSIONS = Object.fromEntries(HOME_SOURCE_KEYS.map((key) => [key, 0]));

async function homeRead(url, signal) {
  let response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    // The request guard's typed errors (expired session, web page) stay as they are.
    if (error?.name === 'AbortError' || error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service could not be reached'), { kind: 'network' });
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code, noActivity: body.error?.['@jod.no_activity'],
    });
  }
  try {
    return await response.json();
  } catch (error) {
    if (error?.name === 'ApiError') throw error;
    throw Object.assign(new Error('the service returned an unexpected response instead of JSON'), {
      status: response.status, kind: 'malformed',
    });
  }
}

function homeFiscalUrl(companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  return `${HOME_FISCAL}Periods?companies=${encodeURIComponent(companies)}${expected}`
    + `&$select=${HOME_FISCAL_COLUMNS.join(',')}&$orderby=${HOME_FISCAL_ORDER.join(',')}`
    + `&$top=${HOME_FISCAL_PAGE}&$skip=${skip}`;
}

async function homeReadFiscalPage(companies, skip, version, signal) {
  const { value = [] } = await homeRead(homeFiscalUrl(companies, skip, version), signal);
  const rows = Array.isArray(value) ? value : [];
  const rowVersion = version ?? rows[0]?.version ?? null;
  if (rows.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned fiscal periods from different versions.'), { code: 'VersionChanged' });
  }
  return { rows, version: rowVersion, more: rows.length === HOME_FISCAL_PAGE };
}

async function homeReadEntity(url, signal) {
  const { value = [] } = await homeRead(url, signal);
  const rows = Array.isArray(value) ? value : [];
  const rowVersion = rows[0]?.version ?? null;
  if (rows.some((row) => (row.version ?? null) !== rowVersion) || (rows.length && rowVersion === null)) {
    throw Object.assign(new Error('The service returned rows from different or unknown versions.'), { code: 'VersionChanged' });
  }
  return { rows, version: rowVersion };
}

async function homeReadCompanies(fresh) {
  const data = await readMyCompanies({ fresh, current: true });
  return Array.isArray(data?.value) ? data.value : [];
}

function useHomeOverviewData(view) {
  const [versions, setVersions] = useState(HOME_EMPTY_VERSIONS);
  const [companies, setCompanies] = useState({ loading: true, rows: [], error: null });
  const [invoiced, setInvoiced] = useState({ loading: true, data: null, spend: null, spendError: null, error: null });
  const [paid, setPaid] = useState({ loading: true, data: null, error: null });
  const [committed, setCommitted] = useState({ loading: true, data: null, error: null });
  const [open, setOpen] = useState({ loading: true, data: null, error: null });
  const [fiscal, setFiscal] = useState({ loading: true, loadingMore: false, data: null, error: null });
  const [poCompanies, setPoCompanies] = useState({ loading: true, data: null, error: null });
  const [poVendors, setPoVendors] = useState({ loading: true, data: null, error: null });
  const [supplierRange, setSupplierRange] = useState(null);
  const fiscalController = useRef(null);

  const companiesList = view?.companies ?? '';
  const hasScope = Boolean(companiesList);
  const from = typeof view?.from === 'string' ? view.from : '';
  const to = typeof view?.to === 'string' ? view.to : '';
  const scopeKey = `${companiesList}|${from}|${to}`;
  const activeSupplierRange = supplierRange?.scope === scopeKey ? supplierRange : null;
  const supplierFrom = activeSupplierRange ? activeSupplierRange.from : from;
  const supplierTo = activeSupplierRange ? activeSupplierRange.to : to;
  const scopeView = { companies: companiesList, from, to };

  const refreshKeys = useCallback((keys) => {
    const list = Array.isArray(keys) ? keys : [keys];
    if (list.length === 0) return;
    setVersions((current) => {
      const next = { ...current };
      let changed = false;
      for (const key of list) {
        if (Object.hasOwn(next, key)) {
          next[key] += 1;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, []);

  // Applying the same scope again creates a new view object without changing
  // its company/date strings. Re-read every source in that case so a revoked
  // permission can never leave previously loaded values on screen.
  const previousView = useRef(null);
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = { view, scopeKey };
    if (!previous || !hasScope) return;
    if (previous.view === view || previous.scopeKey !== scopeKey) return;
    refreshKeys(HOME_SOURCE_KEYS);
  }, [view, scopeKey, hasScope, refreshKeys]);

  // Companies are scope-free and load once per mount or explicit refresh.
  useEffect(() => {
    const controller = new globalThis.AbortController();
    setCompanies((current) => ({ loading: true, rows: current.rows, error: null }));
    homeReadCompanies(versions.companies > HOME_EMPTY_VERSIONS.companies)
      .then((rows) => { if (!controller.signal.aborted) setCompanies({ loading: false, rows, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setCompanies({ loading: false, rows: [], error }); });
    return () => controller.abort();
  }, [versions.companies]);

  useEffect(() => {
    if (supplierRange && supplierRange.scope !== scopeKey) setSupplierRange(null);
  }, [scopeKey, supplierRange]);

  // Invoiced summary and its supplier-class breakdown pinned to that summary
  // version. A version conflict withholds both; TooManyRows keeps the summary.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setInvoiced({ loading: true, data: null, spend: null, spendError: null, error: null });
    (async () => {
      try {
        const summary = await homeRead(`${HOME_INVOICED}summary(companies=${text(companiesList)}${dated(scopeView)})`, controller.signal);
        let spend = null;
        let spendError = null;
        const supplierView = { from: supplierFrom, to: supplierTo };
        try {
          spend = await homeRead(`${HOME_INVOICED}supplierSpend(companies=${text(companiesList)}${dated(supplierView)},expected_version=${summary.version})`, controller.signal);
        } catch (error) {
          if (isVersionError(error)) throw Object.assign(error, { code: 'VersionChanged' });
          spendError = error;
        }
        if (!spendError && spend.version !== summary.version) {
          throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
        }
        if (!controller.signal.aborted) setInvoiced({ loading: false, data: summary, spend, spendError, error: null });
      } catch (error) {
        if (!controller.signal.aborted) setInvoiced({ loading: false, data: null, spend: null, spendError: null, error });
      }
    })();
    return () => controller.abort();
  }, [hasScope, companiesList, from, to, versions.invoiced, supplierFrom, supplierTo]);

  // Paid, Committed and Open Commitment are independent measures on their own
  // versions. Open Commitment takes no dates (its summary is date-free). Each
  // measure has its own effect so a retry touches only the failed measure.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setPaid({ loading: true, data: null, error: null });
    homeRead(`${HOME_PAID}summary(companies=${text(companiesList)}${dated(scopeView)})`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setPaid({ loading: false, data, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setPaid({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [hasScope, companiesList, from, to, versions.paid]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setCommitted({ loading: true, data: null, error: null });
    homeRead(`${HOME_COMMITTED}summary(companies=${text(companiesList)}${dated(scopeView)})`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setCommitted({ loading: false, data, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setCommitted({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [hasScope, companiesList, from, to, versions.committed]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setOpen({ loading: true, data: null, error: null });
    homeRead(`${HOME_OPEN_COMMITMENT}summary(companies=${text(companiesList)})`, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setOpen({ loading: false, data, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setOpen({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [hasScope, companiesList, versions.open]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    fiscalController.current = controller;
    setFiscal({ loading: true, loadingMore: false, data: null, error: null });
    homeReadFiscalPage(companiesList, 0, null, controller.signal)
      .then((first) => {
        if (!controller.signal.aborted) setFiscal({ loading: false, loadingMore: false, data: first, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setFiscal({ loading: false, loadingMore: false, data: null, error });
      });
    return () => {
      controller.abort();
      if (fiscalController.current === controller) fiscalController.current = null;
    };
  }, [hasScope, companiesList, versions.fiscal]);

  // PO counts by company and vendor rows: bounded entity reads (200 rows),
  // counts only, service publication coverage dates (dashboard dates do not
  // apply). Vendor names are withheld by the service for roles that may not
  // see them because no $select asks for vendor_name.
  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setPoCompanies({ loading: true, data: null, error: null });
    const url = `${HOME_PO_COUNTS}Companies?companies=${encodeURIComponent(companiesList)}`
      + `&$select=version,company_code,date_from,date_to,po_headers,po_lines`
      + `&$orderby=company_code&$top=${HOME_ENTITY_PAGE}&$skip=0`;
    homeReadEntity(url, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setPoCompanies({ loading: false, data, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setPoCompanies({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [hasScope, companiesList, versions.poCompanies]);

  useEffect(() => {
    if (!hasScope) return undefined;
    const controller = new globalThis.AbortController();
    setPoVendors({ loading: true, data: null, error: null });
    homeReadEntity(supplierRankUrl(HOME_PO_COUNTS, companiesList, HOME_ENTITY_PAGE), controller.signal)
      .then((data) => { if (!controller.signal.aborted) setPoVendors({ loading: false, data, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setPoVendors({ loading: false, data: null, error }); });
    return () => controller.abort();
  }, [hasScope, companiesList, versions.poVendors]);

  async function loadMoreFiscal() {
    const controller = fiscalController.current;
    if (!fiscal.data?.more || fiscal.data.version === null || fiscal.loadingMore || !controller || controller.signal.aborted) return;
    setFiscal((current) => ({ ...current, loadingMore: true, error: null }));
    try {
      const next = await homeReadFiscalPage(companiesList, fiscal.data.rows.length, fiscal.data.version, controller.signal);
      if (!controller.signal.aborted) {
        setFiscal((current) => (current.data && current.data.version === next.version
          ? { ...current, data: { ...current.data, rows: [...current.data.rows, ...next.rows], more: next.more }, loadingMore: false }
          : current));
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setFiscal({
          loading: false,
          loadingMore: false,
          data: isVersionError(error) ? null : fiscal.data,
          error,
        });
      }
    }
  }

  function narrowSupplier(range) { setSupplierRange({ ...range, scope: scopeKey }); }
  function clearSupplierNarrow() { setSupplierRange(null); }

  return {
    refreshKeys,
    scopeKey,
    hasScope,
    view: scopeView,
    companies,
    invoiced,
    paid,
    committed,
    open,
    fiscal,
    poCompanies,
    poVendors,
    supplierRange: activeSupplierRange,
    narrowSupplier,
    clearSupplierNarrow,
    loadMoreFiscal,
    isUnpublishedError,
  };
}

// AUD-62: 401 is an ended session and asks for sign-in; only 403 is a refusal of access.
function isAccessDeniedError(error) {
  return error?.status === 403
    || error?.code === 'AccessDenied' || error?.code === 'Forbidden';
}

function safeDeniedError(error) {
  const next = new Error('Access denied');
  if (error?.status !== undefined) next.status = error.status;
  if (error?.code !== undefined) next.code = error.code;
  return next;
}

// Permission failures never pass a server message through to the panel text:
// a denied role must not see restricted names or details from an error body.
// Other failures are also sanitised so parser/HTML/network internals never
// reach the screen.
function safePanelError(error) {
  if (!error) return error;
  if (isAccessDeniedError(error)) return safeDeniedError(error);
  // The request guard words its own errors and echoes no response body.
  if (error.name === 'ApiError') return error;
  return sanitizeServiceError(error, 'the service could not be loaded');
}

function safePanelState(state) {
  if (!state) return state;
  let next = state;
  if (state.error) next = { ...next, error: safePanelError(state.error) };
  if (state.spendError) next = { ...next, spendError: safePanelError(state.spendError) };
  return next;
}

function SourceErrorNotices({ sources, onRetry }) {
  const failed = (Array.isArray(sources) ? sources : []).filter(({ state, error }) => {
    const failure = error ?? state?.error;
    return Boolean(failure) && !isUnpublishedError(failure);
  });
  if (failed.length === 0) return null;
  return (
    <div className="jo-error-notices" role="group" aria-label="Home data errors">
      {failed.map(({ key, label, state, error, retryKey }) => {
        const failure = error ?? state?.error;
        const denied = isAccessDeniedError(failure);
        const version = !denied && isVersionError(failure);
        const signIn = !denied && !version && isSignInFailure(failure);
        const message = denied
          ? `${label}: Access denied. You do not have permission to view this data.`
          : version
            ? `${label}: data version changed. Previous values are withheld.`
            : failure.name === 'ApiError'
              ? `${label}: ${failure.message}`
              : signIn
                ? `${label}: Sign-in required. Sign in again, then retry.`
                : `${label} could not be loaded: ${noStop(failure.message)}.`;
        return (
          <div className="jo-source-error" key={key} role="alert" data-home-error={key}>
            <span>{message}</span>
            {!signIn && typeof onRetry === 'function' && (
              <button type="button" className="jo-btn"
                onClick={() => onRetry(retryKey ?? key)}>
                {version ? `Refresh ${label}` : `Retry ${label}`}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AccessDeniedPanel({ onRetry }) {
  return (
    <section className="jo-panel" role="alert" aria-label="Access denied" data-home-access-denied="true">
      <h2>Access denied</h2>
      <p className="jo-muted">
        You do not have permission to view this data. Ask an administrator if you need access.
      </p>
      {typeof onRetry === 'function' && (
        <div className="jo-actions jo-space">
          <button type="button" className="jo-btn" onClick={onRetry}>Retry</button>
        </div>
      )}
    </section>
  );
}

function scopedStateMap(data) {
  return {
    invoiced: safePanelState(data.invoiced),
    paid: safePanelState(data.paid),
    committed: safePanelState(data.committed),
    open: safePanelState(data.open),
    fiscal: safePanelState(data.fiscal),
    poCompanies: safePanelState(data.poCompanies),
    poVendors: safePanelState(data.poVendors),
  };
}

function OldHomeNotice() {
  return (
    <section className="old-home-notice" role="note" aria-label="Old Home notice">
      <p>
        <strong>This is the old Home.</strong> The current Home is at{' '}
        <a href="#/home">#/home — open the current Home</a>.
      </p>
    </section>
  );
}

export function HomePage({
  view, onNavigate, areas, needsYouCount, filterBar, onOpenScope, onSelectCompany, pinnedReports,
  amountMode, onAmountModeChange, chartMode: chartModeProp, onChartModeChange, numberPreferences,
}) {
  const data = useHomeOverviewData(view);
  // Nothing to label until a scope puts figures on the screen.
  const origin = useDataOrigin(...(data.hasScope
    ? ['invoiced', 'paid', 'committed', 'open-commitment', 'fiscal-periods', 'po-counts'] : []));
  const platformPreferences = useHomeNumberPreferences(numberPreferences);
  const panel = useMemo(() => scopedStateMap(data), [
    data.invoiced, data.paid, data.committed, data.open, data.fiscal, data.poCompanies, data.poVendors,
  ]);
  const [localExact, setLocalExact] = useState(false);
  const [localChartMode, setLocalChartMode] = useState('line');
  // The shell owns the shared display preferences when supplied; standalone
  // callers keep the local fallback and the same compact/line defaults.
  const exact = amountMode === 'exact' || amountMode === 'compact' ? amountMode === 'exact' : localExact;
  const setExact = (next) => {
    const value = Boolean(next);
    if (typeof onAmountModeChange === 'function') onAmountModeChange(value ? 'exact' : 'compact');
    else setLocalExact(value);
  };
  const chartMode = chartModeProp === 'bars' || chartModeProp === 'line' ? chartModeProp : localChartMode;
  const setChartMode = (next) => {
    const value = next === 'bars' ? 'bars' : 'line';
    if (typeof onChartModeChange === 'function') onChartModeChange(value);
    else setLocalChartMode(value);
  };
  const [currency, setCurrency] = useState('');
  const storageKey = useMemo(() => overviewStorageKey(), []);
  const initialLayout = useMemo(() => loadOverviewOrder(browserStorage(), storageKey), [storageKey]);
  const [order, setOrder] = useState(initialLayout.order);
  const [persistedOrder, setPersistedOrder] = useState(initialLayout.persisted);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [draftOrder, setDraftOrder] = useState(initialLayout.order);
  const [layoutStatus, setLayoutStatus] = useState(LAYOUT_NOTE);
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const [currencyHelpOpen, setCurrencyHelpOpen] = useState(false);
  const [displaySettingsOpen, setDisplaySettingsOpen] = useState(false);
  const [coverageFocus, setCoverageFocus] = useState(undefined);
  const [drawerCompany, setDrawerCompany] = useState(null);
  const [compareExpanded, setCompareExpanded] = useState(false);
  const customizeTrigger = useRef(null);
  const pendingMoveFocus = useRef(null);
  const statusRef = useRef(null);

  const summaryData = useMemo(() => [
    panel.invoiced.data, panel.paid.data, panel.committed.data, panel.open.data,
  ].filter(Boolean), [panel.invoiced.data, panel.paid.data, panel.committed.data, panel.open.data]);
  const companies = useMemo(() => buildCompanies({
    rows: data.companies.rows,
    view,
    summaries: summaryData,
    fiscalRows: panel.fiscal.data?.rows ?? [],
  }), [data.companies.rows, view, summaryData, panel.fiscal.data]);
  const groups = useMemo(() => currencyGroups(companies), [companies]);
  const groupsKey = groups.map((group) => group.currency).join('|');
  useEffect(() => {
    if (!groups.some((group) => group.currency === currency)) {
      setCurrency(initialCurrency(companies, groups));
    }
  }, [groupsKey, companies, groups, currency]);
  const selectedCurrency = groups.some((group) => group.currency === currency)
    ? currency : initialCurrency(companies, groups);
  const singleCompany = Boolean(view?.companies) && companies.length === 1;
  // AUD-71: when one page does not hold the history, Business activity reads the server's complete answer itself.
  const activityCodes = useMemo(
    () => (panel.fiscal.data?.more ? companies.map((company) => company.code).filter(Boolean) : []),
    [panel.fiscal.data, companies],
  );
  const activityFiscal = useCompleteTrend(panel.fiscal, activityCodes);
  const singleLocalCurrency = groups.length === 1 && groups[0].currency !== 'UNSPECIFIED';
  const effectiveOrder = singleLocalCurrency
    ? singleCurrencyOrder(order, persistedOrder)
    : normalizeOverviewOrder(order);
  const states = useMemo(() => ({
    invoiced: panel.invoiced, paid: panel.paid, committed: panel.committed, open: panel.open,
    fiscal: panel.fiscal, poCompanies: panel.poCompanies, poVendors: panel.poVendors,
  }), [panel.invoiced, panel.paid, panel.committed, panel.open, panel.fiscal, panel.poCompanies, panel.poVendors]);
  const performance = useMemo(() => {
    const result = performanceRows({
      companies,
      invoicedState: panel.invoiced,
      poCompaniesState: panel.poCompanies,
    });
    const scopeNote = 'This table checks only PO counts and the Invoiced summary; Paid, Committed and Open commitment are not checked here.';
    return {
      ...result,
      rows: result.rows.map((row) => {
        if (row.status === 'Complete') {
          return { ...row, status: 'PO counts + Invoiced published', statusDetail: `${row.statusDetail} ${scopeNote}` };
        }
        if (row.status === 'Published zero') {
          return { ...row, status: 'PO counts + Invoiced published zero', statusDetail: `${row.statusDetail} ${scopeNote}` };
        }
        return { ...row, statusDetail: `${row.statusDetail} ${scopeNote}` };
      }),
    };
  }, [companies, panel.invoiced, panel.poCompanies]);
  const gaps = useMemo(() => publicationGaps(states, companies.map((company) => company.code)), [states, companies]);
  const narrowSuggestion = useMemo(
    () => supplierNarrowSuggestion(panel.fiscal.data?.rows ?? [], view),
    [panel.fiscal.data, view],
  );
  const selectedCodes = explicitCodes(view);
  const companyListDenied = isAccessDeniedError(data.companies?.error) && !data.companies.loading;
  const companyListSignIn = isSignInFailure(data.companies?.error) && !data.companies.loading;
  const financialErrorSources = [
    { key: 'invoiced', label: 'Invoiced', state: panel.invoiced },
    { key: 'committed', label: 'Committed', state: panel.committed },
    { key: 'open', label: 'Open Commitment', state: panel.open },
    { key: 'paid', label: 'Paid', state: panel.paid },
    { key: 'poCompanies', label: 'PO counts', state: panel.poCompanies },
  ];
  if (!panel.invoiced.error && panel.invoiced.spendError && panel.invoiced.spendError.code !== 'TooManyRows') {
    financialErrorSources.push({
      key: 'invoiced-supplier', retryKey: 'invoiced', label: 'Supplier class breakdown', error: panel.invoiced.spendError,
    });
  }
  const indicatorErrorSources = [
    { key: 'poVendors', label: 'Supplier PO counts', state: panel.poVendors },
  ];
  function retryFinancialFailures() {
    const keys = [];
    if (panel.invoiced.error && !isUnpublishedError(panel.invoiced.error)) keys.push('invoiced');
    if (panel.paid.error && !isUnpublishedError(panel.paid.error)) keys.push('paid');
    if (panel.committed.error && !isUnpublishedError(panel.committed.error)) keys.push('committed');
    if (panel.open.error && !isUnpublishedError(panel.open.error)) keys.push('open');
    if (panel.poCompanies.error && !isUnpublishedError(panel.poCompanies.error)) keys.push('poCompanies');
    if (keys.length > 0) data.refreshKeys(keys);
  }
  const retryFiscal = () => data.refreshKeys(['fiscal']);
  const retrySource = (key) => data.refreshKeys([key]);
  const retryCell = (key) => {
    const sourceKey = {
      invoiced: 'invoiced', paid: 'paid', committed: 'committed',
      openCommitment: 'open', open: 'open', fiscal: 'fiscal',
    }[key];
    if (sourceKey) data.refreshKeys([sourceKey]);
  };
  const companyUi = useHomeCompanyUi({ scopeKey: data.scopeKey, companies });
  useEffect(() => {
    setCompareExpanded(false);
  }, [view?.companies, view?.from, view?.to]);
  const onOpen = (target) => { if (typeof onNavigate === 'function') onNavigate(target); };
  const openScope = () => openScopeDialog(onOpenScope);
  const handleSelectCompany = (code) => {
    if (typeof onSelectCompany === 'function') onSelectCompany(code);
    else openScope();
  };

  function openCustomize() {
    setDraftOrder([...(effectiveOrder ?? order)]);
    setLayoutStatus(LAYOUT_NOTE);
    setCustomizeOpen(true);
  }
  function closeCustomize() {
    setCustomizeOpen(false);
    customizeTrigger.current?.focus();
  }
  function moveDraft(id, direction) {
    const from = draftOrder.indexOf(id);
    const to = from + direction;
    if (from === -1 || to < 0 || to >= draftOrder.length) return;
    const next = moveOverviewSection(draftOrder, id, direction);
    pendingMoveFocus.current = { id, direction };
    setDraftOrder(next);
    setLayoutStatus(`${SECTION_LABELS[id]} is now position ${to + 1} of ${next.length}`);
  }
  function resetDraft() {
    const defaults = singleLocalCurrency
      ? singleCurrencyOrder(OVERVIEW_DEFAULT_ORDER, false)
      : [...OVERVIEW_DEFAULT_ORDER];
    setDraftOrder(defaults);
    setLayoutStatus(DEFAULT_LAYOUT_NOTE);
  }
  function saveLayout() {
    const next = normalizeOverviewOrder(draftOrder);
    const defaults = singleLocalCurrency
      ? singleCurrencyOrder(OVERVIEW_DEFAULT_ORDER, false)
      : [...OVERVIEW_DEFAULT_ORDER];
    const isDefault = next.length === defaults.length && next.every((id, index) => id === defaults[index]);
    setOrder(next);
    setPersistedOrder(!isDefault);
    const storage = browserStorage();
    if (isDefault) clearOverviewOrder(storage, storageKey);
    else saveOverviewOrder(storage, storageKey, next);
    closeCustomize();
  }
  useEffect(() => {
    if (!customizeOpen || !pendingMoveFocus.current) return;
    const { id, direction } = pendingMoveFocus.current;
    pendingMoveFocus.current = null;
    const dialog = document.querySelector('dialog[open]');
    if (!dialog) return;
    const buttons = [...dialog.querySelectorAll(`button[data-move="${id}"]`)];
    const target = buttons.find((button) => Number(button.dataset.direction) === direction && !button.disabled)
      ?? buttons.find((button) => !button.disabled);
    target?.focus();
  }, [customizeOpen, draftOrder]);

  function renderSection(id) {
    if (id === 'indicators') {
      return (
        <div data-home-section="indicators" key={id}>
          <SourceErrorNotices sources={indicatorErrorSources} onRetry={retrySource} />
          <IndicatorCards
            invoicedState={panel.invoiced}
            vendorState={panel.poVendors}
            poCompaniesState={panel.poCompanies}
            selectedCodes={selectedCodes}
            onOpen={onOpen}
          />
        </div>
      );
    }
    if (id === 'activity') {
      return (
        <div data-home-section="activity" key={id}>
          <div className="jo-charts">
            <BusinessActivityPanel
              fiscalState={activityFiscal}
              view={view}
              companies={companies}
              selectedCurrency={selectedCurrency}
              singleCompany={singleCompany}
              chartMode={chartMode}
              onChartModeChange={setChartMode}
              onRefresh={retryFiscal}
              onLoadMoreFiscal={data.loadMoreFiscal}
              onOpen={onOpen}
            />
            <NeedsAttentionPanel
              needsYouCount={needsYouCount}
              gaps={gaps}
              onOpenNeeds={() => onOpen('needs')}
              onOpenCoverage={() => setCoverageFocus(null)}
            />
          </div>
        </div>
      );
    }
    if (id === 'financials') {
      return (
        <div data-home-section="financials" key={id} className="jo-stack-tight">
          <FinancialsPanel
            view={view}
            companies={companies}
            groups={groups}
            currency={selectedCurrency}
            onCurrencyChange={setCurrency}
            states={states}
            poState={panel.poCompanies}
            exact={exact}
            onExactChange={setExact}
            onOpen={onOpen}
            onOpenCompany={setDrawerCompany}
            onOpenScope={openScope}
            onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
            onOpenCurrencyHelp={() => setCurrencyHelpOpen(true)}
            onRefresh={retryFinancialFailures}
            invoicedState={panel.invoiced}
            narrow={data.supplierRange}
            narrowSuggestion={narrowSuggestion}
            onNarrow={data.narrowSupplier}
            onClearNarrow={data.clearSupplierNarrow}
            variant="home"
            singleCompany={singleCompany}
          />
          {singleCompany ? (
            <SingleCompanyDetail
              company={companies[0]}
              states={states}
              poState={panel.poCompanies}
              exact={exact}
              onOpen={onOpen}
              onOpenScope={openScope}
              onOpenCompany={setDrawerCompany}
              onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
            />
          ) : (
            <>
              <TopBusinessExceptions
                companies={groups.length > 1
                  ? companies.filter((company) => company.currency === selectedCurrency)
                  : companies}
                states={states}
                gaps={gaps}
                onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
              />
              <PerformancePanel
                rows={performance.rows}
                limit={compareExpanded ? 0 : 5}
                heading={compareExpanded ? 'Compare companies' : 'Company performance'}
                showCompareAll
                compareAllExpanded={compareExpanded}
                onCompareAllToggle={() => setCompareExpanded((value) => !value)}
                onOpen={onOpen}
                onOpenCompany={setDrawerCompany}
                onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                onOpenThresholds={setThresholdsOpen}
              />
            </>
          )}
        </div>
      );
    }
    if (id === 'coverage') {
      return (
        <div data-home-section="coverage" key={id}>
          <PublicationCoveragePanel
            companies={companies}
            states={states}
            poCompanies={panel.poCompanies}
            fiscal={panel.fiscal}
            gaps={gaps}
            onOpen={onOpen}
            onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
            onOpenScope={openScope}
          />
        </div>
      );
    }
    return (
      <div data-home-section="pinned" key={id}>
        <PinnedReportsPanel areas={areas} onOpen={onOpen} />
      </div>
    );
  }

  function customizeDialog() {
    if (!customizeOpen) return null;
    return (
      <JoDialog
        title="Customise Home"
        onClose={closeCustomize}
        footer={(
          <>
            <button type="button" className="jo-btn" onClick={resetDraft}>Restore defaults</button>
            <span className="jo-dialog-buttons">
              <button type="button" className="jo-btn" onClick={closeCustomize}>Cancel</button>
              <button type="button" className="jo-btn primary" onClick={saveLayout}>Save layout</button>
            </span>
          </>
        )}
      >
        <p className="jo-muted">
          Move any section up or down. Your scope, values and in-panel filters stay as they are; changes apply only
          after Save layout.
        </p>
        <ol className="jo-order-list">
          {draftOrder.map((id, index) => (
            <li className="jo-order-row" key={id}>
              <span className="jo-order-name">
                <span className="jo-order-num" aria-hidden="true">{index + 1}</span>
                {SECTION_LABELS[id]}
              </span>
              <span className="jo-order-actions">
                <button type="button" data-move={id} data-direction="-1"
                  aria-label={`Move ${SECTION_LABELS[id]} up`} disabled={index === 0}
                  onClick={() => moveDraft(id, -1)}>
                  <span aria-hidden="true">↑</span>
                </button>
                <button type="button" data-move={id} data-direction="1"
                  aria-label={`Move ${SECTION_LABELS[id]} down`} disabled={index === draftOrder.length - 1}
                  onClick={() => moveDraft(id, 1)}>
                  <span aria-hidden="true">↓</span>
                </button>
              </span>
            </li>
          ))}
        </ol>
        <p className="jo-dialog-status" role="status" aria-live="polite" ref={statusRef}>{layoutStatus}</p>
        <p className="jo-muted">Saved in this browser only.</p>
      </JoDialog>
    );
  }

  if (!view?.companies) {
    return (
      <>
        <style>{styles}</style>
        <section className="home" aria-label="Home">
          <OldHomeNotice />
          <header className="jo-title">
            <div>
              <h1>Home</h1>
              <p className="jo-muted">Select a company scope to see published indicators, activity and financials.</p>
            </div>
            <div className="jo-actions">
              <button type="button" className="jo-btn" ref={customizeTrigger} onClick={openCustomize}>
                Customise Home
              </button>
            </div>
          </header>
          {filterBar}
          {companyListSignIn ? (
            <ReportStatePanel state="sign-in" />
          ) : companyListDenied ? (
            <AccessDeniedPanel onRetry={() => data.refreshKeys(HOME_SOURCE_KEYS)} />
          ) : (
            <section className="jo-panel" aria-label="Choose a scope">
              <h2>Choose a scope to continue</h2>
              <p className="jo-muted">
                Select one or more company codes, or opt in to all companies, then return to Home. No figures are shown
                until a scope is chosen.
              </p>
            </section>
          )}
          {customizeDialog()}
        </section>
      </>
    );
  }

  return (
    <>
      <style>{styles}</style>
      <section className="home" aria-label="Home">
        <OldHomeNotice />
        <header className="jo-title">
          <div>
            <h1>Home</h1>
            <p className="jo-muted">
              Period {periodText(view)} · Project forecast as-of: not published · Company code currency only
            </p>
          </div>
          <div className="jo-actions">
            <button type="button" className="jo-btn" aria-label="Display settings"
              onClick={() => setDisplaySettingsOpen(true)}>
              <Icon name="tune" /> Display settings
            </button>
            <button type="button" className="jo-btn" ref={customizeTrigger} onClick={openCustomize}>
              Customise Home
            </button>
          </div>
        </header>
        {filterBar}
        {companyListSignIn ? (
          <ReportStatePanel state="sign-in" />
        ) : companyListDenied ? (
          <AccessDeniedPanel onRetry={() => data.refreshKeys(HOME_SOURCE_KEYS)} />
        ) : (
          <>
            <CompanyFirstHome
              companies={companies}
              view={view}
              states={states}
              companyList={data.companies}
              platformPreferences={platformPreferences}
              chartMode={chartMode}
              onChartModeChange={setChartMode}
              onOpenCoverage={() => setCoverageFocus(null)}
              onSelectCompany={handleSelectCompany}
              onRetryCell={retryCell}
              errorNotices={<SourceErrorNotices sources={financialErrorSources} onRetry={retrySource} />}
              uiState={companyUi}
            />
            <div className="jo-stack">
              {effectiveOrder.map((id) => renderSection(id))}
            </div>
          </>
        )}
        <footer className="jo-footer">
          <span>{originText(origin, 'Synthetic data · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</span>
          <span>Read only · subject to reconciliation</span>
          <span>Each panel shows its service version</span>
        </footer>
        {customizeDialog()}
        {thresholdsOpen && <ThresholdsDialog onClose={() => setThresholdsOpen(false)} />}
        {currencyHelpOpen && (
          <CurrencyHelpDialog
            onClose={() => setCurrencyHelpOpen(false)}
            onOpenCoverage={() => { setCurrencyHelpOpen(false); setCoverageFocus(null); }}
          />
        )}
        {displaySettingsOpen && (
          <DisplaySettingsDialog
            exact={exact}
            onExactChange={setExact}
            chartMode={chartMode}
            onChartModeChange={setChartMode}
            onClose={() => setDisplaySettingsOpen(false)}
          />
        )}
        {!companyListDenied && coverageFocus !== undefined && (
          <CoverageDialog
            companies={companies}
            states={states}
            poCompanies={panel.poCompanies}
            fiscal={panel.fiscal}
            focusCode={coverageFocus}
            onClose={() => setCoverageFocus(undefined)}
            onOpenScope={openScope}
          />
        )}
        {!companyListDenied && drawerCompany && (
          <CompanyDrawer
            company={drawerCompany}
            states={states}
            poCompanies={panel.poCompanies}
            onClose={() => setDrawerCompany(null)}
            onSelectCompany={handleSelectCompany}
            onOpenScope={openScope}
          />
        )}
      </section>
    </>
  );
}

export { CompareCompaniesPage } from './compare-companies.jsx';
export default HomePage;
