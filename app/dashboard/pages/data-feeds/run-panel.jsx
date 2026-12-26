import { useCallback, useEffect, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import { dated } from '../../date-format.js';
import { noStop } from '../../sentence.js';

const RUNS_URL = 'odata/v4/run/runs()';
const SERVICE = 'odata/v4/run/';
const POLL_MS = 5000;
const POLL_MAX_MS = 60000;
const STUCK_MINUTES = 10;

const styles = `
.run-panel { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin: 0; padding: 21px 23px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 17px; background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); }
.run-panel h2 { margin: 0; font-size: 1.14rem; line-height: 1.35; letter-spacing: -.025em; font-weight: 680; }
.run-panel h3 { margin: 0 0 5px; font-size: .92rem; font-weight: 650; }
.run-panel p { margin: 0; color: var(--ad-sub, #556680); font-size: .84rem; line-height: 1.55; }
.run-panel .run-eyebrow { margin: 0 0 4px; color: var(--ad-blue, #295adc); font-size: .77rem; font-weight: 650; letter-spacing: .09em; text-transform: uppercase; }
.run-panel-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.run-panel-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.run-panel button { display: inline-flex; align-items: center; justify-content: center; min-height: 41px; padding: 0 14px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; background: var(--ad-paper, #ffffff); color: var(--ad-ink, #142340); box-shadow: var(--ad-shadow); cursor: pointer; font: inherit; font-size: .9rem; font-weight: 560; white-space: normal; }
.run-panel button:hover { background: var(--ad-mist, #f0f4fb); color: var(--ad-blue, #295adc); }
.run-panel button.run-primary { background: #285ae2; border-color: #285ae2; color: #ffffff; }
.run-panel button.run-primary:hover { background: #194aca; border-color: #194aca; color: #ffffff; }
.run-panel button[disabled] { cursor: not-allowed; opacity: .48; }
.run-panel button:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.run-panel .run-confirm { padding: 12px 14px; border: 1px solid color-mix(in srgb, var(--ad-amber, #b35210) 42%, var(--ad-line, #e1e7f0)); border-radius: 10px; background: color-mix(in srgb, var(--ad-amber, #b35210) 10%, var(--ad-paper, #ffffff)); color: var(--ad-ink, #142340); }
.run-panel .run-confirm p { color: var(--ad-ink, #142340); }
.run-panel .run-confirm button + button { margin-left: 8px; }
.run-panel progress { display: block; width: 100%; height: 14px; margin: 6px 0 2px; accent-color: #285ae2; }
.run-panel p.run-big { margin: 0; font-size: 1.25rem; font-weight: 700; color: var(--ad-ink, #142340); }
.run-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 14px; margin: 0; font-size: .86rem; }
.run-facts dt { color: var(--ad-sub, #556680); }
.run-facts dd { margin: 0; color: var(--ad-ink, #142340); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.run-tag { display: inline-block; max-width: 100%; padding: 4px 9px; border-radius: 6px; font-size: .8rem; font-weight: 600; white-space: normal; color: var(--ad-sub, #556680); background: var(--ad-mist, #f0f4fb); }
.run-tag-published, .run-tag-canary { color: var(--ad-teal, #008472); background: var(--ad-paper, #ffffff); border: 1px solid color-mix(in srgb, var(--ad-teal, #008472) 30%, var(--ad-paper, #ffffff)); }
.run-tag-partial, .run-tag-running, .run-tag-queued { color: var(--ad-amber, #b35210); background: var(--ad-paper, #ffffff); border: 1px solid color-mix(in srgb, var(--ad-amber, #b35210) 30%, var(--ad-paper, #ffffff)); }
.run-tag-failed { color: var(--ad-danger, #b42318); background: var(--ad-paper, #ffffff); border: 1px solid color-mix(in srgb, var(--ad-danger, #b42318) 32%, var(--ad-paper, #ffffff)); }
.run-panel .run-warn { color: var(--ad-danger, #b42318); font-weight: 600; }
.run-summary { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 14px 16px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 13px; background: var(--ad-mist, #f0f4fb); }
.run-summary-outcome { display: flex; align-items: center; flex-wrap: wrap; gap: 9px; min-width: 0; }
.run-summary-line { min-width: 0; font-size: .9rem; font-weight: 600; color: var(--ad-ink, #142340); overflow-wrap: anywhere; }
.run-summary-grid { min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 18px; }
.run-summary-block { min-width: 0; }
.run-summary-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 10px; margin: 0; font-size: .8rem; }
.run-summary-facts dt { color: var(--ad-sub, #556680); }
.run-summary-facts dd { margin: 0; color: var(--ad-ink, #142340); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.run-affected { display: flex; flex-wrap: wrap; gap: 5px; margin: 0; padding: 0; list-style: none; }
.run-affected li { padding: 3px 8px; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 7px; background: var(--ad-paper, #ffffff); font-size: .78rem; line-height: 1.4; overflow-wrap: anywhere; }
.run-affected b { font-weight: 650; }
.run-table-wrap:focus-visible { outline: 3px solid var(--focus, #5993fa); outline-offset: 3px; }
.run-table-wrap { min-width: 0; max-width: 100%; overflow-x: auto; border: 1px solid var(--ad-line, #e1e7f0); border-radius: 10px; margin-top: 4px; }
.run-table { width: 100%; border-collapse: collapse; font-size: .8rem; color: var(--ad-ink, #142340); }
.run-table th, .run-table td { padding: 8px 10px; border-bottom: 1px solid var(--ad-line, #e1e7f0); text-align: left; vertical-align: top; }
.run-table thead th { background: var(--ad-mist, #f0f4fb); color: var(--ad-sub, #556680); font-size: .76rem; font-weight: 600; }
.run-table tbody tr:last-child th, .run-table tbody tr:last-child td { border-bottom: 0; }
.run-measure-counts { margin: 0; font-weight: 600; color: var(--ad-ink, #142340); }
.run-panel .run-measure-note { margin: 0; }
.run-panel progress.run-measure-progress { margin: 0; }
.run-panel details { min-width: 0; }
.run-panel summary { cursor: pointer; font-weight: 560; }
.run-panel summary:hover { color: var(--ad-blue, #295adc); }
@media (max-width: 825px) {
  .run-summary-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 630px) {
  .run-panel { padding: 16px; }
  .run-panel-head { align-items: flex-start; flex-direction: column; }
  .run-panel-actions { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .run-panel button { transition: none !important; }
}
`;

const MEASURE_STATUS = {
  published: 'Published',
  'not-published': 'Built, not published (totals differ or are missing)',
  'publish-refused': 'Checked, but the publish step refused it',
  'build-failed': 'Build failed',
  queued: 'Queued',
  running: 'Running',
  skipped: 'Skipped',
};
const MEASURE_SHORT = {
  published: 'Published',
  'not-published': 'Not published',
  'publish-refused': 'Publish refused',
  'build-failed': 'Build failed',
  queued: 'Queued',
  running: 'Running',
  skipped: 'Skipped',
};
// Statuses a measure reaches once it will not change again in this run. Anything else
// (queued/running/unknown) means the returned list itself is carrying not-yet-final rows.
const FINAL_MEASURE_STATUSES = new Set(['published', 'not-published', 'publish-refused', 'build-failed', 'skipped']);

function measureCounts(measures) {
  const countStatus = (status) => measures.filter((m) => m.status === status).length;
  return {
    published: countStatus('published'),
    buildFailed: countStatus('build-failed'),
    notPublished: countStatus('not-published'),
    publishRefused: countStatus('publish-refused'),
    skipped: countStatus('skipped'),
    done: measures.filter((m) => FINAL_MEASURE_STATUSES.has(m.status)).length,
  };
}

// Plain text only (React escapes it) and cut short: the problem is a value-free server summary,
// never a business value, and a long one must not push the rest of the panel off screen.
function shortProblem(text) {
  const value = String(text ?? '').trim();
  if (!value) return '–';
  const chars = Array.from(value);
  return chars.length > 120 ? `${chars.slice(0, 117).join('')}…` : value;
}

function activityText(run) {
  // Short and value-free, and worded differently from the facts above (which already carry the
  // load counts and the queued explanation) so the live line adds the phase without repeating it.
  const p = run.progress;
  if (run.status === 'queued') return '';
  if (p?.phase === 'building') return 'Build phase.';
  if (p?.phase === 'loading') return p.last_table ? `Last finished piece: ${p.last_table}.` : 'Load phase.';
  return '';
}

// Per-measure detail from `runs()`. `planned_measures` is the complete ordered list the run intends
// to build (present for queued, running and finished runs), so the live progress bar and table can
// cover every planned measure, not only the ones with a result so far. `measure_notes` carries the
// server's one plain-English sentence per measure. Older payloads without a planned list fall back
// to the reported rows and say plainly that no planned total is known. An explicit empty plan with
// no results (a canary builds nothing) shows no measure progress or table at all.
function MeasureProgress({ run, live }) {
  const measures = Array.isArray(run.measures) ? run.measures : [];
  const plannedField = Array.isArray(run.planned_measures);
  const planned = plannedField
    ? run.planned_measures.filter((measure) => typeof measure === 'string' && measure)
    : [];
  if (plannedField && planned.length === 0 && measures.length === 0) return null;
  const hasPlan = planned.length > 0;
  const counts = measureCounts(measures);
  // With a planned list, only planned measures count toward its finished total.
  const finished = hasPlan
    ? measures.filter((m) => FINAL_MEASURE_STATUSES.has(m.status) && planned.includes(m.measure)).length
    : counts.done;
  const total = hasPlan ? planned.length : measures.length;
  const percent = hasPlan
    ? Math.min(100, Math.round((finished / total) * 100))
    : total > 0 && counts.done < total ? Math.round((counts.done / total) * 100) : null;
  const activity = activityText(run);
  const liveLine = hasPlan
    ? `Measure progress: ${finished} of ${total} finished (${percent}%).${activity ? ` ${activity}` : ''}`
    : percent !== null
      ? `Measure progress: ${counts.done} of ${total} finished (${percent}%).${activity ? ` ${activity}` : ''}`
      : total > 0 && run.status !== 'published' && run.status !== 'partial' && run.status !== 'failed' && run.status !== 'canary'
        ? `Measure progress: ${counts.done} finished so far. The service does not report how many measures are planned, so no measure percentage can be calculated from this payload.${activity ? ` ${activity}` : ''}`
        : `Measure progress: no measures have finished yet.${activity ? ` ${activity}` : ''}`;
  const reported = new Set(measures.map((m) => m.measure));
  const missing = hasPlan ? planned.filter((measure) => !reported.has(measure)).length : 0;
  const finalLine = `Final counts: ${counts.published} published, ${counts.buildFailed} build failed, ${counts.notPublished} not published, ${counts.publishRefused} publish refused${counts.skipped ? `, ${counts.skipped} skipped` : ''}${missing ? `, ${missing} not in this run` : ''}.`;
  const notes = Object.fromEntries((Array.isArray(run.measure_notes) ? run.measure_notes : [])
    .filter((entry) => entry && typeof entry.measure === 'string' && typeof entry.note === 'string')
    .map((entry) => [entry.measure, entry.note]));
  const byMeasure = new Map(measures.map((m) => [m.measure, m]));
  const rows = [];
  const seen = new Set();
  for (const measure of planned) {
    if (seen.has(measure)) continue;
    seen.add(measure);
    rows.push({ measure, result: byMeasure.get(measure) });
  }
  for (const m of measures) {
    if (seen.has(m.measure)) continue;
    seen.add(m.measure);
    rows.push({ measure: m.measure, result: m });
  }
  const rowStatus = (result) => (result
    ? MEASURE_STATUS[result.status] ?? result.status
    : live ? 'Pending' : 'Not in this run');
  return (
    <>
      {live
        ? <p className="run-measure-counts" aria-live="polite">{liveLine}</p>
        : <p className="run-measure-counts">{finalLine}</p>}
      {live && percent !== null && (
        <progress className="run-measure-progress" max="100" value={percent} aria-label="Measure progress">{percent}%</progress>
      )}
      {live && percent !== null && (
        <p className="run-measure-note">
          {hasPlan
            ? 'Percentage: measures with a final result divided by the measures planned for this run.'
            : 'Percentage: measures with a final result divided by the measures returned for this run.'}
        </p>
      )}
      {rows.length > 0 && (
        <div className="run-table-wrap" role="region" aria-label="Run measures" tabIndex="0">
          <table className="run-table">
            <caption className="visually-hidden">{live ? 'Live result for each measure in the latest run' : 'What happened to each measure in the latest run'}</caption>
            <thead><tr><th scope="col">Measure</th><th scope="col">What it does</th><th scope="col">Result</th><th scope="col">Version</th><th scope="col">Why</th></tr></thead>
            <tbody>{rows.map(({ measure, result }) => (
              <tr key={measure}>
                <th scope="row">{measure}</th>
                <td>{notes[measure] ?? '–'}</td>
                <td>{rowStatus(result)}</td>
                <td>{result?.version ?? '–'}</td>
                <td>{result ? (live ? shortProblem(result.problem) : result.problem || '–') : '–'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
const RUN_STATUS = { queued: 'Queued', running: 'Running', published: 'Published', partial: 'Partly published', failed: 'Failed', canary: 'Canary (one company, nothing built)' };

export function duration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return 'not known yet';
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

const when = (value) => (value ? dated(value) : 'not yet');
const count = (value) => (typeof value === 'number' ? value.toLocaleString() : 'not available');

function phaseLabel(run) {
  if (run.status === 'queued') return 'Waiting for a task';
  if (run.status === 'running') {
    if (run.progress?.phase === 'building') return 'Building and checking measures';
    if (run.progress?.phase === 'loading') return 'Loading from the source';
    return 'Starting';
  }
  return 'Finished';
}

function outcomeLine(run) {
  if (run.status === 'published') return 'Every checked measure went live.';
  if (run.status === 'partial') return 'Some measures could not go live; the others kept their last good version.';
  if (run.status === 'failed') return 'The run did not finish, so no new version went live.';
  if (run.status === 'canary') return 'One company was checked; nothing was built or published.';
  if (run.status === 'queued') return 'The request is waiting to be picked up by a task.';
  if (run.status === 'running') return 'The run is in progress.';
  return 'The service returned an unknown run status.';
}

// Outcome and affected measures sit above the run buttons, with the current
// run ID, phase and failure kept separate from the last good publication.
function RunOutcome({ runs, feeds }) {
  if (!runs) return null;
  const latest = runs[0];
  const publishedRun = runs.find((run) => run.status === 'published');
  const checkedLoadAt = (feeds ?? [])
    .map((feed) => feed.last_good_at)
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;
  if (!latest) {
    return (
      <div className="run-summary" role="region" aria-label="Latest run outcome">
        <div className="run-summary-outcome">
          <p role="status">No run has been started yet.</p>
        </div>
        <div className="run-summary-grid">
          <div className="run-summary-block">
            <h3>Last good version</h3>
            <p>{publishedRun
              ? `${publishedRun.run_id} · finished ${when(publishedRun.finished_at)}`
              : checkedLoadAt ? `Checked load at ${dated(checkedLoadAt)}` : 'No published run or checked load is on record.'}</p>
          </div>
        </div>
      </div>
    );
  }
  const measures = Array.isArray(latest.measures) ? latest.measures : [];
  const affected = measures.filter((measure) => ['build-failed', 'not-published', 'publish-refused'].includes(measure.status));
  const noAffectedMessage = measures.length === 0
    ? 'No measure results have been reported yet.'
    : measures.some((measure) => measure.status === 'running' || measure.status === 'queued')
      ? 'No measure has failed or been refused yet; results are still in progress.'
      : measures.every((measure) => measure.status === 'published')
        ? 'Every reported measure is published.'
        : 'No measure has failed or been refused.';
  const failure = latest.problem
    ? 'Failure reported — see the run details below.'
    : latest.status === 'failed' ? 'Failed; no detail was reported.' : 'None reported';
  const lastGood = publishedRun
    ? `Run ${publishedRun.run_id} · finished ${when(publishedRun.finished_at)}`
    : checkedLoadAt ? `Checked load at ${dated(checkedLoadAt)}` : 'No published run or checked load is on record.';
  const lastGoodLabel = publishedRun ? 'Published run' : checkedLoadAt ? 'Checked load' : 'Last good';
  return (
    <div className="run-summary" role="region" aria-label="Latest run outcome">
      <div className="run-summary-outcome">
        <span className={`run-tag run-tag-${latest.status}`}>{RUN_STATUS[latest.status] ?? latest.status}</span>
        <span className="run-summary-line">{outcomeLine(latest)}</span>
      </div>
      <div className="run-summary-grid">
        <div className="run-summary-block">
          <h3>Current run</h3>
          <dl className="run-summary-facts">
            <dt>Run ID</dt><dd>{latest.run_id ?? 'Not assigned yet'}</dd>
            <dt>Phase</dt><dd>{phaseLabel(latest)}</dd>
            <dt>Failure</dt><dd>{failure}</dd>
          </dl>
        </div>
        <div className="run-summary-block">
          <h3>Last good version</h3>
          <dl className="run-summary-facts">
            <dt>{lastGoodLabel}</dt><dd>{lastGood}</dd>
          </dl>
        </div>
        <div className="run-summary-block">
          <h3>Affected measures</h3>
          {affected.length > 0 ? (
            <ul className="run-affected">
              {affected.map((measure) => (
                <li key={measure.measure}><b>{measure.measure}</b> · {MEASURE_SHORT[measure.status] ?? measure.status}</li>
              ))}
            </ul>
          ) : (
            <p>{noAffectedMessage}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function Running({ run, now }) {
  const p = run.progress;
  const elapsed = (now - new Date(run.started_at).getTime()) / 1000;
  const silentMinutes = (now - new Date(p?.last_at ?? run.started_at).getTime()) / 60000;
  // Nothing has finished for a long time: the figures below would be a guess about a run that may not be moving.
  const stale = p?.phase === 'loading' && silentMinutes > STUCK_MINUTES;
  return (
    <>
      <p className="run-big">
        {p?.phase === 'building' ? 'Load finished. Building and checking the measures.'
          : stale ? 'Progress unavailable'
            : p?.percent === null || p?.percent === undefined ? 'Starting the load…' : `Load: about ${p.percent}% done`}
      </p>
      {p?.phase === 'loading' && !stale && p.percent !== null && (
        <progress max="100" value={p.percent} aria-label="Load progress, an estimate">{p.percent}%</progress>
      )}
      <dl className="run-facts">
        <dt>Running for</dt><dd>{duration(elapsed)}</dd>
        <dt>Requested by</dt><dd>{run.requested_by}</dd>
        <dt>Year</dt><dd>{run.year}</dd>
        {p?.phase === 'loading' && !stale && <><dt>Time left</dt><dd>{p.eta_seconds === null ? 'shown after the first few pieces are done' : `about ${duration(p.eta_seconds)}`}</dd></>}
        {p?.phase === 'loading' && <><dt>Tables finished</dt><dd>{p.tables_done} of {p.tables_total}</dd></>}
        {p?.phase === 'loading' && <><dt>Rows loaded</dt><dd>{count(p.rows_loaded)}</dd></>}
        {p?.last_table && <><dt>Last piece done</dt><dd>{p.last_table}{p.last_slice ? `, ${p.last_slice}` : ''} ({when(p.last_at)})</dd></>}
      </dl>
      {p?.phase === 'loading' && !stale && p.basis === 'previous-load' && <p>The percentage covers the load only, not the build that follows. It compares rows loaded so far with the last finished load, so it is an estimate.</p>}
      {p?.phase === 'loading' && !stale && p.basis === 'tables' && <p>The percentage covers the load only. This is the first load, so it only counts finished tables. A few tables hold most of the rows, so treat it as rough.</p>}
      {stale && (
        <p className="run-warn" role="alert">Nothing has finished for {duration(silentMinutes * 60)}, so there is no percentage or time left to show. A large table can take that long; if it goes on much longer the run may be stuck.</p>
      )}
      <MeasureProgress run={run} live />
    </>
  );
}

// A request that no task has picked up yet (task mode). The server fails it after 30 minutes if no task claims it.
function Queued({ run, now }) {
  const waited = (now - new Date(run.started_at).getTime()) / 1000;
  return (
    <>
      <p className="run-big">Waiting for a task to start the run</p>
      <dl className="run-facts">
        <dt>Requested</dt><dd>{when(run.started_at)} by {run.requested_by}</dd>
        <dt>Waiting for</dt><dd>{duration(waited)}</dd>
        <dt>Year</dt><dd>{run.year}</dd>
      </dl>
      <p>The run starts as soon as the task launcher picks it up. If nothing has picked it up after 30 minutes, the run is marked failed and the reason says so.</p>
      <MeasureProgress run={run} live />
    </>
  );
}

function Finished({ run }) {
  const seconds = run.finished_at ? (new Date(run.finished_at).getTime() - new Date(run.started_at).getTime()) / 1000 : null;
  return (
    <>
      <dl className="run-facts">
        <dt>Started</dt><dd>{when(run.started_at)} by {run.requested_by}</dd>
        <dt>Finished</dt><dd>{when(run.finished_at)} (took {duration(seconds)})</dd>
        <dt>Year</dt><dd>{run.year}</dd>
      </dl>
      {run.problem && <p role="alert" className="run-warn">{run.problem}</p>}
      {(run.measures?.length > 0 || run.planned_measures?.length > 0) && <MeasureProgress run={run} live={false} />}
    </>
  );
}

export default function RunPanel({ feeds = null }) {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [confirmingRebuild, setConfirmingRebuild] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(null); // { action: 'start' | 'rebuild', message }
  const startTrigger = useRef(null);
  const rebuildTrigger = useRef(null);
  const refocusStart = useRef(false);
  const refocusRebuild = useRef(false);
  const signature = useRef(null); // what the last answer said about the run in progress: a change resets the polling pace
  const failed = useRef(false);

  // After Cancel closes a confirmation, put focus back on the button that opened it.
  useEffect(() => {
    if (!confirming && refocusStart.current) {
      refocusStart.current = false;
      startTrigger.current?.focus();
    }
  }, [confirming]);
  useEffect(() => {
    if (!confirmingRebuild && refocusRebuild.current) {
      refocusRebuild.current = false;
      rebuildTrigger.current?.focus();
    }
  }, [confirmingRebuild]);

  const load = useCallback(async (signal) => {
    try {
      const response = await fetch(RUNS_URL, { signal, headers: { Accept: 'application/json' } });
      // Only admins may read runs. For anyone else the panel does not exist, rather than showing an error they cannot act on.
      if (response.status === 401 || response.status === 403 || response.status === 404) { setHidden(true); return; }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error?.message ?? `Request failed (${response.status})`);
      }
      const body = await response.json();
      if (!Array.isArray(body.value)) throw new Error('The service returned an invalid run list.');
      const live = body.value.find((r) => r.status === 'running' || r.status === 'queued');
      signature.current = live ? JSON.stringify([live.status, live.progress?.last_at, live.progress?.rows_loaded, live.progress?.phase, (live.measures ?? []).map((m) => `${m.measure}:${m.status}`).join(',')]) : null;
      failed.current = false;
      setRuns(body.value); setError(null); setNow(Date.now());
    } catch (failure) {
      failed.current = true;
      if (!signal?.aborted) setError(failure);
    }
  }, []);

  // Running or queued: the panel keeps asking, and a second run cannot be started.
  const running = runs?.some((r) => r.status === 'running' || r.status === 'queued') ?? false;
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);
  // While a run is going: ask again after 5 s; when nothing changed, or the service did not answer, wait twice as long each
  // time (up to a minute), and go back to 5 s as soon as something changes.
  useEffect(() => {
    if (!running) return undefined;
    const controller = new AbortController();
    let timer;
    let wait = POLL_MS;
    let seen = signature.current;
    const again = async () => {
      await load(controller.signal);
      if (controller.signal.aborted) return;
      wait = !failed.current && signature.current !== seen ? POLL_MS : Math.min(wait * 2, POLL_MAX_MS);
      seen = signature.current;
      timer = setTimeout(again, wait);
    };
    timer = setTimeout(again, wait);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [running, load]);

  async function submitRun(action, payload) {
    setStarting(true); setStartError(null);
    try {
      await actionWithCsrf(SERVICE, `${SERVICE}runNow`, payload);
      setConfirming(false); setConfirmingRebuild(false);
      await load();
    } catch (failure) {
      setStartError({
        action,
        message: failure.code === 'RunInProgress' || failure.status === 409
          ? 'A run is already going. Wait for it to finish.' : failure.message,
      });
      if (action === 'rebuild') refocusRebuild.current = true;
      else refocusStart.current = true;
      setConfirming(false); setConfirmingRebuild(false);
      await load();
    } finally {
      setStarting(false);
    }
  }
  const start = () => submitRun('start', {});
  const rebuild = () => submitRun('rebuild', { rebuild: true });

  if (hidden) {
    return (
      <>
        <style>{styles}</style>
        <section className="run-panel" aria-label="Run and publish unavailable">
          <p>Run &amp; publish, run history and progress are available to dashboard admins only. Your role can still use the data catalogue and any diagnostics the service allows.</p>
        </section>
      </>
    );
  }
  const latest = runs?.[0];
  const older = (runs ?? []).slice(1);
  return (
    <>
      <style>{styles}</style>
      <section className="run-panel" aria-label="Run now and progress">
        <div className="run-panel-head">
          <div>
            <p className="run-eyebrow">ADMIN · LOAD AND PUBLISH</p>
            <h2>Latest run</h2>
          </div>
        </div>
        <RunOutcome runs={runs} feeds={feeds} />
        <div className="run-panel-actions">
          {!confirming && !confirmingRebuild && <button ref={startTrigger} type="button" className="run-primary" disabled={running || starting || !runs} onClick={() => setConfirming(true)}>Start run now</button>}
          {!confirming && !confirmingRebuild && (
            <button ref={rebuildTrigger} type="button" disabled={running || starting || !runs}
              onClick={() => setConfirmingRebuild(true)}>Rebuild &amp; republish</button>
          )}
          <button type="button" onClick={() => load()}>Refresh</button>
        </div>
        {confirming && (
          <div className="run-confirm" role="group" aria-label="Confirm starting a run"
            onKeyDown={(event) => { if (event.key === 'Escape' && !starting) { refocusStart.current = true; setConfirming(false); } }}>
            <p>This loads the whole year from SAP QAS, rebuilds every measure and publishes the ones whose totals match. It takes about 40 minutes and only one run can go at a time.</p>
            <button type="button" className="run-primary" autoFocus disabled={starting} onClick={start}>{starting ? 'Starting…' : 'Yes, start the run'}</button>
            <button type="button" disabled={starting} onClick={() => { refocusStart.current = true; setConfirming(false); }}>Cancel</button>
          </div>
        )}
        {confirmingRebuild && (
          <div className="run-confirm" role="group" aria-label="Confirm rebuilding and republishing"
            onKeyDown={(event) => { if (event.key === 'Escape' && !starting) { refocusRebuild.current = true; setConfirmingRebuild(false); } }}>
            <p>This rebuilds the measures that need it from the load already kept in the dashboard, without reading SAP again. Measures whose totals match are republished; the others keep their last good version. It takes a while, and only one run can go at a time.</p>
            <button type="button" className="run-primary" autoFocus disabled={starting} onClick={rebuild}>{starting ? 'Starting…' : 'Yes, rebuild and republish'}</button>
            <button type="button" disabled={starting} onClick={() => { refocusRebuild.current = true; setConfirmingRebuild(false); }}>Cancel</button>
          </div>
        )}
        {startError && (
          <p role="alert" className="run-warn">
            {startError.action === 'rebuild' ? 'Could not start the rebuild: ' : 'Could not start the run: '}{startError.message}
          </p>
        )}
        {error && <p role="alert" className="run-warn">Run status could not be read: {noStop(error.message)}. It will keep trying while a run is going.</p>}
        {!runs && !error && <p role="status">Loading run status…</p>}
        {latest && (
          <div className="run-current">
            {latest.status === 'running' ? <Running run={latest} now={now} /> : latest.status === 'queued' ? <Queued run={latest} now={now} /> : <Finished run={latest} />}
          </div>
        )}
        {older.length > 0 && (
          <details>
            <summary>Earlier runs ({older.length})</summary>
            <div className="run-table-wrap" role="region" aria-label="Earlier runs table" tabIndex="0">
              <table className="run-table">
                <caption className="visually-hidden">Earlier runs, newest first</caption>
                <thead><tr><th scope="col">Started</th><th scope="col">Result</th><th scope="col">By</th><th scope="col">Note</th></tr></thead>
                <tbody>{older.map((r) => (
                  <tr key={r.run_id}><th scope="row">{when(r.started_at)}</th><td>{RUN_STATUS[r.status] ?? r.status}</td><td>{r.requested_by}</td><td>{r.problem || '–'}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </details>
        )}
      </section>
    </>
  );
}
