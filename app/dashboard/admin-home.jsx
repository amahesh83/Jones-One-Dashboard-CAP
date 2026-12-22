// Admin home landing (#/admin): six approved cards and authorized search.
// Pure card/search rules live in admin-home.js so they can be unit tested.
import { useMemo, useRef, useState } from 'react';
import {
  adminHomeCards, adminHomeSearchPlaceholder, normalizeAdminSearch, searchAdminHome, stepSearchIndex,
} from './admin-home.js';
import { queueRuleSearch } from './pages/admin-rules/handoff.js';
import styles from './admin-home-styles.js';

export default function AdminHome({ roles, comingLater = [], onNavigate }) {
  const [query, setQuery] = useState('');
  const inputRef = useRef(null);
  const resultsRef = useRef(null);
  const cards = useMemo(() => adminHomeCards(roles), [roles]);
  const searchActive = normalizeAdminSearch(query) !== '';
  const results = useMemo(() => searchAdminHome(query, roles), [query, roles]);
  const placeholder = adminHomeSearchPlaceholder(roles);
  const canSearchRules = Array.isArray(roles) && roles.includes('DASH_Admin');
  const trimmedQuery = query.trim();

  const clearSearch = () => {
    setQuery('');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const resultLinks = () => [...(resultsRef.current?.querySelectorAll('a[data-admin-result]') ?? [])];

  const onInputKeyDown = (event) => {
    if (event.key === 'Escape' && query !== '') {
      event.preventDefault();
      clearSearch();
      return;
    }
    if (!searchActive) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      resultLinks()[0]?.focus();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      const links = resultLinks();
      links[links.length - 1]?.focus();
      return;
    }
    if (event.key === 'Enter') {
      const links = resultLinks();
      if (links.length > 0) {
        event.preventDefault();
        links[0].click();
      }
    }
  };

  const onResultKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      clearSearch();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const links = resultLinks();
    if (links.length === 0) return;
    event.preventDefault();
    const current = links.indexOf(event.currentTarget);
    if (event.key === 'ArrowUp' && current <= 0) {
      inputRef.current?.focus();
      return;
    }
    const next = stepSearchIndex(current, event.key, links.length);
    links[next]?.focus();
  };

  return (
    <div className="admin-home">
      <style>{styles}</style>
      <header className="admin-home-head">
        <h1>Admin home</h1>
        <p className="muted">Manage the rules, data and access behind your reports. Choose a task below or search for what you want to change.</p>
      </header>

      <section className="admin-home-search panel" aria-label="Admin search">
        <label className="admin-home-search-label" htmlFor="admin-home-search-input">What would you like to change?</label>
        <div className="admin-home-search-row">
          <input
            ref={inputRef}
            id="admin-home-search-input"
            type="search"
            value={query}
            placeholder={placeholder}
            autoComplete="off"
            aria-controls={searchActive ? 'admin-home-search-results' : undefined}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
          />
          {query !== '' && (
            <button type="button" className="btn admin-home-clear" onClick={clearSearch}>Clear</button>
          )}
        </div>
        <p className="admin-home-search-count" role="status" aria-live="polite">
          {searchActive ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : ''}
        </p>
        {searchActive && (
          <div id="admin-home-search-results" ref={resultsRef} className="admin-home-results">
            {results.length === 0 ? (
              <p className="admin-home-empty">No matching administration tasks. Try a simpler word or clear the search.</p>
            ) : (
              <ul className="admin-home-result-list">
                {results.map((result) => (
                  <li key={result.id}>
                    {result.href ? (
                      <>
                        <a
                          className="admin-home-result"
                          data-admin-result={result.id}
                          href={result.href}
                          onKeyDown={onResultKeyDown}
                        >
                          <span className="admin-home-result-title">{result.title}</span>
                          <span className="admin-home-result-detail">
                            {result.matchedSubsections.length > 0
                              ? `Matches: ${result.matchedSubsections.join(' · ')}`
                              : result.task}
                          </span>
                          <span className="admin-home-result-action">
                            {result.actionLabel} <span aria-hidden="true">→</span>
                          </span>
                        </a>
                        {result.secondaryHref && (
                          <a
                            className="admin-home-result-secondary"
                            data-admin-result-secondary={result.id}
                            href={result.secondaryHref}
                          >
                            {result.secondaryLabel}
                          </a>
                        )}
                      </>
                    ) : (
                      <div
                        className="admin-home-result is-unavailable"
                        data-admin-result-unavailable={result.id}
                      >
                        <span className="admin-home-result-title">{result.title}</span>
                        <span className="admin-home-result-detail">{result.task}</span>
                        <span className="admin-home-result-status">{result.availabilityLabel}</span>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canSearchRules && trimmedQuery !== '' && (
              <a
                className="admin-home-rules-search"
                data-admin-rules-search="true"
                href="#/admin/admin-rules"
                onClick={() => queueRuleSearch(trimmedQuery)}
              >
                Search report rules for “{trimmedQuery}”
              </a>
            )}
          </div>
        )}
      </section>

      {!searchActive && (
        <section className="admin-home-cards-section" aria-labelledby="admin-home-cards-heading">
          <h2 id="admin-home-cards-heading">Manage your workspace</h2>
          <div className="admin-home-cards">
            {cards.map((card) => (card.action && card.secondaryAction ? (
              <article
                key={card.id}
                className="admin-home-card"
                data-admin-card={card.id}
                aria-labelledby={`admin-home-card-title-${card.id}`}
              >
                <h3 id={`admin-home-card-title-${card.id}`}>{card.title}</h3>
                <p className="admin-home-card-task">{card.task}</p>
                <a className="admin-home-card-action" href={card.action.href}>
                  {card.action.label} <span aria-hidden="true">→</span>
                </a>
                <a className="admin-home-card-secondary" href={card.secondaryAction.href}>
                  {card.secondaryAction.label}
                </a>
                <div className="admin-home-card-included">
                  <p className="admin-home-card-included-title">What’s included</p>
                  <p className="admin-home-card-subsections">{card.subsections.join(' · ')}</p>
                  {card.note && <p className="admin-home-card-note">{card.note}</p>}
                </div>
              </article>
            ) : card.action ? (
              <a
                key={card.id}
                className="admin-home-card"
                data-admin-card={card.id}
                href={card.action.href}
              >
                <h3 id={`admin-home-card-title-${card.id}`}>{card.title}</h3>
                <p className="admin-home-card-task">{card.task}</p>
                <span className="admin-home-card-action">
                  {card.action.label} <span aria-hidden="true">→</span>
                </span>
                <div className="admin-home-card-included">
                  <p className="admin-home-card-included-title">What’s included</p>
                  <p className="admin-home-card-subsections">{card.subsections.join(' · ')}</p>
                  {card.note && <p className="admin-home-card-note">{card.note}</p>}
                </div>
              </a>
            ) : (
              <article
                key={card.id}
                className="admin-home-card is-unavailable"
                data-admin-card={card.id}
                aria-labelledby={`admin-home-card-title-${card.id}`}
              >
                <div className="admin-home-card-heading">
                  <h3 id={`admin-home-card-title-${card.id}`}>{card.title}</h3>
                  <span className="admin-home-badge">{card.availabilityLabel}</span>
                </div>
                <p className="admin-home-card-task">{card.task}</p>
                {card.note && <p className="admin-home-card-note">{card.note}</p>}
                {card.unavailableDetail && (
                  <p className="admin-home-card-unavailable-note">{card.unavailableDetail}</p>
                )}
                <div className="admin-home-card-included">
                  <p className="admin-home-card-included-title">What’s included</p>
                  <p className="admin-home-card-subsections">{card.subsections.join(' · ')}</p>
                </div>
              </article>
            )))}
          </div>
        </section>
      )}

      {comingLater.length > 0 && (
        <section className="admin-hub-tools admin-home-later" aria-label="Additional tools">
          <h2 className="admin-hub-subtitle">Coming later</h2>
          <ul className="admin-hub-list admin-hub-upcoming">
            {comingLater.map((entry) => (
              <li key={entry.id}>
                <button type="button" onClick={() => onNavigate?.(entry.id)}>{entry.title}</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
