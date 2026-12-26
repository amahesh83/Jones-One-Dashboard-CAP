// Shared state, KPI, financial table and filter-bar presentation primitives.
//
// Every component here is prop-driven and presentation-only: money arrives as
// exact decimal strings and is formatted only through an injected formatter.
// No component fetches data, invents figures or treats an empty selection as
// all companies.
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import styles from './styles.js';
import {
  amountAriaLabel,
  cellPresentation,
  currencySummaryLabel,
  defaultFormatValue,
  draftValid,
  formatterIso,
  normalizeCell,
  normalizeState,
  permittedCompanyName,
  reportingSummaryLabel,
  scopeSummaryLabel,
  stateClass,
} from './model.js';
import { datedText } from '../date-format.js';

export function CompanyFirstStyles() {
  return <style>{styles}</style>;
}

// Page-level scoped surface: loads the stylesheet once, provides the `.jo-cf`
// container-query context and the reference content canvas. The host shell
// keeps its own header/sidebar; pass `title` only when the page has no host h1.
export function CompanyFirstSurface({ title, headingId, ariaLabel, className = '', children }) {
  const generated = useId();
  const fallbackId = `cf-title-${generated.replace(/[^A-Za-z0-9_-]/g, '')}`;
  const id = headingId || fallbackId;
  return (
    <section
      className={`jo-cf${className ? ` ${className}` : ''}`}
      aria-labelledby={title ? id : undefined}
      aria-label={!title ? ariaLabel : undefined}
    >
      <style>{styles}</style>
      <div className="cf-canvas">
        {title ? <h1 id={id}>{title}</h1> : null}
        {children}
      </div>
    </section>
  );
}

// Announce settled changes once in a polite live region. Loading updates do
// not announce; only the final settled message is written.
export function useSettledAnnouncement(state, message) {
  const [announcement, setAnnouncement] = useState('');
  const last = useRef('');
  useEffect(() => {
    if (normalizeState(state) === 'loading') return;
    const next = typeof message === 'string' ? message : '';
    if (next && next !== last.current) {
      last.current = next;
      setAnnouncement(next);
    }
  }, [state, message]);
  return announcement;
}

const STATE_TITLES = Object.freeze({
  empty: 'No matching data',
  unpublished: 'Not published',
  error: 'Could not load this data',
  denied: 'Access denied',
  unsupported: 'Not supported',
  truncated: 'Results truncated',
});

const STATE_LIVE_DEFAULTS = Object.freeze({
  error: 'Could not load this data.',
  denied: 'Access denied.',
  unpublished: 'Not published.',
  unsupported: 'Not supported.',
  truncated: 'Results are incomplete.',
  empty: 'No matching data.',
});

function SourceFacts({ source }) {
  if (!source || typeof source !== 'object') return null;
  const facts = [];
  if (source.id) facts.push(`Source ${source.id}`);
  if (source.version !== undefined && source.version !== null) facts.push(`version ${source.version}`);
  if (source.dateBasis) facts.push(source.dateBasis);
  if (source.coverage) facts.push(`covers ${datedText(source.coverage)}`);
  if (source.asOf) facts.push(`as of ${datedText(source.asOf)}`);
  if (facts.length === 0) return null;
  return <small>{facts.join(' · ')}</small>;
}

// One state primitive for loading, empty, unpublished, error, denied,
// unsupported, truncated, ready and partial/stale results. Partial and stale
// children keep their published value and add the limitation and source dates.
export function StatePanel({
  state,
  reason = '',
  hint = '',
  source = null,
  children = null,
  onRetry,
  retryLabel,
  skeleton = 'row',
  title,
  compact = false,
  live = 'polite',
  className = '',
}) {
  const normalized = normalizeState(state) ?? 'unsupported';
  const announcement = useSettledAnnouncement(normalized, reason || STATE_LIVE_DEFAULTS[normalized] || '');

  if (normalized === 'loading') {
    const skeletonClass = `cf-skeleton${skeleton === 'metric' ? ' cf-skeleton-metric' : skeleton === 'panel' ? ' cf-skeleton-panel' : skeleton === 'text' ? '' : ' cf-skeleton-row'}`;
    return (
      <div className={stateClass('loading', className)} aria-busy="true">
        <span className="cf-sr" role="status" aria-live="polite">Loading…</span>
        <span className={skeletonClass} aria-hidden="true" />
      </div>
    );
  }

  if (normalized === 'ready') {
    return (
      <div className={stateClass('ready', className)}>
        {children}
        {announcement ? <span className="cf-sr" role="status" aria-live="polite">{announcement}</span> : null}
      </div>
    );
  }

  if (normalized === 'partial' || normalized === 'stale') {
    const label = normalized === 'partial' ? 'Partial data' : 'Stale data';
    const facts = [reason || hint].filter(Boolean).join(' ');
    return (
      <div className={stateClass(normalized, className)}>
        {children}
        <div className="cf-partial-note" role="status" aria-live={live}>
          <strong>{label}.</strong> {facts || (normalized === 'partial' ? 'Some selected companies are missing from this view.' : 'This view may not reflect the latest publication.')}
          {' '}
          <SourceFacts source={source} />
        </div>
      </div>
    );
  }

  const showRetry = typeof onRetry === 'function' && (normalized === 'error' || normalized === 'truncated');
  const label = title || STATE_TITLES[normalized] || STATE_TITLES.unsupported;
  const fallbackRetry = normalized === 'truncated' ? 'Next step' : 'Retry';
  return (
    <div className={stateClass(normalized, `${compact ? '' : 'cf-box'} ${className}`.trim())} role={normalized === 'error' ? 'alert' : undefined}>
      <strong>{label}</strong>
      {reason ? <span>{reason}</span> : null}
      {hint ? <small>{hint}</small> : null}
      <SourceFacts source={source} />
      {showRetry ? (
        <div>
          <button type="button" className="cf-control" onClick={onRetry}>{retryLabel || fallbackRetry}</button>
        </div>
      ) : null}
      <span className="cf-sr" role="status" aria-live={live}>{announcement}</span>
    </div>
  );
}

// KPI tile consuming one typed cell (or explicit typed props). Published zero
// is formatted with the injected formatter; partial keeps its value plus the
// limitation and dates; missing states render words, never a zero.
export function KpiWidget({
  title,
  measure,
  label,
  state,
  cell,
  value,
  iso,
  kind = 'money',
  period = '',
  effectiveDates,
  company,
  country,
  coverage = '',
  hint = '',
  reason = '',
  source = null,
  unit = '',
  formatValue = defaultFormatValue,
  formatExact = formatValue,
  onRetry,
  live = true,
  className = '',
}) {
  const mergedCell = cell || { state: state || (value === undefined ? 'empty' : 'ready'), value, iso, kind, reason, source, hint };
  const info = normalizeCell(mergedCell);
  const exactFormatter = typeof formatExact === 'function' ? formatExact : defaultFormatValue;
  const dates = datedText(effectiveDates ?? info.source?.coverage ?? period);
  const exactState = info.value !== null && info.value !== undefined
    ? formatterIso(
      exactFormatter(info.value, { kind: info.kind, iso: info.iso, state: info.state, measure: measure || title || label || '' }),
      info.iso || iso || '',
      { isoIncluded: mergedCell.isoIncluded },
    )
    : { display: '', text: '', iso: '', isoIncluded: false };
  const spokenExact = exactState.display;
  const ariaLabel = normalizedReady(info.state)
    ? amountAriaLabel({
      companyCode: company?.code || '',
      companyName: permittedCompanyName(company),
      measure: measure || title || label || '',
      exactValue: exactState.isoIncluded ? exactState.display : exactState.text,
      iso: exactState.isoIncluded ? '' : exactState.iso,
      effectiveDates: dates,
      status: info.state,
      country: country || '',
      hint: info.hint || hint,
    })
    : '';
  const announcement = useSettledAnnouncement(info.state, ariaLabel);
  const titleId = useId();

  if (!normalizedReady(info.state)) {
    return (
      <div className={`cf-kpi${className ? ` ${className}` : ''}`} aria-labelledby={title ? titleId : undefined}>
        {title ? <p id={titleId} className="cf-kpi-label">{title}</p> : null}
        <StatePanel
          state={info.state}
          reason={info.reason || reason}
          hint={info.hint || hint}
          source={info.source || source}
          onRetry={onRetry}
          skeleton={info.state === 'loading' ? 'metric' : 'row'}
        />
      </div>
    );
  }

  const presentation = cellPresentation(mergedCell, formatValue, { measure: measure || title || '' });
  const badge = presentation.badge;
  const stateWord = info.state === 'partial' ? 'Partial data' : info.state === 'stale' ? 'Stale data' : '';
  return (
    <div className={`cf-kpi${className ? ` ${className}` : ''}`} aria-labelledby={title ? titleId : undefined}>
      {title ? <p id={titleId} className="cf-kpi-label">{title}</p> : null}
      <div className="cf-kpi-value" role="group" aria-label={ariaLabel} title={spokenExact || undefined}>
        <strong className="cf-num">{presentation.display}</strong>
        {info.iso || unit || label ? <span className="cf-kpi-unit">{unit || label || info.iso}</span> : null}
        {badge ? <span className="cf-badge cf-warn">{badge}</span> : null}
      </div>
      {coverage ? <p className="cf-meta">{coverage}</p> : null}
      {info.state === 'partial' || info.state === 'stale' ? (
        <div className="cf-partial-note" role="status" aria-live="polite">
          <strong>{stateWord}.</strong> {info.reason || info.hint || hint || (info.state === 'partial' ? 'Coverage is partial for this measure.' : 'This figure may not reflect the latest publication.')}
          {' '}
          <SourceFacts source={info.source || source} />
        </div>
      ) : null}
      {live && announcement ? <span className="cf-sr" role="status" aria-live="polite">{announcement}</span> : null}
    </div>
  );
}

function normalizedReady(state) {
  return state === 'ready' || state === 'partial' || state === 'stale';
}

// Generic state-aware financial table: no client totals, no currency mixing.
// Columns are presentation config (align right for amounts). Rows hold typed
// cells keyed by column key; the first column is the row header.
export function FinancialTable({
  caption,
  columns = [],
  rows = [],
  state = 'ready',
  reason = '',
  hint = '',
  source = null,
  onRetry,
  formatValue = defaultFormatValue,
  emptyChildren = null,
  className = '',
}) {
  const captionId = useId();
  const normalized = normalizeState(state) ?? 'unsupported';
  const readyish = normalized === 'ready' || normalized === 'partial' || normalized === 'stale';
  if (!readyish) {
    return (
      <StatePanel state={normalized} reason={reason} hint={hint} source={source} onRetry={onRetry} className={className}>
        {emptyChildren}
      </StatePanel>
    );
  }
  const list = Array.isArray(rows) ? rows : [];
  const cols = Array.isArray(columns) ? columns : [];
  const table = (
    <div className="cf-scroll" role="region" aria-label={caption || 'Financial table'} tabIndex={0}>
      <table className={`cf-datatable${className ? ` ${className}` : ''}`} aria-describedby={caption ? captionId : undefined}>
        {caption ? <caption id={captionId}>{caption}</caption> : null}
        <thead>
          <tr>
            {cols.map((column) => (
              <th key={column.key} scope="col" className={column.align === 'right' ? 'cf-amount' : undefined}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.map((row) => (
            <tr key={row.key}>
              {cols.map((column, index) => {
                const cell = row.cells?.[column.key];
                if (index === 0) {
                  return <th key={column.key} scope="row">{cell ? (cellPresentation(cell, formatValue, { measure: column.label }).display) : (row.label ?? row.key)}</th>;
                }
                const presentation = cellPresentation(cell, formatValue, { measure: column.label });
                const valueText = presentation.display;
                return (
                  <td key={column.key} className={column.align === 'right' ? 'cf-amount' : undefined} aria-label={presentation.spoken || undefined} title={presentation.reason || undefined}>
                    {valueText}
                    {presentation.badge ? <span className="cf-cell-flag">{presentation.badge}</span> : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <StatePanel state={normalized} reason={reason} hint={hint} source={source} onRetry={onRetry}>
      {table}
    </StatePanel>
  );
}

const DEFAULT_CURRENCY_OPTIONS = Object.freeze([
  { value: 'company', label: 'Company currency' },
  { value: 'eur', label: 'Group EUR (not on this page)', disabled: true },
]);
const DEFAULT_EUR_EXPLANATION = 'Group EUR is not shown on this page; amounts stay in each company\'s own currency and are never converted or combined.';

// Filter bar presentation. The applied summary always shows the applied scope
// once; a draft is rendered separately and never replaces it. An empty draft
// disables Apply and never means All companies.
export function FilterBar({
  applied = {},
  draft = null,
  onCurrencyChange,
  currencyOptions = DEFAULT_CURRENCY_OPTIONS,
  currencyExplanation = DEFAULT_EUR_EXPLANATION,
  onApply,
  onCancel,
  onReviewCoverage,
  applyLabel = 'Apply selection',
  cancelLabel = 'Cancel',
  className = '',
}) {
  const helpId = useId();
  const draftErrorId = useId();
  const options = Array.isArray(currencyOptions) && currencyOptions.length > 0 ? currencyOptions : DEFAULT_CURRENCY_OPTIONS;
  const hasDraft = draft !== null && draft !== undefined && typeof draft === 'object';
  const currency = hasDraft ? (draft.currency ?? applied.currency ?? 'company') : (applied.currency ?? 'company');
  const currencyLabel = applied.currencyLabel || currencySummaryLabel({
    currency: applied.currency ?? 'company',
    iso: applied.iso ?? '',
    currencyCount: applied.currencyCount,
  });
  const reportingLabel = applied.reportingLabel || reportingSummaryLabel(applied.reporting || {});
  const coverage = applied.coverage && typeof applied.coverage === 'object' ? applied.coverage : null;
  const partial = Boolean(coverage?.partial);
  const warnText = partial
    ? (coverage.label || `${coverage.missingCount ?? 'Some'} ${coverage.missingCount === 1 ? 'company is' : 'companies are'} missing data`)
    : '';
  const valid = hasDraft ? draftValid(draft) : false;
  const eurOption = options.find((option) => option.value === 'eur');

  return (
    <section className={`cf-filterbar${className ? ` ${className}` : ''}`} aria-label="Applied scope and filters">
      <dl className="cf-filter-summary" aria-label="Applied scope">
        <div><dt>Companies</dt><dd>{applied.companiesLabel || scopeSummaryLabel(applied.companies)}</dd></div>
        <div><dt>Period</dt><dd>{applied.periodLabel || 'Period not stated'}</dd></div>
        <div><dt>Company currency</dt><dd>{currencyLabel}</dd></div>
        {reportingLabel ? <div><dt>Reporting</dt><dd>{reportingLabel}</dd></div> : null}
      </dl>
      <div className="cf-filter-tools">
        <select
          aria-label="Currency for amounts"
          aria-describedby={eurOption ? helpId : undefined}
          value={currency}
          disabled={typeof onCurrencyChange !== 'function'}
          onChange={(event) => onCurrencyChange?.(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={Boolean(option.disabled)}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {eurOption && currencyExplanation ? (
        <p id={helpId} className="cf-filter-help">{currencyExplanation}</p>
      ) : null}
      {partial ? (
        <div className="cf-warning" role="status">
          <Icon name="alert" className="cf-ico" />
          <span>{warnText}</span>
          {typeof onReviewCoverage === 'function' ? (
            <button type="button" className="cf-link" onClick={onReviewCoverage}>Review coverage</button>
          ) : null}
        </div>
      ) : null}
      {hasDraft ? (
        <div
          className="cf-filter-draft"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && typeof onCancel === 'function') {
              event.preventDefault();
              onCancel();
            }
          }}
        >
          <span>
            <strong>Draft:</strong> {scopeSummaryLabel(draft.companies)}
            {draft.currency && draft.currency !== (applied.currency ?? 'company') ? ` · ${currencyLabelForDraft(draft.currency)}` : ''}
          </span>
          {draft.error ? <span className="cf-filter-error">{draft.error}</span> : null}
          {!valid ? <span id={draftErrorId} className="cf-filter-error">Select at least one company to apply.</span> : null}
          <div className="cf-actions">
            <button type="button" className="cf-control" onClick={onCancel}>{cancelLabel}</button>
            <button
              type="button"
              className="cf-control cf-primary"
              disabled={!valid}
              aria-describedby={!valid ? draftErrorId : undefined}
              onClick={() => { if (valid) onApply?.(draft); }}
            >
              {applyLabel}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function currencyLabelForDraft(currency) {
  if (currency === 'document') return 'Document currency';
  if (currency === 'eur') return 'Group EUR';
  return 'Company currency';
}
