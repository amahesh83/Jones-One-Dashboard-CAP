import { useEffect, useRef, useState } from 'react';
import { actionWithCsrf, text } from '../../api.js';
import { resolveTabTarget } from '../../focus-trap.js';
import styles from './styles.js';
import { dated } from '../../date-format.js';
import { noStop } from '../../sentence.js';

const SERVICE = 'odata/v4/snapshots/';

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function flag(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return 'Not available';
}

function eligibility(row) {
  if (row.can_roll_back === true) {
    const targets = Array.isArray(row.rollback_targets) ? row.rollback_targets.length : null;
    return targets === null ? 'Recovery target available' : `Recovery target available (${targets})`;
  }
  if (row.can_roll_back === false) return 'No earlier version';
  return 'Not available';
}

function rollbackTarget(row) {
  const target = row?.rollback_targets?.[0];
  return row?.can_roll_back === true && Number.isSafeInteger(row.live_version) && row.live_version > 0
    && Array.isArray(row.rollback_targets) && Number.isSafeInteger(target) && target > 0
    && target < row.live_version && target === row.previous_version ? target : null;
}

// The version the last rollback left, when the service offers to publish it again.
function republishTarget(row) {
  const target = row?.republish_version;
  return Number.isSafeInteger(row?.live_version) && row.live_version > 0
    && Number.isSafeInteger(target) && target > row.live_version ? target : null;
}

const ACTIONS = {
  rollback: {
    action: 'rollbackMeasure', target: rollbackTarget,
    changed: 'The snapshot changed. No rollback was sent. Review the refreshed versions and confirm again.',
    done: (measure, from, to) => `The service rolled back ${measure} from version ${from} to ${to}. Check the refreshed overview for the current live version.`,
    unchecked: 'Could not recheck the snapshot. No rollback was sent.',
    refused: 'The rollback was not applied.',
    unknown: 'Could not confirm the rollback result. Check the refreshed overview before trying again.',
  },
  republish: {
    action: 'republishMeasure', target: republishTarget,
    changed: 'The snapshot changed. Nothing was published. Review the refreshed versions and confirm again.',
    done: (measure, from, to) => `The service published ${measure} again, from version ${from} to ${to}. Check the refreshed overview for the current live version.`,
    unchecked: 'Could not recheck the snapshot. Nothing was published.',
    refused: 'The version was not published again.',
    unknown: 'Could not confirm whether the version was published. Check the refreshed overview before trying again.',
  },
};

// A 4xx answer is the service refusing: nothing changed, and its reason is shown.
// Anything else after sending is a lost answer, where nobody knows the result.
function failureText(words, error) {
  if (!(error.status >= 400 && error.status < 500) || error.status === 408) return words.unknown;
  const reason = error.refusalReason || (error.status === 401 || error.status === 403 ? error.message : '');
  return [words.refused, reason && `The service said: ${reason.replace(/\.$/, '')}.`, 'Review the refreshed versions before trying again.']
    .filter(Boolean).join(' ');
}

async function readRows(url, signal, label) {
  const response = await fetch(url, { signal, cache: 'no-store' });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error?.message ?? `${label} request failed (${response.status})`);
  }
  const result = await response.json();
  if (!Array.isArray(result.value)) throw new Error(`The service returned an invalid ${label.toLowerCase()} response.`);
  return result.value;
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function OverviewTable({ rows, selected, onSelect, onAction }) {
  if (!rows.length) {
    return <p className="snapshots-status" role="status">Not loaded yet. The service returned no published-version rows.</p>;
  }
  return (
    <>
      <p className="snapshots-hint">One row is shown for each measure with a published snapshot.</p>
      <div className="table-wrap snapshots-table-wrap" role="region" aria-label="Snapshot overview table" tabIndex="0" onKeyDown={scrollTable}>
        <table className="data-table snapshots-table">
          <caption className="visually-hidden">Published measure snapshots and their live version timestamps</caption>
          <thead><tr>
            <th scope="col">Measure</th>
            <th scope="col">Live version</th>
            <th scope="col">Previous</th>
            <th scope="col">Live since</th>
            <th scope="col">Eligibility</th>
            <th scope="col">History</th>
            <th scope="col">Actions</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.measure}>
              <th scope="row">{display(row.measure)}</th>
              <td>{display(row.live_version)}</td>
              <td>{display(row.previous_version)}</td>
              <td>{display(dated(row.live_since))}</td>
              <td>{eligibility(row)}</td>
              <td><button type="button" className="btn" aria-expanded={selected === row.measure}
                onClick={() => onSelect(row.measure)}>
                {selected === row.measure ? 'Hide' : 'View'} versions for {display(row.measure)}
              </button></td>
              <td><div className="snapshots-actions">
                {rollbackTarget(row) !== null
                  && <button type="button" className="btn" onClick={() => onAction('rollback', {
                    measure: row.measure, expected_live_version: row.live_version, expected_target_version: rollbackTarget(row),
                  })}>Roll back {display(row.measure)} to version {rollbackTarget(row)}</button>}
                {republishTarget(row) !== null
                  && <button type="button" className="btn" onClick={() => onAction('republish', {
                    measure: row.measure, expected_live_version: row.live_version, expected_target_version: republishTarget(row),
                  })}>Publish {display(row.measure)} version {republishTarget(row)} again</button>}
                {rollbackTarget(row) === null && republishTarget(row) === null && 'Not available'}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function VersionTable({ rows, measure, liveVersion }) {
  if (!rows.length) {
    return <p className="snapshots-status" role="status">The service returned no version rows for {display(measure)}.</p>;
  }
  const currentLive = (row) => {
    if (liveVersion === null || liveVersion === undefined) return 'Not available';
    const sameVersion = String(row.version) === String(liveVersion);
    if (sameVersion && row.is_live === true) return 'Yes';
    if (!sameVersion && row.is_live === false) return 'No';
    return 'Not available';
  };
  return (
    <>
      <p className="snapshots-hint">Newest versions returned for this measure · up to 20 rows.</p>
      <div className="table-wrap snapshots-table-wrap" role="region" aria-label={`${measure} version history table`} tabIndex="0" onKeyDown={scrollTable}>
        <table className="data-table snapshots-table">
          <caption className="visually-hidden">Snapshot version status, problem group names, timestamps and live state</caption>
          <thead><tr>
            <th scope="col">Version</th>
            <th scope="col">Status</th>
            <th scope="col">Problem groups</th>
            <th scope="col">Staged at</th>
            <th scope="col">Data loaded at</th>
            <th scope="col">Current live</th>
            <th scope="col">Previous</th>
            <th scope="col">Recovery target</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={`${row.measure}|${row.version}`}>
              <th scope="row">{display(row.version)}</th>
              <td>
                <span className="snapshots-status-pill">
                  <span className={`dot ${row.status === 'checked' ? 'good' : row.status === 'failed' ? 'bad' : ''}`} aria-hidden="true" />
                  {display(row.status)}
                </span>
              </td>
              <td>{display(row.problem)}</td>
              <td>{display(dated(row.staged_at))}</td>
              <td>{display(dated(row.loaded_at))}</td>
              <td>{currentLive(row)}</td>
              <td>{flag(row.is_previous)}</td>
              <td>{flag(row.is_rollback_target)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Page() {
  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState(null);
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState(null);
  const [versions, setVersions] = useState(null);
  const [versionsError, setVersionsError] = useState(null);
  const [versionsReload, setVersionsReload] = useState(0);
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const dialog = useRef(null);
  const overviewTitle = useRef(null);
  const inFlight = useRef(false);
  const refocus = useRef(false);

  useEffect(() => {
    if (confirmation && !dialog.current.open) dialog.current.showModal();
    if (!confirmation && dialog.current.open) {
      dialog.current.close();
      if (refocus.current) overviewTitle.current?.focus();
      refocus.current = false;
    }
  }, [confirmation]);

  useEffect(() => {
    if (!confirmation) return undefined;
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.key !== 'Tab') return;
      const node = dialog.current;
      if (!node?.open) return;
      const action = resolveTabTarget(node, document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== document.activeElement) action.target.focus?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmation]);

  useEffect(() => {
    const controller = new AbortController();
    setOverview(null);
    setOverviewError(null);
    readRows(`${SERVICE}overview()`, controller.signal, 'Overview')
      .then((rows) => { if (!controller.signal.aborted) setOverview(rows); })
      .catch((error) => { if (!controller.signal.aborted) setOverviewError(error); });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!selected) return undefined;
    const controller = new AbortController();
    setVersions(null);
    setVersionsError(null);
    readRows(`${SERVICE}versions(measure=${text(selected)})`, controller.signal, 'Version history')
      .then((rows) => { if (!controller.signal.aborted) setVersions(rows); })
      .catch((error) => { if (!controller.signal.aborted) setVersionsError(error); });
    return () => controller.abort();
  }, [selected, versionsReload]);

  function selectMeasure(measure) {
    setVersions(null);
    setVersionsError(null);
    setSelected((current) => current === measure ? null : measure);
  }

  function refreshSnapshot() {
    setOverview(null);
    setOverviewError(null);
    setVersions(null);
    setVersionsError(null);
    setReload((value) => value + 1);
    if (selected) setVersionsReload((value) => value + 1);
  }

  async function confirmAction() {
    if (!confirmation || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setResult(null);
    let actionStarted = false;
    const { kind, pair } = confirmation;
    const { measure } = pair;
    const words = ACTIONS[kind];
    try {
      const rows = await readRows(`${SERVICE}overview()`, undefined, 'Overview');
      const current = rows.find((row) => row.measure === measure);
      if (current?.live_version !== pair.expected_live_version
        || words.target(current) !== pair.expected_target_version) {
        setResult({ error: words.changed });
        return;
      }
      actionStarted = true;
      const response = await actionWithCsrf(SERVICE, `${SERVICE}${words.action}`, pair, { keepRefusalReason: true });
      if (response.status !== 204) throw new Error('The service returned an unexpected response.');
      setResult({ message: words.done(measure, pair.expected_live_version, pair.expected_target_version) });
    } catch (error) {
      setResult({ error: actionStarted ? failureText(words, error) : words.unchecked });
    } finally {
      refocus.current = true;
      setConfirmation(null);
      refreshSnapshot();
      setBusy(false);
      inFlight.current = false;
    }
  }

  function cancelRollback(event) {
    event.preventDefault();
    if (!inFlight.current) setConfirmation(null);
  }

  return (
    <>
      <style>{styles}</style>
      <section className="snapshots-page" aria-label="Snapshots history">
        <header className="page-head snapshots-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Snapshots</h1>
            <p>Admin-only snapshot history. Published versions per measure.</p>
          </div>
        </header>
        <section className="panel snapshots-intro" aria-label="Snapshot history notes">
          <p>This history is global. Dashboard company and posting-date selections do not filter these results.</p>
          <p>The service shows version status and timestamps only. Problem details contain group names, not amounts. “Checked” and “Failed” are service status labels, not SAP or Finance certification.</p>
          <p><strong>Rollback:</strong> Move a measure back one version without deleting its history. The service checks the two versions you confirm. After a rollback, “Publish again” returns to the newer version until another one is published.</p>
        </section>

        <section className="panel snapshots-section" aria-labelledby="snapshots-overview-title">
          <div className="snapshots-section-heading">
            <div>
              <h2 ref={overviewTitle} id="snapshots-overview-title" tabIndex={-1}>Published snapshots</h2>
              <p className="snapshots-hint">Inspect the last check, previous version and recovery eligibility for each measure.</p>
            </div>
            {overview && <button type="button" className="btn" onClick={refreshSnapshot}>Refresh overview</button>}
          </div>
          {overviewError && <p className="snapshots-error" role="alert">
            Snapshot overview could not be loaded: {noStop(overviewError.message)}.{' '}
            <button type="button" className="btn" onClick={() => setReload((value) => value + 1)}>Retry</button>
          </p>}
          {!overview && !overviewError && <p className="snapshots-status" role="status">Loading snapshot overview…</p>}
          {result?.error && <p className="snapshots-error" role="alert">{result.error}</p>}
          {result?.message && <p className="snapshots-status" role="status">{result.message}</p>}
          {overview && <OverviewTable rows={overview} selected={selected} onSelect={selectMeasure}
            onAction={(kind, pair) => { setResult(null); setConfirmation({ kind, pair }); }} />}
        </section>

        {selected && <section className="panel snapshots-section snapshots-history" aria-labelledby="snapshots-history-title">
          <div className="snapshots-section-heading">
            <div>
              <h2 id="snapshots-history-title">{selected} version history</h2>
              <p className="snapshots-hint">Recovery candidates reflect the recovery window set in Admin settings.</p>
            </div>
            <button type="button" className="btn" onClick={refreshSnapshot}>Refresh history</button>
          </div>
          {versionsError && <p className="snapshots-error" role="alert">
            Version history could not be loaded: {noStop(versionsError.message)}.{' '}
            <button type="button" className="btn" onClick={() => setVersionsReload((value) => value + 1)}>Retry</button>
          </p>}
          {!versions && !versionsError && <p className="snapshots-status" role="status">Loading version history…</p>}
          {versions && <VersionTable rows={versions} measure={selected}
            liveVersion={overview?.find((row) => row.measure === selected)?.live_version} />}
        </section>}

        <dialog ref={dialog} className="snapshots-rollback-dialog" onCancel={cancelRollback}
          aria-labelledby="snapshots-rollback-title" aria-describedby="snapshots-rollback-description">
          {confirmation && <>
            <h2 id="snapshots-rollback-title">Confirm {confirmation.kind === 'rollback' ? 'rollback' : 'publishing again'} for {display(confirmation.pair.measure)}</h2>
            <p id="snapshots-rollback-description">Move the live version from <strong>{confirmation.pair.expected_live_version}</strong> to{' '}
              <strong>{confirmation.pair.expected_target_version}</strong>. No versions will be deleted.</p>
            {busy && <p className="snapshots-status" role="status">Submitting {confirmation.kind === 'rollback' ? 'rollback' : 'publication'}…</p>}
            <div className="snapshots-dialog-actions">
              <button className="btn" type="button" autoFocus disabled={busy} onClick={cancelRollback}>Cancel</button>
              <button className="btn" type="button" disabled={busy} onClick={confirmAction}>Confirm {confirmation.kind === 'rollback' ? 'rollback' : 'publish'}</button>
            </div>
          </>}
        </dialog>
      </section>
    </>
  );
}

export default { id: 'snapshots', title: 'Snapshots', order: 100, area: null, kind: 'admin', Page };
