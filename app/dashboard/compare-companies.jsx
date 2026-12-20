// Compare companies to the Jones One target: Performance, Order volume and
// Financials in that order. Uses the same authorised scope, service reads,
// version pins and unavailable states as the Overview. No cross-currency
// amounts, no averaged percentages and no spurious ranking for one company.
import { useEffect, useMemo, useState } from 'react';
import { serializeSlice } from './report-slice.js';
import {
  CompanyIdentity, Icon, PanelState, ScopeBand, goHash, openScopeDialog,
} from './compare-common.jsx';
import {
  ORDER_VOLUME_METRICS, THRESHOLDS, buildCompanies, currencyGroups, initialCurrency,
  orderVolumeModel, performanceRows, rankedOrderVolume,
} from './compare-model.js';
import { useOverviewData } from './compare-data.js';
import { FinancialsPanel, PerformancePanel, SingleCompanyDetail } from './compare-panels.jsx';
import {
  CompanyDrawer, CoverageDialog, CurrencyHelpDialog, ThresholdsDialog,
} from './compare-dialogs.jsx';
import styles from './home-styles.js';

function companySelectionText(companies, view) {
  if (!view?.companies) return 'Choose companies';
  if (view.companies === 'all') return `All companies${companies.length ? ` (${companies.length})` : ''}`;
  if (companies.length === 1) return `${companies[0].code} · ${companies[0].currency || 'currency unavailable'}`;
  return `${companies.length || String(view.companies).split(',').filter(Boolean).length} companies`;
}

function OrderVolumeSection({
  companies, poState, singleCompany, onOpen, onOpenScope,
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
          <PanelState label="PO counts" state={poState} onRefresh={() => onOpen?.('home')} />
          {model.status === 'ready' && (() => {
            const row = model.rows[0];
            return (
              <>
                <div className="jo-field jo-between">
                  <span>Purchase orders (published PO counts)</span>
                  <b>{row?.published ? `${row.poCount?.toString() ?? '—'} POs · ${row.poLines?.toString() ?? '—'} lines` : 'Not published'}</b>
                </div>
                <div className="jo-field jo-between">
                  <span>Service coverage dates</span>
                  <b>{row?.dateFrom && row?.dateTo ? `${row.dateFrom} to ${row.dateTo}` : '—'}</b>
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
          {model.status !== 'ready' && model.status !== 'loading' && (
            <p role="status" className="jo-state">{model.reason ?? 'PO counts are not available for this selection.'}</p>
          )}
          {model.status === 'loading' && <p role="status" className="jo-state">Loading PO counts…</p>}
          <div className="jo-panel-foot">
            <button type="button" className="jo-btn primary" onClick={onOpenScope}>Add companies</button>
          </div>
        </>
      ) : (
        <>
          <PanelState label="PO counts" state={poState} onRefresh={() => onOpen?.('home')} />
          {model.status === 'unpublished' && <p role="status" className="jo-state">{model.reason}</p>}
          {model.status === 'stale' && <p role="alert" className="jo-state jo-error">{model.reason}</p>}
          {model.status === 'error' && <p role="alert" className="jo-state jo-error">{model.reason}</p>}
          {model.status === 'loading' && <p role="status" className="jo-state">Loading PO counts…</p>}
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
                        <b>{row.countText}</b>
                        <span className="visually-hidden">
                          {' '}Rank {index + 1}. {row.countText} {metric === 'po' ? 'purchase orders' : 'PO lines'}. Open PO counts rows.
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
  view, onNavigate, filterBar, onOpenScope, onSelectCompany, areas,
}) {
  const data = useOverviewData(view);
  const [currency, setCurrency] = useState('');
  const [exact, setExact] = useState(false);
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const [currencyHelpOpen, setCurrencyHelpOpen] = useState(false);
  const [coverageFocus, setCoverageFocus] = useState(undefined);
  const [drawerCompany, setDrawerCompany] = useState(null);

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
              {view.from && view.to ? `${view.from} to ${view.to}` : 'All dates'} · Project forecast as-of not published.
            </p>
          </div>
          <div className="jo-actions">
            <button type="button" className="jo-btn" onClick={openScope}>
              <Icon name="bank" /> {companySelectionText(companies, view)} <Icon name="down" />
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
          {singleCompany ? (
            <section className="jo-panel" aria-label="Performance" data-panel="performance">
              <div className="jo-panel-head">
                <h2>Performance</h2>
                <p className="jo-muted">
                  Rate columns require published overdue and project data, which the current services do not publish.
                  One company is selected, so no ranking is shown; add companies to compare.
                </p>
              </div>
              <SingleCompanyDetail
                company={companies[0]}
                states={states}
                poState={data.poCompanies}
                onOpen={onOpen}
                onOpenScope={openScope}
                onOpenCompany={setDrawerCompany}
                onOpenCoverage={(code) => setCoverageFocus(code ?? null)}
              />
            </section>
          ) : (
            <PerformancePanel
              rows={performance.rows}
              limit={0}
              heading="Performance"
              subtitle="Company performance across currencies · denominators and coverage shown per company"
              showCompareAll={false}
              examineAll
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
          />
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
            narrowSuggestion={null}
            onNarrow={data.narrowSupplier}
            onClearNarrow={data.clearSupplierNarrow}
            variant="compare"
            singleCompany={singleCompany}
          />
          <p className="jo-meta">
            Rates use each company’s own denominator; percentages are never averaged across companies. Illustration
            thresholds ({THRESHOLDS.overduePct}% overdue, {THRESHOLDS.directPct}% direct invoices, {THRESHOLDS.marginPp} pp
            margin decline) are not approved policy. No amount is converted or combined across currencies.
          </p>
        </div>
        {thresholdsOpen && <ThresholdsDialog onClose={() => setThresholdsOpen(false)} />}
        {currencyHelpOpen && (
          <CurrencyHelpDialog
            onClose={() => setCurrencyHelpOpen(false)}
            onOpenCoverage={() => { setCurrencyHelpOpen(false); setCoverageFocus(null); }}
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

export { CompareCompaniesPage };
