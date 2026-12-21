// Shared report service states.
//
// `UnpublishedStatus` keeps the exact wording every existing report and e2e
// test already expects. `ReportState` is the fuller shared status block for
// the Jones One report shell: each state (loading, ready, published zero, no
// activity, no match, partial coverage, missing currency, unpublished, held,
// stale, outside the published period, access denied, version changed, error)
// is worded distinctly. It never shows missing data as zero, never shows a
// published zero as missing, and never claims a version that was not supplied.
import { coverageStateLabel, serviceStateFor } from './report-notes.js';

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
.report-state-detail { display: block; margin-top: 4px; color: var(--sub, var(--muted)); font-size: 11px; }
.report-state-actions { display: inline-flex; flex-wrap: wrap; gap: 6px; margin-left: 8px; }
`;

/**
 * Worded service state block.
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
