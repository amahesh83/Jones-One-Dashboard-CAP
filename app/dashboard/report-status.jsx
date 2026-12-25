// Shared report service states.
//
// `UnpublishedStatus` keeps the exact wording every existing report and e2e
// test already expects. `ReportState` is the fuller shared status block for
// the Jones One report shell: each state (loading, ready, published zero, no
// activity, no match, partial coverage, missing currency, unpublished, held,
// stale, outside the published period, access denied, version changed, error)
// is worded distinctly. It never shows missing data as zero, never shows a
// published zero as missing, and never claims a version that was not supplied.
//
// Public API locked for per-report pages (Phase 2 Company First):
//   ReportState       existing wording block keyed by report-notes.js states
//   ReportStatePanel  full state contract:
//     state: ready | zero | partial | stale | loading | empty | no-match |
//            no-activity | unpublished | unsupported | error | denied |
//            truncated | null | blank | invalid (report-notes aliases accepted)
//     props: title, reason, hint, source ({ id, version, dateBasis, coverage,
//            asOf }), onRetry, retryLabel, nextStep, onNextStep, nextStepLabel,
//            alternative, onAlternative, alternativeHref, alternativeLabel,
//            live, skeleton ('row' | 'panel' | 'metric' | 'table'), className
//     Contract: loading reserves dimensions with a skeleton and no zero
//     placeholder; settled states announce once in one live region; denied
//     renders no children, values, company, ISO, dates or source metadata;
//     unpublished/error/empty hide children; partial/stale keep children and
//     add the limitation and source dates; truncated keeps loaded content (if
//     supplied) and points to the next step; retry calls onRetry without
//     changing scope. All text is rendered as React text, never server HTML.
//   CoverageList      per-company coverage list for the coverage dialog
import { coverageStateLabel, serviceStateFor } from './report-notes.js';
import { safeReportHref } from './report-slice.js';
import { SIGN_IN_TEXT, SIGN_IN_TITLE, signInAgain } from './sign-in.js';
import { noStop } from './sentence.js';

// A service explicitly reports that no publication exists for this selection.
export function UnpublishedStatus() {
  return <p role="status">Not published for this selection. Missing publication is not an empty result and does not mean zero.</p>;
}

const STATUS_STYLES = `
.report-state { margin: 0 0 var(--s3, 10px); padding: 9px 12px; border-radius: 8px; border: 1px solid var(--line, var(--border)); background: var(--mist, var(--panel2)); color: var(--text, inherit); font-size: 12px; line-height: 1.5; }
.report-state[data-tone="good"] { border-color: color-mix(in srgb, var(--positive, #008472) 40%, var(--line, var(--border))); }
.report-state[data-tone="warn"] { border-color: color-mix(in srgb, var(--warning, #b35210) 45%, var(--line, var(--border))); }
.report-state[data-tone="error"] { border-color: color-mix(in srgb, var(--bad, #b42318) 45%, var(--line, var(--border))); }
.report-state strong { font-weight: 700; margin-right: 6px; }
.report-state-detail { display: block; margin-top: 4px; color: var(--sub, var(--muted)); font-size: 12px; }
.report-state-actions { display: inline-flex; flex-wrap: wrap; gap: 6px; margin-left: 8px; }
.report-state-panel { margin: 0 0 var(--s3, 10px); min-width: 0; color: var(--text, inherit); font-size: 12px; line-height: 1.5; }
.report-state-panel[data-tone="error"] { color: var(--bad, var(--danger, #b42318)); }
.report-state-panel-box { padding: 10px 12px; border: 1px solid var(--border, var(--line)); border-radius: 10px; background: var(--mist, var(--panel2)); color: var(--text, inherit); }
.report-state-panel-box[data-tone="warn"] { border-color: color-mix(in srgb, var(--warning, #b35210) 45%, var(--border, var(--line))); }
.report-state-panel-box[data-tone="error"] { border-color: color-mix(in srgb, var(--bad, #b42318) 45%, var(--border, var(--line))); background: color-mix(in srgb, var(--bad, #b42318) 6%, var(--panel-solid, var(--panel))); }
.report-state-panel strong { font-weight: 700; }
.report-state-panel p, .report-state-panel span { margin: 0; }
.report-state-panel-reason { margin-left: 2px; }
.report-state-panel-hint, .report-state-panel-source { display: block; margin-top: 4px; color: var(--text-muted-strong, var(--muted)); font-size: 12px; }
.report-state-panel-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.report-state-panel-note { margin: 6px 0; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--warning, #b35210) 40%, var(--border, var(--line))); border-radius: 8px; background: var(--warning-bg, var(--mist)); color: var(--text, inherit); }
.report-state-panel-skeleton { display: block; width: 100%; border-radius: 8px; background: var(--panel2, var(--mist, #edf2f8)); }
.report-state-panel-skeleton[data-skeleton="row"] { min-height: 44px; }
.report-state-panel-skeleton[data-skeleton="metric"] { min-height: 84px; }
.report-state-panel-skeleton[data-skeleton="panel"] { min-height: 160px; }
.report-state-panel-skeleton[data-skeleton="table"] { min-height: 220px; }
@media (prefers-reduced-motion: reduce) { .report-state-panel, .report-state-panel * { transition: none; animation: none; } }
`;

const PANEL_STATE_INFO = Object.freeze({
  ready: { label: 'Published', text: 'Published data is ready.', tone: 'good' },
  zero: { label: 'Published zero', text: 'The published result is zero for this selection.', tone: 'neutral' },
  partial: { label: 'Partial data', text: 'Some selected companies or dates are not covered.', tone: 'warn' },
  stale: { label: 'Stale data', text: 'This view may not reflect the latest publication.', tone: 'warn' },
  loading: { label: 'Loading', text: 'Loading.', tone: 'info' },
  empty: { label: 'No matching data', text: 'No matching data in this selection. This is not zero.', tone: 'neutral' },
  'no-match': { label: 'No match', text: 'No rows match the current filters. This does not change the published scope.', tone: 'neutral' },
  'no-activity': { label: 'No activity', text: 'No activity is recorded in this selection. This is not zero.', tone: 'neutral' },
  unpublished: { label: 'Not published', text: 'Not published for this selection. Missing publication is not an empty result and does not mean zero.', tone: 'warn' },
  unsupported: { label: 'Not supported', text: 'This view is not supported for this selection.', tone: 'warn' },
  error: { label: 'Could not load', text: 'The report could not be loaded from the service.', tone: 'error', role: 'alert' },
  denied: { label: 'Access denied', text: 'You do not have access to this report or selection. No values are shown.', tone: 'error', role: 'alert' },
  'sign-in': { label: SIGN_IN_TITLE, text: SIGN_IN_TEXT, tone: 'error', role: 'alert' },
  truncated: { label: 'Incomplete results', text: 'Only part of the result was returned. Do not read this as the full population.', tone: 'warn' },
  null: { label: 'No value', text: 'No value was returned for this figure. This is not zero.', tone: 'neutral' },
  blank: { label: 'Blank value', text: 'The figure is blank. This is not zero.', tone: 'neutral' },
  invalid: { label: 'Invalid value', text: 'The figure is not a valid exact value. This is not zero.', tone: 'warn' },
});

const PANEL_STATE_ALIASES = Object.freeze({
  unauthenticated: 'sign-in',
  'access-denied': 'denied',
  accessDenied: 'denied',
  held: 'stale',
  'version-changed': 'stale',
  'outside-period': 'empty',
  'missing-currency': 'unsupported',
  'valid-zero': 'zero',
  'published-zero': 'zero',
  'not-published': 'unpublished',
  incomplete: 'partial',
  'incomplete-coverage': 'partial',
  'no-data': 'no-activity',
  'missing': 'empty',
});

function panelStateOf(value) {
  if (typeof value !== 'string') return 'unsupported';
  const key = value.trim();
  if (Object.hasOwn(PANEL_STATE_INFO, key)) return key;
  if (Object.hasOwn(PANEL_STATE_ALIASES, key)) return PANEL_STATE_ALIASES[key];
  const lower = key.toLowerCase();
  if (Object.hasOwn(PANEL_STATE_INFO, lower)) return lower;
  return Object.hasOwn(PANEL_STATE_ALIASES, lower) ? PANEL_STATE_ALIASES[lower] : 'unsupported';
}

function activeSourceFacts(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return '';
  const facts = [];
  if (typeof source.id === 'string' && source.id.trim()) facts.push(`Source ${source.id.trim()}`);
  if (source.version !== undefined && source.version !== null && source.version !== '') facts.push(`version ${source.version}`);
  if (typeof source.dateBasis === 'string' && source.dateBasis.trim()) facts.push(source.dateBasis.trim());
  if (typeof source.coverage === 'string' && source.coverage.trim()) facts.push(`covers ${source.coverage.trim()}`);
  if (typeof source.asOf === 'string' && source.asOf.trim()) facts.push(`as of ${source.asOf.trim()}`);
  return facts.join(' · ');
}

export function ReportStatePanel({
  state = 'loading',
  title,
  reason = '',
  hint = '',
  source = null,
  children = null,
  onRetry,
  retryLabel = 'Retry',
  nextStep = '',
  onNextStep,
  nextStepLabel,
  alternative = '',
  onAlternative,
  alternativeHref = '',
  alternativeLabel,
  live = 'polite',
  skeleton = 'row',
  className = '',
}) {
  const id = panelStateOf(state);
  const info = PANEL_STATE_INFO[id];
  const label = typeof title === 'string' && title.trim() ? title.trim() : info.label;
  const reasonText = typeof reason === 'string' ? reason.trim() : '';
  const hintText = typeof hint === 'string' ? hint.trim() : '';
  const nextText = typeof nextStep === 'string' ? nextStep.trim() : '';
  const altText = typeof alternative === 'string' ? alternative.trim() : '';
  const rootClass = `report-state-panel${className ? ` ${className}` : ''}`;

  if (id === 'loading') {
    const kind = ['row', 'panel', 'metric', 'table'].includes(skeleton) ? skeleton : 'row';
    return (
      <div className={rootClass} data-state="loading" data-tone="info" aria-busy="true">
        <style>{STATUS_STYLES}</style>
        <span className="report-state-panel-skeleton" data-skeleton={kind} aria-hidden="true" />
        <span className="visually-hidden" role="status" aria-live={live}>Loading…</span>
      </div>
    );
  }

  // Denied and sign-in never render children, values, company/ISO/date metadata,
  // source facts, caller reasons or actions that could reveal hidden rows.
  if (id === 'denied' || id === 'sign-in') {
    return (
      <div className={rootClass} data-state={id} data-tone="error">
        <style>{STATUS_STYLES}</style>
        <div className="report-state-panel-box" data-tone="error" role="alert">
          <strong>{label}</strong>{' '}
          <span className="report-state-panel-reason">{info.text}</span>
          {id === 'sign-in' && (
            <div className="report-state-panel-actions">
              <button type="button" className="linkish" onClick={signInAgain}>Reload and sign in</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const facts = ['ready', 'zero', 'partial', 'stale', 'truncated'].includes(id) ? activeSourceFacts(source) : '';
  const retry = id === 'error' && typeof onRetry === 'function';
  const nextAction = id === 'truncated' && typeof onNextStep === 'function';
  const altAction = id === 'unsupported' && typeof onAlternative === 'function';
  const safeAltHref = id === 'unsupported' ? safeReportHref(alternativeHref) : null;
  const showBox = !['ready', 'zero', 'partial', 'stale', 'truncated'].includes(id);
  const showNote = ['partial', 'stale', 'truncated'].includes(id);
  const settledText = `${label}. ${reasonText || hintText || info.text}${id === 'truncated' && nextText ? ` Next step: ${nextText}` : ''}`.trim();
  const actions = (retry || nextAction || altAction || safeAltHref) ? (
    <div className="report-state-panel-actions">
      {retry && <button type="button" className="linkish" onClick={onRetry}>{retryLabel}</button>}
      {nextAction && (
        <button type="button" className="linkish" onClick={onNextStep}>
          {nextStepLabel || nextText || 'Next step'}
        </button>
      )}
      {altAction && (
        <button type="button" className="linkish" onClick={onAlternative}>
          {alternativeLabel || altText || 'Open alternative'}
        </button>
      )}
      {safeAltHref && (
        <a className="linkish" href={safeAltHref}>{alternativeLabel || altText || 'Open alternative'}</a>
      )}
    </div>
  ) : null;

  return (
    <div className={rootClass} data-state={id} data-tone={info.tone}>
      <style>{STATUS_STYLES}</style>
      {showBox && (
        <div className="report-state-panel-box" data-tone={info.tone} role={info.role} aria-live={info.role ? undefined : live}>
          <strong>{label}</strong>{' '}
          <span className="report-state-panel-reason">{reasonText || info.text}</span>
          {hintText && <span className="report-state-panel-hint">{hintText}</span>}
          {altText && id === 'unsupported' && <span className="report-state-panel-hint">Alternative: {altText}</span>}
          {actions}
        </div>
      )}
      {showNote && children}
      {showNote && (
        <div className="report-state-panel-note">
          <div role="status" aria-live={live} aria-atomic="true">
            <strong>{label}.</strong> {reasonText || hintText || info.text}
            {id === 'truncated' && nextText ? ` Next step: ${noStop(nextText)}.` : ''}
            {facts && <span className="report-state-panel-source">{facts}</span>}
          </div>
          {actions}
        </div>
      )}
      {!showBox && !showNote && children}
      {id === 'ready' || id === 'zero' ? (
        <span className="visually-hidden" role="status" aria-live={live} aria-atomic="true">{settledText}</span>
      ) : null}
    </div>
  );
}

/**
 * Per-company coverage list used in the report coverage dialog. Each item is
 * { code, name?, state, stateLabel?, detail? }. Renders only supplied
 * authorised entries; unknown states stay "Unknown status".
 */
export function CoverageList({ items = [] }) {
  const list = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  if (list.length === 0) {
    return <p className="muted">Per-company coverage detail is not available for this report.</p>;
  }
  return (
    <ul className="report-coverage-list">
      {list.map((item, index) => {
        const label = typeof item.stateLabel === 'string' && item.stateLabel.trim()
          ? item.stateLabel
          : coverageStateLabel(item.state);
        return (
          <li key={`${item.code ?? item.key ?? index}`}>
            <span>
              <strong>{item.code ?? item.key ?? '—'}</strong>
              {item.name ? <span> · {item.name}</span> : null}
              {item.detail ? <small>{item.detail}</small> : null}
            </span>
            <span className="tag">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Worded service state block (existing interface kept for current pages).
 *
 * Props:
 *   state           one of the ids in report-notes.js SERVICE_STATE_INFO
 *                   (aliases: valid-zero, not-published, incomplete, denied)
 *   version         published data version the block is showing, when known
 *   lastGoodVersion / lastGoodAt  version kept for a held refresh
 *   reporting / total             coverage counts for partial coverage
 *   message         optional report-specific wording (used verbatim)
 *   detail          optional supporting line
 *   onRetry         retry callback for retryable states
 *   onRefresh       refresh callback (shown for version-changed)
 *   children        optional extra action or explanation
 */
export function ReportState({
  state = 'loading',
  version,
  lastGoodVersion,
  lastGoodAt,
  reporting,
  total,
  message,
  detail,
  onRetry,
  onRefresh,
  children,
  className = '',
}) {
  const info = serviceStateFor(state, {
    version,
    lastGoodVersion,
    lastGoodAt,
    reporting,
    total,
    message,
  });
  const retry = info.retryable ? onRetry : null;
  const refresh = info.id === 'version-changed' ? onRefresh : null;
  return (
    <div
      className={`report-state${className ? ` ${className}` : ''}`}
      role={info.role}
      data-state={info.id}
      data-tone={info.tone}
    >
      <style>{STATUS_STYLES}</style>
      <strong>{info.label}</strong>
      <span>{info.text}</span>
      {detail && <span className="report-state-detail">{detail}</span>}
      {(retry || refresh || children) && (
        <span className="report-state-actions">
          {retry && <button type="button" className="linkish" onClick={retry}>Retry</button>}
          {refresh && <button type="button" className="linkish" onClick={refresh}>Refresh</button>}
          {children}
        </span>
      )}
    </div>
  );
}
