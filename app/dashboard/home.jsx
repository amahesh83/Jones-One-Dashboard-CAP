// Home: the Jones One target Business overview.
//
// Wired by the shell at #/home with the same props as before:
//   <HomePage view onNavigate areas needsYouCount filterBar />
// plus optional onOpenScope/onSelectCompany/pinnedReports for the integration
// lane. The page keeps every existing service read and version rule, adds only
// existing published reads (companies/myCompanies, po-counts/Companies,
// po-counts/Vendors), never converts or adds money in the browser, never
// fabricates a figure for an unpublished measure, and never shows a spurious
// ranking for a single company.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, ScopeBand, openScopeDialog } from './compare-common.jsx';
import {
  OVERVIEW_DEFAULT_ORDER, clearOverviewOrder, loadOverviewOrder, moveOverviewSection,
  normalizeOverviewOrder, saveOverviewOrder, singleCurrencyOrder,
} from './home-layout.js';
import {
  buildCompanies, currencyGroups, explicitCodes, initialCurrency, performanceRows,
  publicationGaps, supplierNarrowSuggestion,
} from './compare-model.js';
import { useOverviewData } from './compare-data.js';
import {
  BusinessActivityPanel, FinancialsPanel, IndicatorCards, NeedsAttentionPanel,
  PerformancePanel, PinnedReportsPanel, PublicationCoveragePanel, SingleCompanyDetail,
  TopBusinessExceptions,
} from './compare-panels.jsx';
import {
  CompanyDrawer, CoverageDialog, CurrencyHelpDialog, DisplaySettingsDialog, ThresholdsDialog,
} from './compare-dialogs.jsx';
import { JoDialog } from './compare-common.jsx';
import styles from './home-styles.js';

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
  return view?.from && view?.to ? `${view.from} to ${view.to}` : 'All dates';
}

export function HomePage({
  view, onNavigate, areas, needsYouCount, filterBar, onOpenScope, onSelectCompany, pinnedReports,
  amountMode, onAmountModeChange, chartMode: chartModeProp, onChartModeChange,
}) {
  const data = useOverviewData(view);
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
    data.invoiced.data, data.paid.data, data.committed.data, data.open.data,
  ].filter(Boolean), [data.invoiced.data, data.paid.data, data.committed.data, data.open.data]);
  const companies = useMemo(() => buildCompanies({
    rows: data.companies.rows,
    view,
    summaries: summaryData,
    fiscalRows: data.fiscal.data?.rows ?? [],
  }), [data.companies.rows, view, summaryData, data.fiscal.data]);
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
  const singleLocalCurrency = groups.length === 1 && groups[0].currency !== 'UNSPECIFIED';
  const effectiveOrder = singleLocalCurrency
    ? singleCurrencyOrder(order, persistedOrder)
    : normalizeOverviewOrder(order);
  const states = useMemo(() => ({
    invoiced: data.invoiced, paid: data.paid, committed: data.committed, open: data.open,
  }), [data.invoiced, data.paid, data.committed, data.open]);
  const performance = useMemo(() => performanceRows({
    companies,
    invoicedState: data.invoiced,
    poCompaniesState: data.poCompanies,
  }), [companies, data.invoiced, data.poCompanies]);
  const gaps = useMemo(() => publicationGaps(states), [states]);
  const narrowSuggestion = useMemo(
    () => supplierNarrowSuggestion(data.fiscal.data?.rows ?? [], view),
    [data.fiscal.data, view],
  );
  const selectedCodes = explicitCodes(view);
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
          <IndicatorCards
            invoicedState={data.invoiced}
            vendorState={data.poVendors}
            poCompaniesState={data.poCompanies}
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
              fiscalState={data.fiscal}
              view={view}
              companies={companies}
              selectedCurrency={selectedCurrency}
              singleCompany={singleCompany}
              chartMode={chartMode}
              onChartModeChange={setChartMode}
              onRefresh={data.refresh}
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
            companies={companies}
            groups={groups}
            currency={selectedCurrency}
            onCurrencyChange={setCurrency}
            states={states}
            poState={data.poCompanies}
            exact={exact}
            onExactChange={setExact}
            onOpen={onOpen}
            onOpenCompany={setDrawerCompany}
            onOpenScope={openScope}
            onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
            onOpenCurrencyHelp={() => setCurrencyHelpOpen(true)}
            onRefresh={data.refresh}
            invoicedState={data.invoiced}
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
              poState={data.poCompanies}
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
            poCompanies={data.poCompanies}
            fiscal={data.fiscal}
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
        title="Customize Home"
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
        <section className="home" aria-label="Business overview">
          <header className="jo-title">
            <div>
              <h1>Business overview</h1>
              <p className="jo-muted">Select a company scope to see published indicators, activity and financials.</p>
            </div>
            <div className="jo-actions">
              <button type="button" className="jo-btn" ref={customizeTrigger} onClick={openCustomize}>
                Customize Home
              </button>
            </div>
          </header>
          {filterBar}
          <section className="jo-panel" aria-label="Choose a scope">
            <h2>Choose a scope to continue</h2>
            <p className="jo-muted">
              Select one or more company codes, or opt in to all companies, then return to Home. No figures are shown
              until a scope is chosen.
            </p>
          </section>
          {customizeDialog()}
        </section>
      </>
    );
  }

  return (
    <>
      <style>{styles}</style>
      <section className="home" aria-label="Business overview">
        <header className="jo-title">
          <div>
            <h1>Business overview</h1>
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
              Customize Home
            </button>
          </div>
        </header>
        {filterBar}
        <ScopeBand
          companies={companies}
          groups={groups}
          selectedCurrency={selectedCurrency}
          view={view}
          onOpenHelp={() => setCurrencyHelpOpen(true)}
          onOpenCoverage={() => setCoverageFocus(null)}
        />
        <div className="jo-stack">
          {effectiveOrder.map((id) => renderSection(id))}
        </div>
        <footer className="jo-footer">
          <span>Synthetic data · not reconciled or certified to SAP</span>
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
        {coverageFocus !== undefined && (
          <CoverageDialog
            companies={companies}
            states={states}
            poCompanies={data.poCompanies}
            fiscal={data.fiscal}
            focusCode={coverageFocus}
            onClose={() => setCoverageFocus(undefined)}
            onOpenScope={openScope}
          />
        )}
        {drawerCompany && (
          <CompanyDrawer
            company={drawerCompany}
            states={states}
            poCompanies={data.poCompanies}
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
