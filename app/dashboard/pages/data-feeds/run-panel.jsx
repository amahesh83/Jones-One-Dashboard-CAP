import { useCallback, useEffect, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';

const RUNS_URL = 'odata/v4/run/runs()';
const SERVICE = 'odata/v4/run/';
const POLL_MS = 5000;
const POLL_MAX_MS = 60000;
const STUCK_MINUTES = 10;

const styles = `
.run-panel { min-width: 0; margin: 0 0 18px; padding: 15px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); color: var(--text); }
.run-panel h2 { margin: 0 0 4px; font-size: 18px; }
.run-panel p { margin: 6px 0; color: var(--text-muted-strong); font-size: 13px; line-height: 1.55; }
.run-panel .run-eyebrow { margin: 0 0 5px; color: var(--accent); font-size: 11px; font-weight: 750; letter-spacing: .1em; }
.run-panel-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.run-panel button { min-height: 36px; padding: 6px 12px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--surface); color: var(--text); cursor: pointer; font: inherit; font-weight: 650; }
.run-panel button[disabled] { cursor: not-allowed; opacity: .55; }
.run-panel button:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.run-panel .run-confirm { margin: 10px 0; padding: 11px; border: 1px solid var(--amber); border-radius: 9px; background: var(--warning-bg); color: var(--status-text); }
.run-panel .run-confirm p { color: var(--status-text); }
.run-panel .run-confirm button + button { margin-left: 8px; }
.run-panel progress { display: block; width: 100%; height: 16px; margin: 8px 0 4px; accent-color: var(--accent); }
.run-panel p.run-big { margin: 6px 0 0; font-size: 20px; font-weight: 750; color: var(--text); }
.run-facts { display: grid; grid-template-columns: max-content 1fr; gap: 3px 14px; margin: 8px 0; font-size: 13px; }
.run-facts dt { color: var(--text-muted-strong); }
.run-facts dd { margin: 0; color: var(--text); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.run-tag { display: inline-block; padding: 3px 8px; border: 1px solid var(--line-strong); border-radius: 999px; font-size: 11px; font-weight: 700; }
.run-tag-published, .run-tag-canary { border-color: var(--teal); background: var(--surface-soft); }
.run-tag-partial, .run-tag-running, .run-tag-queued { border-color: var(--amber); background: var(--warning-bg); color: var(--status-text); }
.run-tag-failed { border-color: var(--error-text); color: var(--error-text); }
.run-panel .run-warn { color: var(--error-text); font-weight: 650; }
.run-table-wrap:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 60%, transparent); outline-offset: 3px; }
.run-table-wrap { max-width: 100%; overflow-x: auto; border: 1px solid var(--line); border-radius: 9px; margin-top: 8px; }
.run-table { width: 100%; border-collapse: collapse; font-size: 12px; color: var(--text); }
.run-table th, .run-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
.run-table thead th { background: var(--surface-soft); color: var(--text-muted-strong); font-size: 11px; }
.run-table tbody tr:last-child th, .run-table tbody tr:last-child td { border-bottom: 0; }
.run-measure-counts { font-weight: 650; color: var(--text); }
.run-panel .run-measure-note { margin: 4px 0 0; }
.run-panel progress.run-measure-progress { margin: 4px 0 8px; }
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

// Per-measure detail from `runs()`. What the payload actually carries: `measures` holds one row per
// measure the server has already persisted, which happens when that measure finishes, and `progress`
// describes the load/build phase. There is no planned-measures list, no planned total and no
// current-measure field in RunRow, so a measures percentage is only calculable when the returned
// list contains not-yet-final rows itself: then its length is the planned total for that payload
// and done/total is honest. When every returned row is already final (or there are none yet) the
// planned total is unknown from this payload, so we show the finished count and say so plainly
// instead of inventing a denominator.
function MeasureProgress({ run, live }) {
  const measures = Array.isArray(run.measures) ? run.measures : [];
  const counts = measureCounts(measures);
  const total = measures.length;
  const percent = total > 0 && counts.done < total ? Math.round((counts.done / total) * 100) : null;
  const activity = activityText(run);
  const liveLine = percent !== null
    ? `Measure progress: ${counts.done} of ${total} finished (${percent}%).${activity ? ` ${activity}` : ''}`
    : total > 0 && run.status !== 'published' && run.status !== 'partial' && run.status !== 'failed' && run.status !== 'canary'
      ? `Measure progress: ${counts.done} finished so far. The service does not report how many measures are planned, so no measure percentage can be calculated from this payload.${activity ? ` ${activity}` : ''}`
      : `Measure progress: no measures have finished yet.${activity ? ` ${activity}` : ''}`;
  const finalLine = `Final counts: ${counts.published} published, ${counts.buildFailed} build failed, ${counts.notPublished} not published, ${counts.publishRefused} publish refused${counts.skipped ? `, ${counts.skipped} skipped` : ''}.`;
  return (
    <>
      {live
        ? <p className="run-measure-counts" aria-live="polite">{liveLine}</p>
        : <p className="run-measure-counts">{finalLine}</p>}
      {live && percent !== null && (
        <progress className="run-measure-progress" max="100" value={percent} aria-label="Measure progress">{percent}%</progress>
      )}
      {live && percent !== null && <p className="run-measure-note">Percentage: measures with a final result divided by the measures returned for this run.</p>}
      {measures.length > 0 && (
        <div className="run-table-wrap" role="region" aria-label="Run measures" tabIndex="0">
          <table className="run-table">
            <caption className="visually-hidden">{live ? 'Live result for each measure in the latest run' : 'What happened to each measure in the latest run'}</caption>
            <thead><tr><th scope="col">Measure</th><th scope="col">Result</th><th scope="col">Version</th><th scope="col">Why</th></tr></thead>
            <tbody>{measures.map((m) => (
              <tr key={m.measure}>
                <th scope="row">{m.measure}</th>
                <td>{MEASURE_STATUS[m.status] ?? m.status}</td>
                <td>{m.version ?? '–'}</td>
                <td>{live ? shortProblem(m.problem) : m.problem || '–'}</td>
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

const when = (value) => (value ? new Date(value).toLocaleString() : 'not yet');
const count = (value) => (typeof value === 'number' ? value.toLocaleString() : 'not available');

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
      {run.measures?.length > 0 && <MeasureProgress run={run} live={false} />}
    </>
  );
}

export default function RunPanel() {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [hidden, setHidden] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [confirming, setConfirming] = useState(false);
  const [confirmingRebuild, setConfirmingRebuild] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState(null); // { action: 'start' | 'rebuild', message }
  const rebuildTrigger = useRef(null);
  const refocusRebuild = useRef(false);
  const signature = useRef(null); // what the last answer said about the run in progress: a change resets the polling pace
  const failed = useRef(false);

  // After Cancel closes the rebuild confirm, put focus back on the button that opened it.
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
      setConfirming(false); setConfirmingRebuild(false);
      await load();
    } finally {
      setStarting(false);
    }
  }
  const start = () => submitRun('start', {});
  const rebuild = () => submitRun('rebuild', { rebuild: true });

  if (hidden) return null;
  const latest = runs?.[0];
  const older = (runs ?? []).slice(1, 6);
  return (
    <>
      <style>{styles}</style>
      <section className="run-panel" aria-label="Run now and progress">
        <div className="run-panel-head">
          <div>
            <p className="run-eyebrow">ADMIN · LOAD AND PUBLISH</p>
            <h2>Latest run</h2>
          </div>
          <div>
            {!confirming && !confirmingRebuild && <button type="button" disabled={running || starting || !runs} onClick={() => setConfirming(true)}>Start run now</button>}
            {!confirming && !confirmingRebuild && (
              <button ref={rebuildTrigger} type="button" disabled={running || starting || !runs}
                onClick={() => setConfirmingRebuild(true)}>Rebuild &amp; republish</button>
            )}
            {' '}<button type="button" onClick={() => load()}>Refresh</button>
          </div>
        </div>
        {confirming && (
          <div className="run-confirm" role="group" aria-label="Confirm starting a run">
            <p>This loads the whole year from SAP QAS, rebuilds every measure and publishes the ones whose totals match. It takes about 40 minutes and only one run can go at a time.</p>
            <button type="button" disabled={starting} onClick={start}>{starting ? 'Starting…' : 'Yes, start the run'}</button>
            <button type="button" disabled={starting} onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
        {confirmingRebuild && (
          <div className="run-confirm" role="group" aria-label="Confirm rebuilding and republishing">
            <p>This rebuilds the measures that need it from the load already kept in the dashboard, without reading SAP again. Measures whose totals match are republished; the others keep their last good version. It takes a while, and only one run can go at a time.</p>
            <button type="button" autoFocus disabled={starting} onClick={rebuild}>{starting ? 'Starting…' : 'Yes, rebuild and republish'}</button>
            <button type="button" disabled={starting} onClick={() => { refocusRebuild.current = true; setConfirmingRebuild(false); }}>Cancel</button>
          </div>
        )}
        {startError && (
          <p role="alert" className="run-warn">
            {startError.action === 'rebuild' ? 'Could not start the rebuild: ' : 'Could not start the run: '}{startError.message}
          </p>
        )}
        {error && <p role="alert" className="run-warn">Run status could not be read: {error.message}. It will keep trying while a run is going.</p>}
        {!runs && !error && <p role="status">Loading run status…</p>}
        {runs && !latest && <p role="status">No run has been started yet.</p>}
        {latest && (
          <>
            <p><span className={`run-tag run-tag-${latest.status}`}>{RUN_STATUS[latest.status] ?? latest.status}</span></p>
            {latest.status === 'running' ? <Running run={latest} now={now} /> : latest.status === 'queued' ? <Queued run={latest} now={now} /> : <Finished run={latest} />}
          </>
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
