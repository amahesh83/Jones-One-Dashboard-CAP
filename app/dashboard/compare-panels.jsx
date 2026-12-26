// The Jones One target Overview and Compare companies panels: indicators,
// Business activity, Needs attention, Financials by currency, Company
// performance, publication links and pinned reports.
//
// Every figure is a string the service returned. Money is only formatted;
// counts may be added as counts, and rates use BigInt over the same published
// population. Missing data is an explicit unavailable state, never zero.
import { useEffect, useState } from 'react';
import { TREND_WITHHELD_REASON, TREND_WITHHELD_TITLE } from './fiscal-complete.js';
import { quietCodes } from './no-invoices.js';
import {
  CompanyIdentity, Icon, IdentityButton, PanelState, Segmented, ThresholdsButton, goHash,
} from './compare-common.jsx';
import {
  THRESHOLDS,
  activityModel, basisLabel, buildActivityDrill, canonicalCodes, compareDescThenCode,
  compareNumberPreferences, countOf, coverageGapText, exactBarWidth, explicitCodes, figureOfRows,
  eurCompanyRows, eurFigureOfRows, eurMeasureView, eurRateTypes, eurRowsForCompany,
  formatCountDisplay, formatMoneyResult, formatRateDisplay,
  invoiceCounts, isUnpublishedError, isVersionError, maxExactMagnitude, measureCoverage,
  noPoIndicator, originLabel, parseExact, performanceRows, publicationSourceLabel, ratioPercent, rowsForCompany,
  scopeSummary, sliceHashForInvoiced, sortCompanyTableRows, splitNotPublished, tableSortMixesBases, topSupplier,
} from './compare-model.js';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from './eur-parts.jsx';
import { eurShortfall, usedTypes } from './eur-figures.jsx';
import { EUR_NO_AMOUNTS, EUR_SUM_NOTE, eurRateTypeChanged } from './eur-view.js';
import { savedNumberFormat } from './number-format.js';
import { GROUP_DATES_NOTE, companyPeriod, countPeriod, figurePeriod } from './figure-period.js';
import {
  axisTicks, barGeometry, compactTickLabel, hasDrawableValues, lineSegments, pointPositions,
} from './home-chart.js';
import { MonthDetailDialog } from './compare-dialogs.jsx';
import { datedText } from './date-format.js';
import { SHORT_LIST, ShortListToggle, shortList } from './short-list.jsx';
import { noStop } from './sentence.js';
import { SUPPLIER_CLASS_ORIGIN_NOTE } from './report-notes.js';

const CC = ['#3669ee', '#00ac94', '#9665e5', '#e48537', '#357bb0'];

function shortMonth(label) {
  const match = /^([A-Za-z]+)\s+(\d{4})$/.exec(label ?? '');
  return match ? `${match[1].slice(0, 3)} ${match[2]}` : (label ?? '');
}

// One label per month would run into the next on a narrow card or a long history, so at most twelve are
// written, counted back from the newest, with the year only where it changes (AUD-71).
function axisLabels(list) {
  const step = Math.max(1, Math.ceil(list.length / 12));
  let shownYear = '';
  return list.map((row, index) => {
    if ((list.length - 1 - index) % step !== 0) return null;
    const [month, year = ''] = shortMonth(row.label).split(' ');
    const newYear = year !== shownYear;
    shownYear = year;
    return <em>{month}{newYear && year ? <small>{year}</small> : null}</em>;
  });
}

// --- Business activity chart (counts, gap-aware) ---------------------------
export function ActivityChart({ rows, mode = 'line', seriesLabel, onSelect }) {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length === 0 || !hasDrawableValues(list)) {
    return <p role="status" className="jo-state jo-empty">No published counts for this selection. Counts are unknown, not zero.</p>;
  }
  const isBars = mode === 'bars';
  const ticks = axisTicks(list);
  const points = pointPositions(list);
  const bars = barGeometry(list);
  const segments = lineSegments(points);
  const tickEntries = [['max', ticks.max], ['half', ticks.half], ['zero', ticks.zero]];
  const labels = axisLabels(list);
  return (
    <div className="jo-gframe" data-mode={isBars ? 'bars' : 'line'}>
      {tickEntries.map(([key, tick]) => (
        <span key={key} className={`jo-gtick ${key}`} style={{ top: `${tick.y}%` }} title={`Axis value: ${tick.label}`}>
          {compactTickLabel(tick.label)}
        </span>
      ))}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <line x1="0" x2="100" y1={ticks.max.y} y2={ticks.max.y} vectorEffect="non-scaling-stroke" className="jo-gridline" />
        <line x1="0" x2="100" y1={ticks.half.y} y2={ticks.half.y} vectorEffect="non-scaling-stroke" className="jo-gridline" />
        <line x1="0" x2="100" y1={ticks.zero.y} y2={ticks.zero.y} vectorEffect="non-scaling-stroke" className="jo-zeroline" />
        {!isBars && segments.map((segment, index) => (
          <polyline key={`segment-${index}`} className="jo-line" fill="none" vectorEffect="non-scaling-stroke"
            points={segment.map((point) => `${point.x},${point.y}`).join(' ')} />
        ))}
        {!isBars && points.map((point) => (point.hasValue ? (
          <circle key={`point-${point.key}`} className="jo-dotpoint" cx={point.x} cy={point.y} r="1.4"
            vectorEffect="non-scaling-stroke" />
        ) : null))}
        {isBars && bars.map((bar) => (bar.hasValue && bar.height !== null ? (
          <rect key={`bar-${bar.key}`} className="jo-bar" x={bar.x} y={bar.y} width={bar.width}
            height={bar.height} rx="1" />
        ) : null))}
      </svg>
      <div className="jo-ghit">
        {list.map((row, index) => (row.gap ? (
          <span key={row.key} className="jo-ghit-gap" aria-hidden="true">
            {labels[index]}
          </span>
        ) : (
          <button type="button" key={row.key}
            onClick={() => onSelect?.(row)}>
            {labels[index]}
            <span className="jo-tooltip" role="presentation">
              {row.label}<br />{seriesLabel} · {row.value}
            </span>
            <span className="visually-hidden"> {row.label} · {row.value} {seriesLabel}. Select month for details.</span>
          </button>
        )))}
      </div>
    </div>
  );
}

// --- Business activity -----------------------------------------------------
export function BusinessActivityPanel({
  fiscalState, view, companies, selectedCurrency, singleCompany,
  chartMode, onChartModeChange, onRefresh, onLoadMoreFiscal, onOpen,
}) {
  const [mode, setMode] = useState('volume');
  const [originChoice, setOriginChoice] = useState('all');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [monthOpen, setMonthOpen] = useState(false);
  const explicit = explicitCodes(view);
  const singleCode = singleCompany && companies.length === 1 ? companies[0].code : null;
  const model = activityModel({
    fiscalState,
    view,
    selectedCodesList: explicit,
    selectedCurrency,
    mode,
    originChoice: singleCompany ? originChoice : 'all',
  });
  const selectedRow = selectedMonth ? model.rows?.find((row) => row.month === selectedMonth) : null;
  const drill = selectedRow ? buildActivityDrill({
    month: selectedRow.month,
    company: singleCode,
    basis: model.basis,
    currency: model.currency,
    origin: model.origin,
    view,
  }) : null;
  // Nothing is charted until every page of fiscal periods is loaded (AUD-04).
  const incomplete = !fiscalState.loading && !fiscalState.error && Boolean(fiscalState.data?.more);
  // AUD-04: the complete answer names the companies it lacks. One in the shown currency would silently be left
  // out of a combined chart, so none is drawn.
  const inView = companies.filter((company) => !selectedCurrency || selectedCurrency === 'UNSPECIFIED'
    || company.currency === selectedCurrency).map((company) => company.code);
  const lacking = fiscalState.data?.summed ? inView.filter((code) => fiscalState.data.notPublished?.includes(code)) : [];
  const quiet = quietCodes(fiscalState.data, lacking);
  const unpublished = lacking.filter((code) => !quiet.includes(code));
  const withheld = unpublished.length > 0 && lacking.length < inView.length;
  const scopeIdentity = `${view?.companies ?? ''}|${view?.from ?? ''}|${view?.to ?? ''}|${selectedCurrency ?? ''}`;
  useEffect(() => {
    setSelectedMonth('');
    setMonthOpen(false);
  }, [scopeIdentity, mode, originChoice]);
  const clearMonth = () => { setSelectedMonth(''); setMonthOpen(false); };
  const volumeLegend = singleCode && originChoice === 'PO'
    ? 'PO-only invoice lines'
    : 'Invoice lines';
  const exceptionLegend = 'Invoice lines without PO';
  return (
    <section className="jo-panel" aria-label="Business activity" data-panel="business-activity">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>Business activity</h2>
          <p className="jo-muted">
            Monthly counts from published fiscal periods{singleCode ? ` for ${singleCode}` : ''}. Counts, not amounts.
          </p>
        </div>
        <Segmented
          label="Activity measure"
          options={[{ value: 'volume', label: 'Volume' }, { value: 'exceptions', label: 'Exceptions' }]}
          value={mode}
          onChange={(next) => { setMode(next); setSelectedMonth(''); setMonthOpen(false); }}
        />
      </div>
      <div className="jo-legend" aria-label="Activity series">
        <span className="jo-dotlabel"><i className="jo-dot" style={{ '--c': CC[0] }} aria-hidden="true" />
          {mode === 'exceptions' ? exceptionLegend : volumeLegend}
        </span>
        <span className="jo-dotlabel jo-muted"><i className="jo-dot" style={{ '--c': '#9aa9bf' }} aria-hidden="true" />
          {mode === 'exceptions' ? 'Overdue orders · not published' : 'Placed orders · not published monthly'}
        </span>
      </div>
      {singleCompany && mode === 'volume' && (
        <div className="jo-subcontrols">
          <Segmented
            label="Invoice origin series"
            options={[{ value: 'all', label: 'All origins' }, { value: 'PO', label: 'PO only' }]}
            value={originChoice}
            onChange={(next) => setOriginChoice(next)}
          />
          <span className="jo-meta">PO-only trend is an invoice-line count, separate from all origins.</span>
        </div>
      )}
      <PanelState label="Fiscal periods" state={fiscalState} onRefresh={onRefresh} />
      {/* AUD-73: the chart's room is held while its months are read. */}
      {fiscalState.loading && <div className="jo-activity-wait" aria-hidden="true" />}
      {incomplete && (
        <p role="status" className="jo-state jo-empty">
          <strong>{TREND_WITHHELD_TITLE}.</strong> {TREND_WITHHELD_REASON} Load more periods to complete it.
        </p>
      )}
      {withheld && (
        <p role="status" className="jo-state jo-empty">
          <strong>{TREND_WITHHELD_TITLE}.</strong> Monthly figures are not published for {unpublished.join(', ')}, so no combined trend is drawn.
        </p>
      )}
      {!withheld && !incomplete && !fiscalState.loading && !fiscalState.error && model.status === 'empty' && (
        <p role="status" className="jo-state jo-empty">{model.reason}</p>
      )}
      {!withheld && !incomplete && !fiscalState.loading && !fiscalState.error && model.status === 'ready' && (
        <>
          <p className="jo-meta jo-space">
            Basis {basisLabel(model.basis)} · Currency view {model.currency && model.currency !== 'UNSPECIFIED' ? model.currency : 'all selected'}
            {model.version !== null && model.version !== undefined ? ` · Fiscal periods version ${model.version}` : ''}
            {view?.from && view?.to ? ` · Months overlapping ${datedText(view.from)} to ${datedText(view.to)}` : ''}
          </p>
          {model.specialExcluded > 0 && (
            <p className="jo-note" role="note">
              {model.specialExcluded} special fiscal period {model.specialExcluded === 1 ? 'row' : 'rows'} (13–16) have no
              calendar month and are not plotted.
            </p>
          )}
          {selectedRow && (
            <button type="button" className="jo-chip jo-chip-removable"
              onClick={clearMonth}>
              <span className="visually-hidden">Clear month </span>
              Month: {selectedRow.label} <span aria-hidden="true">×</span>
            </button>
          )}
          <ActivityChart
            rows={model.rows}
            mode={chartMode}
            seriesLabel={model.seriesLabel}
            onSelect={(row) => { setSelectedMonth(row.month); setMonthOpen(true); }}
          />
          {model.invalidLines && (
            <p className="jo-note" role="note">Some returned line counts were missing, so the affected month stays a gap.</p>
          )}
        </>
      )}
      <p className="jo-note jo-space" role="note">
        {model.ordersUnavailable}
        {mode === 'exceptions' ? ' Published No-PO invoice lines are shown; direct invoices may be legitimate.' : ''}
      </p>
      <div className="jo-between jo-panel-foot">
        <small>Monthly counts · Select a month for exact counts and the month drill.</small>
        <Segmented
          label="Activity chart type"
          options={[{ value: 'line', label: 'Line' }, { value: 'bars', label: 'Bars' }]}
          value={chartMode}
          onChange={(next) => onChartModeChange?.(next)}
        />
      </div>
      <div className="jo-actions jo-space">
        {incomplete && (
          <button type="button" className="jo-btn" disabled={fiscalState.loadingMore} onClick={onLoadMoreFiscal}>
            {fiscalState.loadingMore ? 'Loading periods…' : 'Load more periods'}
          </button>
        )}
        {typeof onOpen === 'function' && (
          <button type="button" className="jo-textbtn" onClick={() => onOpen('fiscal-trend')}>
            Open Fiscal Trend for invoice amounts
          </button>
        )}
      </div>
      {selectedRow && monthOpen && (
        <MonthDetailDialog
          row={selectedRow}
          model={model}
          drill={drill}
          singleCompanyCode={singleCode}
          onClose={() => setMonthOpen(false)}
        />
      )}
    </section>
  );
}

// --- Indicators ------------------------------------------------------------
export function IndicatorCards({
  invoicedState, vendorState, poCompaniesState, selectedCodes, onOpen, onOpenSupplier,
  numberPreferences = savedNumberFormat(),
}) {
  const prefs = compareNumberPreferences(numberPreferences);
  const noPo = noPoIndicator(invoicedState, selectedCodes);
  const supplier = topSupplier({ vendorState, poCompaniesState, selectedCodesList: selectedCodes });
  const noPoRate = noPo.state === 'ready' && noPo.rate !== null ? formatRateDisplay(noPo.rate, prefs) : null;
  const supplierRate = supplier.state === 'ready' && supplier.rate !== null
    ? formatRateDisplay(supplier.rate, prefs) : null;
  const noPoSub = noPo.state === 'ready'
    ? `${noPo.text} · basis ${basisLabel(noPo.basis)}${noPo.partial ? ' · partial' : ''}`
    : noPo.state === 'mixed'
      ? `${noPo.reason} ${noPo.byBasis.map((item) => `${item.codes.join(', ')}: ${item.text} (${basisLabel(item.basis)})`).join(' · ')}`
      : noPo.reason ?? 'Unavailable';
  const supplierCountOnly = supplier.state === 'count-only';
  const supplierSub = supplier.state === 'ready'
    ? `${supplier.roleSafeLabel} · ${supplier.text} · PO count share, not spend`
    : supplierCountOnly
      ? `${supplier.roleSafeLabel} · ${supplier.text}`
      : supplier.reason ?? 'Unavailable';
  const cards = [];
  cards.push({
    key: 'overdue',
    label: 'Overdue orders',
    icon: 'alert',
    value: '—',
    sub: 'Overdue status not published',
    detail: 'Overdue order status is not published by the current services; no count is inferred.',
    action: () => onOpen?.('area:procurement'),
    actionLabel: 'Open Procurement to review orders',
  });
  cards.push({
    key: 'no-po',
    label: 'Invoices without PO',
    icon: 'invoice',
    value: noPoRate ?? '—',
    sub: noPoSub,
    detail: noPo.state === 'ready'
      ? 'Direct invoices without a PO divided by all invoice posting lines on one company-chosen basis. A direct invoice may be legitimate and is not automatically an error.'
      : noPo.state === 'mixed'
        ? 'Selected companies publish invoice lines on different bases (Local and Document). Counts are shown per basis in each company row; no combined rate is calculated.'
        : noPo.reason ?? 'Unavailable',
    action: () => goHash(sliceHashForInvoiced({ origin: 'NON_PO' })),
    actionLabel: 'Open Invoiced rows with the No PO origin',
  });
  cards.push({
    key: 'margin',
    label: 'Margin at risk',
    icon: 'layers',
    value: '—',
    sub: 'Project forecasts not published',
    detail: 'Project revenue, cost and forecast evidence is not published or certified; no risk count is fabricated.',
    action: () => onOpen?.('area:projects'),
    actionLabel: 'Open Projects & Margins',
  });
  cards.push({
    key: 'supplier',
    label: 'Top supplier share',
    icon: 'bank',
    value: supplierRate ?? '—',
    sub: supplierSub,
    detail: supplier.state === 'ready'
      ? `Top supplier PO count within ${supplier.companyCode}${supplier.currency ? ` in ${supplier.currency}` : ''}, ranked by the service by PO count over every published supplier group for this scope. The share is that supplier's PO count divided by the same company's eligible PO headers in the same publication version — a PO count share, not spend or spend share.${supplier.partial ? ' The top 200 service-ranked supplier groups were loaded; more groups may exist.' : ''} Supplier identity is not joined across companies.`
      : supplierCountOnly
        ? `${supplier.reason} Supplier identity is not joined across companies.`
        : supplier.reason ?? 'Unavailable',
    action: () => (typeof onOpenSupplier === 'function' ? onOpenSupplier() : goHash('#/report/supplier-po-counts')),
    actionLabel: 'Open supplier PO counts',
  });
  if (cards[3]?.sub && supplier.state === 'ready' && supplier.partial) {
    cards[3].sub += ' · top 200 ranked supplier groups loaded';
  }
  return (
    <div className="jo-cards" role="group" aria-label="Business indicators">
      {cards.map((card) => (
        <button type="button" className="jo-card jo-hcard" key={card.key} data-indicator={card.key}
          onClick={card.action}>
          <span className="jo-card-row">
            <span className="jo-icwell" aria-hidden="true"><Icon name={card.icon} /></span>
            <span className="jo-card-label">{card.label}</span>
            <Icon name="right" className="jo-card-arrow" />
          </span>
          <b className="jo-big">{card.value}</b>
          <small>{card.sub}</small>
          <span className="visually-hidden"> {card.detail} {card.actionLabel}.</span>
        </button>
      ))}
    </div>
  );
}

// --- Needs attention -------------------------------------------------------
function sourceListText(keys) {
  const list = Array.isArray(keys) ? keys : [];
  return list.map((key) => publicationSourceLabel(key)).join(', ');
}

export function NeedsAttentionPanel({ needsYouCount, gaps, onOpenNeeds, onOpenCoverage }) {
  const tasks = [];
  const needsYouKnown = Number.isSafeInteger(needsYouCount);
  if (needsYouKnown && needsYouCount > 0) {
    tasks.push({
      id: 'unresolved-origin',
      label: 'Unresolved invoice origins',
      explanation: 'Published origin check found invoice groups missing an expected origin.',
      count: needsYouCount,
      icon: 'invoice',
      tone: CC[1],
      action: () => onOpenNeeds?.(),
      actionLabel: 'Open the Action centre for unresolved invoice origins',
    });
  }
  const gapCount = gaps?.count || 0;
  const partialSources = Array.isArray(gaps?.partialSources) ? gaps.partialSources : [];
  const unavailableSources = Array.isArray(gaps?.unavailableSources) ? gaps.unavailableSources : [];
  const checkingSources = Array.isArray(gaps?.checkingSources) ? gaps.checkingSources : [];
  const checking = Boolean(gaps?.checking);
  const otherUnavailable = unavailableSources.filter((key) => !partialSources.includes(key));
  if (checking) {
    tasks.push({
      id: 'publication-checking',
      label: 'Checking publication coverage',
      explanation: checkingSources.length > 0
        ? `Waiting for ${sourceListText(checkingSources)}; counts are not final until every required check settles.`
        : 'Waiting for the required checks; counts are not final until they settle.',
      pending: true,
      icon: 'clock',
      tone: CC[0],
      action: () => onOpenCoverage?.(),
      actionLabel: 'Open publication coverage',
    });
  }
  if (gapCount > 0 || partialSources.length > 0) {
    tasks.push({
      id: 'publication-gaps',
      label: 'Publication gaps',
      explanation: gapCount > 0
        ? `Selected companies are missing at least one published measure for this selection.${Array.isArray(gaps?.companies) && gaps.companies.length > 0 ? ` Missing: ${gaps.companies.join(', ')}.` : ''}`
        : `Partial or unavailable published measures: ${sourceListText(partialSources)}.`,
      count: gapCount > 0 ? gapCount : partialSources.length,
      countWord: gapCount > 0 ? 'companies' : 'measures',
      icon: 'alert',
      tone: CC[3],
      action: () => onOpenCoverage?.(),
      actionLabel: 'Open publication coverage',
    });
  }
  if (otherUnavailable.length > 0) {
    tasks.push({
      id: 'checks-unavailable',
      label: 'Some checks unavailable',
      explanation: `Cannot confirm no issues: ${sourceListText(otherUnavailable)} could not be confirmed.`,
      count: otherUnavailable.length,
      countWord: 'checks',
      icon: 'alert',
      tone: CC[3],
      action: () => onOpenCoverage?.(),
      actionLabel: 'Open publication coverage',
    });
  }
  const visible = tasks.slice(0, 3);
  let emptyText = null;
  if (visible.length === 0) {
    if (checking) {
      emptyText = 'Checking publication coverage and current issues…';
    } else if (gaps?.allClear === true && needsYouKnown) {
      emptyText = 'No current issues in the published data for this selection.';
    } else if (gaps?.allClear === true) {
      emptyText = 'Some checks unavailable — cannot confirm no issues: the unresolved invoice origins check is unavailable or still checking.';
    } else if (unavailableSources.length > 0) {
      emptyText = `Some checks unavailable — cannot confirm no issues: ${sourceListText(unavailableSources)} could not be confirmed.`;
    } else {
      emptyText = 'Some checks unavailable — cannot confirm no issues.';
    }
  }
  return (
    <section className="jo-panel jo-queue" aria-label="Needs attention">
      <div className="jo-between">
        <h2>Needs attention</h2>
        <button type="button" className="jo-textbtn" onClick={() => onOpenNeeds?.()}
          aria-label="View all in the Action centre">
          View all <Icon name="right" />
        </button>
      </div>
      {visible.length === 0 ? (
        <p className="jo-space jo-muted" role="status" data-checks-state={checking ? 'checking' : gaps?.allClear ? 'clear' : 'unavailable'}>{emptyText}</p>
      ) : (
        <div role="status" aria-label="Current attention items">
          {visible.map((task) => (
            <div className="jo-taskline" key={task.id} style={{ '--tone': task.tone }}>
              <button type="button" className="jo-item" onClick={task.action}>
                <span className="jo-taskbadge" aria-hidden="true"><Icon name={task.icon} /></span>
                <span className="jo-tasktext">
                  <strong>{task.label}</strong>
                  <small>{task.explanation}</small>
                </span>
                {task.pending
                  ? <b>Checking…</b>
                  : <b>{task.count} <small>{task.countWord ?? ''}</small></b>}
                <Icon name="right" />
                <span className="visually-hidden">{task.actionLabel}.</span>
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="jo-meta jo-space">Issue counts are independent across categories and are never added together. Issues are only called clear after every required check succeeds.</p>
    </section>
  );
}

// --- Financials ------------------------------------------------------------
// Each date stays whole, so a narrow column breaks only before 'to' (AUD-72).
function PeriodLines({ period }) {
  const [from, to] = period.split(' to ');
  return <small className="jo-period"><span>{from}</span>{to ? <> <span>to {to}</span></> : null}</small>;
}

function figureText(figures) {
  if (!Array.isArray(figures) || figures.length === 0) return '—';
  return figures.map((figure) => figure.text).join(' · ');
}

function figureTitle(figures) {
  if (!Array.isArray(figures) || figures.length === 0) return undefined;
  const parts = figures.map((figure) => `${figure.exactAmount ?? figure.text} ${figure.currency}`);
  return `Exact amount${figures.length === 1 ? '' : 's'} as returned: ${parts.join(' · ')}`;
}

function figureSpoken(figures) {
  if (!Array.isArray(figures) || figures.length === 0) return 'No published amount';
  return figures.map((figure) => figure.accessibleText ?? figure.text).join(', ');
}

function statusTone(status) {
  if (status === 'PO + Invoiced' || status === 'Published zero') return 'good';
  if (status === 'Checking' || status === 'No invoices') return '';
  return 'warn';
}

function basisNote(basis) {
  if (!basis) return null;
  return <small className="jo-meta"> · {basisLabel(basis)} basis</small>;
}

export function CompanyAmountsTable({
  rows, sortable = false, onOpenCompany, onOpenCoverage, regionLabel = 'Company amounts by currency', currency = null,
  periods = {}, datesFor = () => '', eur = false, rateTypes = {},
}) {
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' });
  const list = Array.isArray(rows) ? rows : [];
  const sorted = sortable ? sortCompanyTableRows(list, sort) : list;
  const mixedSort = sortable && tableSortMixesBases(list, sort.key);
  const eurFigures = (figures, rateType) => {
    if (!Array.isArray(figures) || figures.length === 0) return '—';
    return figures.map((figure, index) => {
      const missing = figure.state === 'incomplete' || figure.state === 'none';
      const detail = missing
        ? (figure.linesWithoutRate
          ? `${figure.linesWithoutRate} ${figure.linesWithoutRate === 1 ? 'line has' : 'lines have'} no ${rateType || 'EUR'} rate`
          : `No ${rateType || 'EUR'} rate`)
        : null;
      return (
        <span key={`${figure.key}-${index}`}>
          {index > 0 ? ' · ' : null}
          <EurAmount state={missing ? 'incomplete' : 'ready'} amount={figure.amount} detail={detail} />
        </span>
      );
    });
  };
  const toggleSort = (key) => setSort((current) => ({
    key,
    dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc',
  }));
  const header = (key, label, period) => {
    const dates = period ? <small className="jo-period">{period}</small> : null;
    if (!sortable) return <th scope="col" key={key}>{label}{dates}</th>;
    const active = sort.key === key;
    const mixedForKey = tableSortMixesBases(list, key);
    return (
      <th scope="col" key={key} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className="jo-sortbtn" onClick={() => toggleSort(key)}
          title={mixedForKey ? 'Sorts within each basis group; Local and Document amounts are not ranked or interleaved together.' : undefined}>
          {label} {active ? (sort.dir === 'asc' ? '▴' : '▾') : ''}
        </button>
        {dates}
      </th>
    );
  };
  const scrollTable = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = Math.round(event.currentTarget.clientWidth * 0.8);
    event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? step : -step;
  };
  return (
    <>
      <div className="jo-table-wrap jo-space" role="region" aria-label={regionLabel} tabIndex="0" onKeyDown={scrollTable}>
        <table className="jo-table jo-company-table" data-basis-labelled="true">
        <caption className="visually-hidden">
          {eur
            ? `Company amounts in group currency EUR on one scale${currency ? `, showing ${currency}` : ''}; the server converts each line and returns totals with state. Each amount names whether it is complete or Incomplete; the coverage column checks only PO counts and Invoiced, never Paid, Committed or Open commitment.`
            : `Company amounts in each company’s own code currency${currency ? `, showing ${currency} companies selected by the ISO currency chip` : ''}; no total row and no combined total across currencies. Each measure names its Local or Document basis; the coverage column checks only PO counts and Invoiced, never Paid, Committed or Open commitment.`}
        </caption>
        <thead>
          <tr>
            {header('name', 'Company')}
            {header('po', 'PO count')}
            {header('invPo', 'Invoiced · PO', periods.invoiced)}
            {header('invNonPo', 'Invoiced · No PO', periods.invoiced)}
            {header('paid', 'Paid', periods.paid)}
            {header('committed', 'Committed', periods.committed)}
            {header('open', 'Open commitment', periods.open)}
            <th scope="col">PO &amp; invoice coverage</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => {
            const company = {
              code: row.code, name: row.name, currency: row.currency, nameWithheld: row.nameWithheld,
            };
            return (
              <tr key={row.code} data-company-code={row.code}>
                <th scope="row">
                  <IdentityButton company={company} onClick={() => onOpenCompany?.(company)}
                    label={`Open company details for ${row.code}`} />
                </th>
                <td className="jo-right">{row.poCount === null ? '—' : (formatCountDisplay(row.poCount.toString()) ?? row.poCount.toString())}{row.poPeriod ? <PeriodLines period={row.poPeriod} /> : null}</td>
                {[['invoicedPo', row.invoicedPo, row.invoicedBasis, 'invoiced'], ['invoicedNonPo', row.invoicedNonPo, row.invoicedBasis, 'invoiced'],
                  ['paid', row.paid, row.paidBasis, 'paid'], ['committed', row.committed, row.committedBasis, 'committed'],
                  ['open', row.open, row.openBasis, 'open']].map(([key, figures, basis, measure]) => {
                    const own = datesFor(row.code, measure);
                    return (
                      <td key={key} className="jo-right" title={figureTitle(figures)}>
                        {eur ? eurFigures(figures, rateTypes[measure]) : figureText(figures)}
                        {!eur && basisNote(basis)}
                        {Array.isArray(figures) && figures.length > 0 && (
                          <span className="visually-hidden"> Exact: {figureSpoken(figures)}.</span>
                        )}
                        {own && <small className="jo-period">{own}</small>}
                      </td>
                    );
                  })}
                <td>
                  <button type="button" className={`jo-tag ${statusTone(row.status)}`}
                    title={row.statusDetail}
                    onClick={() => onOpenCoverage?.(row.code)}>
                    {row.status}
                    <span className="visually-hidden"> PO and Invoiced coverage for {row.code}: {row.statusDetail} Open publication coverage.</span>
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
        </table>
      </div>
      {mixedSort && (
        <p className="jo-note jo-space" role="note" data-sort-basis="mixed">
          Sorting is applied within each basis group (Local, then Document); amounts on different bases are not ranked or
          interleaved together.
        </p>
      )}
    </>
  );
}

// Top published business exceptions for a multi-company Home scope. Uses only
// server-returned issue data: No-PO invoice posting-line counts from the
// Invoiced summary and publication gaps from not_published. Counts only, with
// the basis named; no rate, threshold or policy is invented, and a direct
// invoice is not automatically an error.
export function TopBusinessExceptions({
  companies, states, gaps, onOpenCoverage,
}) {
  const [expanded, setExpanded] = useState(false);
  const list = Array.isArray(companies) ? companies : [];
  const invoicedState = states?.invoiced;
  const data = invoicedState?.data ?? null;
  const counts = data ? invoiceCounts(data) : null;
  const byCode = new Map(list.map((company) => [company.code, company]));
  const rows = counts?.hasRows ? [...counts.byCompany.values()]
    .filter((entry) => byCode.has(entry.code) && entry.nonPo > 0n)
    .map((entry) => ({
      ...byCode.get(entry.code),
      code: entry.code,
      basis: entry.basis,
      nonPo: entry.nonPo.toString(),
      total: entry.total.toString(),
    }))
    .sort((left, right) => compareDescThenCode(left.nonPo, right.nonPo, left.code, right.code))
    : [];
  const shown = expanded ? rows : rows.slice(0, 5);

  let poBody;
  if (invoicedState?.loading) {
    poBody = <p role="status" className="jo-state jo-loading">Loading published business exceptions…</p>;
  } else if (invoicedState?.error) {
    poBody = (
      <p role="status" className="jo-state">
        {isUnpublishedError(invoicedState.error)
          ? 'Invoiced summary is not published for this selection; No-PO invoice lines are unavailable, not zero.'
          : isVersionError(invoicedState.error)
            ? 'Invoiced summary version changed; refresh required before showing No-PO invoice lines.'
            : 'Invoiced summary could not be loaded; No-PO invoice lines are unavailable.'}
      </p>
    );
  } else if (data?.readiness === 'wrong-period') {
    poBody = <p role="status" className="jo-state">No Invoiced data for the selected dates; No-PO invoice lines are unavailable.</p>;
  } else if (!counts?.hasRows || rows.length === 0) {
    poBody = (
      <p role="status" className="jo-state">
        No published No-PO invoice lines for this selection.
      </p>
    );
  } else {
    poBody = (
      <>
        <ul className="jo-unavailable-list" aria-label="Top invoice lines without PO">
          {shown.map((row) => (
            <li key={row.code} className="jo-between">
              <span>
                <strong>{row.code}</strong> · {String(row.name || '').trim() || 'Name withheld for your role'} ·{' '}
                {formatCountDisplay(row.nonPo) ?? row.nonPo} of {formatCountDisplay(row.total) ?? row.total} invoice lines without PO · basis {basisLabel(row.basis)}
              </span>
              <button type="button" className="jo-textbtn"
                onClick={() => goHash(sliceHashForInvoiced({ company: row.code, origin: 'NON_PO' }))}>
                Review {row.code} No PO lines
              </button>
            </li>
          ))}
        </ul>
        {rows.length > 5 && (
          <button type="button" className="jo-textbtn jo-space" aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}>
            {expanded ? 'Show top 5 exceptions' : `Show all ${rows.length} exceptions`}
          </button>
        )}
      </>
    );
  }

  const gapCount = gaps?.count ?? 0;
  const partialSources = Array.isArray(gaps?.partialSources) ? gaps.partialSources : [];
  const unavailableSources = Array.isArray(gaps?.unavailableSources) ? gaps.unavailableSources : [];
  let gapText;
  if (gaps?.checking) {
    gapText = 'Checking publication gaps…';
  } else if (gapCount > 0) {
    gapText = `${gapCount} compan${gapCount === 1 ? 'y' : 'ies'} missing at least one published measure${gaps?.companies?.length ? `: ${gaps.companies.join(', ')}` : ''}.`
      + (partialSources.length > 0 ? ` Partial or unavailable measures: ${sourceListText(partialSources)}.` : '')
      + (unavailableSources.some((key) => !partialSources.includes(key))
        ? ` Some checks unavailable — cannot confirm no issues: ${sourceListText(unavailableSources.filter((key) => !partialSources.includes(key)))} could not be confirmed.`
        : '');
  } else if (partialSources.length > 0) {
    gapText = `Partial or unavailable published measures: ${sourceListText(partialSources)}.`;
  } else if (unavailableSources.length > 0) {
    gapText = `Some checks unavailable — cannot confirm no publication gaps: ${sourceListText(unavailableSources)} could not be confirmed.`;
  } else if (gaps?.allClear === true) {
    gapText = 'No publication gaps in the published data for this selection.';
  } else {
    gapText = 'Publication gaps status unavailable.';
  }

  return (
    <section className="jo-panel" role="region" aria-label="Top business exceptions" data-panel="exceptions">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>Top business exceptions</h2>
          <p className="jo-muted">
            Published No-PO invoice lines and publication gaps returned by the service. Counts only; no rate, threshold
            or policy is invented, and a direct invoice may be legitimate.
          </p>
        </div>
      </div>
      <div className="jo-field jo-between">
        <span><strong>Publication gaps</strong> · <span role="status">{gapText}</span></span>
        {onOpenCoverage && (
          <button type="button" className="jo-textbtn" onClick={() => onOpenCoverage(null)}>
            Open publication coverage
          </button>
        )}
      </div>
      {poBody}
      <p className="jo-meta jo-space">
        Overdue order status and project margin forecasts are not published by the current services; no exception rate
        or policy threshold is invented for them. Issue counts are not added together across categories.
      </p>
    </section>
  );
}

function exactSigned(amount, scale) {
  const parsed = parseExact(typeof amount === 'string' ? amount : null);
  if (!parsed) return 0n;
  const magnitude = parsed.magnitude * 10n ** BigInt(scale - parsed.scale);
  return parsed.negative ? -magnitude : magnitude;
}

function scaleOf(values) {
  let scale = 0;
  for (const value of values) {
    const parsed = parseExact(typeof value === 'string' ? value : null);
    if (parsed && parsed.scale > scale) scale = parsed.scale;
  }
  return scale;
}

function pctHundredths(hundredths) {
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}`;
}

const BUCKET_LABELS = {
  CREDITOR: 'Creditor', SUBCONTRACTOR: 'Subcontractor', INTERNAL_EMPLOYEE: 'Internal employee',
  INTERCOMPANY: 'Intercompany', PROVISIONAL_OTHER: 'Provisional other', UNCLASSIFIED: 'Unclassified',
};
const SERIES_COLOURS = ['var(--blue, var(--accent))', 'var(--teal, var(--good))', '#4688c7', '#b7791f', '#8b67c9', '#c2517d'];

function SupplierClassDetails({
  invoicedState, narrow, narrowSuggestion, onNarrow, onClearNarrow, onOpen, onRefresh,
}) {
  const [groupChoice, setGroupChoice] = useState('');
  const spend = invoicedState.spend;
  const groups = spend
    ? [...spend.groups].sort((left, right) => (left.basis === 'DOCUMENT' ? 0 : 1) - (right.basis === 'DOCUMENT' ? 0 : 1))
    : [];
  const groupKeyOf = (group) => `${group.company_code}|${group.basis}|${group.currency}`;
  const group = groups.find((item) => groupKeyOf(item) === groupChoice) ?? groups[0];
  let arcs = null;
  if (group) {
    const scale = scaleOf([group.invoiced, ...group.buckets.map((bucket) => bucket.amount)]);
    const total = exactSigned(group.invoiced, scale);
    const magnitudes = group.buckets.map((bucket) => exactSigned(bucket.amount, scale));
    if (total > 0n && magnitudes.every((magnitude) => magnitude >= 0n)) {
      let cumulative = 0n;
      arcs = group.buckets.map((bucket, index) => {
        const segment = magnitudes[index] * 10000n / total;
        const arc = {
          key: bucket.bucket,
          colour: SERIES_COLOURS[index % SERIES_COLOURS.length],
          dasharray: `${pctHundredths(segment)} ${pctHundredths(10000n - segment)}`,
          dashoffset: pctHundredths(cumulative === 0n ? 0n : 10000n - cumulative),
        };
        cumulative += segment;
        return arc;
      });
    }
  }
  const unreadable = invoicedState.error && (isVersionError(invoicedState.error) || isUnpublishedError(invoicedState.error));
  return (
    <div className="jo-supplier-classes jo-space">
      <h3>Spend by supplier class</h3>
      <p className="jo-note">
        Buckets exactly as returned by company, basis and currency; amounts only, no shares are calculated here.
        Supplier-key mapping is not certified or reconciled to SAP. {SUPPLIER_CLASS_ORIGIN_NOTE}
      </p>
      {unreadable && <PanelState label="Supplier class breakdown" state={{ error: invoicedState.error }} onRefresh={onRefresh} />}
      {!invoicedState.loading && !unreadable && invoicedState.spendError && (
        invoicedState.spendError.code === 'TooManyRows' ? (
          <>
            <p role="note" className="jo-state">
              The supplier-class breakdown is too large for these dates.
              Narrow the supported Invoiced posting-date range and retry.
            </p>
            {narrowSuggestion && (!narrow || narrow.month !== narrowSuggestion.month) && (
              <button type="button" className="jo-btn" onClick={() => onNarrow?.(narrowSuggestion)}>
                Narrow supplier classes to {narrowSuggestion.label}
              </button>
            )}
          </>
        ) : (
          <p role="alert" className="jo-state jo-error">
            Supplier-class breakdown could not be loaded: {noStop(invoicedState.spendError.message)}. The Invoiced summary remains available.
          </p>
        )
      )}
      {narrow && (
        <p role="note" className="jo-state">
          Supplier classes narrowed to {narrow.label} ({datedText(narrow.from)} to {datedText(narrow.to)}).{' '}
          <button type="button" className="jo-linkish" onClick={onClearNarrow}>Show full selected range</button>
        </p>
      )}
      {spend && groups.length === 0 && <p role="status" className="jo-state">No supplier class amounts in this scope.</p>}
      {spend?.not_published?.length > 0 && (
        <p role="note" className="jo-state">Supplier classes not published for: {spend.not_published.join(', ')}.</p>
      )}
      {group && (
        <>
          {groups.length > 1 && (
            <div className="jo-chips" role="group" aria-label="Supplier class group">
              {groups.map((item) => (
                <button type="button" key={groupKeyOf(item)}
                  className={`jo-chip${groupKeyOf(item) === groupKeyOf(group) ? ' active' : ''}`}
                  aria-pressed={groupKeyOf(item) === groupKeyOf(group)}
                  onClick={() => setGroupChoice(groupKeyOf(item))}>
                  {item.company_code} · {basisLabel(item.basis)} · {item.currency}
                </button>
              ))}
            </div>
          )}
          <div className="jo-donut-wrap">
            {arcs ? (
              <svg className="jo-donut" viewBox="0 0 42 42" role="img"
                aria-label={`Supplier class donut for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}. Amounts are listed beside the chart.`}>
                <circle cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" style={{ stroke: 'var(--mist, var(--panel2))' }} />
                <g transform="rotate(-90 21 21)">
                  {arcs.map((arc) => (
                    <circle key={arc.key} cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" pathLength="100"
                      style={{ stroke: arc.colour }} strokeDasharray={arc.dasharray} strokeDashoffset={arc.dashoffset} />
                  ))}
                </g>
              </svg>
            ) : (
              <p role="status" className="jo-state">
                Donut not drawn for this group because a returned amount is negative or the group total is not
                positive. The returned amounts are listed beside this note.
              </p>
            )}
            <div>
              <ul className="jo-legend-list">
                {group.buckets.map((bucket, index) => (
                  <li key={bucket.bucket}>
                    <button type="button"
                      title={`Exact amount as returned: ${bucket.amount} ${group.currency}`}
                      onClick={() => onOpen?.('invoiced')}>
                      <span className="jo-dot" aria-hidden="true"
                        style={{ background: SERIES_COLOURS[index % SERIES_COLOURS.length] }} />
                      <span>{BUCKET_LABELS[bucket.bucket] ?? bucket.bucket}</span>
                      <span className="jo-right">{bucket.amount} {group.currency}</span>
                      <span className="visually-hidden">
                        {' '}Open the Invoiced report: {group.company_code} {basisLabel(group.basis)} {group.currency}.
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="jo-meta">Invoiced in this group: {group.invoiced} {group.currency}</p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ExactMeasuresDetails({
  states, onRefresh, invoicedState, narrow, narrowSuggestion, onNarrow, onClearNarrow, onOpen,
}) {
  const defs = [
    ['invoiced', 'Invoiced', states.invoiced, false, true],
    ['paid', 'Paid', states.paid, false, false],
    ['committed', 'Committed', states.committed, false, false],
    ['open', 'Open Commitment', states.open, true, false],
  ];
  return (
    <details className="jo-details jo-space">
      <summary>All measures and exact amounts</summary>
      <div className="jo-details-body">
        <p className="jo-note">
          Exact strings as returned, one row per company, basis, currency and origin. Nothing is summed or converted
          here. Each measure keeps its own version and coverage.
        </p>
        {defs.map(([key, label, state, noDates, origin]) => {
          const data = state?.data;
          const rows = Array.isArray(data?.totals) ? data.totals : [];
          const gapText = coverageGapText(splitNotPublished(data));
          const status = state?.loading ? 'Loading…'
            : isUnpublishedError(state?.error) ? 'Not published yet'
              : state?.error ? (isVersionError(state.error) ? 'Version changed' : 'Could not be loaded')
                : data ? 'Published' : 'Unknown';
          return (
            <section className="jo-measure-detail" key={key} aria-label={`${label} exact totals`}>
              <div className="jo-between">
                <h3>{label}</h3>
                <span className="jo-tag">{status}</span>
              </div>
              {state?.error && <PanelState label={label} state={state} onRefresh={onRefresh} />}
              <p className="jo-meta">
                {data ? `Version ${data.version ?? 'unknown'} · ` : ''}
                {noDates ? 'No date range applies' : data?.covered_from && data?.covered_to
                  ? `Coverage ${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'Coverage unavailable'}
                {gapText ? ` · ${gapText}` : ''}
                {data?.readiness ? ` · Readiness ${data.readiness}` : ''}
              </p>
              {rows.length > 0 ? (
                <div className="jo-table-wrap" role="region" aria-label={`${label} returned rows`} tabIndex="0">
                  <table className="jo-table jo-mini">
                    <caption className="visually-hidden">{label} exact returned totals</caption>
                    <thead>
                      <tr>
                        <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
                        {origin && <th scope="col">Origin</th>}
                        <th scope="col">Exact amount</th><th scope="col">Lines</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={`${row.company_code}|${row.basis}|${row.currency}|${row.origin ?? ''}|${index}`}>
                          <th scope="row">{row.company_code}</th>
                          <td>{basisLabel(row.basis)}</td>
                          <td>{row.currency}</td>
                          {origin && <td>{originLabel(row.origin)}</td>}
                          <td className="jo-right">{row.total}</td>
                          <td className="jo-right">{formatCountDisplay(String(row.lines ?? '')) ?? row.lines ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                !state?.loading && !state?.error && (
                  <p className="jo-muted">
                    {data?.readiness === 'no-data'
                      ? 'No data returned for this selection; amounts are unknown, not zero.'
                      : 'No exact rows returned for this selection.'}
                  </p>
                )
              )}
              {key === 'invoiced' && (
                <SupplierClassDetails
                  invoicedState={invoicedState}
                  narrow={narrow}
                  narrowSuggestion={narrowSuggestion}
                  onNarrow={onNarrow}
                  onClearNarrow={onClearNarrow}
                  onOpen={onOpen}
                  onRefresh={onRefresh}
                />
              )}
            </section>
          );
        })}
      </div>
    </details>
  );
}

export function FinancialsPanel({
  companies, groups, currency, onCurrencyChange, states, poState,
  exact, onExactChange, onOpen, onOpenCompany, onOpenScope, onOpenCoverage,
  onOpenCurrencyHelp, onRefresh, invoicedState, narrow, narrowSuggestion,
  onNarrow, onClearNarrow, variant = 'home', singleCompany = false, heading: headingProp = null,
  numberPreferences = savedNumberFormat(), display: displayProp = null, view,
}) {
  const [selectedMetric, setSelectedMetric] = useState('invoiced');
  const [allCompanies, setAllCompanies] = useState(false);
  const prefs = compareNumberPreferences(numberPreferences);
  const resolvedExact = exact === undefined || exact === null ? prefs.display !== 'compact' : Boolean(exact);
  const display = displayProp ?? (resolvedExact ? 'exact' : 'compact');
  const formatOptions = { preferences: prefs, display };
  const group = groups.find((item) => item.currency === currency) ?? groups[0] ?? { currency: '', codes: [], companies: [] };
  const groupCompanies = (Array.isArray(companies) ? companies : []).filter((company) => company.currency === group.currency);
  const groupCodes = groupCompanies.map((company) => company.code);
  const metricDefs = [
    { key: 'invoiced', label: 'Invoiced', state: states.invoiced, report: 'invoiced', dateBasis: 'posting dates', noDates: false },
    { key: 'committed', label: 'Committed', state: states.committed, report: 'committed', dateBasis: 'PO document date', noDates: false },
    { key: 'open', label: 'Open commitment', state: states.open, report: 'open-commitment', dateBasis: 'no date range applies', noDates: true },
  ];
  const activeMetric = metricDefs.find((metric) => metric.key === selectedMetric) ?? metricDefs[0];
  const tableRows = groupCompanies.map((company) => {
    const currencyFor = company.currency || null;
    const invoicedData = states.invoiced?.data ?? null;
    const invoiceRows = rowsForCompany(invoicedData, company.code, currencyFor);
    const invoicePo = invoiceRows.rows.filter((row) => row.origin === 'PO');
    const invoiceNonPo = invoiceRows.rows.filter((row) => row.origin === 'NON_PO');
    const paid = rowsForCompany(states.paid?.data, company.code, currencyFor);
    const committed = rowsForCompany(states.committed?.data, company.code, currencyFor);
    const open = rowsForCompany(states.open?.data, company.code, currencyFor);
    const poRow = (poState?.data?.rows ?? []).find((row) => row?.company_code === company.code);
    const counts = invoicedData ? invoiceCounts(invoicedData) : { byCompany: new Map() };
    const countEntry = counts.byCompany.get(company.code) ?? null;
    const totalLines = countEntry ? countEntry.total : null;
    const nonPoLines = countEntry ? countEntry.nonPo : null;
    const poCount = poRow ? countOf(poRow.po_headers) : null;
    // AUD-18: read by the load with no invoices is not the same as not published.
    const quietInvoices = quietCodes(invoicedData ?? states.invoiced?.error, [company.code]).length > 0;
    const invoicesMissing = !quietInvoices && (Boolean(states.invoiced?.error && !isVersionError(states.invoiced.error))
      || canonicalCodes(invoicedData?.not_published).includes(company.code)
      || invoicedData?.readiness === 'wrong-period');
    const poMissing = Boolean(poState?.error) || !poRow;
    const invoiceVersionMissing = Boolean(invoicedData
      && (invoicedData.version === null || invoicedData.version === undefined));
    const poVersionMissing = Boolean(poState?.data
      && (poState.data.version === null || poState.data.version === undefined));
    let status = 'PO + Invoiced';
    let statusDetail = `PO counts and the Invoiced summary are published${invoiceRows.basis ? ` on the ${basisLabel(invoiceRows.basis)} basis` : ''}. This column checks PO counts and Invoiced only; Paid, Committed and Open commitment have separate coverage.`;
    if (states.invoiced?.loading || poState?.loading) {
      status = 'Checking';
      statusDetail = 'Checking the published PO counts and Invoiced summary.';
    } else if (poMissing && invoicesMissing) {
      status = 'Missing';
      statusDetail = 'No PO counts or Invoiced summary for this company.';
    } else if (poMissing || invoicesMissing) {
      status = 'Partial';
      statusDetail = poMissing ? 'PO counts are not published for this company; invoices are available.'
        : 'Invoices are not published for this company; PO counts are available.';
    } else if (quietInvoices) {
      const words = splitNotPublished(invoicedData, [company.code]).quietText;
      status = poMissing ? 'Partial' : 'No invoices';
      statusDetail = `${words} for this company; ${poMissing ? 'PO counts are not published.' : 'PO counts are available.'}`;
    } else if (invoiceVersionMissing || poVersionMissing) {
      status = 'Refresh required';
      statusDetail = 'A source did not return a publication version; refresh before relying on these figures.';
    } else if (poCount === 0n && totalLines !== null && totalLines === 0n) {
      status = 'Published zero';
      statusDetail = `Both sources are published${invoiceRows.basis ? ` on the ${basisLabel(invoiceRows.basis)} basis` : ''} and report zero activity for this company.`;
    }
    return {
      code: company.code,
      name: company.name,
      nameWithheld: company.nameWithheld,
      currency: company.currency,
      invoicedBasis: invoiceRows.basis,
      invoicedPo: figureOfRows(invoicePo, resolvedExact, formatOptions),
      invoicedNonPo: figureOfRows(invoiceNonPo, resolvedExact, formatOptions),
      invoicedPoValue: invoicePo[0]?.total ?? null,
      invoicedNonPoValue: invoiceNonPo[0]?.total ?? null,
      paid: figureOfRows(paid.rows, resolvedExact, formatOptions),
      paidValue: paid.rows[0]?.total ?? null,
      paidBasis: paid.basis,
      committed: figureOfRows(committed.rows, resolvedExact, formatOptions),
      committedValue: committed.rows[0]?.total ?? null,
      committedBasis: committed.basis,
      open: figureOfRows(open.rows, resolvedExact, formatOptions),
      openValue: open.rows[0]?.total ?? null,
      openBasis: open.basis,
      poCount,
      poPeriod: countPeriod(poRow),
      totalLines,
      nonPoLines,
      status,
      statusDetail,
    };
  });

  const cards = metricDefs.map((metric, index) => {
    const state = metric.state;
    const coverage = measureCoverage(state, groupCodes);
    const singleGroupCompany = groupCompanies.length === 1 ? groupCompanies[0] : null;
    let value = '—';
    let small = coverage.label;
    let exactTitle;
    let spoken;
    if (state?.loading) value = '…';
    else if (state?.error) {
      small = coverage.status === 'empty' ? coverage.label
        : isUnpublishedError(state.error) ? 'Not published yet'
        : isVersionError(state.error) ? 'Version changed · refresh required'
          : 'Could not be loaded';
    } else if (singleGroupCompany) {
      const rows = rowsForCompany(state?.data, singleGroupCompany.code, group.currency);
      const figures = figureOfRows(rows.rows, resolvedExact, formatOptions);
      if (figures && figures.length > 0) {
        value = figures.map((figure) => figure.text).join(' · ');
        exactTitle = `Exact amount${figures.length === 1 ? '' : 's'} as returned: ${figures
          .map((figure) => `${figure.exactAmount} ${figure.currency}`).join(' · ')}`;
        spoken = figures.map((figure) => figure.accessibleText ?? figure.text).join(', ');
        small = `${basisLabel(rows.basis)} · ${group.currency} · ${metric.dateBasis}`
          + (coverage.partial ? ` · ${coverage.label}` : '');
      } else if (coverage.quiet?.length) {
        small = coverage.quietText;
      } else if (state?.data?.readiness === 'no-data') {
        small = 'No activity in published data';
      }
    } else {
      small = [coverage.label, coverageGapText(coverage)].filter(Boolean).join(' · ');
    }
    const version = state?.data?.version;
    const covered = state?.data?.covered_from && state?.data?.covered_to
      ? `${datedText(state.data.covered_from)} to ${datedText(state.data.covered_to)}` : null;
    return {
      ...metric,
      index, coverage, value, small, exactTitle, spoken, singleGroupCompany, version, covered,
      period: figurePeriod(state?.data, { noDates: metric.noDates, view }),
      report: metric.report,
      title: singleGroupCompany ? undefined : 'No approved same-currency total is published; separate reported companies are shown below.',
    };
  });

  // Each company's own dates replace the note about shared dates once every answer gives them.
  const datedAnswers = ['invoiced', 'paid', 'committed'].map((key) => states[key]?.data).filter(Boolean);
  const ownDatesShown = datedAnswers.length > 0 && datedAnswers.every((data) => Array.isArray(data.company_dates));

  const barItems = [];
  if (groupCompanies.length > 1 && activeMetric.state?.data && !activeMetric.state.error) {
    for (const company of groupCompanies) {
      const { rows, basis } = rowsForCompany(activeMetric.state.data, company.code, group.currency);
      for (const row of rows) {
        barItems.push({ company, row, value: row.total, basis });
      }
    }
    barItems.sort((left, right) => compareDescThenCode(
      left.value, right.value, `${left.company.code}|${left.row.origin ?? ''}`, `${right.company.code}|${right.row.origin ?? ''}`,
    ));
  }
  const barBases = new Set(barItems.map((item) => item.basis).filter(Boolean));
  const mixedBases = barBases.size > 1;
  const maxBar = mixedBases ? null : maxExactMagnitude(barItems.map((item) => item.value));
  // Home lists the first few companies; the bars keep the scale of all of them.
  const shortened = variant === 'home' && !allCompanies;
  const barCompanies = [...new Set(barItems.map((item) => item.company.code))];
  const barCodes = new Set(shortened ? shortList(barCompanies) : barCompanies);
  const shownTableRows = shortened ? shortList(tableRows) : tableRows;

  const heading = headingProp ?? (group.currency !== '' && groups.length === 1 && !singleCompany
    ? 'Financials'
    : 'Financials by currency');
  const subtitle = singleCompany && groupCompanies.length === 1
    ? `${String(groupCompanies[0].name || '').trim() || 'Name withheld for your role'} · ${groupCompanies[0].code} · ${group.currency || 'ISO unavailable'} — Invoiced across all origins`
    : groups.length === 1 && group.currency !== 'UNSPECIFIED'
      ? `Selected companies · ${group.currency} · same currency · separate reported amounts`
      : 'Select a currency to compare companies on the same scale. Company amounts stay separate.';

  return (
    <section className={`jo-panel jo-finance${variant === 'home' ? ' jo-finance-home' : ''}`} aria-label="Financials" data-panel="financials">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>{heading}</h2>
          <p className="jo-muted">{subtitle}</p>
        </div>
        <div className="jo-actions">
          <Segmented
            label="Amount display"
            options={[{ value: 'compact', label: 'Compact' }, { value: 'exact', label: 'Exact' }]}
            value={resolvedExact ? 'exact' : 'compact'}
            onChange={(next) => onExactChange?.(next === 'exact')}
          />
          {singleCompany && onOpenScope && (
            <button type="button" className="jo-btn" onClick={onOpenScope}>Add companies</button>
          )}
          <button type="button" className="jo-textbtn" onClick={onOpenCurrencyHelp}>
            How totals work
          </button>
        </div>
      </div>
      {groups.length > 1 && (
        <div className="jo-moneytabs" role="group" aria-label="Financial currency">
          {groups.map((item) => {
            if (item.currency === 'UNSPECIFIED') {
              return <span key="unspecified" className="jo-tag warn">Currency unavailable · {item.count}</span>;
            }
            return (
              <button type="button" key={item.currency}
                className={item.currency === group.currency ? 'picked' : ''}
                aria-pressed={item.currency === group.currency}
                onClick={() => onCurrencyChange?.(item.currency)}>
                <b>{item.currency}</b> <small>{item.count}</small>
              </button>
            );
          })}
        </div>
      )}
      {groupCompanies.length === 0 && !states.invoiced?.loading && (
        <p className="jo-state" role="status">No company currency is known for this selection; amounts are not shown.</p>
      )}
      {groupCompanies.length > 0 && (
        <>
          <div className="jo-moneycards" role="group" aria-label="Same-currency measures">
            {cards.map((card) => {
              const isPicked = groupCompanies.length > 1 && selectedMetric === card.key;
              const content = (
                <>
                  <span className="jo-dotlabel"><i className="jo-dot" style={{ '--c': CC[[0, 2, 3][card.index] ?? 0] }} aria-hidden="true" />{card.label}</span>
                  <b title={card.exactTitle}>{card.value}</b>
                  <small>{card.small}</small>
                  {card.period && <small className="jo-period">{card.period}</small>}
                  {card.spoken && card.spoken !== card.value ? <span className="visually-hidden"> {card.spoken}</span> : null}
                </>
              );
              if (groupCompanies.length > 1) {
                return (
                  <button type="button" key={card.key}
                    className={`jo-moneycard${isPicked ? ' picked' : ''}`}
                    aria-pressed={isPicked}
                    title={card.title}
                    onClick={() => setSelectedMetric(card.key)}>
                    {content}
                  </button>
                );
              }
              const company = card.singleGroupCompany;
              return (
                <button type="button" key={card.key} className="jo-moneycard"
                  onClick={() => onOpen?.(card.report)}>
                  {content}
                  {/* "Open Open commitment report" read as a stutter; only that card needs the other verb. */}
                  <span className="visually-hidden">{card.label.startsWith('Open') ? 'View' : 'Open'} {card.label} report for {company.code}.</span>
                </button>
              );
            })}
          </div>
          {companies.length > 1 && !ownDatesShown && <p className="jo-note">{GROUP_DATES_NOTE}</p>}
          <ul className="jo-coverage-list" aria-label="Measure coverage">
            {cards.map((card) => (
              <li key={card.key}>
                <strong>{card.label}</strong> {card.coverage.label}
                {coverageGapText(card.coverage) ? ` · ${coverageGapText(card.coverage)}` : ''}
                {card.version !== null && card.version !== undefined ? ` · Version ${card.version}` : ''}
                {card.covered ? ` · Coverage ${card.covered}` : ''}
              </li>
            ))}
          </ul>
          {groupCompanies.length > 1 && (
            <p className="jo-note" role="note">
              No same-currency total is published by the server for this scope; separate reported companies are shown
              instead. The server also does not publish each company’s contribution share or percentage, so none is
              calculated here; the browser never adds company amounts together or averages percentages.
            </p>
          )}
          {groupCompanies.length > 1 && (
            <div className="jo-bars jo-space">
              <div className="jo-between">
                <h3>{cards.find((card) => card.key === selectedMetric)?.label ?? 'Invoiced'} · {group.currency}</h3>
                <small>Select an amount above to change the chart</small>
              </div>
              {activeMetric.state?.loading ? (
                // AUD-73: the room for the bars is held while the amounts are read.
                <div className="jo-bars-wait" style={{ minHeight: `${Math.min(SHORT_LIST, groupCompanies.length) * 47 + (groupCompanies.length > SHORT_LIST ? 56 : 0)}px` }}>
                  <p className="jo-muted">Loading amounts…</p>
                </div>
              ) : barItems.length === 0 ? (
                <p className="jo-muted">No published amounts for this measure and currency.</p>
              ) : mixedBases ? (
                <p className="jo-state" role="note">
                  Companies report this measure on different bases ({[...barBases].map(basisLabel).join(', ')}). Amounts are
                  shown separately in the table with each row’s basis and are not ranked together across bases.
                </p>
              ) : barItems.filter((item) => barCodes.has(item.company.code)).map((item) => {
                const company = item.company;
                const origin = item.row.origin ? ` · ${originLabel(item.row.origin)}` : '';
                const formatted = formatMoneyResult(item.row.total, {
                  preferences: prefs, display, currency: item.row.currency, currencyDisplay: 'iso-before',
                });
                const amount = formatted.ok ? formatted.text : '—';
                return (
                  <button type="button" className="jo-rank" key={`${company.code}|${item.row.origin ?? ''}`}
                    title={`Exact amount as returned: ${item.row.total} ${item.row.currency}`}
                    onClick={() => onOpenCompany?.(company)}>
                    <span className="jo-rank-label">{company.code} · {company.name || 'Name withheld for your role'}{origin}</span>
                    <span className="jo-bar" aria-hidden="true">
                      <i style={{ width: `${exactBarWidth(item.value, maxBar)}%`, '--c': CC[[0, 2, 3][metricDefs.findIndex((metric) => metric.key === selectedMetric)] ?? 0] }} />
                    </span>
                    <b>{amount}</b>
                    <span className="visually-hidden"> {formatted.accessibleText ?? amount}. Basis {basisLabel(item.basis)}.</span>
                  </button>
                );
              })}
              {variant === 'home' && !mixedBases && <ShortListToggle total={barCompanies.length} expanded={allCompanies} onChange={setAllCompanies} />}
            </div>
          )}
          {groups.length > 1 && (
            <p className="jo-meta jo-space">
              Company table shows {group.currency} companies only; select another ISO currency chip above to see its companies.
            </p>
          )}
          <CompanyAmountsTable
            periods={{
              invoiced: figurePeriod(states.invoiced?.data, { view }),
              paid: figurePeriod(states.paid?.data, { view }),
              committed: figurePeriod(states.committed?.data, { view }),
              open: figurePeriod(states.open?.data, { noDates: true }),
            }}
            datesFor={(code, measure) => (companies.length > 1 ? companyPeriod(states[measure]?.data, code, view) : '')}
            rows={shownTableRows}
            sortable={variant === 'compare'}
            onOpenCompany={onOpenCompany}
            onOpenCoverage={onOpenCoverage}
            regionLabel={variant === 'compare' ? 'Company financials' : 'Company amounts by currency'}
            currency={group.currency}
          />
          {variant === 'home' && <ShortListToggle total={tableRows.length} expanded={allCompanies} onChange={setAllCompanies} />}
          <p className="jo-note" role="note">
            Amounts stay in each company’s own code currency; there is no total column and no cross-currency sum.
            Invoiced is shown separately for PO and No PO origins, so PO-only invoicing stays distinct. Each measure
            names the Local or Document basis it used; bases are never combined in one ranking or total.
          </p>
          <ExactMeasuresDetails
            states={states}
            onRefresh={onRefresh}
            invoicedState={invoicedState}
            narrow={narrow}
            narrowSuggestion={narrowSuggestion}
            onNarrow={onNarrow}
            onClearNarrow={onClearNarrow}
            onOpen={onOpen}
          />
        </>
      )}
    </section>
  );
}

// --- Group currency EUR on Compare -----------------------------------------
// All selected companies side by side on one EUR scale. The server converts each line and returns every total
// with its state; the browser never converts or adds amounts, and a missing rate is Incomplete, never zero.
const COMPARE_EUR_STYLES = `
.jo-moneycards.jo-eur-cards { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.jo-eur-cards .jo-moneycard { cursor: default; }
.jo-eur-cards .jo-eur-value { font-size: clamp(1.05rem, 1.5vw, 1.35rem); font-weight: 680; overflow-wrap: anywhere; }
.jo-eur-cards .eur-label { margin-top: 2px; }
@media (max-width: 1100px) { .jo-moneycards.jo-eur-cards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 700px) { .jo-moneycards.jo-eur-cards { grid-template-columns: 1fr; } }
`;

function EurMeasureCard({ measure, state, preferences, display, onRefresh, eurMixed }) {
  const view = eurMeasureView(state);
  let body;
  if (eurMixed) {
    body = <p role="status" className="jo-muted">Data was updated.</p>;
  } else if (view.kind === 'loading') {
    body = <p role="status" className="jo-muted">Loading…</p>;
  } else if (view.kind === 'refused') {
    body = <p role="status" className="jo-state">{view.reason}</p>;
  } else if (view.kind === 'unpublished') {
    body = <p role="status" className="jo-state">Not published yet</p>;
  } else if (view.kind === 'stale') {
    body = (
      <>
        <p role="status" className="jo-state">The data version changed. Previous values are withheld.</p>
        {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
      </>
    );
  } else if (view.kind === 'error') {
    body = (
      <>
        <p role="alert" className="jo-state jo-error">{view.reason ?? 'Could not be loaded.'}</p>
        {onRefresh && <button type="button" className="jo-linkish" onClick={onRefresh}>Refresh</button>}
      </>
    );
  } else if (view.kind === 'no-amounts') {
    body = <p role="status" className="jo-muted">{EUR_NO_AMOUNTS}</p>;
  } else {
    const eur = view.eur;
    const short = eur.state !== 'ready';
    const amount = eur.total !== null && eur.total !== undefined && eur.state !== 'none'
      ? formatMoneyResult(eur.total, {
        preferences, display, currency: 'EUR', currencyDisplay: 'iso-before',
      })
      : null;
    const detail = short ? eurShortfall({ eur, cell: eur, preferences }) : null;
    body = (
      <>
        <b className="jo-eur-value">
          <EurAmount state={short ? 'incomplete' : 'ready'} amount={amount?.ok ? amount.text : null} detail={detail} />
        </b>
        <EurLabelLine reportId={measure.report} rateType={eur.rate_type}
          postingDateLines={eur.posting_date_lines} usedTypes={usedTypes(eur)} />
      </>
    );
  }
  return (
    <div className="jo-moneycard" data-measure={measure.key}>
      <span className="jo-dotlabel"><strong>{measure.label}</strong></span>
      {body}
    </div>
  );
}

export function CompareEurFinancials({
  companies, states, poState, exact, display: displayProp = null,
  numberPreferences = savedNumberFormat(), view, onOpenCompany, onOpenCoverage,
  onOpenCurrencyHelp, onExactChange, onRefresh, eurMixed = false, eurRefreshed = false,
  heading: headingProp = null, singleCompany = false,
}) {
  const prefs = compareNumberPreferences(numberPreferences);
  const resolvedExact = exact === undefined || exact === null ? prefs.display !== 'compact' : Boolean(exact);
  const display = displayProp ?? (resolvedExact ? 'exact' : 'compact');
  const formatOptions = { preferences: prefs, display };
  const list = Array.isArray(companies) ? companies : [];
  const measures = [
    { key: 'invoiced', label: 'Invoiced', report: 'invoiced', state: states.invoiced },
    { key: 'paid', label: 'Paid', report: 'paid', state: states.paid },
    { key: 'committed', label: 'Committed', report: 'committed', state: states.committed },
    { key: 'open', label: 'Open commitment', report: 'open-commitment', state: states.open },
  ];
  const types = eurRateTypes(states);
  const rateType = types.length === 1 ? types[0] : null;
  const heading = headingProp ?? 'Financials';
  const subtitle = singleCompany
    ? `${String(list[0]?.name || '').trim() || 'Name withheld for your role'} · ${list[0]?.code ?? ''} · Group currency EUR`
    : 'All selected companies · Group currency EUR · one scale · server-converted';

  if (eurMixed) {
    return (
      <section className="jo-panel jo-finance" aria-label="Financials" data-panel="financials">
        <style>{eurPartStyles}{COMPARE_EUR_STYLES}</style>
        <div className="jo-between jo-panel-head">
          <div><h2>{heading}</h2><p className="jo-muted">{subtitle}</p></div>
        </div>
        <p role="alert" className="jo-state">
          Reads returned different EUR rate types. No EUR figure is shown until every figure uses one rate type.
        </p>
        {onRefresh && <button type="button" className="jo-btn" onClick={onRefresh}>Refresh</button>}
      </section>
    );
  }

  const performance = performanceRows({
    companies: list, invoicedState: states.invoiced, poCompaniesState: poState,
  });
  const perfByCode = new Map(performance.rows.map((row) => [row.code, row]));
  const rows = eurCompanyRows({
    companies: list, states, poState, exact: resolvedExact, format: formatOptions,
  }).map((row) => ({
    ...row,
    status: perfByCode.get(row.code)?.status ?? 'Checking',
    statusDetail: perfByCode.get(row.code)?.statusDetail ?? 'Checking publication coverage.',
  }));
  const rateTypes = {
    invoiced: states.invoiced?.data?.eur?.rate_type,
    paid: states.paid?.data?.eur?.rate_type,
    committed: states.committed?.data?.eur?.rate_type,
    open: states.open?.data?.eur?.rate_type,
  };
  const codes = list.map((company) => company.code);

  return (
    <section className={`jo-panel jo-finance${singleCompany ? '' : ' jo-finance-compare'}`}
      aria-label="Financials" data-panel="financials">
      <style>{eurPartStyles}{COMPARE_EUR_STYLES}</style>
      <div className="jo-between jo-panel-head">
        <div>
          <h2>{heading}</h2>
          <p className="jo-muted">{subtitle}</p>
        </div>
        <div className="jo-actions">
          <Segmented
            label="Amount display"
            options={[{ value: 'compact', label: 'Compact' }, { value: 'exact', label: 'Exact' }]}
            value={resolvedExact ? 'exact' : 'compact'}
            onChange={(next) => onExactChange?.(next === 'exact')}
          />
          <button type="button" className="jo-textbtn" onClick={onOpenCurrencyHelp}>
            How totals work
          </button>
        </div>
      </div>
      {list.length > 1 && <p className="jo-note" role="note">{EUR_SUM_NOTE}</p>}
      {eurRefreshed && rateType && <p role="status">{eurRateTypeChanged(rateType)}</p>}
      <div className="jo-moneycards jo-eur-cards" role="group" aria-label="Group EUR measures">
        {measures.map((measure) => (
          <EurMeasureCard key={measure.key} measure={measure} state={measure.state}
            preferences={prefs} display={display} onRefresh={onRefresh} eurMixed={eurMixed} />
        ))}
      </div>
      <ul className="jo-coverage-list" aria-label="Measure coverage">
        {measures.map((measure) => {
          const coverage = measureCoverage(measure.state, codes);
          const version = measure.state?.data?.version;
          const covered = measure.state?.data?.covered_from && measure.state?.data?.covered_to
            ? `Coverage ${datedText(measure.state.data.covered_from)} to ${datedText(measure.state.data.covered_to)}`
            : null;
          return (
            <li key={measure.key}>
              <strong>{measure.label}</strong> {coverage.label}
              {coverageGapText(coverage) ? ` · ${coverageGapText(coverage)}` : ''}
              {version !== null && version !== undefined ? ` · Version ${version}` : ''}
              {covered ? ` · ${covered}` : ''}
            </li>
          );
        })}
      </ul>
      <CompanyAmountsTable
        eur
        rateTypes={rateTypes}
        periods={{
          invoiced: figurePeriod(states.invoiced?.data, { view }),
          paid: figurePeriod(states.paid?.data, { view }),
          committed: figurePeriod(states.committed?.data, { view }),
          open: figurePeriod(states.open?.data, { noDates: true }),
        }}
        datesFor={(code, measure) => (list.length > 1 ? companyPeriod(states[measure]?.data, code, view) : '')}
        rows={rows}
        sortable={!singleCompany}
        onOpenCompany={onOpenCompany}
        onOpenCoverage={onOpenCoverage}
        regionLabel="Company financials"
        currency="EUR"
      />
      <p className="jo-note" role="note">
        All amounts are in group currency EUR, converted and totalled by the server; the browser never converts or
        adds amounts. A line without a rate is Incomplete, never zero or one. PO and No PO origins are shown
        separately. Coverage checks PO counts and Invoiced only; Paid, Committed and Open commitment keep their own
        coverage.
      </p>
    </section>
  );
}

// --- Company performance ---------------------------------------------------
export function PerformancePanel({
  rows, limit = 5, heading = 'Company performance', subtitle,
  showCompareAll = false, compareAllExpanded = false, onCompareAllToggle,
  onOpen, onOpenCompany, onOpenCoverage, onOpenThresholds,
  singleCompany = false, examineAll = false,
  numberPreferences = savedNumberFormat(), showColumnControls = false,
}) {
  const prefs = compareNumberPreferences(numberPreferences);
  const [showOverdueColumn, setShowOverdueColumn] = useState(false);
  const [showMarginColumn, setShowMarginColumn] = useState(false);
  if (singleCompany) return null;
  const shown = limit ? rows.slice(0, limit) : rows;
  const defaultSubtitle = compareAllExpanded
    ? `Comparison of all ${rows.length} selected companies · rates, denominators and coverage · project forecast as of date not published`
    : 'Compare rates across currencies · Project forecast as of date not published';
  const overdueVisible = !showColumnControls || showOverdueColumn;
  const marginVisible = !showColumnControls || showMarginColumn;
  return (
    <section
      className="jo-panel jo-tablebox"
      role="region"
      aria-label={heading}
      data-panel="performance"
      data-compare-view={compareAllExpanded ? 'all' : 'top-five'}
    >
      <div className="jo-between jo-pad">
        <div>
          <h2>{heading}</h2>
          <p className="jo-muted">{subtitle ?? defaultSubtitle}</p>
        </div>
        <div className="jo-actions">
          {showCompareAll && onCompareAllToggle && (
            <button type="button" className={compareAllExpanded ? 'jo-btn' : 'jo-textbtn'}
              onClick={onCompareAllToggle}>
              {compareAllExpanded ? 'Back to five companies' : 'Compare all'}
              {!compareAllExpanded && <Icon name="right" />}
            </button>
          )}
          <ThresholdsButton onClick={() => onOpenThresholds?.(true)} />
        </div>
      </div>
      {showColumnControls && (
        <details className="jo-details jo-space jo-pad" data-control="available-columns">
          <summary>Available columns and explanations</summary>
          <div className="jo-details-body">
            <p className="jo-note">
              The main table shows the comparable published columns: company, invoices without PO (numerator, denominator
              and basis per company) and PO + Invoiced coverage. Unavailable comparison columns are never ranked or filled;
              add them below to see their explicit unavailable states.
            </p>
            <label className="jo-between">
              <span>
                <strong>Overdue POs</strong> — not published by the current services. No default sort or rank uses it.
              </span>
              <input type="checkbox" checked={showOverdueColumn}
                onChange={(event) => setShowOverdueColumn(event.target.checked)} />
            </label>
            <label className="jo-between">
              <span>
                <strong>Margin change</strong> — project forecast margins are not published or certified.
              </span>
              <input type="checkbox" checked={showMarginColumn}
                onChange={(event) => setShowMarginColumn(event.target.checked)} />
            </label>
          </div>
        </details>
      )}
      <div className="jo-table-wrap" role="region" aria-label="Company rates table" tabIndex="0">
        <table className="jo-table jo-performance-table">
          <caption className="visually-hidden">Company performance rates with count context and PO + Invoiced coverage</caption>
          <thead>
            <tr>
              <th scope="col">Company</th>
              {overdueVisible && <th scope="col">Overdue POs</th>}
              <th scope="col">Invoices without PO</th>
              {marginVisible && <th scope="col">Margin change</th>}
              <th scope="col">PO &amp; invoice coverage</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const company = {
                code: row.code, name: row.name, currency: row.currency, nameWithheld: row.nameWithheld,
              };
              const rate = row.invoiceRate;
              const rateText = rate !== null && rate !== undefined ? formatRateDisplay(rate, prefs) : null;
              const nonPoText = row.nonPoLines === null || row.nonPoLines === undefined
                ? null : (formatCountDisplay(row.nonPoLines, prefs) ?? row.nonPoLines);
              const totalText = row.totalLines === null || row.totalLines === undefined
                ? null : (formatCountDisplay(row.totalLines, prefs) ?? row.totalLines);
              // Compare the one-decimal percentage as BigInt tenths; no JS Number.
              const rateTenths = rate && /^\d+\.\d$/.test(rate)
                ? BigInt(rate.replace('.', '')) : null;
              const overThreshold = rateTenths !== null && rateTenths >= BigInt(THRESHOLDS.directPct) * 10n;
              const basisSuffix = row.invoiceBasis ? ` · ${basisLabel(row.invoiceBasis)} basis` : '';
              return (
                <tr key={row.code}>
                  <th scope="row">
                    <IdentityButton company={company} onClick={() => onOpenCompany?.(company)}
                      label={`Open company details for ${row.code}`} />
                  </th>
                  {overdueVisible && (
                    <td>
                      <button type="button" className="jo-tag jo-cellbtn"
                        title={row.overdueReason}
                        onClick={() => onOpen?.('area:procurement')}>
                        —
                        <span className="visually-hidden"> Overdue POs for {row.code}: not published. {row.overdueReason} Open Procurement.</span>
                      </button>
                    </td>
                  )}
                  <td>
                    {row.totalLines === null || row.totalLines === undefined ? (
                      <span className="jo-tag" title="No published invoice line count for this company on its available basis.">—</span>
                    ) : (
                      <button type="button" className={`jo-tag jo-cellbtn ${overThreshold ? 'warn' : 'good'}`}
                        title={`${nonPoText} of ${totalText} invoice posting lines have no PO on the ${basisLabel(row.invoiceBasis)} basis${rateText ? ` (${rateText})` : ''}. Illustration threshold: ${THRESHOLDS.directPct}%. Direct invoices may be legitimate.`}
                        onClick={() => goHash(sliceHashForInvoiced({ company: row.code, origin: 'NON_PO' }))}>
                        {rateText ?? '—'} <small>{nonPoText} of {totalText} lines{basisSuffix}</small>
                        <span className="visually-hidden"> Invoices without PO for {row.code}, {basisLabel(row.invoiceBasis)} basis. Open Invoiced rows with No PO origin.</span>
                      </button>
                    )}
                  </td>
                  {marginVisible && (
                    <td>
                      <button type="button" className="jo-tag jo-cellbtn"
                        title={row.marginReason}
                        onClick={() => onOpen?.('area:projects')}>
                        — pp
                        <span className="visually-hidden"> Margin change for {row.code}: not published. {row.marginReason} Open Projects and Margins.</span>
                      </button>
                    </td>
                  )}
                  <td>
                    <button type="button" className={`jo-tag jo-cellbtn ${statusTone(row.status)}`}
                      title={row.statusDetail}
                      onClick={() => onOpenCoverage?.(row.code)}>
                      {row.status}
                      <span className="visually-hidden"> PO and Invoiced coverage for {row.code}: {row.statusDetail} Open publication coverage.</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="jo-between jo-subbar">
        <small>
          {compareAllExpanded ? 'Comparison view · ' : ''}
          Stable order by company code (overdue count not published; no overdue ranking) · showing {shown.length} of {rows.length} {rows.length === 1 ? 'company' : 'companies'}
          {examineAll || compareAllExpanded ? ' · Rates use each company’s own denominator; no percentage is averaged. Coverage column checks PO counts and Invoiced only.' : ''}
        </small>
        <span className="jo-meta">
          Illustration thresholds: {THRESHOLDS.overduePct}% overdue · {THRESHOLDS.directPct}% direct invoices · {THRESHOLDS.marginPp} pp margin decline — not policy.
        </span>
      </div>
    </section>
  );
}

export function SingleCompanyDetail({
  company, states, poState, exact = true, onOpen, onOpenScope, onOpenCompany, onOpenCoverage,
  sectionLabel = 'Company detail', panelId = 'company-detail', eur = false, eurMixed = false,
  numberPreferences = savedNumberFormat(), display: displayProp = null,
}) {
  if (!company) return null;
  const prefs = compareNumberPreferences(numberPreferences);
  const display = displayProp ?? (exact ? 'exact' : 'compact');
  const formatOptions = { preferences: prefs, display };
  const poRow = (poState?.data?.rows ?? []).find((row) => row?.company_code === company.code);
  const invoicedData = states.invoiced?.data ?? null;
  const counts = invoicedData ? invoiceCounts(invoicedData) : { byCompany: new Map(), basis: null, hasRows: false };
  const countEntry = counts.byCompany.get(company.code) ?? null;
  const rate = countEntry ? ratioPercent(countEntry.nonPo, countEntry.total) : null;
  const rateText = rate !== null ? formatRateDisplay(rate, prefs) : null;
  const rowsFor = (state) => (eur
    ? { basis: 'EUR', rows: eurRowsForCompany(state?.data, company.code, null) }
    : rowsForCompany(state?.data, company.code, company.currency));
  const figuresFor = (rows) => (eur
    ? eurFigureOfRows(rows.rows, exact, formatOptions)
    : figureOfRows(rows.rows, exact, formatOptions));
  const nonPoText = countEntry ? (formatCountDisplay(countEntry.nonPo.toString(), prefs) ?? countEntry.nonPo.toString()) : null;
  const totalText = countEntry ? (formatCountDisplay(countEntry.total.toString(), prefs) ?? countEntry.total.toString()) : null;
  const poHeadersText = poRow ? (formatCountDisplay(String(poRow.po_headers ?? ''), prefs) ?? String(poRow.po_headers ?? '—')) : null;
  const poLinesText = poRow ? (formatCountDisplay(String(poRow.po_lines ?? ''), prefs) ?? String(poRow.po_lines ?? '—')) : null;
  return (
    <section className="jo-panel" aria-label={sectionLabel} data-panel={panelId}>
      <div className="jo-between jo-panel-head">
        <div>
          <h2>{sectionLabel}</h2>
          <p className="jo-muted">{eur
            ? 'One company selected. Group currency EUR figures are converted by the server; add companies to compare on one scale.'
            : 'One company selected. Add companies to compare; no ranking is shown.'}</p>
        </div>
        <div className="jo-actions">
          <button type="button" className="jo-btn" onClick={() => onOpenCompany?.(company)}>
            Open company details
          </button>
          <button type="button" className="jo-btn primary" onClick={() => onOpenScope?.()}>
            Add companies
          </button>
        </div>
      </div>
      <div className="jo-single-identity">
        <CompanyIdentity company={company} />
        <span className="jo-tag">Scoped company</span>
      </div>
      <div className="jo-field jo-between">
        <span>Purchase orders (published PO counts)</span>
        <b>{poRow ? `${poHeadersText} POs · ${poLinesText} lines` : 'Not published'}</b>
      </div>
      <div className="jo-field jo-between">
        <span>PO counts coverage dates</span>
        <b>{poRow?.date_from && poRow?.date_to ? `${datedText(poRow.date_from)} to ${datedText(poRow.date_to)}` : '—'}</b>
      </div>
      {[['Invoiced', states.invoiced, false], ['Paid', states.paid, false], ['Committed', states.committed, false], ['Open commitment', states.open, true]].map(([label, state, noDates]) => {
        const rows = rowsFor(state);
        const figures = figuresFor(rows);
        const coverage = measureCoverage(state, [company.code]);
        return (
          <div className="jo-field" key={label}>
            <div className="jo-between">
              <span><strong>{label}</strong> · {coverage.label}</span>
              <span className="jo-muted">
                {state?.data?.version !== undefined && state?.data?.version !== null ? `Version ${state.data.version}` : ''}
                {state?.data?.covered_from && state?.data?.covered_to && !noDates
                  ? ` · Coverage ${datedText(state.data.covered_from)} to ${datedText(state.data.covered_to)}` : noDates ? ' · No date range applies' : ''}
              </span>
            </div>
            {eur && eurMixed ? (
              <p className="jo-muted">Data was updated; refresh to load one EUR rate type.</p>
            ) : figures && figures.length > 0 ? (
              <p className="jo-figure-line" title={figureTitle(figures)}>
                {eur ? figures.map((figure, index) => (
                  <span key={`${figure.key}-${index}`}>
                    {index > 0 ? ' · ' : null}
                    <EurAmount
                      state={figure.state === 'incomplete' || figure.state === 'none' ? 'incomplete' : 'ready'}
                      amount={figure.amount}
                      detail={figure.state === 'ready' ? null
                        : (figure.linesWithoutRate
                          ? `${figure.linesWithoutRate} ${figure.linesWithoutRate === 1 ? 'line has' : 'lines have'} no ${state?.data?.eur?.rate_type ?? 'EUR'} rate`
                          : null)}
                    />
                  </span>
                )) : figures.map((figure) => figure.text).join(' · ')}
                <span className="visually-hidden"> Exact: {figures.map((figure) => figure.accessibleText ?? figure.text).join(', ')}.</span>
              </p>
            ) : (
              <p className="jo-muted">
                {state?.loading ? 'Loading…'
                  : coverage.quiet?.length ? `${coverage.quietText} for ${company.code}.`
                  : isUnpublishedError(state?.error) ? 'Not published for this selection.'
                    : state?.error ? (isVersionError(state.error) ? 'Version changed; refresh required.' : 'Could not be loaded.')
                      : state?.data ? `No rows returned for this company on the published basis${rows.basis ? ` (${basisLabel(rows.basis)})` : ''}.` : 'Status unavailable.'}
              </p>
            )}
          </div>
        );
      })}
      <div className="jo-field jo-between">
        <span>Invoices without PO (invoice lines)</span>
        <b>{countEntry
          ? `${nonPoText} of ${totalText} lines${rateText !== null ? ` · ${rateText}` : ''} · basis ${basisLabel(countEntry.basis)}`
          : '—'}</b>
      </div>
      <div className="jo-field jo-between">
        <span>Overdue orders</span>
        <b>Not published by the current services</b>
      </div>
      <div className="jo-field jo-between">
        <span>Project margin change</span>
        <b>Project forecasts not published</b>
      </div>
      <div className="jo-panel-foot jo-between">
        <span className="jo-actions">
          <button type="button" className="jo-textbtn" onClick={() => onOpen?.('invoiced')}>Open Invoiced</button>
          <button type="button" className="jo-textbtn" onClick={() => onOpen?.('allocation')}
            aria-label="Open Allocation report for the current company scope">
            Open Allocation
          </button>
          <button type="button" className="jo-textbtn" onClick={() => onOpenCoverage?.(company.code)}>Publication coverage</button>
        </span>
        <small className="jo-meta">{eur
          ? 'Allocation opens the existing report; Group EUR amounts are converted by the server.'
          : 'Allocation opens the existing report; no cross-currency total is calculated here.'}</small>
      </div>
    </section>
  );
}

// --- Scope band shared by touched Overview/Compare screens -----------------
// Same markup and classes as compare-common ScopeBand, but the description
// comes from scopeSummary so All companies / specific selection / truly none
// can never contradict the header selection button.
export function SelectionScopeBand({
  companies, groups, selectedCurrency, view, onOpenHelp, onOpenCoverage, companyList = null,
  eur = false, onGroupEurChange = null,
}) {
  const summary = scopeSummary({ companies, groups, view, companyList, eur });
  const desc = summary.desc;
  const period = view?.from && view?.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All dates';
  return (
    <div className="jo-scopeband scopeband" role="note" aria-label="Scope and currency">
      <div className="jo-scopeband-main">
        <button type="button" className="jo-scopeband-btn" onClick={onOpenHelp}
          aria-label={`Which currency am I seeing? ${desc}`}>
          <Icon name="bank" />
          <strong>{desc}</strong>
        </button>
        <span className="jo-scopeband-meta">
          <strong>{eur ? 'Group currency EUR' : 'Company code currency'}</strong> · Period {period}
        </span>
      </div>
      <div className="jo-scopeband-side">
        <EurSwitch value={eur ? 'eur' : 'company'} available
          onChange={(next) => onGroupEurChange?.(next === 'eur')} />
        <span className="jo-scopeband-note">{eur
          ? 'Converted and totalled by the server at the administrator’s rate type. The browser never converts or adds amounts.'
          : 'Company code currencies stay separate; amounts are never converted or combined across currencies.'}</span>
        <button type="button" className="jo-scopeband-btn" onClick={onOpenHelp}>
          <Icon name="info" /> Currency help
        </button>
        {onOpenCoverage && (
          <button type="button" className="jo-scopeband-btn" onClick={onOpenCoverage}>
            Review company coverage
          </button>
        )}
      </div>
    </div>
  );
}

// --- Publication coverage and pinned reports -------------------------------
export function PublicationCoveragePanel({
  companies, states, poCompanies, fiscal, gaps = null, onOpen, onOpenCoverage, onOpenScope,
}) {
  const sources = [
    ['Invoiced', states.invoiced, false, 'posting dates'],
    ['Paid', states.paid, false, 'event month'],
    ['Committed', states.committed, false, 'PO document date'],
    ['Open Commitment', states.open, true, 'no date range applies'],
  ];
  const missing = new Set();
  for (const state of [states.invoiced, states.paid, states.committed, states.open]) {
    if (state?.data) {
      for (const code of splitNotPublished(state.data).missing) missing.add(code);
    }
  }
  if (gaps?.checking) {
    return (
      <section className="jo-panel" aria-label="Publication coverage" data-panel="coverage">
        <div className="jo-between jo-panel-head">
          <div>
            <h2>Publication coverage</h2>
            <p className="jo-muted">Each measure keeps its own publication version and date basis. No shared cross-service snapshot is claimed.</p>
          </div>
        </div>
        <p role="status" className="jo-state jo-loading">
          Checking publication coverage… {Array.isArray(gaps.checkingSources) && gaps.checkingSources.length > 0
            ? `Waiting for ${sourceListText(gaps.checkingSources)}.` : ''}
        </p>
      </section>
    );
  }
  const poRows = poCompanies?.data?.rows ?? [];
  const poVersion = poCompanies?.data?.version ?? null;
  const fiscalVersion = fiscal?.data?.version ?? null;
  return (
    <section className="jo-panel" aria-label="Publication coverage" data-panel="coverage">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>Publication coverage</h2>
          <p className="jo-muted">
            Each measure keeps its own publication version and date basis. No shared cross-service snapshot is claimed.
          </p>
        </div>
        <div className="jo-actions">
          {onOpenCoverage && (
            <button type="button" className="jo-btn" onClick={() => onOpenCoverage(null)}>Review company coverage</button>
          )}
        </div>
      </div>
      <div className="jo-coverage-list jo-space" role="list">
        {sources.map(([label, state, noDates, basisText]) => {
          const data = state?.data;
          const gapText = coverageGapText(splitNotPublished(data));
          const status = state?.loading ? 'Loading…'
            : isUnpublishedError(state?.error) ? 'Not published'
              : isVersionError(state?.error) ? 'Version changed'
                : state?.error ? 'Unavailable'
                  : data ? (data.version === null || data.version === undefined ? 'Version unavailable'
                    : data.readiness === 'partial' ? 'Partial coverage'
                      : data.readiness === 'no-data' ? 'No activity'
                        : data.readiness === 'wrong-period' ? 'Outside published period' : 'Published')
                    : 'Unknown';
          return (
            <div className="jo-field jo-between" role="listitem" key={label}>
              <span>
                <strong>{label}</strong> · {basisText}
                {data?.version !== undefined && data?.version !== null ? ` · Version ${data.version}` : ''}
                {data?.covered_from && data?.covered_to && !noDates ? ` · Coverage ${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : ''}
                {gapText ? ` · ${gapText}` : ''}
              </span>
              <span className={`jo-tag ${status === 'Published' ? 'good' : status === 'Loading…' || status === 'Unknown' ? '' : 'warn'}`}>{status}</span>
            </div>
          );
        })}
        <div className="jo-field jo-between" role="listitem">
          <span><strong>PO counts</strong> · service coverage dates per company{poVersion !== null ? ` · Version ${poVersion}` : ''}</span>
          <span className={`jo-tag ${poCompanies?.error || poCompanies?.data && poVersion === null ? 'warn' : 'good'}`}>
            {poCompanies?.loading ? 'Loading…'
              : poCompanies?.error ? 'Unavailable'
                : poCompanies?.data && poVersion === null ? 'Version unavailable'
                  : `${poRows.length} compan${poRows.length === 1 ? 'y' : 'ies'} returned`}
          </span>
        </div>
        <div className="jo-field jo-between" role="listitem">
          <span><strong>Fiscal periods</strong> · date-free monthly periods{fiscalVersion !== null ? ` · Version ${fiscalVersion}` : ''}</span>
          <span className={`jo-tag ${fiscal?.error ? 'warn' : 'good'}`}>
            {fiscal?.loading ? 'Loading…' : fiscal?.error ? (isUnpublishedError(fiscal.error) ? 'Not published' : 'Unavailable') : 'Published'}
          </span>
        </div>
      </div>
      {missing.size > 0 && (
        <p className="jo-note jo-space" role="note">
          Companies with at least one missing publication for this selection: {[...missing].sort().join(', ')}.
          Missing data is never shown as zero.
        </p>
      )}
      {Array.isArray(gaps?.partialSources) && gaps.partialSources.length > 0 && (
        <p className="jo-note jo-space" role="note">
          Partial or unavailable published measures: {sourceListText(gaps.partialSources)}.
          {Array.isArray(gaps.unavailableSources) && gaps.unavailableSources.length > 0
            ? ` Some checks unavailable — cannot confirm no issues: ${sourceListText(gaps.unavailableSources)} could not be confirmed.` : ''}
        </p>
      )}
      {Array.isArray(gaps?.unavailableSources) && gaps.unavailableSources.length > 0
        && !(Array.isArray(gaps?.partialSources) && gaps.partialSources.length > 0) && (
        <p className="jo-note jo-space" role="note">
          Some checks unavailable — cannot confirm no publication gaps: {sourceListText(gaps.unavailableSources)} could not be confirmed.
        </p>
      )}
      <div className="jo-actions jo-space">
        <button type="button" className="jo-btn" onClick={() => onOpen?.('reports')}>Reports</button>
        <button type="button" className="jo-btn" onClick={() => onOpen?.('needs')}>Action centre</button>
        <button type="button" className="jo-btn" onClick={() => onOpen?.('information')}>Information</button>
        {onOpenScope && <button type="button" className="jo-btn" onClick={onOpenScope}>Change companies</button>}
      </div>
      <details className="jo-details jo-space">
        <summary>How this page is scoped</summary>
        <p>
          Invoiced uses posting dates, Paid uses event month and Committed uses PO document date; Open
          Commitment and fiscal periods are date-free, and their coverage is shown in each panel. Each
          measure has its own version. There is no shared cross-service snapshot.
        </p>
        <p>
          {Array.isArray(companies) ? companies.length : 0} selected compan{(companies?.length ?? 0) === 1 ? 'y' : 'ies'}
          {' '}listed from your authorised companies only. Unpublished companies are excluded from figures and named
          in the missing-publication lists; restricted companies are never disclosed.
        </p>
      </details>
    </section>
  );
}

const DEFAULT_AREAS = [
  { id: 'procurement', name: 'Procurement', blurb: 'Purchase orders, commitments, receipts and ageing.' },
  { id: 'payables', name: 'Finance & Payables', blurb: 'Invoiced, paid, invoice timing and open invoice ageing.' },
  { id: 'projects', name: 'Projects & Margins', blurb: 'Down-payment chains, chain lines and margin forecasts when published.' },
  { id: 'suppliers', name: 'Suppliers', blurb: 'Spend by supplier class and suppliers by PO count.' },
  { id: 'group-finance', name: 'Group finance', blurb: 'Fiscal trend and invoiced comparisons by company.' },
];

export function PinnedReportsPanel({ areas, onOpen }) {
  const list = Array.isArray(areas) && areas.length > 0
    ? areas.map((area) => ({
      id: area.id ?? area.name ?? area.title,
      name: area.name ?? area.title ?? area.id,
      blurb: area.blurb ?? area.description ?? '',
    }))
    : DEFAULT_AREAS;
  return (
    <section className="jo-panel" aria-label="Pinned reports" data-panel="pinned">
      <div className="jo-between jo-panel-head">
        <div>
          <h2>Pinned reports</h2>
          <p className="jo-muted">Your pinned and recently viewed reports live in My favourites. Star any report to keep it there.</p>
        </div>
        <div className="jo-actions">
          <button type="button" className="jo-btn" onClick={() => onOpen?.('reports')}>
            <Icon name="folder" /> Reports
          </button>
          <button type="button" className="jo-btn" onClick={() => onOpen?.('favourites')}>
            <Icon name="star" /> My favourites
          </button>
        </div>
      </div>
      <div className="jo-areas" role="region" aria-label="Business areas">
        <h3>Explore by business area</h3>
        <div className="jo-area-grid">
          {list.map((area) => (
            <button type="button" className="jo-area" key={area.id} onClick={() => onOpen?.(`area:${area.id}`)}>
              <span className="jo-area-name">{area.name}</span>
              {area.blurb && <span className="jo-area-blurb"> {area.blurb}</span>}
              <span className="jo-area-open">Open area <span aria-hidden="true">›</span><span className="visually-hidden"> overview</span></span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
