// Company First presentation for Compare companies: scoped per-measure
// coverage chips on top of the existing Compare panels. Reuses the shared
// Company First stylesheet and tokens without changing the host shell or the
// existing Compare layout. No data is fetched or calculated here; every chip
// comes from compareCoverageChips (pure model) and never invents a measure.
import { CompanyFirstStyles } from './company-first/index.js';
import { compareCoverageChips } from './compare-model.js';

const COVERAGE_STYLES = `
.compare-page .jo-cf.compare-coverage { background: transparent; color: inherit; font: inherit; }
.compare-page .jo-cf.compare-coverage .cf-panel { background: var(--jo-paper, var(--paper, #fff)); border-color: var(--jo-line, var(--line, #e1e8f2)); }
.compare-page .jo-cf.compare-coverage .cf-coverage-head { margin-bottom: 10px; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chips { list-style: none; margin: 10px 0 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip { border: 1px solid var(--jo-line, var(--line, #e1e8f2)); border-radius: 11px; padding: 10px 12px; background: var(--jo-bg, var(--bg, #f4f6fa)); min-width: 0; display: grid; gap: 4px; align-content: start; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; min-width: 0; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip strong { font-size: .86rem; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip small { font-size: .76rem; color: var(--jo-sub, var(--sub, #556680)); line-height: 1.4; overflow-wrap: anywhere; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip .cf-badge { font-size: .75rem; padding: 3px 7px; white-space: normal; }
.compare-page .jo-cf.compare-coverage .cf-coverage-chip .cf-badge.cf-muted { background: var(--jo-mist, var(--mist, #f0f4fb)); color: var(--jo-sub, var(--sub, #556680)); }
@media (max-width: 590px) {
  .compare-page .jo-cf.compare-coverage .cf-coverage-chips { grid-template-columns: minmax(0, 1fr); }
}
`;

export function CompareCoverageSummary({
  companies, states, poState, onOpenCoverage, onRefresh,
}) {
  const model = compareCoverageChips({ companies, states, poState });
  if (model.chips.length === 0) return null;
  return (
    <section className="jo-cf compare-coverage" aria-label="Coverage by measure" data-panel="measure-coverage">
      <CompanyFirstStyles />
      <style>{COVERAGE_STYLES}</style>
      <div className="cf-panel cf-pad">
        <div className="cf-pair cf-wrap cf-coverage-head">
          <div>
            <h2>Coverage by measure</h2>
            <p className="cf-meta">
              Each measure keeps its own publication version, date basis and company coverage. There is no single overall
              completeness label; partial, unavailable, empty, zero, stale and unpublished stay distinct.
            </p>
          </div>
          <div className="cf-actions">
            {model.refreshRequired && typeof onRefresh === 'function' && (
              <button type="button" className="cf-control" onClick={onRefresh}>Refresh</button>
            )}
            {typeof onOpenCoverage === 'function' && (
              <button type="button" className="cf-link" onClick={() => onOpenCoverage(null)}>
                Review company coverage
              </button>
            )}
          </div>
        </div>
        <ul className="cf-coverage-chips" aria-label="Per-measure publication coverage">
          {model.chips.map((chip) => (
            <li
              key={chip.key}
              className="cf-coverage-chip"
              data-measure={chip.key}
              data-coverage-state={chip.status}
            >
              <span className="cf-coverage-chip-top">
                <strong>{chip.measure}</strong>
                <span className={`cf-badge ${chip.tone === 'good' ? 'cf-good' : chip.tone === 'warn' ? 'cf-warn' : 'cf-muted'}`}>
                  {chip.statusLabel}
                </span>
              </span>
              <small>{chip.detail}</small>
              {chip.tone === 'warn' && chip.missing?.length > 0 && (
                <span className="cf-sr">Missing companies: {chip.missing.join(', ')}.</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default CompareCoverageSummary;
