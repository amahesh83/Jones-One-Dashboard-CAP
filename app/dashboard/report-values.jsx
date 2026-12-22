// React bindings for the shared exact-number report presentation.
//
// Public API:
//   REPORT_NUMBER_STYLES   scoped CSS for .report-number (include once in a
//                          page or rely on ReportFrame/ReportRows which load it)
//   ReportNumberProvider   supplies validated number preferences to nested
//                          ReportNumber and ReportRows instances
//   useReportNumberPreferences() -> preferences or NUMBER_FORMAT_DEFAULTS
//   ReportNumber           renders one typed value from report-values.js with
//                          exact source in title and full accessible name.
//                          `value` + metadata props or an already-resolved
//                          `result` from resolveReportValue/resolveTypedColumn
//                          may be passed. Accessible text is real visually
//                          hidden content (proper text exposure on plain spans
//                          and table cells), never a bare aria-label on a
//                          generic span; the visual layer is aria-hidden so it
//                          is not announced twice.
import { createContext, useContext } from 'react';
import { NUMBER_FORMAT_DEFAULTS } from './number-format.js';
import { resolveReportValue } from './report-values.js';

export const REPORT_NUMBER_STYLES = `
.report-number { display: inline-flex; min-width: 0; max-width: 100%; font-variant-numeric: tabular-nums lining-nums; }
.report-number-visible { display: inline-flex; flex-direction: column; align-items: flex-end; gap: 1px; min-width: 0; max-width: 100%; }
.report-number-display { white-space: nowrap; }
.report-number-exact, .report-number-state-note { font-size: 10px; line-height: 1.35; font-weight: 400; color: var(--text-muted-strong, var(--muted)); white-space: normal; text-align: right; }
.report-number-skeleton { display: inline-block; min-width: 72px; height: 1.1em; border-radius: 4px; background: var(--panel2, var(--mist, #edf2f8)); }
.report-number-state { color: var(--text-muted-strong, var(--muted)); font-weight: 500; white-space: normal; }
.report-number[data-state="error"], .report-number[data-state="denied"] { color: var(--bad, var(--danger, #b42318)); }
@media (prefers-reduced-motion: reduce) { .report-number, .report-number * { transition: none; animation: none; } }
`;

const ReportNumberContext = createContext(null);

export function ReportNumberProvider({ preferences, children }) {
  const value = preferences && typeof preferences === 'object' ? preferences : null;
  return <ReportNumberContext.Provider value={value}>{children}</ReportNumberContext.Provider>;
}

export function useReportNumberPreferences() {
  const supplied = useContext(ReportNumberContext);
  return supplied ?? NUMBER_FORMAT_DEFAULTS;
}

export function ReportNumber({
  value,
  cell,
  result: preparedResult,
  role,
  iso,
  basis,
  company,
  state,
  status,
  label,
  effectiveDates,
  from,
  to,
  asOf,
  reason,
  hint,
  nextStep,
  alternative,
  mixed,
  preferences,
  className = '',
  focusable = false,
}) {
  const contextPreferences = useReportNumberPreferences();
  const activePreferences = preferences ?? contextPreferences;
  const result = preparedResult && typeof preparedResult === 'object'
    ? preparedResult
    : resolveReportValue(cell ?? {
      value, state, status, role, iso, basis, company, effectiveDates, from, to, asOf,
      reason, hint, nextStep, alternative, mixed, label, preferences: activePreferences,
    }, {
      preferences: activePreferences, role, iso, basis, company, state, status, label,
      effectiveDates, from, to, asOf, reason, hint, nextStep, alternative, mixed,
    });
  const classes = `report-number${className ? ` ${className}` : ''} report-number-${result.state}`;

  if (result.state === 'loading') {
    return (
      <span className={classes} data-state="loading" aria-busy="true" title={result.title ?? undefined}>
        <span className="report-number-skeleton" aria-hidden="true" />
        <span className="visually-hidden" role="status" aria-live="polite">{result.ariaLabel}</span>
      </span>
    );
  }

  if (!result.ok) {
    const showDetail = result.state !== 'denied' && result.state !== 'null' && result.state !== 'blank';
    const alertRole = result.state === 'error' || result.state === 'denied' ? 'alert' : undefined;
    return (
      <span
        className={classes}
        data-state={result.state}
        role={alertRole}
        title={result.title ?? undefined}
        tabIndex={focusable ? 0 : undefined}
      >
        <span className="visually-hidden">{result.ariaLabel}</span>
        <span className="report-number-visible" aria-hidden="true">
          <span className="report-number-state">{result.stateWord}</span>
          {showDetail && result.reason ? <span className="report-number-state-note">{result.reason}</span> : null}
          {result.state === 'unsupported' && result.alternative
            ? <span className="report-number-state-note">{result.alternative}</span>
            : null}
          {result.state === 'truncated' && result.nextStep
            ? <span className="report-number-state-note">Next: {result.nextStep}</span>
            : null}
        </span>
      </span>
    );
  }

  const showExact = result.compactApplied || result.residualNonZero || result.roundedToZero;
  return (
    <span
      className={classes}
      data-state={result.state}
      title={result.title}
      tabIndex={focusable ? 0 : undefined}
    >
      <span className="visually-hidden">{result.ariaLabel}</span>
      <span className="report-number-visible" aria-hidden="true">
        <span className="report-number-display">{result.display}</span>
        {showExact ? <span className="report-number-exact">exact {result.sourceValue}</span> : null}
        {result.state === 'partial' || result.state === 'stale' ? (
          <span className="report-number-state-note">
            {result.state === 'partial' ? 'Partial data' : 'Stale data'}: {result.limitation}
            {' · '}{result.effectiveDates || 'effective dates not supplied'}
          </span>
        ) : null}
      </span>
    </span>
  );
}

export default ReportNumber;
