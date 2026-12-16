import { useEffect, useRef, useState } from 'react';
import RunPanel from './run-panel.jsx';
import DiagnosticsPanel from './diagnostics-panel.jsx';
import styles from './styles.js';

const FEEDS_URL = 'odata/v4/feeds/feeds()';
const SEARCH_FIELDS = [
  'table', 'sap_name', 'status', 'loads', 'last_load_id', 'last_source',
  'last_loaded_at', 'rows_in_last_load', 'last_good_at',
];
const BASE_TABS = [
  { id: 'run', label: 'Run & publish' },
  { id: 'catalogue', label: 'Data catalogue' },
];

function display(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function statusLabel(status) {
  if (status === 'loaded') return 'Loaded from a real load';
  if (status === 'synthetic only') return 'Synthetic only';
  if (status === 'not loaded') return 'Not loaded';
  return 'Unknown status';
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function FeedTable({ feeds }) {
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
          </tr></thead>
          <tbody>{feeds.map((feed) => (
            <tr key={feed.table}>
              <th scope="row">{display(feed.table)}</th>
              <td>{display(feed.sap_name)}</td>
              <td><span className={`data-feeds-status-tag data-feeds-status-${feed.status === 'loaded' ? 'loaded' : feed.status === 'synthetic only' ? 'synthetic' : feed.status === 'not loaded' ? 'not-loaded' : 'unknown'}`}>
                {statusLabel(feed.status)}
              </span></td>
              <td className="data-feeds-number">{display(feed.loads)}</td>
              <td>{display(feed.last_load_id)}</td>
              <td>{display(feed.last_source)}</td>
              <td>{display(feed.last_loaded_at)}</td>
              <td className="data-feeds-number">{display(feed.rows_in_last_load)}</td>
              <td>{display(feed.last_good_at)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Page() {
  const [feeds, setFeeds] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('run');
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

  function onTabKeyDown(event) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = tabs.findIndex((tab) => tab.id === activeTab);
    let next = current;
    if (event.key === 'ArrowRight') next = (current + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    setActiveTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  }

  return (
    <>
      <style>{styles}</style>
      <div className="data-feeds-page">
        <header className="page-head">
          <div>
            <p className="eyebrow">Admin</p>
            <h1>Data Feeds</h1>
            <p>Start the yearly load and publication run, and browse the feed catalogue.</p>
          </div>
        </header>
        <div className="tabs" role="tablist" aria-label="Data Feeds sections" onKeyDown={onTabKeyDown}>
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
          <RunPanel />
        </div>
        <div
          className="data-feeds-tabpanel"
          role="tabpanel"
          id="data-feeds-panel-catalogue"
          aria-labelledby="data-feeds-tab-catalogue"
          hidden={activeTab !== 'catalogue'}
        >
      <section className="data-feeds" aria-label="Data Feeds catalogue">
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
          Feed catalogue could not be loaded: {error.message}.{' '}
          <button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button>
        </p>}
        {!feeds && !error && <p className="data-feeds-status" role="status">Loading feed catalogue…</p>}
        {feeds && visibleFeeds.length > 0 && <p className="data-feeds-status" role="status">
          Showing {visibleFeeds.length} of {feeds.length} catalogue entries.
        </p>}
        {feeds && visibleFeeds.length === 0 && <p className="data-feeds-status" role="status">
          {feeds.length === 0 ? 'No feed catalogue entries were returned. Table availability and row counts are unknown.' : 'No catalogue entries match these filters.'}
        </p>}
        {feeds && visibleFeeds.length > 0 && <FeedTable feeds={visibleFeeds} />}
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
