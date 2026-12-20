import { useEffect, useState } from 'react';
import { text } from '../../api.js';
import styles from './styles.js';
import { UpcomingBadge } from '../../upcoming.jsx';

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

async function readRows(url, signal, label) {
  const response = await fetch(url, { signal });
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

function OverviewTable({ rows, selected, onSelect }) {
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
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.measure}>
              <th scope="row">{display(row.measure)}</th>
              <td>{display(row.live_version)}</td>
              <td>{display(row.previous_version)}</td>
              <td>{display(row.live_since)}</td>
              <td>{eligibility(row)}</td>
              <td><button type="button" className="btn" aria-expanded={selected === row.measure}
                onClick={() => onSelect(row.measure)}>
                {selected === row.measure ? 'Hide' : 'View'} versions for {display(row.measure)}
              </button></td>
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
      <p className="snapshots-hint">Newest versions returned for this measure · up to 20 rows. Read-only: no rollback action can be invoked here.</p>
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
              <td>{display(row.staged_at)}</td>
              <td>{display(row.loaded_at)}</td>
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

  return (
    <>
      <style>{styles}</style>
      <section className="snapshots-page" aria-label="Snapshots history">
        <header className="page-head snapshots-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Snapshots</h1>
            <p>Admin-only snapshot history · read-only. Published versions per measure.</p>
          </div>
        </header>
        <section className="panel snapshots-intro" aria-label="Snapshot history notes">
          <p>This history is global. Dashboard company and posting-date selections do not filter these results.</p>
          <p>The service shows version status and timestamps only. Problem details contain group names, not amounts. “Checked” and “Failed” are service status labels, not SAP or Finance certification.</p>
          <p><strong>Rollback</strong> · <UpcomingBadge /> · Unavailable until the service supports a version-pair confirmation. No rollback action is available here.</p>
        </section>

        <section className="panel snapshots-section" aria-labelledby="snapshots-overview-title">
          <div className="snapshots-section-heading">
            <div>
              <h2 id="snapshots-overview-title">Published snapshots</h2>
              <p className="snapshots-hint">Inspect the last check, previous version and recovery eligibility for each measure.</p>
            </div>
            {overview && <button type="button" className="btn" onClick={refreshSnapshot}>Refresh overview</button>}
          </div>
          {overviewError && <p className="snapshots-error" role="alert">
            Snapshot overview could not be loaded: {overviewError.message}.{' '}
            <button type="button" className="btn" onClick={() => setReload((value) => value + 1)}>Retry</button>
          </p>}
          {!overview && !overviewError && <p className="snapshots-status" role="status">Loading snapshot overview…</p>}
          {overview && <OverviewTable rows={overview} selected={selected} onSelect={selectMeasure} />}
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
            Version history could not be loaded: {versionsError.message}.{' '}
            <button type="button" className="btn" onClick={() => setVersionsReload((value) => value + 1)}>Retry</button>
          </p>}
          {!versions && !versionsError && <p className="snapshots-status" role="status">Loading version history…</p>}
          {versions && <VersionTable rows={versions} measure={selected}
            liveVersion={overview?.find((row) => row.measure === selected)?.live_version} />}
        </section>}
      </section>
    </>
  );
}

export default { id: 'snapshots', title: 'Snapshots', order: 100, area: null, kind: 'admin', Page };
