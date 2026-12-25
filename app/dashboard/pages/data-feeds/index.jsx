import { useEffect, useMemo, useRef, useState } from 'react';
import RunPanel from './run-panel.jsx';
import DiagnosticsPanel from './diagnostics-panel.jsx';
import styles from './styles.js';
import { dated } from '../../date-format.js';
import { noStop } from '../../sentence.js';

const FEEDS_URL = 'odata/v4/feeds/feeds()';
const SEARCH_FIELDS = [
  'table', 'sap_name', 'status', 'loads', 'last_load_id', 'last_source',
  'last_loaded_at', 'rows_in_last_load', 'last_good_at',
];
const BASE_TABS = [
  { id: 'run', label: 'Run & publish' },
  { id: 'catalogue', label: 'Data catalogue' },
];
const ICONS = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  check: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
  alert: 'M12 3 2 20h20L12 3zM12 9v4M12 16v.5',
  right: 'm9 6 6 6-6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
};
const HEALTH = [
  {
    status: 'loaded',
    tag: 'Ready',
    tone: 'good',
    icon: 'check',
    title: 'Loaded from a real load',
    effect: 'The latest row-holding load for these tables came from a real load.',
  },
  {
    status: 'synthetic only',
    tag: 'Partial',
    tone: 'warn',
    icon: 'alert',
    title: 'Synthetic only',
    effect: 'Only synthetic loads are known; treat these tables as practice data, not a real SAP load.',
  },
  {
    status: 'not loaded',
    tag: 'Held',
    tone: 'warn',
    icon: 'clock',
    title: 'Not loaded',
    effect: 'No row-holding load is known, so availability and row counts are unknown.',
  },
];

function Icon({ name }) {
  return <svg className="data-feeds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={ICONS[name]} /></svg>;
}

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function statusLabel(status) {
  if (status === 'loaded') return 'Loaded from a real load';
  if (status === 'synthetic only') return 'Synthetic only';
  if (status === 'not loaded') return 'Not loaded';
  return 'Unknown status';
}

function statusTone(status) {
  if (status === 'loaded') return 'good';
  if (status === 'synthetic only') return 'warn';
  return '';
}

function feedDetailId(table) {
  return `data-feed-detail-${String(table ?? '').replace(/[^A-Za-z0-9_-]/g, '-') || 'unknown'}`;
}

function feedDetailButtonId(table) {
  return `data-feed-detail-button-${String(table ?? '').replace(/[^A-Za-z0-9_-]/g, '-') || 'unknown'}`;
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function SourceHealth({ feeds, error, onShowStatus }) {
  const tiles = useMemo(() => HEALTH.map((tile) => {
    const affected = (feeds ?? []).filter((feed) => feed.status === tile.status);
    return { ...tile, count: affected.length, names: affected.map((feed) => feed.table).filter(Boolean) };
  }), [feeds]);

  return (
    <section className="panel data-feeds-health" aria-label="Source health">
      <div className="data-feeds-health-head">
        <div>
          <h2>Source health</h2>
          <p className="muted">Counts come from the feed catalogue metadata only. Open a tile to filter the catalogue to the affected tables.</p>
        </div>
      </div>
      {!feeds && !error && <p className="data-feeds-status" role="status">Loading source health…</p>}
      {error && <p className="data-feeds-health-note">Source health is unavailable because the feed catalogue could not be loaded. Open Data catalogue to retry.</p>}
      {feeds && feeds.length === 0 && (
        <p className="data-feeds-health-note" role="status">No feed catalogue entries were returned, so table availability and row counts are unknown.</p>
      )}
      {feeds && feeds.length > 0 && (
        <div className="data-feeds-health-tiles">
          {tiles.map((tile) => (
            <button
              key={tile.status}
              type="button"
              className="data-feeds-health-tile"
              aria-label={`${tile.tag}: ${tile.count} ${tile.count === 1 ? 'feed' : 'feeds'}. ${tile.title}. ${tile.effect} Show affected feeds.`}
              onClick={() => onShowStatus(tile.status)}
            >
              <span className="data-feeds-health-tile-top">
                <span className={`adm-tag ${tile.tone}`}>{tile.tag}</span>
                <span className="data-feeds-health-count">{tile.count} {tile.count === 1 ? 'feed' : 'feeds'}</span>
              </span>
              <strong>{tile.title}</strong>
              <small>{tile.effect}</small>
              <span className="data-feeds-health-names">
                {tile.names.length > 0 ? tile.names.join(', ') : 'No affected tables'}
              </span>
              <span className="data-feeds-health-link"><Icon name="right" /> Show affected feeds</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function FeedTable({ feeds, selectedTable, onSelect }) {
  if (!feeds.length) {
    return <p className="data-feeds-status" role="status">No feed catalogue entries were returned. Table availability and row counts are unknown.</p>;
  }
  return (
    <>
      <p className="data-feeds-hint">Focus the table region and use the arrow keys to scroll across all catalogue fields.</p>
      <div className="data-feeds-table-wrap" role="region" aria-label="Data feed catalogue table" tabIndex="0" onKeyDown={scrollTable}>
        <table className="data-feeds-table">
          <caption className="visually-hidden">Feed catalogue metadata only. Raw SAP table rows are not included.</caption>
          <thead><tr>
            <th scope="col">Stored table</th>
            <th scope="col">SAP name</th>
            <th scope="col">Latest load status</th>
            <th scope="col">Loads containing rows</th>
            <th scope="col">Last load ID</th>
            <th scope="col">Last source</th>
            <th scope="col">Last loaded at</th>
            <th scope="col">Rows in last load</th>
            <th scope="col">Last load in a checked version</th>
            <th scope="col">Details</th>
          </tr></thead>
          <tbody>{feeds.map((feed) => (
            <tr key={feed.table}>
              <th scope="row">{display(feed.table)}</th>
              <td>{display(feed.sap_name)}</td>
              <td><span className={`adm-tag ${statusTone(feed.status)}`}>{statusLabel(feed.status)}</span></td>
              <td className="data-feeds-number">{display(feed.loads)}</td>
              <td>{display(feed.last_load_id)}</td>
              <td>{display(feed.last_source)}</td>
              <td>{display(dated(feed.last_loaded_at))}</td>
              <td className="data-feeds-number">{display(feed.rows_in_last_load)}</td>
              <td>{display(dated(feed.last_good_at))}</td>
              <td>
                <button type="button" className="data-feeds-detail-button"
                  id={feedDetailButtonId(feed.table)}
                  aria-label={`View details for ${display(feed.table)}`}
                  aria-expanded={selectedTable === feed.table}
                  aria-controls={feedDetailId(feed.table)}
                  onClick={() => onSelect(feed)}>Details</button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function FeedDetail({ feed, onClose, onReviewExceptions, canReviewExceptions }) {
  return (
    <section className="panel data-feeds-detail" id={feedDetailId(feed.table)} aria-label={`Feed details for ${display(feed.table)}`}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <div className="data-feeds-detail-head">
        <div>
          <p className="eyebrow">Feed detail</p>
          <h3>{display(feed.table)}</h3>
        </div>
        <button type="button" className="btn" onClick={onClose}>Close details</button>
      </div>
      <dl className="data-feeds-detail-list">
        <div><dt>Source</dt><dd>{display(feed.table)}</dd></div>
        <div><dt>SAP name</dt><dd>{display(feed.sap_name)}</dd></div>
        <div><dt>Status</dt><dd>{statusLabel(feed.status)}</dd></div>
        <div><dt>Load count</dt><dd>{display(feed.loads)}</dd></div>
        <div><dt>Latest load</dt><dd>{display(feed.last_load_id)}</dd></div>
        <div><dt>Last source</dt><dd>{display(feed.last_source)}</dd></div>
        <div><dt>Latest attempt</dt><dd>{display(dated(feed.last_loaded_at))}</dd></div>
        <div><dt>Records in last load</dt><dd>{display(feed.rows_in_last_load)}</dd></div>
        <div><dt>Last successful (checked version)</dt><dd>{display(dated(feed.last_good_at))}</dd></div>
      </dl>
      {feed.status !== 'loaded' && canReviewExceptions && (
        <button type="button" className="btn" onClick={onReviewExceptions}>Review exceptions</button>
      )}
      <p className="data-feeds-hint">Raw SAP table rows are never returned or shown here. “Last successful” means a checked version existed for that load; it is not SAP or Finance certification.</p>
    </section>
  );
}

function Page() {
  const [feeds, setFeeds] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('run');
  const [detailTable, setDetailTable] = useState(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const focusAfterClose = useRef(null);
  const focusTabAfter = useRef(null);
  // The Exceptions tab exists only when the diagnostics service answers 200 for this user (D5);
  // the panel reports that, and a 403 removes the tab rather than leaving a dead one.
  const [diagnosticsVisible, setDiagnosticsVisible] = useState(true);
  const tabRefs = useRef([]);
  const tabs = diagnosticsVisible
    ? [...BASE_TABS, { id: 'exceptions', label: 'Exceptions' }]
    : BASE_TABS;

  useEffect(() => {
    if (!diagnosticsVisible && activeTab === 'exceptions') setActiveTab('run');
  }, [diagnosticsVisible, activeTab]);

  useEffect(() => {
    if (detailTable !== null || focusAfterClose.current === null) return;
    const table = focusAfterClose.current;
    focusAfterClose.current = null;
    document.getElementById(feedDetailButtonId(table))?.focus();
  }, [detailTable]);

  useEffect(() => {
    if (focusTabAfter.current === null) return;
    const id = focusTabAfter.current;
    focusTabAfter.current = null;
    document.getElementById(`data-feeds-tab-${id}`)?.focus();
  }, [activeTab, focusRequest]);

  useEffect(() => {
    const controller = new AbortController();
    setFeeds(null);
    setError(null);
    fetch(FEEDS_URL, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error?.message ?? `Request failed (${response.status})`);
        }
        const result = await response.json();
        if (!Array.isArray(result.value)) throw new Error('The service returned an invalid feed catalogue.');
        return result.value;
      })
      .then((value) => { if (!controller.signal.aborted) setFeeds(value); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); });
    return () => controller.abort();
  }, [reload]);

  const needle = query.trim().toLocaleLowerCase();
  const visibleFeeds = (feeds ?? []).filter((feed) => {
    const textMatch = !needle || SEARCH_FIELDS.some((key) => String(feed[key] ?? '').toLocaleLowerCase().includes(needle))
      || statusLabel(feed.status).toLocaleLowerCase().includes(needle);
    return textMatch && (statusFilter === 'all' || feed.status === statusFilter);
  });
  const detailFeed = detailTable
    ? (feeds ?? []).find((feed) => feed.table === detailTable) ?? null
    : null;

  function focusTab(id) {
    focusTabAfter.current = id;
    setActiveTab(id);
    setFocusRequest((value) => value + 1);
  }

  function closeDetail(returnFocus = true) {
    if (returnFocus && detailTable) focusAfterClose.current = detailTable;
    setDetailTable(null);
  }

  function showAffected(status) {
    setDetailTable(null);
    setQuery('');
    setStatusFilter(status);
    focusTab('catalogue');
  }

  function reviewExceptions() {
    setDetailTable(null);
    focusTab('exceptions');
  }

  function onTabKeyDown(event) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = tabs.findIndex((tab) => tab.id === activeTab);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    setActiveTab(tabs[next].id);
    tabRefs.current[next]?.focus();
  }

  return (
    <>
      <style>{styles}</style>
      <div className="data-feeds-page">
        <header className="page-head data-feeds-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Data Feeds</h1>
            <p>Start the yearly load and publication run, and browse the feed catalogue.</p>
          </div>
        </header>
        <SourceHealth feeds={feeds} error={error} onShowStatus={showAffected} />
        <div className="tabs data-feeds-tabs" role="tablist" aria-label="Data Feeds sections" onKeyDown={onTabKeyDown}>
          {tabs.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => { tabRefs.current[index] = element; }}
              type="button"
              role="tab"
              id={`data-feeds-tab-${tab.id}`}
              className={`tab${activeTab === tab.id ? ' active' : ''}`}
              aria-selected={activeTab === tab.id}
              aria-controls={`data-feeds-panel-${tab.id}`}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div
          className="data-feeds-tabpanel"
          role="tabpanel"
          id="data-feeds-panel-run"
          aria-labelledby="data-feeds-tab-run"
          hidden={activeTab !== 'run'}
        >
          <RunPanel feeds={feeds} />
        </div>
        <div
          className="data-feeds-tabpanel"
          role="tabpanel"
          id="data-feeds-panel-catalogue"
          aria-labelledby="data-feeds-tab-catalogue"
          hidden={activeTab !== 'catalogue'}
        >
          <section className="panel data-feeds" aria-label="Data Feeds catalogue">
            <header className="data-feeds-intro">
              <p className="data-feeds-eyebrow">DATA CATALOGUE</p>
              <p className="data-feeds-synthetic">Synthetic and load history only · not SAP or Finance certification</p>
              <p>This catalogue reports table names, load metadata, counts and timestamps only. Raw table rows are never returned or shown here.</p>
              <p>It is catalogue-wide: the dashboard company and date selections do not filter these entries.</p>
              <p>Status reflects the newest load containing rows. “Loaded from a real load” and “Synthetic only” describe that load source; “Not loaded” means no row-holding load is known.</p>
              <p>The service does not report whether a table is approved, planned or prohibited. A checked version means its control totals matched; its timestamp is not SAP or Finance reconciliation or certification.</p>
            </header>

            {feeds && <div className="data-feeds-filters">
              <label>Search stored name, SAP name, status or load metadata
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <label>Load status
                <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="all">All statuses</option>
                  <option value="loaded">Loaded from a real load</option>
                  <option value="synthetic only">Synthetic only</option>
                  <option value="not loaded">Not loaded</option>
                </select>
              </label>
            </div>}

            {error && <p className="data-feeds-error" role="alert">
              Feed catalogue could not be loaded: {noStop(error.message)}.{' '}
              <button type="button" className="btn" onClick={() => setReload((value) => value + 1)}>Retry</button>
            </p>}
            {!feeds && !error && <p className="data-feeds-status" role="status">Loading feed catalogue…</p>}
            {feeds && visibleFeeds.length > 0 && <p className="data-feeds-status" role="status">
              Showing {visibleFeeds.length} of {feeds.length} catalogue entries.
            </p>}
            {feeds && visibleFeeds.length === 0 && <p className="data-feeds-status" role="status">
              {feeds.length === 0 ? 'No feed catalogue entries were returned. Table availability and row counts are unknown.' : 'No catalogue entries match these filters.'}
            </p>}
            {feeds && visibleFeeds.length > 0 && <FeedTable feeds={visibleFeeds} selectedTable={detailTable} onSelect={(feed) => setDetailTable(feed.table)} />}
            {detailFeed && (
              <FeedDetail
                feed={detailFeed}
                onClose={() => closeDetail()}
                onReviewExceptions={reviewExceptions}
                canReviewExceptions={diagnosticsVisible}
              />
            )}
          </section>
        </div>
        {diagnosticsVisible && (
          <div
            className="data-feeds-tabpanel"
            role="tabpanel"
            id="data-feeds-panel-exceptions"
            aria-labelledby="data-feeds-tab-exceptions"
            hidden={activeTab !== 'exceptions'}
          >
            <DiagnosticsPanel onAvailability={setDiagnosticsVisible} />
          </div>
        )}
      </div>
    </>
  );
}

// scopeOptional: the run panel and the catalogue are not company data, and on the very first run no company exists yet to pick.
export default { id: 'data-feeds', title: 'Data Feeds', order: 90, scopeOptional: true, area: null, kind: 'admin', Page };
