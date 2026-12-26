// The default Home at #/home (and its legacy #/home-next alias): heading, choices and the four figures.
import { useEffect, useRef, useState } from 'react';
import { JoDialog } from '../compare-common.jsx';
import { CoverageDialog } from '../compare-dialogs.jsx';
import { originText, useDataOrigin } from '../data-origin.js';
import { DataDates } from '../data-dates.jsx';
import { datedText } from '../date-format.js';
import { eurShortfall, usedTypes } from '../eur-figures.jsx';
import { EurLabelLine } from '../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../eur-view.js';
import homeStyles from '../home-styles.js';
import { notesFor } from '../report-notes.js';
import { Attention } from './attention.jsx';
import { ageView } from './age-model.js';
import { mixView } from './attention-model.js';
import { Cards } from './cards.jsx';
import { Companies } from './companies.jsx';
import { useCompanyHistory } from './company-history.js';
import { CustomiseHomeDialog } from './customise.jsx';
import { Months } from './months.jsx';
import { useMeasure } from './data.js';
import { cutsAMonth } from './trend-model.js';
import { moneyText } from './money.js';
import { HOME_FIGURES, chosenCodes, figureView } from './model.js';
import {
  effectiveHomeCompany, homeLayoutKey, loadHomeLayout, oldHomeOrderKey, partShown, saveHomeLayout,
} from './layout.js';
import { homeReturnKey, noteHomeState, rememberHomeReport, takeHomeReturn } from './return-position.js';
import { Trend } from './trend.jsx';
import styles from './styles.js';

function browserStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function currentHostName() {
  try {
    return globalThis.location?.hostname || 'local';
  } catch {
    return 'local';
  }
}

const MEASURES = ['invoiced', 'paid', 'committed', 'open-commitment', 'commitment-ageing'];
const SHOWN_CURRENCIES = 3;

// One currency: the short amount large and the exact one below, or the other way round when the user chose exact.
function Amount({ row, label, exactFirst, preferences, onOpen }) {
  const [large, small] = exactFirst ? ['exact', 'compact'] : ['compact', 'exact'];
  return (
    <button type="button" className="hn-amount" onClick={onOpen}>
      <span className="visually-hidden">Open the {label} report: </span>
      <span className="hn-big"><span className="hn-code">{row.currency}</span>{moneyText(row, preferences, large, 'plain')}</span>
      <span className="hn-exact">{moneyText(row, preferences, small)}</span>
    </button>
  );
}

function CurrencyRows({ amounts, label, exactFirst, preferences, onOpen }) {
  const [all, setAll] = useState(false);
  const rows = all ? amounts : amounts.slice(0, SHOWN_CURRENCIES);
  return (
    <>
      <dl className="hn-rows">
        {rows.map((row) => (
          <div key={row.currency} style={{ display: 'contents' }}>
            <dt>{row.currency}</dt>
            <dd>
              <button type="button" className="hn-amount" onClick={onOpen}
                title={moneyText(row, preferences, 'exact')}>
                <span className="visually-hidden">Open the {label} report: {row.currency} </span>
                {moneyText(row, preferences, exactFirst ? 'exact' : 'compact', 'plain')}
              </button>
            </dd>
          </div>
        ))}
      </dl>
      {amounts.length > SHOWN_CURRENCIES && (
        <button type="button" className="hn-link" aria-expanded={all} onClick={() => setAll((value) => !value)}>
          {all ? 'Fewer currencies' : `All ${amounts.length} currencies`}
        </button>
      )}
    </>
  );
}

// The server's EUR figure. With a line not converted it says Incomplete and what is missing, never zero.
function EurBody({ figure, eur, preferences, ...amountProps }) {
  const short = eur.state !== 'ready';
  const shortfall = short ? eurShortfall({ eur, cell: eur, preferences }) : null;
  return (
    <>
      {eur.total !== null && eur.total !== undefined && eur.state !== 'none'
        && <Amount row={{ currency: 'EUR', total: eur.total }} preferences={preferences} {...amountProps} />}
      {short && <p className="hn-short">Incomplete</p>}
      {shortfall && <p className="hn-text">{shortfall}</p>}
      <EurLabelLine reportId={figure.report} rateType={eur.rate_type} postingDateLines={eur.posting_date_lines}
        usedTypes={usedTypes(eur)} />
    </>
  );
}

function FigureBody({ figure, result, retry, ...amountProps }) {
  const { kind } = result;
  if (kind === 'loading') {
    return <><span className="hn-wait" aria-hidden="true" /><span className="hn-wait small" aria-hidden="true" /></>;
  }
  if (kind === 'access-denied') return <p className="hn-word" role="alert">Access denied</p>;
  if (kind === 'error' || kind === 'stale') {
    return (
      <>
        <p className="hn-text" role="alert">{kind === 'stale' ? 'Data was updated.' : `${figure.label} could not be loaded`}</p>
        <button type="button" className="hn-link" onClick={retry}>{kind === 'stale' ? 'Refresh' : 'Try again'}</button>
      </>
    );
  }
  if (kind === 'unpublished') return <p className="hn-word">Not published</p>;
  if (kind === 'eur-refused') return <p className="hn-text">{result.reason}</p>;
  if (kind === 'eur') return <EurBody figure={figure} eur={result.eur} {...amountProps} />;
  if (kind === 'no-invoices') return <p className="hn-word">No invoices</p>;
  if (kind === 'no-amounts') {
    return (
      <>
        <p className="hn-word">No amounts in this period</p>
        {figure.periodic && result.coveredFrom && result.coveredTo && (
          <p className="hn-text">Published {datedText(result.coveredFrom)} to {datedText(result.coveredTo)}</p>
        )}
      </>
    );
  }
  if (kind === 'several') {
    const { currencies } = result;
    // Different company currencies are never added. Group EUR is its own server view, not a sum made here.
    return (
      <p className="hn-text">
        {currencies === 1 ? '1 currency. No total for several companies yet' : `${currencies} currencies. Different currencies are not added`}
      </p>
    );
  }
  return result.amounts.length === 1
    ? <Amount row={result.amounts[0]} {...amountProps} />
    : <CurrencyRows amounts={result.amounts} {...amountProps} />;
}

function Figures({ figures, companies, chosen, amountMode, numberPreferences, onNavigate, onOpenScope, coverage, onCoverage }) {
  const [about, setAbout] = useState(null);
  const aboutFigure = figures.find((entry) => entry.figure.key === about);
  return (
    <section className="hn-panel" aria-label="Main figures" style={{ padding: 0 }}>
      {figures.some((entry) => entry.result.kind === 'loading') && <p role="status" className="visually-hidden">Loading</p>}
      <ul className="hn-figures">
        {figures.map(({ figure, result, retry, when }) => (
          <li key={figure.key} className="hn-figure" data-figure={figure.key} data-state={result.kind}>
            <div className="hn-figure-head">
              <h2>{figure.label}</h2>
              <button type="button" className="hn-info" aria-label={`About ${figure.label}`} onClick={() => setAbout(figure.key)}>
                <span aria-hidden="true">ⓘ</span>
              </button>
            </div>
            <FigureBody figure={figure} result={result} retry={retry} label={figure.label}
              exactFirst={amountMode === 'exact'} preferences={numberPreferences} onOpen={() => onNavigate(figure.report)} />
            <p className="hn-when">{when}</p>
            {chosen.length > 1 && Number.isInteger(result.reporting) && (
              <button type="button" className={`hn-link${result.reporting < result.total ? ' warn' : ''}`}
                onClick={() => onCoverage(true)}>{result.reporting} of {result.total} companies</button>
            )}
          </li>
        ))}
      </ul>
      {aboutFigure && (
        <JoDialog title={aboutFigure.figure.label} onClose={() => setAbout(null)}>
          <p>{notesFor(aboutFigure.figure.report)?.definition}</p>
          <dl className="hn-facts">
            <dt>Date rule</dt><dd>{aboutFigure.figure.dates}</dd>
            <dt>Period</dt><dd>{aboutFigure.when}</dd>
            <dt>Version</dt><dd>{aboutFigure.result.version ?? '—'}</dd>
            <dt>Companies published</dt>
            <dd>{Number.isInteger(aboutFigure.result.reporting) ? `${aboutFigure.result.reporting} of ${aboutFigure.result.total}` : '—'}</dd>
          </dl>
        </JoDialog>
      )}
      {coverage && (
        <CoverageDialog companies={companies.filter((company) => chosen.includes(company.code))}
          states={Object.fromEntries(figures.map(({ figure, state }) => [figure.key, state]))}
          onClose={() => onCoverage(false)} onOpenScope={onOpenScope} />
      )}
    </section>
  );
}

// The parts that show figures. They share one read per measure, so a figure and its column can never differ.
const MONTHLY = Object.freeze({ url: 'odata/v4/invoiced/monthly', periodic: true });
const PAID_MONTHS = Object.freeze({ url: 'odata/v4/paid/monthly', periodic: true });
const COMMITTED_MONTHS = Object.freeze({ url: 'odata/v4/committed/monthly', periodic: true });
// Line counts by origin, for the share without a PO. No money is read from it.
const ORIGINS = Object.freeze({ url: 'odata/v4/invoiced/summary', periodic: true });
// Open Commitment by age: one answer over the chosen companies, with its key date. No date filter applies.
const AGEING = Object.freeze({ url: 'odata/v4/commitment-ageing/summary', periodic: false });

function Loaded({
  view, companies, chosen, amountMode, chartMode, numberPreferences, onNavigate, onOpenScope, onChooseCompanies,
  needs, pins, eur, order, hidden, homeCompany, onEurRateType,
}) {
  const [coverage, setCoverage] = useState(false);
  const history = useCompanyHistory(view, onChooseCompanies);
  const returnKey = homeReturnKey(view, eur);
  const restored = useRef(undefined);
  if (restored.current === undefined) restored.current = takeHomeReturn(returnKey);
  const [sort, setSort] = useState(() => restored.current?.sort ?? 'invoiced');
  const [expanded, setExpanded] = useState(() => Boolean(restored.current?.showAll));
  const [chartCurrency, setChartCurrency] = useState(null);
  const [trendCurrency, setTrendCurrency] = useState(null);
  const restoreScroll = useRef(restored.current ? restored.current.scrollY : null);
  useEffect(() => {
    noteHomeState({ key: returnKey, showAll: expanded, sort });
  }, [returnKey, expanded, sort]);
  const leave = (target) => {
    rememberHomeReport();
    onNavigate?.(target);
  };
  const invoiced = useMeasure(HOME_FIGURES[0], view, eur);
  const paid = useMeasure(HOME_FIGURES[1], view, eur);
  const committed = useMeasure(HOME_FIGURES[2], view, eur);
  const open = useMeasure(HOME_FIGURES[3], view, eur);
  const reads = { invoiced, paid, committed, open };
  const monthly = {
    invoiced: useMeasure(MONTHLY, view, eur),
    paid: useMeasure(PAID_MONTHS, view, eur),
    committed: useMeasure(COMMITTED_MONTHS, view, eur),
  };
  const [origins, retryOrigins] = useMeasure(ORIGINS, view);
  const [ageState, retryAge] = useMeasure(AGEING, view, eur);
  const period = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates';
  const answered = HOME_FIGURES.map((figure) => {
    const [state, retry] = reads[figure.key];
    const result = figureView(state, chosen, eur);
    return { figure, state, retry, result, when: whenText(figure, result, period) };
  });
  // Figures at two rate types are never shown together: all are read again, once by itself, then by the reader.
  const types = new Set(answered.flatMap(({ result }) => (result.kind === 'eur' ? [result.eur.rate_type] : [])));
  if (eur && ageState.data?.eur?.rate_type) types.add(ageState.data.eur.rate_type);
  const soleType = eur && types.size === 1 ? [...types][0] : null;
  useEffect(() => { onEurRateType?.(soleType); }, [soleType, onEurRateType]);
  const mixed = types.size > 1;
  const [refreshed, setRefreshed] = useState(false);
  const triedFor = useRef(null);
  // The sentence belongs to that refresh, so another currency or view takes it away.
  useEffect(() => setRefreshed(false), [eur, view]);
  useEffect(() => {
    if (!mixed || triedFor.current === view) return;
    triedFor.current = view;
    setRefreshed(true);
    Object.values(reads).forEach(([, retry]) => retry());
    retryAge();
  }, [mixed, view]);
  const figures = !mixed ? answered : answered.map((item) => (item.result.kind === 'eur'
    ? { ...item, state: { loading: true }, result: { kind: 'stale' } } : item));
  const picked = companies.filter((company) => chosen.includes(company.code));
  const mix = mixView(origins, picked);
  const ageRaw = ageView(ageState, {
    codes: chosen, eur, currency: trendCurrency, companies, open: figures.find(({ figure }) => figure.key === 'open')?.result,
  });
  const age = mixed && ageRaw.kind === 'ready' && ageRaw.eurView ? { kind: 'stale' } : ageRaw;
  // Each series by month sits beside its own figure: the same version, and the same companies left out.
  const series = figures.slice(0, 3).map(({ figure, result }) => {
    const [state, retry] = monthly[figure.key];
    return {
      key: figure.key, label: figure.label, state, figure: mixed ? { kind: 'loading' } : result, onRetry: retry,
      onReload: () => { reads[figure.key][1](); retry(); },
    };
  });
  const settled = [invoiced[0], paid[0], committed[0], open[0], origins, ageState,
    monthly.invoiced[0], monthly.paid[0], monthly.committed[0]].every((state) => !state.loading);
  // Put the reader back where they were after a report, once the page has its figures and rows again.
  useEffect(() => {
    if (restoreScroll.current === null || !settled) return;
    const y = restoreScroll.current;
    restoreScroll.current = null;
    const run = () => {
      try {
        globalThis.scrollTo?.(0, y);
      } catch {
        // Scroll restoration is a convenience; ignore restricted environments.
      }
    };
    if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(run);
    else run();
  }, [settled]);
  const shown = (id) => partShown({ hidden }, id);
  const rows = {
    trend: shown('trend') || shown('attention') ? (
      <div key="trend" data-home-row="trend"
        className={`hn-row${shown('trend') && shown('attention') ? '' : ' single'}`}>
        {shown('trend') && (
          <Trend series={series} companies={picked} exactFirst={amountMode === 'exact'} preferences={numberPreferences}
            bars={chartMode === 'bars'} wholeMonths={cutsAMonth(view.from, view.to)} eur={eur}
            chosen={chartCurrency} onChoose={setChartCurrency} onCurrency={setTrendCurrency} />
        )}
        {shown('attention') && (
          <Attention needs={needs}
            figures={figures.map(({ figure, result }) => ({ ...result, figureKey: figure.key, label: figure.label }))}
            mix={mix} age={age} eur={eur} preferences={numberPreferences} companies={picked}
            onNavigate={leave} onMissing={() => setCoverage(true)} />
        )}
      </div>
    ) : null,
    companies: (
      <div key="companies" className="hn-order-block" data-home-row="companies">
        {chosen.length === 1 ? (
          <Months series={series} company={companies.find((company) => company.code === chosen[0])}
            canGoBack={companies.length > 1} onBack={history.back} preferences={numberPreferences}
            wholeMonths={cutsAMonth(view.from, view.to)} eur={eur} view={view} />
        ) : (
          <Companies figures={figures} companies={companies.filter((company) => chosen.includes(company.code))}
            exactFirst={amountMode === 'exact'} preferences={numberPreferences} onSelectCompany={history.open} eur={eur}
            sort={sort} onSort={setSort} expanded={expanded} onExpanded={setExpanded} homeCompany={homeCompany} />
        )}
      </div>
    ),
    cards: shown('mix') || shown('age') || shown('pins') ? (
      <div key="cards" className="hn-order-block" data-home-row="cards">
        <Cards mix={mix} age={age} period={period} onRetryMix={retryOrigins} onRetryAge={retryAge} pins={pins}
          onNavigate={leave} preferences={numberPreferences} exactFirst={amountMode === 'exact'}
          showMix={shown('mix')} showAge={shown('age')} showPins={shown('pins')} />
      </div>
    ) : null,
  };
  return (
    <>
      {eur && chosen.length > 1 && <p className="hn-text">{EUR_SUM_NOTE}</p>}
      {eur && refreshed && types.size === 1 && <p role="status" className="hn-text">{eurRateTypeChanged([...types][0])}</p>}
      <Figures figures={figures} companies={companies} chosen={chosen} amountMode={amountMode}
        numberPreferences={numberPreferences} onNavigate={leave} onOpenScope={onOpenScope}
        coverage={coverage} onCoverage={setCoverage} />
      {order.map((id) => rows[id])}
    </>
  );
}

// The Open Commitment card shows the server's own key date and version, never a guessed date.
function whenText(figure, result, period) {
  if (figure.periodic) return period;
  if (figure.key !== 'open') return figure.dates;
  if (result.kind === 'loading') return 'Key date: loading';
  if (!result.keyDate) return 'Key date not available';
  const version = Number.isInteger(result.version) ? `, version ${result.version}` : '';
  return `Key date ${datedText(result.keyDate)}${version}`;
}

export function HomeNextPage({
  view, companies, companiesError, filterBar, onRetryCompanies, onShowAll, onOpenScope, onNavigate, onChooseCompanies,
  amountMode, onAmountModeChange, chartMode, onChartModeChange, numberPreferences, needs, pins = [], groupEur = false,
}) {
  const [eurRateType, setEurRateType] = useState(null);
  const origin = useDataOrigin(...MEASURES);
  const [keys] = useState(() => {
    const host = currentHostName();
    return { layout: homeLayoutKey(host), oldOrder: oldHomeOrderKey(host) };
  });
  const [initialLayout] = useState(() => loadHomeLayout(browserStorage(), keys.layout, keys.oldOrder));
  const [layout, setLayout] = useState(initialLayout.layout);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  useEffect(() => {
    if (initialLayout.migrated) saveHomeLayout(browserStorage(), keys.layout, initialLayout.layout);
  }, [initialLayout, keys.layout]);
  const homeCompany = effectiveHomeCompany(layout.homeCompany, companies);
  const saveLayout = (next) => {
    setLayout(next);
    saveHomeLayout(browserStorage(), keys.layout, next);
    setCustomizeOpen(false);
  };
  const chosen = chosenCodes(view, companies);
  const one = chosen.length === 1 ? companies.find((company) => company.code === chosen[0]) : null;
  const denied = companiesError?.status === 403 || ['AccessDenied', 'Forbidden'].includes(companiesError?.code);
  let body = null;
  if (denied) {
    body = (
      <section className="hn-panel" role="alert" aria-label="Access denied">
        <h2>Access denied</h2>
        <p className="hn-text">You do not have permission to view this data. Ask an administrator if you need access.</p>
      </section>
    );
  } else if (companiesError) {
    // An ended session has its own panel in the shell.
    body = companiesError.requiresSignIn ? null : (
      <section className="hn-panel" role="alert">
        <p className="hn-text">The company list could not be loaded</p>
        <button type="button" className="hn-link" onClick={onRetryCompanies}>Try again</button>
      </section>
    );
  } else if (!companies) {
    body = <p role="status" className="hn-text">Loading</p>;
  } else if (!chosen.length) {
    body = (
      <section className="hn-panel">
        <h2>No company chosen</h2>
        <p className="hn-text">Choose at least one company to see figures.</p>
        <button type="button" className="hn-link" onClick={onShowAll}>Show all companies</button>
      </section>
    );
  } else {
    body = (
      <Loaded view={view} companies={companies} chosen={chosen} amountMode={amountMode} chartMode={chartMode}
        numberPreferences={numberPreferences} onNavigate={onNavigate} onOpenScope={onOpenScope}
        onChooseCompanies={onChooseCompanies} needs={needs} pins={pins} eur={groupEur}
        order={layout.order} hidden={layout.hidden} homeCompany={homeCompany} onEurRateType={setEurRateType} />
    );
  }
  return (
    <>
      <style>{homeStyles}{styles}</style>
      <section className="home home-next" aria-label="Home"
        onClickCapture={(event) => {
          const target = event.target;
          if (target && typeof target.closest === 'function' && target.closest('a[href^="#/report"]')) {
            rememberHomeReport();
          }
        }}>
        <header className="hn-head">
          <div>
            <h1>{one ? one.name || one.code : 'Home'}</h1>
            <p>{groupEur ? [one?.code, 'Group currency EUR'].filter(Boolean).join(', ')
              : one ? [one.code, one.currency].filter(Boolean).join(', ') : 'Company currency, no conversion'}</p>
            {groupEur && eurRateType && (
              <p className="eur-label">{`EUR, rate type ${eurRateType}, set by the administrator setting currency.eur_rate_type`}</p>
            )}
          </div>
          {!denied && filterBar}
        </header>
        {body}
        {!denied && chosen.length > 0 && <DataDates measures={MEASURES} companies={view.companies} />}
        <footer className="hn-foot">
          <span>Read only. {originText(origin, 'Synthetic data · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</span>
          {!denied && (
            <button type="button" className="hn-link" aria-haspopup="dialog" aria-expanded={customizeOpen}
              onClick={() => setCustomizeOpen(true)}>Customise Home</button>
          )}
        </footer>
      </section>
      {customizeOpen && (
        <CustomiseHomeDialog
          layout={layout}
          companies={companies ?? []}
          onSave={saveLayout}
          onClose={() => setCustomizeOpen(false)}
          amountMode={amountMode}
          onAmountModeChange={onAmountModeChange}
          chartMode={chartMode}
          onChartModeChange={onChartModeChange}
        />
      )}
    </>
  );
}
