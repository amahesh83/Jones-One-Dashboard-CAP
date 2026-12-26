// Home primary content: approved Company First hierarchy integrated into the
// existing Jones One shell. Uses the shared company-first components and the
// shared exact formatter; keeps the host page title/header/breadcrumb while
// adding only the applied summary, chart panels and company breakdown.
//
// State notes:
// - no business values or names are placed in URLs;
// - focus/search/sort/expansion/selected point live in component state and a
//   module-level, scope-keyed memory so Back from a report restores the view;
// - scroll anchor and focus return to the invoking control are restored once
//   the Home sources settle.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { JoDialog } from './compare-common.jsx';
import {
  CompanyFirstSurface, CompanyHierarchy, CompositionChart, FilterBar, TrendChart,
} from './company-first/index.js';
import { formatterResult } from './company-first/model.js';
import { savedNumberFormat } from './number-format.js';
import { subscribeNumberPreferences } from './preferences.js';
import { missingCompanies, useCompleteTrend, withheldFor } from './home-trend.js';
import {
  appliedSummary, buildAmountTrendModel, buildCompanyRows, buildCountTrendModel,
  buildInvoiceMixModel, buildMonthCompanyCounts, chartFocus, createFormatters,
  defaultHomeUiState, invoicedDrillHash, reconcileHomeUiState, resolveNumberPreferences,
  sourceFailureState,
} from './home-company-first.js';
import { DataDates } from './data-dates.jsx';
import { HOME_MEASURES } from './data-dates-pages.js';
import { explicitCodes, isUnpublishedError } from './compare-model.js';
import { knownCompanyCount } from './my-companies.js';
import { SHORT_LIST } from './short-list.jsx';
import { monthWithinRange } from './home-drill.js';
import { GROUP_DATES_NOTE, figurePeriod } from './figure-period.js';
import { noInvoicesText, quietCodes } from './no-invoices.js';

const CURRENCY_HELP = 'Group EUR is not shown on this page; amounts stay in each company\'s own currency and are never converted or combined.';
const COMPLETE_TREND_HINT = 'Use Load more periods under Business activity to complete it.';

let homeUiMemory = {
  scopeKey: null,
  ui: null,
  scrollY: 0,
  returnFocus: null,
  pendingScroll: false,
};

export function saveHomeReturnContext({ scrollY = 0, code = '', kind = 'company-report' } = {}) {
  homeUiMemory.scrollY = Number.isFinite(scrollY) ? scrollY : 0;
  homeUiMemory.returnFocus = { code, kind };
  homeUiMemory.pendingScroll = true;
}

export function resetHomeUiMemory() {
  homeUiMemory = {
    scopeKey: null,
    ui: null,
    scrollY: 0,
    returnFocus: null,
    pendingScroll: false,
  };
}

function sameUi(left, right) {
  return left.focusCode === right.focusCode
    && left.metricMode === right.metricMode
    && left.modeTouched === right.modeTouched
    && left.query === right.query
    && left.selectedPoint === right.selectedPoint
    && left.showAll === right.showAll
    && JSON.stringify(left.sort) === JSON.stringify(right.sort)
    && JSON.stringify(left.expanded) === JSON.stringify(right.expanded);
}

export function useHomeCompanyUi({ scopeKey, companies }) {
  const singleCode = companies.length === 1 ? companies[0].code : '';
  const [ui, setUi] = useState(() => {
    const base = homeUiMemory.scopeKey === scopeKey && homeUiMemory.ui
      ? homeUiMemory.ui
      : defaultHomeUiState({ singleCode });
    return reconcileHomeUiState(base, { companies, singleCode });
  });
  const scopeRef = useRef(scopeKey);
  const singleRef = useRef(singleCode);
  const restoreRef = useRef(
    homeUiMemory.scopeKey === scopeKey && homeUiMemory.pendingScroll
      ? { pending: true, scrollY: homeUiMemory.scrollY, returnFocus: homeUiMemory.returnFocus }
      : { pending: false, scrollY: 0, returnFocus: null },
  );

  useEffect(() => {
    if (scopeRef.current !== scopeKey) {
      scopeRef.current = scopeKey;
      singleRef.current = singleCode;
      homeUiMemory.scopeKey = scopeKey;
      homeUiMemory.ui = null;
      homeUiMemory.scrollY = 0;
      homeUiMemory.returnFocus = null;
      homeUiMemory.pendingScroll = false;
      restoreRef.current = { pending: false, scrollY: 0, returnFocus: null };
      setUi(defaultHomeUiState({ singleCode }));
      return;
    }
    if (singleRef.current !== singleCode) {
      singleRef.current = singleCode;
      setUi((current) => {
        const next = reconcileHomeUiState(current, { companies, singleCode });
        if (singleCode && !current.modeTouched) {
          return { ...next, focusCode: singleCode, metricMode: 'amount' };
        }
        return next;
      });
      return;
    }
    setUi((current) => {
      const next = reconcileHomeUiState(current, { companies, singleCode });
      return sameUi(current, next) ? current : next;
    });
  }, [scopeKey, companies, singleCode]);

  useEffect(() => {
    homeUiMemory.scopeKey = scopeKey;
    homeUiMemory.ui = ui;
  }, [scopeKey, ui]);

  const updateUi = useCallback((patch) => {
    setUi((current) => {
      const merged = typeof patch === 'function' ? { ...current, ...patch(current) } : { ...current, ...patch };
      return reconcileHomeUiState(merged, { companies, singleCode });
    });
  }, [companies, singleCode]);

  return { ui, updateUi, singleCode, restoreRef };
}

export function useHomeNumberPreferences(provided) {
  const hasProvided = provided !== undefined && provided !== null;
  const [notified, setNotified] = useState(null);
  useEffect(() => {
    if (hasProvided) return undefined;
    return subscribeNumberPreferences((next) => setNotified(next));
  }, [hasProvided]);
  return useMemo(
    () => resolveNumberPreferences(hasProvided ? provided : (notified ?? savedNumberFormat())),
    [hasProvided, provided, notified],
  );
}

function currentScrollY() {
  try {
    return typeof globalThis.scrollY === 'number' ? globalThis.scrollY : 0;
  } catch {
    return 0;
  }
}

function goHash(hash) {
  try {
    globalThis.location.hash = hash;
  } catch {
    // A non-browser test environment has no location; navigation is a no-op.
  }
}

function formatCountText(formatters, value) {
  const result = formatters.formatCount(value);
  return formatterResult(result).text;
}

function renderCompanyDetail(row, helpers, formatters) {
  const { code, name, onFocus, trendRenderer } = helpers;
  const detail = row?.detail && typeof row.detail === 'object' ? row.detail : {};
  const heading = [name || code, detail.periodLabel].filter(Boolean).join(' · ');
  const invoicedHash = invoicedDrillHash({ company: code });
  const reportClick = (kind) => () => saveHomeReturnContext({
    scrollY: currentScrollY(), code, kind,
  });
  const focusAction = () => {
    if (typeof onFocus === 'function') onFocus(code, row);
  };
  const breakdown = Array.isArray(detail.breakdown) ? detail.breakdown : [];
  const sources = Array.isArray(detail.sources) ? detail.sources : [];
  return (
    <>
      <div className="cf-pair cf-inside-head">
        <h3>{heading}</h3>
        <div className="cf-row cf-wrap">
          {typeof onFocus === 'function' ? (
            <button
              type="button"
              className="cf-link"
              aria-label={`Focus chart on ${code}${name ? ` ${name}` : ''}`}
              onClick={focusAction}
            >
              Focus chart
            </button>
          ) : null}
          <a
            className="cf-link"
            href={invoicedHash}
            data-home-company-report={code}
            aria-label={`View report (Invoiced) for ${code}${name ? ` ${name}` : ''}`}
            onClick={reportClick('invoiced')}
          >
            View report
          </a>
          <a
            className="cf-link"
            href="#/report/committed"
            data-home-company-report-kind="committed"
            aria-label={`Committed report (applied scope) for ${code}${name ? ` ${name}` : ''}`}
            onClick={reportClick('committed')}
          >
            Committed report (applied scope)
          </a>
          <a
            className="cf-link"
            href="#/report/open-commitment"
            data-home-company-report-kind="open-commitment"
            aria-label={`Open commitment report (applied scope) for ${code}${name ? ` ${name}` : ''}`}
            onClick={reportClick('open-commitment')}
          >
            Open commitment report (applied scope)
          </a>
        </div>
      </div>
      {detail.message ? <p className="cf-meta" role="status">{detail.message}</p> : null}
      {sources.length > 0 ? (
        <div className="cf-periods home-cf-sources" aria-label={`Effective periods and source status for ${code}`}>
          <p className="cf-meta"><strong>Effective periods and source status</strong></p>
          {sources.map((source) => (
            <div key={source.key} className="home-cf-source">
              <strong>{source.label}:</strong> {source.stateLabel}
              <span className="cf-meta"> {source.detail}</span>
            </div>
          ))}
        </div>
      ) : null}
      {breakdown.length > 0 ? (
        <div className="cf-breakdown" aria-label={`Approved breakdown for ${code}${name ? ` ${name}` : ''}`}>
          {breakdown.map((item) => {
            const display = formatterResult(formatters.formatValue(item.value, {
              kind: 'money', iso: item.iso, measure: item.label,
            })).text;
            const exact = `${item.iso ? `${item.iso} ` : ''}${item.value}`;
            return (
              <div key={item.key || item.label}>
                <span>{item.label}</span>
                <b title={`Exact source: ${exact}`}>{display}</b>
              </div>
            );
          })}
        </div>
      ) : null}
      {detail.trendModel && typeof trendRenderer === 'function' ? (
        <div className="cf-detail-trend" role="region" aria-label={`Invoice trend for ${code}${name ? ` ${name}` : ''}`}>
          {trendRenderer(detail.trendModel, {
            row, code, name, periodLabel: detail.periodLabel,
            formatValue: helpers.formatValue, formatExact: helpers.formatExact,
          })}
        </div>
      ) : null}
      {!detail.trendModel && detail.trendNote ? <p className="cf-meta">{detail.trendNote}</p> : null}
      {detail.note ? <p className="cf-meta">{detail.note}</p> : null}
    </>
  );
}

export function CompanyFirstHome({
  companies = [], view = null, states = {}, companyList = null,
  platformPreferences, chartMode = 'line', onChartModeChange,
  onOpenCoverage, onSelectCompany, onRetryCell,
  errorNotices = null,
  uiState,
}) {
  const { ui, updateUi, restoreRef } = uiState;
  const formatters = useMemo(() => createFormatters(platformPreferences), [platformPreferences]);
  const singleCode = companies.length === 1 ? companies[0].code : '';
  const companyCodes = useMemo(() => companies.map((company) => company.code).filter(Boolean), [companies]);
  const currencyCount = useMemo(
    () => new Set(companies.map((company) => company.currency).filter(Boolean)).size,
    [companies],
  );
  const applied = useMemo(() => appliedSummary({
    companies, view, invoicedState: states.invoiced, currencyCount,
  }), [companies, view, states.invoiced, currencyCount]);

  const companyRows = useMemo(
    () => buildCompanyRows({ companies, states, view, fiscalState: states.fiscal }),
    [companies, states, view],
  );
  const focus = useMemo(
    () => chartFocus({ ui, companies, metricMode: ui.metricMode }),
    [ui, companies],
  );

  // AUD-04: one page of fiscal periods is not the whole history, so the chart
  // then reads the server's complete answer for the companies it draws.
  const trendCodes = useMemo(() => {
    if (ui.metricMode === 'count') return companyCodes;
    return !focus.needsCompany && focus.company?.code ? [focus.company.code] : [];
  }, [ui.metricMode, focus, companyCodes]);
  const chartFiscal = useCompleteTrend(states.fiscal, trendCodes);

  const trend = useMemo(() => {
    const periodLabel = applied.periodLabel;
    if (ui.metricMode === 'count') {
      // AUD-04: no combined chart until every chosen company is in it.
      const missing = missingCompanies(chartFiscal, companyCodes);
      // AUD-18: a company the server lists as having no invoices leaves nothing out of the chart.
      const quiet = quietCodes(chartFiscal?.data, missing);
      const unpublished = missing.filter((code) => !quiet.includes(code));
      const incomplete = unpublished.length > 0 && missing.length < companyCodes.length;
      const allQuiet = companyCodes.length > 0 && quietCodes(chartFiscal?.error, companyCodes).length === companyCodes.length;
      const none = allQuiet ? { state: 'empty', rows: [], total: null, reason: `${noInvoicesText()}: ${companyCodes.join(', ')}.` } : null;
      const raw = none ?? (incomplete ? withheldFor(unpublished) : buildCountTrendModel({
        fiscalState: chartFiscal,
        view,
        // A complete answer for several companies is already added up.
        selectedCodes: companyCodes.length && !chartFiscal?.data?.summed ? companyCodes : null,
        currency: null,
      }));
      const basisLabelText = raw.basis === 'LOCAL' ? 'Local basis' : raw.basis === 'DOCUMENT' ? 'Document basis' : '';
      const versionText = raw.version !== undefined && raw.version !== null ? `Fiscal periods version ${raw.version}` : '';
      const coverage = [basisLabelText, versionText].filter(Boolean).join(' · ');
      const model = {
        state: raw.state,
        stateTitle: raw.stateTitle,
        reason: raw.reason,
        hint: raw.state === 'truncated' && !incomplete ? COMPLETE_TREND_HINT : undefined,
        title: 'Invoice trend',
        subtitle: `Monthly invoice line count · ${companies.length} ${companies.length === 1 ? 'company' : 'companies'} selected`,
        kind: 'count',
        rows: raw.rows,
        meta: {
          metric: 'Invoice lines',
          unit: 'invoice lines',
          population: `${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
          period: periodLabel,
          coverage,
        },
        note: [
          quiet.length && !incomplete ? `${noInvoicesText((chartFiscal?.data?.rows ?? []).map((row) => row.fiscal_year))}: ${quiet.join(', ')}.` : '',
          raw.specialExcluded > 0 ? `${raw.specialExcluded} special fiscal period row${raw.specialExcluded === 1 ? '' : 's'} (13-16) have no calendar month and are not plotted.` : '',
          raw.invalidLines ? 'Some returned line counts were missing, so the affected month stays a gap.' : '',
        ].filter(Boolean).join(' '),
      };
      if ((raw.state === 'ready' || raw.state === 'partial') && raw.total !== null) {
        model.summary = {
          value: raw.total,
          kind: 'count',
          label: 'invoice lines in returned months',
        };
      }
      return { model, raw, kind: 'count', basis: raw.basis || '', currency: raw.currency || '', company: null };
    }
    if (focus.needsCompany) {
      const model = {
        state: 'empty',
        reason: 'Select a company to scope the amount chart. The applied selection stays unchanged.',
        title: 'Invoice trend',
        subtitle: `Amount mode · ${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
        kind: 'money',
        rows: [],
        meta: {
          metric: 'Invoiced amount',
          unit: 'company currency',
          population: `${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
          period: periodLabel,
          coverage: '',
        },
      };
      return { model, raw: { state: 'empty', rows: [], basis: '', currency: '' }, kind: 'amount', basis: '', currency: '', company: null };
    }
    const invoicedFailure = sourceFailureState(states.invoiced, 'Invoiced');
    if (focus.company?.code && quietCodes(states.invoiced?.error, [focus.company.code]).length) {
      invoicedFailure.state = 'empty';
      invoicedFailure.reason = `${noInvoicesText()} for ${focus.company.code}.`;
    }
    if (invoicedFailure) {
      const model = {
        state: ['unpublished', 'loading', 'empty'].includes(invoicedFailure.state) ? invoicedFailure.state : 'error',
        reason: invoicedFailure.reason,
        title: 'Invoice trend',
        subtitle: `Amount mode · ${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
        kind: 'money',
        rows: [],
        meta: {
          metric: 'Invoiced amount',
          unit: 'company currency',
          population: companies.length === 1 ? (companies[0]?.code || '') : `${companies.length} selected companies`,
          period: periodLabel,
          coverage: '',
        },
      };
      return { model, raw: { state: model.state, rows: [], basis: '', currency: '' }, kind: 'amount', basis: '', currency: '', company: null };
    }
    const invoicedData = states.invoiced?.data;
    const readiness = invoicedData?.readiness;
    if (readiness === 'wrong-period' || readiness === 'no-data') {
      const model = {
        state: 'empty',
        reason: readiness === 'wrong-period'
          ? 'No Invoiced data for the selected dates (outside the published period).'
          : 'No published Invoiced activity is available for this selection.',
        title: 'Invoice trend',
        subtitle: `Amount mode · ${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
        kind: 'money',
        rows: [],
        meta: {
          metric: 'Invoiced amount',
          unit: 'company currency',
          population: companies.length === 1 ? (companies[0]?.code || '') : `${companies.length} selected companies`,
          period: periodLabel,
          coverage: '',
        },
      };
      return { model, raw: { state: 'empty', rows: [], basis: '', currency: '' }, kind: 'amount', basis: '', currency: '', company: null };
    }
    const company = focus.company;
    if (company?.code && quietCodes(invoicedData, [company.code]).length) {
      const reason = `${noInvoicesText([invoicedData.covered_from, invoicedData.covered_to])} for ${company.code}.`;
      const model = {
        state: 'empty',
        reason,
        title: 'Invoice trend',
        subtitle: `Amount mode · ${company.code}`,
        kind: 'money',
        rows: [],
        meta: {
          metric: 'Invoiced amount', unit: 'company currency', population: company.code, period: periodLabel, coverage: '',
        },
      };
      return { model, raw: { state: 'empty', rows: [], basis: '', currency: '' }, kind: 'amount', basis: '', currency: '', company: company.code };
    }
    const raw = buildAmountTrendModel({
      fiscalState: chartFiscal,
      company: company || {},
      view,
    });
    const iso = raw.iso || company?.iso || company?.currency || '';
    const basisLabelText = raw.basis === 'LOCAL' ? 'Local basis' : raw.basis === 'DOCUMENT' ? 'Document basis' : '';
    const versionText = raw.version !== undefined && raw.version !== null ? `Fiscal periods version ${raw.version}` : '';
    const coverage = [basisLabelText, versionText].filter(Boolean).join(' · ');
    const subtitleParts = [
      companies.length === 1 ? (company?.name ? `${company.code} · ${company.name}` : company?.code || '') : `${company?.code || ''} · focused within ${companies.length} selected companies`,
      iso || 'ISO unavailable',
      'Invoiced amount by month',
    ].filter(Boolean);
    const model = {
      state: raw.state,
      stateTitle: raw.stateTitle,
      reason: raw.reason,
      hint: raw.state === 'truncated' ? COMPLETE_TREND_HINT : undefined,
      title: 'Invoice trend',
      subtitle: subtitleParts.join(' · '),
      kind: 'money',
      iso: raw.iso || iso,
      company: company?.code || '',
      rows: raw.rows,
      meta: {
        metric: 'Invoiced amount',
        unit: 'company currency',
        population: companies.length === 1 ? (company?.code || '') : `${company?.code || ''} within ${companies.length} selected companies`,
        period: periodLabel,
        coverage,
      },
      note: raw.specialExcluded > 0
        ? `${raw.specialExcluded} special fiscal period row${raw.specialExcluded === 1 ? '' : 's'} (13-16) have no calendar month and are not plotted.`
        : '',
    };
    const row = companyRows.find((entry) => entry.code === company?.code);
    const invoicedCell = row?.cells?.invoiced;
    if (invoicedCell && (invoicedCell.state === 'ready' || invoicedCell.state === 'partial' || invoicedCell.state === 'stale') && invoicedCell.value) {
      model.summary = {
        value: invoicedCell.value,
        kind: 'money',
        iso: invoicedCell.iso || iso,
        label: `Invoiced · ${periodLabel}`,
      };
    }
    return { model, raw, kind: 'amount', basis: raw.basis || '', currency: raw.iso || iso, company: company?.code || '' };
  }, [ui.metricMode, states.invoiced, chartFiscal, view, companyCodes, companies, applied.periodLabel, focus, companyRows]);

  // AUD-47: each column says the dates its amounts cover.
  const columnPeriods = {
    invoiced: figurePeriod(states.invoiced?.data, { view }),
    paid: figurePeriod(states.paid?.data, { view }),
    committed: figurePeriod(states.committed?.data, { view }),
    openCommitment: figurePeriod(states.open?.data, { noDates: true }),
  };

  const mixRaw = useMemo(
    () => buildInvoiceMixModel({ invoicedState: states.invoiced, companies }),
    [states.invoiced, companies],
  );
  const mixModel = useMemo(() => {
    const basisText = mixRaw.basis === 'LOCAL' ? 'Local basis'
      : mixRaw.basis === 'DOCUMENT' ? 'Document basis'
        : mixRaw.basis === 'MIXED' ? 'Local or document basis per company'
          : '';
    const versionText = mixRaw.version !== undefined && mixRaw.version !== null ? `Invoiced version ${mixRaw.version}` : '';
    const coverage = [basisText, versionText].filter(Boolean).join(' · ');
    const base = {
      title: 'Invoice mix',
      subtitle: 'Share of invoice lines linked to a PO',
      meta: {
        metric: 'Invoice origin share',
        unit: 'invoice lines',
        population: `${companies.length} selected ${companies.length === 1 ? 'company' : 'companies'}`,
        period: applied.periodLabel,
        coverage,
      },
    };
    if (!mixRaw || !['ready', 'partial'].includes(mixRaw.state)) return { ...base, ...mixRaw };
    const resolvedText = formatCountText(formatters, mixRaw.denominator);
    const otherCount = mixRaw.counts?.other ?? '0';
    const hasOther = /^\d+$/.test(otherCount) && BigInt(otherCount) > 0n;
    const denominatorLabel = `${resolvedText} resolved invoice lines (PO linked + No PO)${
      hasOther ? `; ${formatCountText(formatters, otherCount)} unresolved excluded` : ''
    }`;
    return {
      ...base,
      ...mixRaw,
      denominatorLabel,
      note: 'Direct No PO invoices are shown neutrally; unresolved origins stay outside the share.',
    };
  }, [mixRaw, companies.length, applied.periodLabel, formatters]);

  const [monthDialog, setMonthDialog] = useState(null);
  const pointerIntent = useRef(false);

  function openMonthDialog(key) {
    const row = trend.model.rows.find((entry) => entry.key === key);
    if (!row || row.gap || row.value === null || row.value === undefined) return;
    const from = typeof view?.from === 'string' ? view.from : '';
    const to = typeof view?.to === 'string' ? view.to : '';
    const inRange = !(from || to) || monthWithinRange(key, from, to);
    let hash = '';
    let reason = '';
    if (!inRange) {
      reason = 'This month is outside the applied posting-date range, so Invoiced rows are not opened.';
    } else if (trend.kind === 'amount') {
      const focusCompany = trend.company || singleCode;
      hash = invoicedDrillHash({
        company: focusCompany, month: key, basis: trend.basis, currency: trend.currency,
      });
    } else {
      const isos = [...new Set(companies.map((company) => company.currency).filter(Boolean))];
      hash = invoicedDrillHash({
        company: singleCode || '',
        month: key,
        basis: trend.basis,
        currency: isos.length === 1 ? isos[0] : '',
      });
    }
    let entries = [];
    if (trend.kind === 'amount') {
      const iso = trend.currency || trend.model.iso || '';
      entries = [{
        key: 'total',
        label: `${trend.company || singleCode || 'Company'}${iso ? ` · ${iso}` : ''}`,
        value: row.value,
        kind: 'money',
        iso,
      }];
    } else if (chartFiscal?.data?.summed) {
      entries = [{ key: 'total', label: `All ${companyCodes.length} selected companies`, value: row.value, kind: 'count', iso: '' }];
    } else {
      const counts = buildMonthCompanyCounts({
        fiscalState: chartFiscal,
        selectedCodes: singleCode ? [singleCode] : (explicitCodes(view) ?? companyCodes),
        basis: trend.basis,
        month: key,
      });
      const nameByCode = new Map(companies.map((company) => [company.code, company.name || '']));
      entries = counts.rows.map((entry) => ({
        key: entry.code,
        label: `${entry.code}${nameByCode.get(entry.code) ? ` · ${nameByCode.get(entry.code)}` : ''}`,
        value: entry.value,
        kind: 'count',
        iso: '',
      }));
      if (counts.invalid) reason = reason || 'Some returned line counts were incomplete; the month drill lists only complete counts.';
    }
    setMonthDialog({
      key,
      title: row.label,
      kind: trend.kind,
      currency: trend.currency || trend.model.iso || '',
      entries,
      hash: reason ? '' : hash,
      reason,
    });
  }

  function handleTrendSelect(key) {
    const shouldOpen = pointerIntent.current;
    pointerIntent.current = false;
    updateUi({ selectedPoint: key === null || key === undefined ? null : String(key) });
    if (key && shouldOpen) openMonthDialog(String(key));
  }

  function handleTrendClickCapture(event) {
    const target = event.target;
    pointerIntent.current = Boolean(target && typeof target.closest === 'function' && target.closest('[data-cf-point]'));
  }

  function handleTrendKeyDownCapture(event) {
    const target = event.target;
    if (!target || typeof target.matches !== 'function' || !target.matches('[data-cf-point]')) {
      pointerIntent.current = false;
      return;
    }
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') pointerIntent.current = true;
    else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      pointerIntent.current = false;
    }
  }

  function goToMonthReport(key) {
    openMonthDialog(key);
  }

  function handleMonthLinkClick() {
    if (monthDialog?.key) {
      saveHomeReturnContext({
        scrollY: currentScrollY(),
        code: singleCode || trend.company || '',
        kind: 'chart',
      });
    }
    setMonthDialog(null);
  }

  const settled = Boolean(states.invoiced && !states.invoiced.loading
    && states.paid && !states.paid.loading
    && states.committed && !states.committed.loading
    && states.open && !states.open.loading
    && states.fiscal && !states.fiscal.loading);

  useEffect(() => {
    if (!settled || !restoreRef.current?.pending) return;
    const restore = restoreRef.current;
    restoreRef.current = { pending: false, scrollY: 0, returnFocus: null };
    homeUiMemory.pendingScroll = false;
    const run = () => {
      try {
        if (restore.scrollY > 0 && typeof globalThis.scrollTo === 'function') {
          globalThis.scrollTo(0, restore.scrollY);
        }
      } catch {
        // Scroll restoration is a convenience; ignore restricted environments.
      }
      const focusInfo = restore.returnFocus;
      if (!focusInfo || typeof document === 'undefined') return;
      let target = null;
      if (focusInfo.code && focusInfo.kind === 'invoiced') {
        target = document.querySelector(`[data-home-company-report="${focusInfo.code}"]`)
          || document.getElementById(`home-cf-row-${focusInfo.code}`);
      } else if (focusInfo.code) {
        target = document.getElementById(`home-cf-row-${focusInfo.code}`);
      } else if (focusInfo.kind === 'chart') {
        target = document.querySelector('.home-cf-trend-wrap [data-cf-point][aria-pressed="true"]')
          || document.querySelector('.home-cf-trend-wrap [data-cf-point]');
      }
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    };
    if (typeof globalThis.requestAnimationFrame === 'function') globalThis.requestAnimationFrame(run);
    else run();
  }, [settled, restoreRef, companyRows.length, ui.expanded]);

  function handleFocusCompany(code) {
    updateUi({ focusCode: code, metricMode: 'amount', modeTouched: true, selectedPoint: null });
  }

  function handleToggleCompany(code, next) {
    updateUi((current) => {
      const expanded = new Set(current.expanded);
      if (next) expanded.add(code);
      else expanded.delete(code);
      return { expanded: [...expanded] };
    });
  }

  function handleToggleAll(codes, next) {
    updateUi((current) => {
      const expanded = new Set(current.expanded);
      for (const code of codes) {
        if (next) expanded.add(code);
        else expanded.delete(code);
      }
      return { expanded: [...expanded] };
    });
  }

  function chooseMetricMode(mode) {
    const next = mode === 'amount' ? 'amount' : 'count';
    updateUi((current) => ({
      metricMode: next,
      modeTouched: true,
      selectedPoint: null,
      focusCode: next === 'amount' && !current.focusCode && singleCode ? singleCode : current.focusCode,
    }));
  }

  function chooseFocusCompany(code) {
    updateUi({ focusCode: code, metricMode: 'amount', modeTouched: true, selectedPoint: null });
  }

  const tableFormat = useMemo(() => ({
    formatValue: (value, meta = {}) => formatters.formatValue(value, { ...meta, currencyDisplay: 'plain' }),
    formatExact: (value, meta = {}) => formatters.formatExact(value, { ...meta, currencyDisplay: 'plain' }),
  }), [formatters]);
  const tableState = companyList?.loading && companyRows.length === 0
    ? 'loading'
    : (companyList?.error && companyRows.length === 0 ? 'error' : 'ready');
  // AUD-73: the room held for the rows is for as many companies as are expected.
  // A single company opens with its details, which are about as tall as seven rows.
  const expected = explicitCodes(view)?.length ?? knownCompanyCount() ?? SHORT_LIST;
  const waitRows = expected === 1 ? 7 : Math.min(expected, SHORT_LIST);
  const tableReason = tableState === 'error'
    ? (isUnpublishedError(companyList?.error) ? 'Companies are not available.' : 'Companies could not be loaded.')
    : '';

  const showFocus = focus.mode === 'amount' && !focus.needsCompany && focus.code;
  const multi = companies.length > 1;

  return (
    <CompanyFirstSurface ariaLabel="Company overview" className="home-cf">
      <FilterBar
        applied={applied}
        onCurrencyChange={() => {}}
        onReviewCoverage={onOpenCoverage}
        currencyExplanation={CURRENCY_HELP}
        className="home-cf-applied"
      />
      {errorNotices}
      <div className="home-cf-controls" role="group" aria-label="Chart controls">
        <div className="cf-seg" role="group" aria-label="Trend measure">
          <button
            type="button"
            className={ui.metricMode === 'count' ? 'active' : undefined}
            aria-pressed={ui.metricMode === 'count'}
            onClick={() => chooseMetricMode('count')}
          >
            Line count
          </button>
          <button
            type="button"
            className={ui.metricMode === 'amount' ? 'active' : undefined}
            aria-pressed={ui.metricMode === 'amount'}
            onClick={() => chooseMetricMode('amount')}
          >
            Amount
          </button>
        </div>
        {ui.metricMode === 'amount' && multi ? (
          <label className="home-cf-focus-select">
            <span>Chart company</span>
            <select
              aria-label="Chart company"
              value={focus.code || ''}
              onChange={(event) => chooseFocusCompany(event.target.value)}
            >
              <option value="">Choose a company</option>
              {companies.map((company) => (
                <option key={company.code} value={company.code}>
                  {company.code}{company.name ? ` · ${company.name}` : ''}{company.currency ? ` · ${company.currency}` : ''}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {showFocus ? (
          <span className="home-cf-scoping" role="status">
            Scoping chart to {focus.code} · {focus.iso || 'ISO unavailable'}
          </span>
        ) : null}
        {showFocus && multi && typeof onSelectCompany === 'function' ? (
          <button
            type="button"
            className="cf-control"
            onClick={() => onSelectCompany(focus.code)}
          >
            Use only this company
          </button>
        ) : null}
      </div>
      <div className="cf-panels">
        <div
          className="home-cf-trend-wrap"
          onClickCapture={handleTrendClickCapture}
          onKeyDownCapture={handleTrendKeyDownCapture}
        >
          <TrendChart
            model={trend.model}
            mode={chartMode === 'bars' ? 'bars' : 'line'}
            onModeChange={(next) => onChartModeChange?.(next === 'bars' ? 'bars' : 'line')}
            selectedKey={ui.selectedPoint}
            onSelect={handleTrendSelect}
            onDrill={(row) => goToMonthReport(row.key)}
            // Reading the same page again cannot complete a withheld trend.
            onRetry={trend.model.state === 'truncated' ? undefined : () => onRetryCell?.('fiscal')}
            formatValue={formatters.formatValue}
            formatExact={formatters.formatExact}
          />
        </div>
        <CompositionChart
          model={mixModel}
          onRetry={() => onRetryCell?.('invoiced')}
          formatValue={formatters.formatValue}
          formatExact={formatters.formatExact}
        />
      </div>
      <CompanyHierarchy
        columnPeriods={columnPeriods}
        rows={companyRows}
        mode="finance"
        state={tableState}
        reason={tableReason}
        idPrefix="home-cf"
        shortened
        waitRows={waitRows}
        showAll={ui.showAll}
        onShowAllChange={(showAll) => updateUi({ showAll })}
        expanded={ui.expanded}
        onToggle={handleToggleCompany}
        onToggleAll={handleToggleAll}
        query={ui.query}
        onQueryChange={(value) => updateUi({ query: value })}
        sort={ui.sort}
        onSortChange={(next) => updateUi({ sort: next })}
        focus={ui.focusCode}
        onFocus={handleFocusCompany}
        onDrill={(request) => {
          if (!request?.company) return;
          saveHomeReturnContext({ scrollY: currentScrollY(), code: request.company, kind: 'invoiced' });
          goHash(invoicedDrillHash({ company: request.company }));
        }}
        onRetry={onRetryCell ? (row, columnKey) => onRetryCell(columnKey) : undefined}
        formatValue={tableFormat.formatValue}
        formatExact={tableFormat.formatExact}
        periodLabel={applied.periodLabel}
        detailRenderer={(row, helpers) => renderCompanyDetail(row, helpers, formatters)}
        trendRenderer={(model, context) => (
          <TrendChart
            model={model}
            title={`Company invoice trend · ${context.code}`}
            formatValue={context.formatValue}
            formatExact={context.formatExact}
          />
        )}
        footnote={`Open commitments are a published snapshot without a date range · Other measures cover ${applied.periodLabel} on their own date bases.`}
        notesLabel="Currency & data notes"
        onCurrencyNotes={onOpenCoverage}
      />
      {companies.length > 1 && <p className="cf-meta">{GROUP_DATES_NOTE}</p>}
      <DataDates measures={HOME_MEASURES} companies={view?.companies} />
      {monthDialog ? (
        <JoDialog
          title={`${monthDialog.title} · ${monthDialog.kind === 'amount' ? 'Invoiced amount' : 'Invoice lines'}`}
          onClose={() => setMonthDialog(null)}
          footer={monthDialog.hash ? (
            <a
              className="cf-link"
              href={monthDialog.hash}
              onClick={handleMonthLinkClick}
            >
              Open Invoiced rows
            </a>
          ) : (
            <span className="cf-meta">{monthDialog.reason}</span>
          )}
        >
          <p className="cf-meta">
            {monthDialog.kind === 'amount'
              ? `Company currency${monthDialog.currency ? ` · ${monthDialog.currency}` : ''} · Exact source kept in the report`
              : 'Monthly activity by company · Invoice posting lines'}
          </p>
          {monthDialog.entries.length > 0 ? (
            <ul className="home-cf-month-list">
              {monthDialog.entries.map((entry) => {
                const formatted = formatterResult(formatters.formatValue(entry.value, {
                  kind: entry.kind, iso: entry.iso, measure: monthDialog.kind === 'amount' ? 'Invoiced' : 'Invoice lines',
                })).text;
                return (
                  <li key={entry.key}>
                    <span>{entry.label}</span>
                    <b>{formatted}</b>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="cf-meta">No company line counts were returned for this month.</p>
          )}
          {monthDialog.hash && monthDialog.reason ? <p className="cf-meta">{monthDialog.reason}</p> : null}
        </JoDialog>
      ) : null}
    </CompanyFirstSurface>
  );
}

export default CompanyFirstHome;
