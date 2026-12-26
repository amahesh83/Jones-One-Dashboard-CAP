// Compare companies to the Jones One target: Performance, Order volume and
// Financials in that order. Uses the same authorised scope, service reads,
// version pins and unavailable states as the Overview. No cross-currency
// amounts, no averaged percentages and no spurious ranking for one company.
import { useEffect, useMemo, useState } from 'react';
import { DataDates } from './data-dates.jsx';
import { COMPARE_MEASURES } from './data-dates-pages.js';
import { serializeSlice } from './report-slice.js';
import {
  CompanyIdentity, Icon, PanelState, goHash, openScopeDialog,
} from './compare-common.jsx';
import {
  ORDER_VOLUME_METRICS, THRESHOLDS, buildCompanies, compareNumberPreferences, currencyGroups,
  formatCountDisplay, initialCurrency, orderVolumeModel, performanceRows, rankedOrderVolume,
  scopeSummary,
} from './compare-model.js';
import { useOverviewData } from './compare-data.js';
import {
  CompareEurFinancials, FinancialsPanel, PerformancePanel, SelectionScopeBand, SingleCompanyDetail,
} from './compare-panels.jsx';
import { CompareCoverageSummary } from './compare-company-first.jsx';
import { failureMessageFor } from './service-state.js';
import {
  CompanyDrawer, CoverageDialog, CurrencyHelpDialog, ThresholdsDialog,
} from './compare-dialogs.jsx';
import styles from './home-styles.js';
import { datedText } from './date-format.js';
import { savedNumberFormat } from './number-format.js';

function companySelectionText(companies, view, companyList = null) {
  return scopeSummary({ companies, view, companyList }).selectionText;
}

function OrderVolumeSection({
  companies, poState, singleCompany, onOpen, onOpenScope, onRefresh, prefs,
}) {
  const [metric, setMetric] = useState('po');
  const model = orderVolumeModel({ companies, poState });
  const ranked = model.status === 'ready' ? rankedOrderVolume(model.rows, metric) : null;
  return (
    <section className="jo-panel" aria-label="Order volume" data-panel="order-volume">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>Order volume</h2>
          <p className="jo-muted">
            Distinct purchase orders and eligible PO lines by company. Counts only; no currency total is shown.
            Dashboard period is not applied — service coverage dates are named below.
          </p>
        </div>
        {!singleCompany && (
          <div role="group" aria-label="Order volume measure" className="jo-seg">
            {ORDER_VOLUME_METRICS.map((item) => (
              <button type="button" key={item.key}
                className={metric === item.key ? 'active' : ''}
                aria-pressed={metric === item.key}
                onClick={() => setMetric(item.key)}>
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {singleCompany ? (
        <>
          <div className="jo-single-identity">
            <CompanyIdentity company={companies[0]} />
            <span className="jo-tag">Scoped company</span>
          </div>
          <PanelState label="PO counts" state={poState} onRefresh={onRefresh} />
          {model.status !== 'ready' && !poState?.loading && !poState?.error && (
            <p role="status" className="jo-state jo-space">
              {model.reason ?? 'PO counts are not available for this selection.'}{' '}
              {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
            </p>
          )}
          {model.status === 'ready' && (() => {
            const row = model.rows[0];
            return (
              <>
                <div className="jo-field jo-between">
                  <span>Purchase orders (published PO counts)</span>
                  <b>{row?.published ? `${formatCountDisplay(row.poCount?.toString() ?? '', prefs) ?? '—'} POs · ${formatCountDisplay(row.poLines?.toString() ?? '', prefs) ?? '—'} lines` : 'Not published'}</b>
                </div>
                <div className="jo-field jo-between">
                  <span>Service coverage dates</span>
                  <b>{row?.dateFrom && row?.dateTo ? `${datedText(row.dateFrom)} to ${datedText(row.dateTo)}` : '—'}</b>
                </div>
                <div className="jo-field jo-between">
                  <span>Overdue orders</span>
                  <b>Not published by the current services</b>
                </div>
                <p className="jo-note">
                  One company selected; no ranking is shown. Order volume counts are date-free and use the PO counts
                  service coverage dates above, not the dashboard period.
                </p>
              </>
            );
          })()}
          <div className="jo-panel-foot">
            <button type="button" className="jo-btn primary" onClick={onOpenScope}>Add companies</button>
          </div>
        </>
      ) : (
        <>
          <PanelState label="PO counts" state={poState} onRefresh={onRefresh} />
          {model.status !== 'ready' && !poState?.loading && !poState?.error && (
            <p role="status" className="jo-state jo-space">
              {model.reason ?? 'PO counts are not available for this selection.'}{' '}
              {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
            </p>
          )}
          {model.status === 'ready' && ranked && (
            <>
              {ranked.unavailable ? (
                <div className="jo-space">
                  <p role="status" className="jo-state">{ranked.reason}</p>
                  <button type="button" className="jo-btn" onClick={() => onOpen?.('area:procurement')}>
                    Open Procurement
                  </button>
                  <ul className="jo-unavailable-list">
                    {model.rows.map((row) => (
                      <li key={row.code} className="jo-between">
                        <CompanyIdentity company={row} compactBadge />
                        <span className="jo-tag warn">Overdue: not published</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="jo-space">
                  <div className="jo-ranked-list">
                    {ranked.ranked.map((row, index) => (
                      <button type="button" key={row.code} className="jo-rank jo-rank-row"
                        onClick={() => goHash(`#/report/po-counts/rows?slice=${encodeURIComponent(serializeSlice({ company: row.code }))}`)}>
                        <span className="jo-rank-position" aria-hidden="true">{index + 1}</span>
                        <CompanyIdentity company={row} compactBadge />
                        <span className="jo-bar" aria-hidden="true">
                          <i style={{ width: `${row.width}%`, minWidth: row.value > 0n ? '2px' : '0' }} />
                        </span>
                        <b>{formatCountDisplay(row.countExact ?? row.countText, prefs) ?? row.countText}</b>
                        <span className="visually-hidden">
                          {' '}Rank {index + 1}. {formatCountDisplay(row.countExact ?? row.countText, prefs) ?? row.countText} {metric === 'po' ? 'purchase orders' : 'PO lines'}. Open PO counts rows.
                        </span>
                      </button>
                    ))}
                  </div>
                  {ranked.excluded.length > 0 && (
                    <div className="jo-space">
                      <h3>Excluded or unknown</h3>
                      <p className="jo-note">These companies have no published PO count for the selection; they are excluded from the ranking, never treated as zero.</p>
                      <ul className="jo-unavailable-list">
                        {ranked.excluded.map((row) => (
                          <li key={row.code} className="jo-between">
                            <CompanyIdentity company={row} compactBadge />
                            <span className="jo-tag warn">{row.published ? 'Count unavailable' : 'Not published'}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
              <div className="jo-between jo-panel-foot">
                <small>
                  {model.coverageText ? `PO counts service coverage: ${model.coverageText} (dashboard period not applied)` : 'PO counts service coverage dates unavailable'}
                  {model.version !== null ? ` · Version ${model.version}` : ''} · Click a row to open PO counts rows.
                </small>
                <span className="jo-meta">Zero-based bars · Stable ranking: count descending, then company code.</span>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export default function CompareCompaniesPage({
  view, onNavigate, filterBar, onOpenScope, onSelectCompany, onBack,
  amountMode, onAmountModeChange, numberPreferences = savedNumberFormat(),
  groupEur = false, onGroupEurChange,
}) {
  const data = useOverviewData(view, { eur: groupEur });
  const prefs = useMemo(() => compareNumberPreferences(numberPreferences), [numberPreferences]);
  const [currency, setCurrency] = useState('');
  const [localExact, setLocalExact] = useState(() => prefs.display !== 'compact');
  const exact = amountMode === 'exact' || amountMode === 'compact' ? amountMode === 'exact' : localExact;
  const display = exact ? 'exact' : 'compact';
  const setExact = (next) => {
    const value = Boolean(next);
    if (typeof onAmountModeChange === 'function') onAmountModeChange(value ? 'exact' : 'compact');
    else setLocalExact(value);
  };
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const [currencyHelpOpen, setCurrencyHelpOpen] = useState(false);
  const [coverageFocus, setCoverageFocus] = useState(undefined);
  const [drawerCompany, setDrawerCompany] = useState(null);

  const scopeIdentity = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}|${groupEur ? 'EUR' : 'company'}`;
  useEffect(() => {
    // A scope change or revoked selection closes dialogs/drawers so no values
    // from the previous scope can sit under new labels.
    setDrawerCompany(null);
    setCoverageFocus(undefined);
  }, [scopeIdentity]);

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
  const activeDrawer = drawerCompany && companies.some((company) => company.code === drawerCompany.code)
    ? drawerCompany : null;
  const activeCoverageFocus = coverageFocus === null || coverageFocus === undefined
    || companies.some((company) => company.code === coverageFocus) ? coverageFocus : undefined;
  const companyListChecking = Boolean(data.companies?.loading)
    && !(Array.isArray(data.companies?.rows) && data.companies.rows.length > 0);
  const companyListSettledEmpty = !data.companies?.loading && (
    Boolean(data.companies?.error)
    || (Array.isArray(data.companies?.rows) && data.companies.rows.length === 0)
  );
  const noCompanies = !companyListChecking && (companyListSettledEmpty || companies.length === 0);
  const singleCompany = Boolean(view?.companies) && companies.length === 1;
  const onOpen = (target) => { if (typeof onNavigate === 'function') onNavigate(target); };
  const openScope = () => openScopeDialog(onOpenScope);
  const states = {
    invoiced: data.invoiced, paid: data.paid, committed: data.committed, open: data.open,
  };
  const performance = useMemo(() => performanceRows({
    companies,
    invoicedState: data.invoiced,
    poCompaniesState: data.poCompanies,
  }), [companies, data.invoiced, data.poCompanies]);

  const handleSelectCompany = (code) => {
    if (typeof onSelectCompany === 'function') onSelectCompany(code);
    else openScope();
  };

  if (!view?.companies) {
    return (
      <>
        <style>{styles}</style>
        <section className="home compare-page" aria-label="Compare companies">
          <header className="jo-title">
            <div>
              <h1>Compare companies</h1>
              <p className="jo-muted">Compare operational rates, volumes or company amounts.</p>
            </div>
            {typeof onBack === 'function' && (
              <div className="jo-actions">
                <button type="button" className="jo-textbtn" onClick={onBack}>Back to Home</button>
              </div>
            )}
          </header>
          {filterBar}
          <section className="jo-panel" aria-label="Choose a scope">
            <h2>Choose a scope to continue</h2>
            <p className="jo-muted">
              Select one or more company codes, or choose All companies I can access, then return to Compare companies.
              No figures are shown until a scope is chosen.
            </p>
          </section>
        </section>
      </>
    );
  }

  return (
    <>
      <style>{styles}</style>
      <section className="home compare-page" aria-label="Compare companies">
        <header className="jo-title">
          <div>
            <h1>Compare companies</h1>
            <p className="jo-muted">
              Compare operational rates, volumes or company amounts. Period{' '}
              {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates'} · Project forecast as-of not published.
            </p>
          </div>
          <div className="jo-actions">
            {typeof onBack === 'function' && (
              <button type="button" className="jo-textbtn" onClick={onBack}>Back to Home</button>
            )}
            <button type="button" className="jo-btn" onClick={openScope}>
              <Icon name="bank" /> {companySelectionText(companies, view, data.companies)} <Icon name="down" />
            </button>
          </div>
        </header>
        {filterBar}
        <SelectionScopeBand
          companies={companies}
          groups={groups}
          selectedCurrency={selectedCurrency}
          view={view}
          companyList={data.companies}
          eur={groupEur}
          onGroupEurChange={onGroupEurChange}
          onOpenHelp={() => setCurrencyHelpOpen(true)}
          onOpenCoverage={() => setCoverageFocus(null)}
        />
        <div className="jo-stack">
          {companyListChecking ? (
            <section className="jo-panel" aria-label="Authorised companies">
              <h2>Checking authorised companies…</h2>
              <p className="jo-muted" role="status">
                Waiting for the authorised company list for this selection. No figures are shown while checking.
              </p>
            </section>
          ) : noCompanies ? (
            <section className="jo-panel" aria-label="No authorised companies">
              <h2>{data.companies?.error ? 'Authorised companies could not be loaded' : 'No authorised companies for this selection'}</h2>
              <p className="jo-muted" role="alert">
                {data.companies?.error
                  ? `${failureMessageFor(data.companies.error, 'Authorised companies')} No figures are shown.`
                  : 'None of the selected companies are available for your role, or no company is authorised for this selection. No figures are shown.'}
              </p>
              <div className="jo-actions jo-space">
                {data.companies?.error && typeof data.refresh === 'function' && (
                  <button type="button" className="jo-btn" onClick={data.refresh}>Retry</button>
                )}
                <button type="button" className="jo-btn" onClick={openScope}>Open company scope</button>
              </div>
            </section>
          ) : (
            <>
              <CompareCoverageSummary
                companies={companies}
                states={states}
                poState={data.poCompanies}
                onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                onRefresh={data.refresh}
              />
              {singleCompany ? (
                <SingleCompanyDetail
                  company={companies[0]}
                  states={states}
                  poState={data.poCompanies}
                  exact={exact}
                  display={display}
                  numberPreferences={prefs}
                  sectionLabel="Performance"
                  panelId="performance"
                  eur={groupEur}
                  eurMixed={data.eurMixed}
                  onOpen={onOpen}
                  onOpenScope={openScope}
                  onOpenCompany={setDrawerCompany}
                  onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                />
              ) : (
                <PerformancePanel
                  rows={performance.rows}
                  limit={0}
                  heading="Performance"
                  subtitle={groupEur
                    ? 'Company performance in group currency EUR · denominators and basis shown per company · PO + Invoiced coverage only'
                    : 'Company performance across currencies · denominators and basis shown per company · PO + Invoiced coverage only'}
                  showCompareAll={false}
                  examineAll
                  showColumnControls
                  numberPreferences={prefs}
                  onOpen={onOpen}
                  onOpenCompany={setDrawerCompany}
                  onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                  onOpenThresholds={setThresholdsOpen}
                />
              )}
              <OrderVolumeSection
                companies={companies}
                poState={data.poCompanies}
                singleCompany={singleCompany}
                onOpen={onOpen}
                onOpenScope={openScope}
                onRefresh={data.refresh}
                prefs={prefs}
              />
              {groupEur ? (
                <CompareEurFinancials
                  view={view}
                  companies={companies}
                  states={states}
                  poState={data.poCompanies}
                  exact={exact}
                  display={display}
                  numberPreferences={prefs}
                  onExactChange={setExact}
                  onOpenCompany={setDrawerCompany}
                  onOpenScope={openScope}
                  onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                  onOpenCurrencyHelp={() => setCurrencyHelpOpen(true)}
                  onRefresh={data.refresh}
                  eurMixed={data.eurMixed}
                  eurRefreshed={data.eurRefreshed}
                  singleCompany={singleCompany}
                />
              ) : (
                <FinancialsPanel
                  view={view}
                  companies={companies}
                  groups={groups}
                  heading="Financials"
                  currency={selectedCurrency}
                  onCurrencyChange={setCurrency}
                  states={states}
                  poState={data.poCompanies}
                  exact={exact}
                  display={display}
                  numberPreferences={prefs}
                  onExactChange={setExact}
                  onOpen={onOpen}
                  onOpenCompany={setDrawerCompany}
                  onOpenScope={openScope}
                  onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
                  onOpenCurrencyHelp={() => setCurrencyHelpOpen(true)}
                  onRefresh={data.refresh}
                  invoicedState={data.invoiced}
                  narrow={data.supplierRange}
                  narrowSuggestion={null}
                  onNarrow={data.narrowSupplier}
                  onClearNarrow={data.clearSupplierNarrow}
                  variant="compare"
                  singleCompany={singleCompany}
                />
              )}
              <p className="jo-meta">{groupEur
                ? 'Group currency EUR: figures are converted and totalled by the server at the administrator’s rate type; the browser never converts or adds amounts. Rates use each company’s own denominator; percentages are never averaged across companies.'
                : `Rates use each company’s own denominator; percentages are never averaged across companies. Illustration thresholds (${THRESHOLDS.overduePct}% overdue, ${THRESHOLDS.directPct}% direct invoices, ${THRESHOLDS.marginPp} pp margin decline) are not approved policy. No amount is converted or combined across currencies.`}
              </p>
            </>
          )}
        </div>
        {/* Keyed so dates read for one scope are never kept for another. */}
        <DataDates key={view.companies} measures={COMPARE_MEASURES} companies={view.companies} />
        {thresholdsOpen && <ThresholdsDialog onClose={() => setThresholdsOpen(false)} />}
        {currencyHelpOpen && (
          <CurrencyHelpDialog
            eur={groupEur}
            onClose={() => setCurrencyHelpOpen(false)}
            onOpenCoverage={() => { setCurrencyHelpOpen(false); setCoverageFocus(null); }}
          />
        )}
        {activeCoverageFocus !== undefined && (
          <CoverageDialog
            companies={companies}
            states={states}
            poCompanies={data.poCompanies}
            fiscal={data.fiscal}
            focusCode={activeCoverageFocus}
            numberPreferences={prefs}
            onClose={() => setCoverageFocus(undefined)}
            onOpenScope={openScope}
          />
        )}
        {activeDrawer && (
          <CompanyDrawer
            company={activeDrawer}
            states={states}
            poCompanies={data.poCompanies}
            numberPreferences={prefs}
            eur={groupEur}
            eurMixed={data.eurMixed}
            onClose={() => setDrawerCompany(null)}
            onSelectCompany={handleSelectCompany}
            onOpenScope={openScope}
          />
        )}
      </section>
    </>
  );
}

export { CompareCompaniesPage };
