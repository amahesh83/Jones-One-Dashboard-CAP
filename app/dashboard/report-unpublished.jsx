// One honest unavailable state for a service that reports SourceNotPublished
// (HTTP 424). It says clearly that no publication exists for the selected
// scope; this is not an empty result, not a served zero and not a code fault.
// Existing reports and tests that still use report-status.jsx keep their own
// wording; the Phase 1 screen fixes use this block.
//
// Public props: service, companies (optional applied company label), error,
// detail, evidence, children (actions only). It renders no values or rows and
// no server HTML; children are React action controls supplied by the page.
import { unpublishedEvidence } from './service-state.js';

const STYLES = `
.report-unpublished { margin: 8px 0 14px; padding: 11px 13px; border: 1px solid color-mix(in srgb, var(--warning, #b35210) 40%, var(--line, var(--border))); border-radius: 10px; background: color-mix(in srgb, var(--warning, #b35210) 7%, var(--panel-solid, var(--panel))); color: var(--text, inherit); font-size: 12px; line-height: 1.55; max-width: 960px; }
.report-unpublished strong { display: block; margin-bottom: 3px; font-size: 13px; font-weight: 700; }
.report-unpublished p { margin: 3px 0 0; color: var(--text-muted-strong, var(--muted)); }
.report-unpublished .report-unpublished-evidence { font-size: 11px; }
.report-unpublished .report-unpublished-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.report-unpublished button { min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong, var(--border)); border-radius: 8px; background: var(--surface, var(--panel)); color: var(--text, inherit); cursor: pointer; font: inherit; font-size: 11px; font-weight: 600; }
.report-unpublished button:hover { border-color: var(--accent, var(--blue, #295adc)); }
`;

export function UnpublishedState({
  service = 'This service',
  companies = null,
  error = null,
  detail = null,
  evidence: evidenceProp = null,
  children = null,
}) {
  const scope = typeof companies === 'string' && companies.trim()
    ? ` for ${companies.trim()}`
    : '';
  const evidence = evidenceProp ?? unpublishedEvidence(error);
  return (
    <div className="report-unpublished" role="status" data-report-state="unpublished"
      aria-label={`${service} not published for this selection`}>
      <style>{STYLES}</style>
      <strong>Not published for this selection</strong>{' '}
      <p>
        {detail ?? `${service} has no active publication${scope}. Missing publication is not an empty result and does not mean zero.`}
        {detail && scope ? ` Applied company scope:${scope}.` : ''}
      </p>
      {evidence && <p className="report-unpublished-evidence">{evidence}</p>}
      {children && <div className="report-unpublished-actions">{children}</div>}
    </div>
  );
}

export default UnpublishedState;
