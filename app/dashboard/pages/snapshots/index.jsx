import { useEffect, useRef, useState } from 'react';
import { actionWithCsrf, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/snapshots/';

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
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

function OverviewTable({ rows, selected, onSelect, onRollback, rollbackBusy }) {
  if (!rows.length) {
    return <p className="snapshots-status" role="status">No published measure snapshots are available. The service returned no published-version rows.</p>;
  }
  return (
    <>
      <p className="snapshots-hint">One row is shown for each measure with a published snapshot.</p>
      <div className="snapshots-table-wrap" role="region" aria-label="Snapshot overview table" tabIndex="0" onKeyDown={scrollTable}>
        <table className="snapshots-table">
          <caption className="visually-hidden">Published measure snapshots and their live version timestamps</caption>
          <thead><tr>
            <th scope="col">Measure</th><th scope="col">Live version</th><th scope="col">Live since</th><th scope="col">History</th><th scope="col">Actions</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.measure}>
              <th scope="row">{display(row.measure)}</th>
              <td>{display(row.live_version)}</td>
              <td>{display(row.live_since)}</td>
              <td><button type="button" aria-expanded={selected === row.measure}
                onClick={() => onSelect(row.measure)}>
                {selected === row.measure ? 'Hide' : 'View'} versions for {display(row.measure)}
              </button></td>
              <td>{row.can_roll_back === true && Array.isArray(row.rollback_targets) && row.rollback_targets.length > 0
                && row.live_version !== null && row.live_version !== undefined
                ? <button type="button" disabled={rollbackBusy}
                  onClick={(event) => onRollback(row, event.currentTarget)}>
                  Rollback {display(row.measure)} to version {display(row.rollback_targets[0])}
                </button> : <span>{row.can_roll_back === true ? 'Target unavailable' : 'Not eligible'}</span>}</td>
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
      <div className="snapshots-table-wrap" role="region" aria-label={`${measure} version history table`} tabIndex="0" onKeyDown={scrollTable}>
        <table className="snapshots-table">
          <caption className="visually-hidden">Snapshot version status, problem group names, timestamps and live state</caption>
          <thead><tr>
            <th scope="col">Version</th><th scope="col">Status</th><th scope="col">Problem groups</th>
            <th scope="col">Staged at</th><th scope="col">Data loaded at</th><th scope="col">Current live</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={`${row.measure}|${row.version}`}>
              <th scope="row">{display(row.version)}</th>
              <td><span className={`snapshots-status-tag snapshots-status-${row.status === 'checked' ? 'checked' : row.status === 'failed' ? 'failed' : 'unknown'}`}>
                {display(row.status)}
              </span></td>
              <td>{display(row.problem)}</td>
              <td>{display(row.staged_at)}</td>
              <td>{display(row.loaded_at)}</td>
              <td>{currentLive(row)}</td>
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
  const [rollback, setRollback] = useState(null);
  const [rollbackBusy, setRollbackBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState(null);
  const [actionError, setActionError] = useState(null);
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (rollback && !dialog.open) dialog.showModal();
    else if (!rollback && dialog.open) dialog.close();
  }, [rollback]);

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

  async function confirmRollback() {
    if (!rollback || rollbackBusy) return;
    const request = rollback;
    setRollbackBusy(true);
    setActionMessage(null);
    setActionError(null);
    let actionStarted = false;
    try {
      const currentRows = await readRows(`${SERVICE}overview()`, undefined, 'Overview');
      const current = currentRows.find((row) => row.measure === request.measure);
      const currentTarget = current?.rollback_targets?.[0];
      if (current?.can_roll_back !== true
        || String(current.live_version) !== String(request.liveVersion)
        || String(currentTarget) !== String(request.target)) {
        const currentPair = current
          ? `${display(current.live_version)} → ${display(currentTarget)}`
          : 'unavailable';
        setActionError(`The confirmed rollback target for ${request.measure} changed. Current service target: ${currentPair}. No rollback was sent; review the refreshed snapshot and confirm again.`);
        return;
      }
      actionStarted = true;
      await actionWithCsrf(SERVICE, `${SERVICE}rollbackMeasure`, { measure: request.measure });
      setActionMessage(`Rollback action succeeded for ${request.measure}. The service accepted a one-step rollback request after the displayed target was rechecked. Refreshing snapshot overview and version history to show the current live version.`);
    } catch (error) {
      const prefix = !actionStarted
        ? `The current rollback target for ${request.measure} could not be verified. No rollback was sent.`
        : error.status === 409
          ? `Rollback for ${request.measure} was refused because the snapshot changed or no earlier target is available.`
          : `Rollback for ${request.measure} failed.`;
      setActionError(`${prefix} ${error.message}`);
    } finally {
      setRollback(null);
      refreshSnapshot();
      setRollbackBusy(false);
    }
  }

  function requestRollback(row) {
    if (row.can_roll_back !== true || !Array.isArray(row.rollback_targets) || !row.rollback_targets.length
      || row.live_version === null || row.live_version === undefined || rollbackBusy) return;
    setActionMessage(null);
    setActionError(null);
    setRollback({ measure: row.measure, liveVersion: row.live_version, target: row.rollback_targets[0] });
  }

  function cancelRollback(event) {
    event.preventDefault();
    if (!rollbackBusy) setRollback(null);
  }

  return (
    <>
      <style>{styles}</style>
      <section className="snapshots-page" aria-label="Snapshots history">
        <header className="snapshots-intro">
          <p className="snapshots-eyebrow">ADMIN HISTORY</p>
          <p className="snapshots-admin-label">Admin-only snapshot history · controlled rollback</p>
          <p>This history is global. Dashboard company and posting-date selections do not filter these results.</p>
          <p>The service shows version status and timestamps only. Problem details contain group names, not amounts. “Checked” and “Failed” are service status labels, not SAP or Finance certification.</p>
          <p>Rollback moves the live pointer back one service-declared step. It does not delete versions or their history.</p>
        </header>

        <section className="snapshots-section" aria-labelledby="snapshots-overview-title">
          <div className="snapshots-section-heading"><h2 id="snapshots-overview-title">Published snapshots</h2>
            {overview && <button type="button" onClick={refreshSnapshot}>Refresh overview</button>}
          </div>
          {actionMessage && <p className="snapshots-status" role="status">{actionMessage}</p>}
          {actionError && <p className="snapshots-error" role="alert">{actionError}</p>}
          {overviewError && <p className="snapshots-error" role="alert">
            Snapshot overview could not be loaded: {overviewError.message}.{' '}
            <button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button>
          </p>}
          {!overview && !overviewError && <p className="snapshots-status" role="status">Loading snapshot overview…</p>}
          {overview && <OverviewTable rows={overview} selected={selected} onSelect={selectMeasure}
            onRollback={requestRollback} rollbackBusy={rollbackBusy} />}
        </section>

        {selected && <section className="snapshots-section snapshots-history" aria-labelledby="snapshots-history-title">
          <div className="snapshots-section-heading"><h2 id="snapshots-history-title">{selected} version history</h2>
            <button type="button" onClick={refreshSnapshot}>Refresh history</button>
          </div>
          {versionsError && <p className="snapshots-error" role="alert">
            Version history could not be loaded: {versionsError.message}.{' '}
            <button type="button" onClick={() => setVersionsReload((value) => value + 1)}>Retry</button>
          </p>}
          {!versions && !versionsError && <p className="snapshots-status" role="status">Loading version history…</p>}
          {versions && <VersionTable rows={versions} measure={selected}
            liveVersion={overview?.find((row) => row.measure === selected)?.live_version} />}
        </section>}
        <dialog ref={dialogRef} className="snapshots-rollback-dialog"
          aria-labelledby="snapshots-rollback-title" aria-describedby="snapshots-rollback-description"
          onCancel={cancelRollback}>
          {rollback && <>
            <h2 id="snapshots-rollback-title">Confirm rollback for {display(rollback.measure)}</h2>
            <div id="snapshots-rollback-description">
              <p>Current live version: <strong>{display(rollback.liveVersion)}</strong></p>
              <p>Next rollback target: <strong>{display(rollback.target)}</strong></p>
              <p>This moves the live pointer one step back. It does not delete versions or their history.</p>
              <p>The page rechecks both versions immediately before sending. The service accepts only the measure, so a publication racing after that check cannot be bound to this confirmation.</p>
            </div>
            {rollbackBusy && <p className="snapshots-status" role="status">Submitting rollback…</p>}
            <div className="snapshots-dialog-actions">
              <button type="button" autoFocus disabled={rollbackBusy} onClick={() => setRollback(null)}>Cancel</button>
              <button type="button" disabled={rollbackBusy} onClick={confirmRollback}>
                {rollbackBusy ? 'Submitting…' : 'Confirm rollback'}
              </button>
            </div>
          </>}
        </dialog>
      </section>
    </>
  );
}

export default { id: 'snapshots', title: 'Snapshots', order: 100, Page };
