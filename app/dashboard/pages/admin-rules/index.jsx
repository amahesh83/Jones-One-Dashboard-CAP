import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { json } from '../../api.js';
import { resolveTabTarget } from '../../focus-trap.js';
import {
  AREA_LABELS, PAGE_SIZE, RULE_AREAS, SORT_OPTIONS, TYPE_OPTIONS, USE_OPTIONS,
  UNUSED_WARNING, areaOptions, countActiveFilters, countEditable, describeRule,
  filterAndSortRules, formatCatalogueValue, groupRulePage, hasActiveCriteria,
  isEditableRule, isUnusedSetting, paginateRules, ruleActionKind, ruleActionText,
  ruleSummary, topicOptions, typeLabelFor, useLabelFor, valueStateLabel,
} from './model.js';
import { consumeRuleSearch, consumeRulesView, clearRulesHandoffs, queueSettingHandoff } from './handoff.js';
import styles from './styles.js';

const SORT_VALUES = new Set(SORT_OPTIONS.map((option) => option.value));
const TYPE_VALUES = new Set(TYPE_OPTIONS.map((option) => option.value));
const USE_VALUES = new Set(USE_OPTIONS.map((option) => option.value));
const AREA_VALUES = new Set([...RULE_AREAS.map((area) => area.key), 'other']);

function safeText(value, fallback = 'Not available') {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function initialBootState() {
  const search = consumeRuleSearch();
  if (typeof search === 'string') {
    return {
      search,
      view: null,
    };
  }
  return { search: null, view: consumeRulesView() };
}

function initialFilters(boot) {
  const view = boot.view && typeof boot.view === 'object' ? boot.view : {};
  const pick = (value, allowed) => (typeof value === 'string' && allowed.has(value) ? value : '');
  return {
    query: typeof boot.search === 'string' ? boot.search
      : (typeof view.query === 'string' ? view.query : ''),
    area: pick(view.area, AREA_VALUES),
    topic: typeof view.topic === 'string' ? view.topic : '',
    type: pick(view.type, TYPE_VALUES),
    use: pick(view.use, USE_VALUES),
    editableOnly: view.editableOnly === true,
    sort: SORT_VALUES.has(view.sort) ? view.sort : 'area',
    page: Number.isInteger(view.page) && view.page > 0 ? view.page : 1,
  };
}

function RuleDrawer({ rule, onClose, returnFocusRef, fallbackFocusRef, onOpenSettings }) {
  const dialogRef = useRef(null);
  const headingRef = useRef(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const opener = returnFocusRef?.current ?? globalThis.document.activeElement;
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    globalThis.document.documentElement.classList.add('modal-open');
    headingRef.current?.focus();

    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
      const action = resolveTabTarget(dialog, globalThis.document.activeElement, event.shiftKey);
      if (!action?.preventDefault) return;
      event.preventDefault();
      if (action.target && action.target !== globalThis.document.activeElement) {
        action.target.focus?.();
      }
    };
    globalThis.document.addEventListener('keydown', onKeyDown);
    return () => {
      globalThis.document.removeEventListener('keydown', onKeyDown);
      globalThis.document.documentElement.classList.remove('modal-open');
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
      const target = opener instanceof HTMLElement && opener.isConnected ? opener
        : (fallbackFocusRef?.current instanceof HTMLElement && fallbackFocusRef.current.isConnected
          ? fallbackFocusRef.current : null);
      target?.focus?.();
    };
  }, [fallbackFocusRef, returnFocusRef]);

  if (!rule || typeof rule !== 'object') return null;
  const label = safeText(rule.label, 'Rule not available');
  const description = describeRule(rule);
  const areaText = description.unknown
    ? `Other (original identifier: ${safeText(description.rawArea, 'not available')})`
    : (description.reportId ? `${description.areaLabel} · ${description.reportLabel}` : description.areaLabel);
  const kind = ruleActionKind(rule);
  const summary = ruleSummary(rule);
  const isSetting = rule.class === 'E';
  const unused = isUnusedSetting(rule);
  const inUse = rule.consumer_status === 'verified';
  const currentLabel = unused ? 'Stored value' : 'Current value';
  const current = formatCatalogueValue(rule.current_value, rule.id);
  const defaultValue = formatCatalogueValue(rule.default_value, rule.id);
  const valueState = valueStateLabel(rule.is_default);
  const effectiveTiming = typeof rule.effective_timing === 'string' ? rule.effective_timing.trim() : '';
  const registerStatus = typeof rule.status === 'string' && rule.status.trim() ? rule.status : '';
  const registerDisposition = typeof rule.disposition === 'string' && rule.disposition.trim() ? rule.disposition : '';
  const registerSummary = typeof rule.consumer_summary === 'string' && rule.consumer_summary.trim()
    ? rule.consumer_summary : '';
  const hasRegisterNotes = Boolean(registerStatus || registerDisposition || registerSummary);

  return (
    <dialog
      ref={dialogRef}
      className="rules-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onCancel={(event) => {
        event.preventDefault();
        onCloseRef.current?.();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current?.();
      }}
    >
      <div className="rules-drawer-head">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{label}</h2>
        <button type="button" className="rules-drawer-close" onClick={() => onCloseRef.current?.()}>Close</button>
      </div>
      <div className="rules-drawer-body">
        <dl className="rules-meta">
          <div><dt>Area or report</dt><dd>{areaText}</dd></div>
          <div><dt>Responsible team</dt><dd>{safeText(rule.steward)}</dd></div>
          <div><dt>Type</dt><dd>{typeLabelFor(rule)}</dd></div>
          <div><dt>Use</dt><dd>{useLabelFor(rule)}</dd></div>
        </dl>

        <section className="rules-section" aria-labelledby={`${titleId}-means`}>
          <h3 id={`${titleId}-means`}>What this means</h3>
          <p>{summary}</p>
        </section>

        {isSetting && (
          <section className="rules-section" aria-labelledby={`${titleId}-values`}>
            <h3 id={`${titleId}-values`}>Values</h3>
            {unused && <p className="rules-warning">{UNUSED_WARNING}</p>}
            <div className="rules-values">
              <div className="rules-value-card">
                <p className="rules-value-label">{currentLabel}</p>
                <p className="rules-value-text">{current.text}</p>
              </div>
              <div className="rules-value-card">
                <p className="rules-value-label">Default value</p>
                <p className="rules-value-text">{defaultValue.text}</p>
              </div>
            </div>
            <p className="rules-value-state">{valueState}</p>
            {!unused && inUse && effectiveTiming && (
              <p className="rules-effective"><strong>Effective timing:</strong> {effectiveTiming}</p>
            )}
            {unused && <p className="rules-no-effect">No effect on reports</p>}
          </section>
        )}

        <section className="rules-section" aria-labelledby={`${titleId}-action`}>
          <h3 id={`${titleId}-action`}>What you can do</h3>
          <p>{ruleActionText(rule)}</p>
          {kind === 'personal' && (
            <a className="rules-action-link" href="#/settings/appearance">Open Preferences</a>
          )}
          {kind === 'editable' && (
            <a
              className="rules-action-link"
              href="#/admin/admin-settings"
              onClick={(event) => {
                if (!onOpenSettings?.(rule)) event.preventDefault();
              }}
            >
              Open in Admin Settings
            </a>
          )}
        </section>

        <details className="rules-technical">
          <summary>Technical reference</summary>
          <dl className="rules-tech-list">
            <div><dt>ID</dt><dd>{safeText(rule.id)}</dd></div>
            <div><dt>Group</dt><dd>{safeText(rule.group)}</dd></div>
            <div><dt>Consumer files</dt><dd>{safeText(rule.consumer_files)}</dd></div>
            <div><dt>Consumer symbols</dt><dd>{safeText(rule.consumer_symbols)}</dd></div>
          </dl>
          {hasRegisterNotes && (
            <section className="rules-register-notes" aria-label="Register notes · may be out of date">
              <h4>Register notes · may be out of date</h4>
              <dl className="rules-tech-list">
                {registerStatus && <div><dt>Status</dt><dd>{registerStatus}</dd></div>}
                {registerDisposition && <div><dt>Disposition</dt><dd>{registerDisposition}</dd></div>}
                {registerSummary && <div><dt>Consumer summary</dt><dd>{registerSummary}</dd></div>}
              </dl>
            </section>
          )}
        </details>
      </div>
    </dialog>
  );
}

function RuleRow({ rule, index, onOpen, buttonRef }) {
  const label = safeText(rule?.label, 'Unnamed rule');
  const description = describeRule(rule);
  const context = description.contextLabel || description.areaLabel || 'Other';
  const editable = isEditableRule(rule);
  return (
    <li className="rule-row" data-rule-id={rule?.id ?? ''}>
      <div className="rule-cell">
        <button
          ref={buttonRef}
          type="button"
          className="rule-name-button"
          data-rule-focus-id={rule?.id ?? ''}
          aria-haspopup="dialog"
          onClick={(event) => onOpen(rule, event.currentTarget, index)}
        >
          <span className="rule-name">{label}</span>
          <span className="rule-context">{context}</span>
          <span className="rule-chevron" aria-hidden="true">›</span>
        </button>
        {editable && <span className="rule-editable">Editable in Admin Settings</span>}
      </div>
      <div className="rule-cell">
        <span className="rule-cell-label">Type</span>
        <span className="rule-cell-value">{typeLabelFor(rule)}</span>
      </div>
      <div className="rule-cell">
        <span className="rule-cell-label">Use</span>
        <span className="rule-cell-value">{useLabelFor(rule)}</span>
      </div>
      <div className="rule-cell">
        <span className="rule-cell-label">Responsible team</span>
        <span className="rule-cell-value">{safeText(rule?.steward)}</span>
      </div>
    </li>
  );
}

function Page() {
  const bootRef = useRef(null);
  if (bootRef.current === null) bootRef.current = initialBootState();
  const boot = bootRef.current;
  const initial = useMemo(() => initialFilters(boot), [boot]);

  const [query, setQuery] = useState(initial.query);
  const [area, setArea] = useState(initial.area);
  const [topic, setTopic] = useState(initial.topic);
  const [type, setType] = useState(initial.type);
  const [use, setUse] = useState(initial.use);
  const [editableOnly, setEditableOnly] = useState(initial.editableOnly);
  const [sort, setSort] = useState(initial.sort);
  const [page, setPage] = useState(initial.page);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterNotice, setFilterNotice] = useState('');
  const [announced, setAnnounced] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [state, setState] = useState({ status: 'loading', rows: null });
  const [selectedId, setSelectedId] = useState(null);

  const searchRef = useRef(null);
  const resultsHeadingRef = useRef(null);
  const errorRef = useRef(null);
  const deniedRef = useRef(null);
  const openerRef = useRef(null);
  const ruleButtonsRef = useRef(new Map());
  const restoreViewRef = useRef(Boolean(boot.view));
  const focusResultsAfterRetryRef = useRef(false);
  const accessAdminRef = useRef(true);

  const deny = useCallback(() => {
    accessAdminRef.current = false;
    clearRulesHandoffs();
    setState({ status: 'denied', rows: null });
    setSelectedId(null);
    setQuery('');
    setArea('');
    setTopic('');
    setType('');
    setUse('');
    setEditableOnly(false);
    setSort('area');
    setPage(1);
    setFilterNotice('');
    setAnnounced('');
    setFiltersOpen(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    setState({ status: 'loading', rows: null });
    (async () => {
      try {
        const payload = await json('odata/v4/rules/catalogue()', { signal: controller.signal });
        if (!alive || controller.signal.aborted || !accessAdminRef.current) return;
        if (!payload || !Array.isArray(payload.value)) {
          if (accessAdminRef.current) setState({ status: 'error', rows: null });
          return;
        }
        setState({ status: 'ready', rows: payload.value });
      } catch (error) {
        if (!alive || controller.signal.aborted || error?.name === 'AbortError') return;
        if (error?.status === 403 || error?.kind === 'access-denied') {
          deny();
          return;
        }
        if (error?.status === 401 || error?.requiresSignIn === true || error?.kind === 'unauthenticated') {
          if (accessAdminRef.current) setState({ status: 'auth', rows: null });
          return;
        }
        if (accessAdminRef.current) setState({ status: 'error', rows: null });
      }
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [retryKey, deny]);

  useEffect(() => {
    const onAccessChanged = (event) => {
      const roles = event?.detail?.roles;
      if (!Array.isArray(roles)) return;
      const admin = roles.includes('DASH_Admin');
      accessAdminRef.current = admin;
      if (!admin) deny();
    };
    globalThis.addEventListener?.('jod:access-changed', onAccessChanged);
    return () => globalThis.removeEventListener?.('jod:access-changed', onAccessChanged);
  }, [deny]);

  const allRows = Array.isArray(state.rows) ? state.rows : [];
  const rowsReady = state.status === 'ready';
  const accessibleAreaOptions = useMemo(() => {
    const options = rowsReady ? areaOptions(allRows) : [];
    if (options.length) return options;
    return RULE_AREAS.map((item) => ({ value: item.key, label: item.label }));
  }, [allRows, rowsReady]);
  const topicChoices = useMemo(() => topicOptions(allRows, area), [allRows, area]);
  const filters = useMemo(() => ({
    query, area, topic, type, use, editableOnly, sort,
  }), [query, area, topic, type, use, editableOnly, sort]);
  const filtered = useMemo(() => filterAndSortRules(allRows, filters), [allRows, filters]);
  const pagination = useMemo(() => paginateRules(filtered, page, PAGE_SIZE), [filtered, page]);
  const editableCount = useMemo(() => countEditable(allRows), [allRows]);
  const activeFilterCount = countActiveFilters(filters);
  const activeCriteria = hasActiveCriteria(filters);
  const selectedRule = useMemo(
    () => (selectedId ? allRows.find((rule) => rule?.id === selectedId) ?? null : null),
    [allRows, selectedId],
  );

  useEffect(() => {
    if (selectedId && !selectedRule && state.status === 'ready') setSelectedId(null);
  }, [selectedId, selectedRule, state.status]);

  // Focus the results heading after retry success, or restore the catalogue
  // context after returning from Admin Settings (one use).
  useEffect(() => {
    if (state.status !== 'ready') return undefined;
    if (restoreViewRef.current) {
      restoreViewRef.current = false;
      const saved = boot.view;
      const frame = requestAnimationFrame(() => {
        if (Number.isFinite(saved?.scrollY)) {
          try { globalThis.scrollTo?.(0, saved.scrollY); } catch { /* no scrolling in tests */ }
        }
        const stored = saved?.focusRuleId ? ruleButtonsRef.current.get(saved.focusRuleId) : null;
        if (stored instanceof HTMLElement && stored.isConnected) stored.focus();
        else resultsHeadingRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
    if (focusResultsAfterRetryRef.current) {
      focusResultsAfterRetryRef.current = false;
      requestAnimationFrame(() => resultsHeadingRef.current?.focus());
    }
    return undefined;
  }, [state.status, boot.view]);

  useEffect(() => {
    if (state.status === 'error') errorRef.current?.focus();
    if (state.status === 'denied') deniedRef.current?.focus();
  }, [state.status]);

  // Polite debounced announcement of the result count; typing keeps focus.
  useEffect(() => {
    if (state.status !== 'ready') {
      setAnnounced('');
      return undefined;
    }
    if (allRows.length === 0) {
      const emptyTimer = setTimeout(() => setAnnounced('No rules are listed yet.'), 250);
      return () => clearTimeout(emptyTimer);
    }
    const timer = setTimeout(() => {
      if (filtered.length === 0) setAnnounced('No rules match these filters.');
      else {
        const pageCount = pagination.pageCount || 1;
        setAnnounced(
          `${filtered.length} ${filtered.length === 1 ? 'rule' : 'rules'} match. Page ${pagination.page} of ${pageCount}.`,
        );
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [state.status, allRows.length, filtered.length, pagination.page, pagination.pageCount]);

  // Keep the page state inside the valid page range after filters/data change.
  useEffect(() => {
    if (state.status === 'ready' && pagination.page !== page) setPage(pagination.page);
  }, [state.status, pagination.page, page]);

  const changeQuery = (value) => {
    setQuery(value);
    setPage(1);
  };

  const changeArea = (value) => {
    const nextArea = AREA_VALUES.has(value) ? value : '';
    let nextTopic = topic;
    let notice = '';
    if (nextTopic) {
      const available = topicOptions(allRows, nextArea).some((option) => option.value === nextTopic);
      if (!available) {
        nextTopic = '';
        const label = AREA_LABELS[nextArea] || 'this area';
        notice = `Report or topic cleared because it does not apply to ${label}.`;
      }
    }
    setArea(nextArea);
    setTopic(nextTopic);
    setFilterNotice(notice);
    setPage(1);
  };

  const changeTopic = (value) => { setTopic(value); setPage(1); };
  const changeType = (value) => { setType(value); setPage(1); };
  const changeUse = (value) => { setUse(value); setPage(1); };
  const changeSort = (value) => { setSort(SORT_VALUES.has(value) ? value : 'area'); setPage(1); };
  const toggleEditableOnly = () => { setEditableOnly((current) => !current); setPage(1); };

  const clearAll = () => {
    setQuery('');
    setArea('');
    setTopic('');
    setType('');
    setUse('');
    setEditableOnly(false);
    setSort('area');
    setPage(1);
    setFilterNotice('');
    requestAnimationFrame(() => searchRef.current?.focus());
  };

  const goToPage = (nextPage) => {
    const pageCount = Math.max(pagination.pageCount, 1);
    const target = Math.min(Math.max(nextPage, 1), pageCount);
    if (target === pagination.page) return;
    setPage(target);
    requestAnimationFrame(() => resultsHeadingRef.current?.focus());
  };

  const retry = () => {
    focusResultsAfterRetryRef.current = true;
    setRetryKey((key) => key + 1);
  };

  const openRule = (rule, button) => {
    if (!rule || typeof rule !== 'object') return;
    openerRef.current = button ?? null;
    setSelectedId(rule.id ?? null);
  };

  const startSettingsHandoff = (rule) => {
    if (state.status !== 'ready' || !accessAdminRef.current) return false;
    const current = allRows.find((row) => row?.id === rule?.id);
    if (!current || !isEditableRule(current)) return false;
    const view = {
      query,
      area,
      topic,
      type,
      use,
      editableOnly,
      sort,
      page: pagination.page,
      scrollY: typeof globalThis.scrollY === 'number' ? globalThis.scrollY : 0,
      focusRuleId: current.id,
    };
    return queueSettingHandoff(current.id, view);
  };

  const renderRow = (rule, index) => (
    <RuleRow
      key={rule?.id ?? `rule-${index}`}
      rule={rule}
      index={index}
      onOpen={openRule}
      buttonRef={(element) => {
        if (!element || !rule?.id) return;
        ruleButtonsRef.current.set(rule.id, element);
      }}
    />
  );

  const grouped = sort === 'area' ? groupRulePage(pagination.items, filtered) : null;
  const showTools = state.status === 'ready' && allRows.length > 0;
  const showErrorTools = state.status === 'error';
  const activeChips = [];
  if (area) activeChips.push(`Area: ${AREA_LABELS[area] || area}`);
  if (topic) {
    const matchingTopic = allRows.find((rule) => describeRule(rule).topicValue === topic);
    const topicLabel = topicChoices.find((option) => option.value === topic)?.label
      || (matchingTopic ? describeRule(matchingTopic).topicLabel : topic);
    activeChips.push(`Report or topic: ${topicLabel || topic}`);
  }
  if (type) activeChips.push(`Type: ${TYPE_OPTIONS.find((option) => option.value === type)?.label || type}`);
  if (use) activeChips.push(`Use: ${USE_OPTIONS.find((option) => option.value === use)?.label || use}`);
  if (editableOnly) activeChips.push('Editable only');
  if (typeof query === 'string' && query.trim() !== '') activeChips.push(`Search: “${query.trim()}”`);
  if (sort !== 'area') activeChips.push(`Sort: ${SORT_OPTIONS.find((option) => option.value === sort)?.label || sort}`);

  return (
    <section className="admin-rules-page" aria-labelledby="admin-rules-title">
      <style>{styles}</style>
      <header className="rules-head">
        <h1 id="admin-rules-title">Report rules</h1>
        <p className="rules-intro">Find a rule and see what it affects. Changes are made in Admin Settings.</p>
        {state.status === 'ready' && (
          <p className="rules-count">
            <span>{allRows.length} {allRows.length === 1 ? 'rule' : 'rules'}</span>
            <span className="rules-count-sep" aria-hidden="true">·</span>
            <button
              type="button"
              className="rules-editable-toggle"
              aria-pressed={editableOnly}
              onClick={toggleEditableOnly}
            >
              <span className="rules-toggle-mark" aria-hidden="true">{editableOnly ? '✓' : '○'}</span>
              {editableCount} editable in Admin Settings
            </button>
          </p>
        )}
      </header>

      {state.status === 'denied' && (
        <section className="panel rules-denied" role="alert">
          <p ref={deniedRef} tabIndex={-1}>You don’t have access to report rules</p>
          <a href="#/home">Return to Overview</a>
        </section>
      )}

      {(showTools || showErrorTools) && (
        <section className="panel rules-tools" aria-label="Search and filter report rules">
          <div className="rules-search">
            <label htmlFor="admin-rules-search">Search rules</label>
            <input
              ref={searchRef}
              id="admin-rules-search"
              type="search"
              value={query}
              autoComplete="off"
              spellCheck="false"
              aria-describedby="admin-rules-search-hint"
              aria-controls="admin-rules-results"
              onChange={(event) => changeQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query !== '') {
                  event.preventDefault();
                  changeQuery('');
                }
              }}
            />
            <p id="admin-rules-search-hint" className="rules-search-hint">Try ageing, supplier or a setting name</p>
          </div>

          <button
            type="button"
            className="rules-filters-toggle"
            aria-expanded={filtersOpen}
            aria-controls="admin-rules-filters"
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <span>Filters</span>
            <span className="rules-filters-toggle-count">
              {activeFilterCount > 0 ? `${activeFilterCount} active` : 'None active'}
            </span>
          </button>

          <div
            id="admin-rules-filters"
            className={`rules-filters${filtersOpen ? ' is-open' : ''}`}
          >
            <div className="rules-field">
              <label htmlFor="admin-rules-area">Area</label>
              <select
                id="admin-rules-area"
                value={area}
                onChange={(event) => changeArea(event.target.value)}
              >
                <option value="">All areas</option>
                {accessibleAreaOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="rules-field">
              <label htmlFor="admin-rules-topic">Report or topic</label>
              <select
                id="admin-rules-topic"
                value={topic}
                onChange={(event) => changeTopic(event.target.value)}
              >
                <option value="">All reports and topics</option>
                {topicChoices.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="rules-field">
              <label htmlFor="admin-rules-type">Type</label>
              <select
                id="admin-rules-type"
                value={type}
                onChange={(event) => changeType(event.target.value)}
              >
                <option value="">All types</option>
                {TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="rules-field">
              <label htmlFor="admin-rules-use">Use</label>
              <select
                id="admin-rules-use"
                value={use}
                onChange={(event) => changeUse(event.target.value)}
              >
                <option value="">All uses</option>
                {USE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
            <div className="rules-field">
              <label htmlFor="admin-rules-sort">Sort by</label>
              <select
                id="admin-rules-sort"
                value={sort}
                onChange={(event) => changeSort(event.target.value)}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>
          </div>
          {filterNotice && <p className="rules-filter-notice" role="status">{filterNotice}</p>}
        </section>
      )}

      {state.status === 'loading' && (
        <section className="panel rules-state" aria-busy="true" aria-label="Report rules loading">
          <p role="status">Loading report rules…</p>
          <ul className="rules-busy-list" aria-hidden="true">
            <li /><li /><li />
          </ul>
        </section>
      )}

      {state.status === 'error' && (
        <section className="panel rules-state" role="alert">
          <p ref={errorRef} tabIndex={-1} className="rules-error-text">We couldn’t load report rules.</p>
          <button type="button" className="btn" onClick={retry}>Retry</button>
        </section>
      )}

      {state.status === 'auth' && (
        <section className="panel rules-state" role="alert">
          <p className="rules-error-text">We couldn’t load report rules.</p>
        </section>
      )}

      {state.status === 'ready' && allRows.length === 0 && (
        <section className="panel rules-empty" role="status">
          <p className="rules-empty-title">No rules are listed yet.</p>
        </section>
      )}

      {state.status === 'ready' && allRows.length > 0 && (
        <>
          <div className="rules-summary-row">
            <p className="rules-summary">
              {filtered.length === 0
                ? 'Showing 0 rules'
                : `Showing ${pagination.startIndex + 1}–${pagination.endIndex} of ${filtered.length} ${filtered.length === 1 ? 'rule' : 'rules'}`}
            </p>
            {activeCriteria && filtered.length > 0 && (
              <div className="rules-active">
                {activeChips.map((chip) => <span className="rules-chip" key={chip}>{chip}</span>)}
                <button type="button" className="btn rules-clear-all" onClick={clearAll}>Clear all</button>
              </div>
            )}
            {activeCriteria && filtered.length === 0 && (
              <div className="rules-active">
                {activeChips.map((chip) => <span className="rules-chip" key={chip}>{chip}</span>)}
              </div>
            )}
          </div>

          <h2 id="admin-rules-results-heading" ref={resultsHeadingRef} tabIndex={-1} className="rules-sr-only">
            Report rules results
          </h2>
          <p className="rules-sr-only" role="status" aria-live="polite" aria-atomic="true">{announced}</p>

          <div id="admin-rules-results" className="rules-results">
            {filtered.length === 0 ? (
              <section className="panel rules-empty" aria-live="polite">
                <p className="rules-empty-title">No rules match these filters</p>
                <button type="button" className="btn" onClick={clearAll}>Clear all</button>
              </section>
            ) : (
              <>
                <div className="rules-columns" aria-hidden="true">
                  <span>Rule</span>
                  <span>Type</span>
                  <span>Use</span>
                  <span>Responsible team</span>
                </div>
                {sort === 'area' ? grouped.map((group) => (
                  <section
                    className="rules-group"
                    key={group.areaKey}
                    aria-labelledby={`admin-rules-group-${group.areaKey}`}
                  >
                    <div className="rules-group-head">
                      <h3 id={`admin-rules-group-${group.areaKey}`}>{group.label}</h3>
                      <span className="rules-group-count">
                        {group.count} {group.count === 1 ? 'rule' : 'rules'}
                      </span>
                    </div>
                    <ul className="rule-list">
                      {group.items.map((rule, index) => renderRow(rule, index))}
                    </ul>
                  </section>
                )) : (
                  <ul className="rule-list">
                    {pagination.items.map((rule, index) => renderRow(rule, index))}
                  </ul>
                )}
              </>
            )}
          </div>

          {filtered.length > 0 && (
            <div className="rules-pagination">
              <p className="rules-range">
                Page {pagination.page} of {Math.max(pagination.pageCount, 1)}
              </p>
              <div className="rules-page-buttons">
                <button
                  type="button"
                  className="btn"
                  disabled={!pagination.hasPrevious}
                  onClick={() => goToPage(pagination.page - 1)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!pagination.hasNext}
                  onClick={() => goToPage(pagination.page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {selectedRule && state.status === 'ready' && (
        <RuleDrawer
          key={selectedRule.id ?? 'selected-rule'}
          rule={selectedRule}
          onClose={() => setSelectedId(null)}
          returnFocusRef={openerRef}
          fallbackFocusRef={resultsHeadingRef}
          onOpenSettings={startSettingsHandoff}
        />
      )}
    </section>
  );
}

export default { id: 'admin-rules', title: 'Report rules', order: 95, area: null, kind: 'admin', Page };
