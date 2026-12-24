// Shared report Rows table: sortable headers (server $orderby), allow-listed
// quick filters with explicit Apply/Clear, server-side scoped paging, and a
// visible applied-filter/sort summary and row count. Presentation only: all
// allow-list checks, query building and page maths live in report-rows.js.
//
// The table never filters or sorts rows in the browser. Each query is its own
// request; a changed scope, filter, sort or page aborts the old request and a
// late response is ignored (sequence-guarded), so an older failure or success
// can never overwrite newer settled rows. Retry re-runs the same scoped URL.
//
// A page whose rows come from its own request (a POST with the shared token helper, which no address can express)
// passes `source` in place of service, entity and params:
//   source: { key, load, errorText? }
//     key: everything the request depends on besides sort, filters and page size; a new key starts at page 1.
//     load({ marker, pageSize, sort, filters, signal }) resolves to { rows, total?, nextMarker?, notice? }.
//       `marker` is empty for the first page. `notice` is what to say in place of rows when there are none and
//       "no rows" would be wrong (not available yet, say); no count is shown with it.
//     errorText(error): the page's own words for a failed answer.
//   Next and Previous then go by marker, and rows are kept only in the memory of the table.
// A column after the first with `pinned: true` (the second column only) stays put beside the first while the table
// scrolls sideways.
//
// Public API locked for per-report pages (Phase 2 Company First):
//   columns: [{ key, label, amount?, render?(row) }] keeps legacy rendering
//     and `amount` right-alignment/class untouched by default.
//     A column opts in to exact typed number rendering with
//       typed: true | { role, valueField, isoField, iso, basis, basisField,
//         companyField, company, stateField, state, datesField,
//         effectiveDates, mixed, label }
//     using resolveTypedColumn from report-values.js (number-format.js exact
//     formatter). Typed cells render through ReportNumber: exact source in
//     title, full accessible text as visually hidden content (not a bare
//     aria-label on a generic td/span), partial/stale limitation + effective
//     dates, and missing/blank/invalid/loading/withheld states never show as
//     zero.
//   numberPreferences: optional number-format.js preferences for typed columns;
//     falls back to ReportNumberProvider context and NUMBER_FORMAT_DEFAULTS.
//   rowKey, sortSpec ({ allowed, tieBreakers, defaultField, defaultDirection,
//     fieldTypes, labels }), sort/onSortChange (controlled) or defaultSort,
//     filterFields, filters/onApplyFilters/onClearFilters, paged, blocked,
//     blockedMessage, emptyMessage, loadingMessage, errorMessage, onRefresh,
//     onOpenRow, drillLabel, drillAriaLabel, drillIdentifier, onShowAllRows,
//     pageSizes, defaultPageSize, loadedSearch, searchPlaceholder.
//   Keyboard/focus: headers expose aria-sort; drill buttons open the row and
//     are the focus invoker restored when the drawer closes (a pointer row
//     click focuses that row's drill button before opening). Loading reserves
//     table row height with a skeleton; loaded-rows search is labelled as
//     searching only the current page.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  buildRowsQuery,
  drillName,
  filterLoadedRows,
  filterSummary,
  isAllowedField,
  markerPageInfo,
  markersAfter,
  normalizePage,
  fieldTypeFor,
  normalizePageSize,
  normalizeSort,
  leadFor,
  orderByClause,
  pageInfo,
  parseCount,
  sanitizeFilters,
  sortOptionsFor,
  toggleSort,
} from './report-rows.js';
import { REPORT_NUMBER_STYLES, ReportNumber, useReportNumberPreferences } from './report-values.jsx';
import { resolveTypedColumn } from './report-values.js';
import { datedText } from './date-format.js';
import { formatCount } from './number-format.js';

const ROWS_STYLES = `
.report-rows-summary, .report-rows-note, .report-rows-count { color: var(--text-muted-strong); font-size: 11px; line-height: 1.5; margin: 4px 0; }
.report-rows-filters { margin: 8px 0 10px; }
.report-rows-filters fieldset { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin: 0 0 8px; }
.report-rows-filters legend { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--sub, var(--muted)); padding: 0 4px; }
.report-rows-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 6px 0; }
.report-rows-filter-label { font-size: 11px; font-weight: 700; color: var(--muted); min-width: 64px; }
.report-rows-filter-empty { font-size: 11px; color: var(--muted); }
.report-rows-filter-hint { margin: 6px 0 0; font-size: 10px; color: var(--muted); }
.report-rows-filter-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.report-rows-sort { border: 0; background: none; padding: 0; font: inherit; color: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; }
.report-rows-sort:hover { color: var(--text); }
.report-rows-sort-mark { font-size: 9px; }
.report-rows-sort-control { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }
.report-rows-sort-control label { font-size: 11px; font-weight: 700; color: var(--muted); }
.report-rows-sort-control select { font: inherit; max-width: 100%; }
.report-rows-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 11px; }
.report-rows-page-size { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.report-rows-page-size select { font: inherit; }
.report-rows-error { color: var(--bad, var(--text)); }
.report-rows-search { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }
.report-rows-search label { font-size: 11px; font-weight: 700; color: var(--muted); }
.report-rows-search input { flex: 1 1 180px; min-width: 140px; max-width: 340px; min-height: 34px; padding: 0 10px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel-solid); color: var(--text); font: inherit; font-size: 13px; }
.report-rows-search-hint { font-size: 10px; color: var(--muted); }
.report-rows-drill-cell { text-align: right; white-space: nowrap; }
.report-rows-drill { white-space: nowrap; }
.report-rows tbody tr[data-drillable="true"] { cursor: pointer; }
/* The page owns the vertical scroll; horizontal scrolling is enabled only when
   the table genuinely overflows its region (or at phone widths). The column
   headers stick to the top of the table region while the page scrolls, and
   the first column stays pinned while the table scrolls sideways. */
.report-rows .report-rows-table-wrap { overflow-x: visible; overflow-y: visible; }
.report-rows .report-rows-table-wrap.report-rows-scroll-x { overflow-x: auto; overflow-y: visible; overscroll-behavior-inline: contain; }
.report-rows .report-rows-table-wrap:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
.report-rows .report-rows-table-wrap thead th { position: sticky; top: var(--topbar-height, 64px); z-index: 2; background: var(--panel-solid); box-shadow: inset 0 -1px 0 var(--border); }
/* A horizontal scroll container computes overflow-y: visible to auto, so its
   sticky header would offset from the wrapper instead of the viewport and
   cover the first row. Keep horizontal pinning but drop the vertical offset
   whenever the wrapper scrolls sideways. */
.report-rows .report-rows-table-wrap.report-rows-scroll-x thead th { top: auto; }
.report-rows .report-rows-table-wrap thead th:first-child { left: 0; z-index: 3; }
.report-rows .report-rows-table-wrap tbody td:first-child { position: sticky; left: 0; z-index: 1; background: var(--panel-solid); }
.report-rows .report-rows-table-wrap thead th.report-rows-pin { left: var(--report-rows-pin-left, 0px); z-index: 3; }
.report-rows .report-rows-table-wrap tbody td.report-rows-pin { position: sticky; left: var(--report-rows-pin-left, 0px); z-index: 1; background: var(--panel-solid); }
.report-rows-loading-skeleton { display: grid; gap: 8px; margin: 10px 0; min-height: 112px; }
.report-rows-loading-skeleton span { display: block; height: 28px; border-radius: 6px; background: var(--panel2, var(--mist, #edf2f8)); }
.report-rows td[data-state="error"], .report-rows td[data-state="denied"] { color: var(--bad, var(--danger, #b42318)); }
${REPORT_NUMBER_STYLES}
@media (max-width: 680px) {
  .report-rows .report-rows-table-wrap { overflow-x: auto; overflow-y: visible; overscroll-behavior-inline: contain; }
  .report-rows .report-rows-table-wrap thead th { top: auto; }
  /* The stacked layout: each row is a block and each cell carries its column's name; sorting stays in "Sort by". */
  .report-rows table.report-rows-stacked, .report-rows-stacked tbody, .report-rows-stacked tr { display: block; width: 100%; min-width: 0; }
  .report-rows-stacked thead { display: none; }
  .report-rows-stacked tbody tr { padding: 8px 0; border-bottom: 1px solid var(--border); }
  .report-rows .report-rows-table-wrap table.report-rows-stacked tbody td { display: grid; grid-template-columns: minmax(0, 40%) minmax(0, 1fr); gap: 8px; position: static; width: 100%; min-width: 0; padding: 2px 8px; border: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
  .report-rows .report-rows-table-wrap table.report-rows-stacked tbody td:empty { display: none; }
  .report-rows-stacked td::before { content: attr(data-label); color: var(--text-muted-strong); }
}
`;

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function countTextFor(info, paged, format) {
  const n = (value) => formatCount(String(value), format).text ?? String(value);
  if (info.totalKnown) {
    if (info.total === 0) return '0 rows in this selection.';
    return `Showing ${n(info.rangeStart)}–${n(info.rangeEnd)} of ${n(info.total)} rows`;
  }
  const rows = info.rowCount;
  const base = rows === 0
    ? `No rows on page ${info.page + 1}`
    : `Showing ${n(rows)} row${rows === 1 ? '' : 's'} on page ${info.page + 1}`;
  if (!paged) return base;
  return `${base} · ${info.hasNext ? 'more rows may be available' : 'end of rows on this page'}`;
}

export function ReportRows({
  ariaLabel = 'Rows',
  heading = 'Rows',
  tableLabel = 'Rows table',
  tableClassName = 'plain-table',
  columns = [],
  rowKey,
  service,
  entity,
  params,
  source,
  basePredicates = [],
  filterFields = [],
  filters,
  onApplyFilters,
  onClearFilters,
  filterHint,
  showFilters = false,
  stacked = false,
  sortSpec = {},
  sort,
  onSortChange,
  defaultSort,
  paged = false,
  blocked = false,
  blockedMessage,
  emptyMessage = 'No rows in this selection.',
  loadingMessage = 'Loading rows…',
  errorMessage = 'Rows could not be loaded',
  onRefresh,
  onOpenRow,
  onShowAllRows,
  pageSizes = PAGE_SIZES,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  loadedSearch = false,
  searchPlaceholder = 'Search loaded rows',
  drillLabel,
  drillAriaLabel,
  drillIdentifier,
  numberPreferences,
}) {
  const contextPreferences = useReportNumberPreferences();
  const activePreferences = numberPreferences ?? contextPreferences;
  const searchId = `rows-search-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const sortId = `rows-sort-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const controlledFilters = filters !== undefined;
  const [localFilters, setLocalFilters] = useState(() => sanitizeFilters(filters ?? {}, filterFields));
  const cleanFilters = sanitizeFilters(controlledFilters ? filters : localFilters, filterFields);
  const appliedKey = JSON.stringify(cleanFilters);
  const [draft, setDraft] = useState(cleanFilters);

  useEffect(() => {
    setDraft(cleanFilters);
  }, [appliedKey]);

  const controlledSort = sort !== undefined && sort !== null;
  const [localSort, setLocalSort] = useState(() => normalizeSort(defaultSort ?? sort, sortSpec));
  const activeSort = normalizeSort(controlledSort ? sort : localSort, sortSpec);

  const sortOptions = sortOptionsFor(sortSpec, columns);

  function changeSort(field) {
    const next = toggleSort(activeSort, field, sortSpec);
    if (!controlledSort) setLocalSort(next);
    onSortChange?.(next);
  }

  function changeSortOption(value) {
    const option = sortOptions.find((item) => `${item.field}:${item.direction}` === value);
    if (!option) return;
    const next = normalizeSort({ field: option.field, direction: option.direction }, sortSpec);
    if (!controlledSort) setLocalSort(next);
    onSortChange?.(next);
  }

  // Page number is scoped to the current criteria: changing scope, filter or sort
  // starts again at page 1 without an effect-timing extra request.
  const criteriaKey = JSON.stringify({
    source: source?.key,
    params,
    basePredicates,
    filters: cleanFilters,
    order: orderByClause(activeSort, sortSpec),
  });
  const [pageState, setPageState] = useState({
    key: null,
    page: 0,
    size: normalizePageSize(defaultPageSize, pageSizes),
    markers: [''],
  });
  const pageSize = normalizePageSize(pageState.size, pageSizes);
  const currentPage = paged && pageState.key === criteriaKey ? pageState.page : 0;
  const [search, setSearch] = useState('');
  useEffect(() => {
    setSearch('');
  }, [criteriaKey]);

  // A marker carries the last row's values: it is dropped with its criteria, and when the page is blocked.
  useEffect(() => {
    if (!source) return;
    setPageState((now) => (now.key === null || (now.key === criteriaKey && !blocked)
      ? now : { ...now, key: null, page: 0, markers: [''] }));
  }, [criteriaKey, blocked]);

  const markers = pageState.key === criteriaKey ? pageState.markers : [''];
  const marker = markers[currentPage] ?? '';
  // The page's request function is new on every render; what it depends on is in the keys below.
  const sourceRef = useRef(source);
  sourceRef.current = source;

  const blockedKey = blocked ? `blocked:${blockedMessage ?? ''}` : null;
  const url = blocked || source ? null : buildRowsQuery({
    service,
    entity,
    params,
    basePredicates,
    filters: cleanFilters,
    filterFields,
    sort: activeSort,
    sortSpec,
    page: currentPage,
    pageSize,
    count: true,
  });
  const stateKey = blocked ? blockedKey : (url ?? JSON.stringify([criteriaKey, marker, pageSize]));

  const [state, setState] = useState({
    key: null, status: 'loading', rows: [], total: null, more: false, error: null,
  });
  const [retry, setRetry] = useState(0);
  const seqRef = useRef(0);
  const tableWrapRef = useRef(null);
  const tableRef = useRef(null);
  const [scrollX, setScrollX] = useState(false);

  useEffect(() => {
    if (blocked) {
      seqRef.current += 1;
      setState({ key: blockedKey, status: 'blocked', rows: [], total: null, more: false, error: null });
      return undefined;
    }
    const controller = new AbortController();
    const seq = ++seqRef.current;
    setState({ key: stateKey, status: 'loading', rows: [], total: null, more: false, error: null });
    const fromSource = async () => {
      const answer = await sourceRef.current.load({
        marker, pageSize, sort: activeSort, filters: cleanFilters, signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== seqRef.current) return;
      setState({ key: stateKey, status: 'ready', rows: Array.isArray(answer?.rows) ? answer.rows : [],
        total: parseCount(answer?.total), more: false, nextMarker: answer?.nextMarker || '',
        notice: answer?.notice, error: null });
    };
    const load = async () => {
      try {
        if (url === null) {
          await fromSource();
          return;
        }
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
            status: response.status, code: body.error?.code,
          });
        }
        const body = await response.json();
        if (controller.signal.aborted || seq !== seqRef.current) return;
        const value = Array.isArray(body?.value) ? body.value : [];
        const total = parseCount(body?.['@odata.count']);
        setState({ key: stateKey, status: 'ready', rows: value, total, more: value.length === pageSize, error: null });
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted || seq !== seqRef.current) return;
        setState({ key: stateKey, status: 'error', rows: [], total: null, more: false, error });
      }
    };
    load();
    return () => controller.abort();
  }, [stateKey, pageSize, retry]);

  const active = state.key === stateKey
    ? state
    : { key: stateKey, status: blocked ? 'blocked' : 'loading', rows: [], total: null, more: false, error: null };
  const measured = { page: currentPage, pageSize, rowCount: active.rows.length, total: active.total };
  const info = source
    ? markerPageInfo({ ...measured, nextMarker: active.nextMarker })
    : pageInfo({ ...measured, more: active.more });
  const notice = active.status === 'ready' && active.rows.length === 0 ? active.notice : undefined;

  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    const table = tableRef.current;
    if (!wrap || !table) {
      setScrollX(false);
      return undefined;
    }
    const measure = () => {
      // Where the second pinned column stops: the width the first one takes.
      const first = table.querySelector('thead th');
      if (first) wrap.style.setProperty('--report-rows-pin-left', `${first.getBoundingClientRect().width}px`);
      const needed = table.getBoundingClientRect().width > wrap.clientWidth + 1;
      setScrollX((current) => (current === needed ? current : needed));
    };
    measure();
    let observer;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(measure);
      observer.observe(wrap);
      observer.observe(table);
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [stateKey, active.status, active.rows.length, columns.length, pageSize, blocked]);

  const labelFor = (key) => sortSpec.labels?.[key]
    ?? columns.find((column) => column.key === key)?.label
    ?? key;
  const lead = leadFor(activeSort, sortSpec);
  const tieLabels = [...new Set((Array.isArray(sortSpec.tieBreakers) ? sortSpec.tieBreakers : [])
    .filter((field) => field !== activeSort.field && field !== lead?.field && isAllowedField(field, sortSpec.allowed)))]
    .map(labelFor);
  const sortText = activeSort.field
    ? `${lead ? `${lead.text}. ` : ''}Sorted by ${labelFor(activeSort.field)}, ${activeSort.direction === 'desc' ? 'descending' : 'ascending'}`
      + `${tieLabels.length ? `; ties by ${tieLabels.join(', ')}` : ''}.`
    : 'Default order.';
  const appliedText = filterSummary(cleanFilters, filterFields) || 'none';

  function toggleDraft(key, value) {
    setDraft((now) => {
      const next = { ...now };
      if (next[key] === value) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function applyFilters() {
    const clean = sanitizeFilters(draft, filterFields);
    if (!controlledFilters) setLocalFilters(clean);
    onApplyFilters?.(clean);
  }

  function clearFilters() {
    setDraft({});
    if (!controlledFilters) setLocalFilters({});
    onClearFilters?.();
  }

  function goToPage(next) {
    setPageState({ key: criteriaKey, page: normalizePage(next), size: pageSize,
      markers: source && next > currentPage ? markersAfter(markers, currentPage, active.nextMarker) : markers });
  }

  function changePageSize(value) {
    // A marker belongs to the page size it was made with.
    setPageState({ key: criteriaKey, page: 0, size: normalizePageSize(value, pageSizes), markers: [''] });
  }

  const ownWords = active.error ? source?.errorText?.(active.error) : undefined;
  const errorText = ownWords ?? (active.error?.code === 'VersionChanged'
    ? 'The data has changed since this view was loaded. Refresh to load the latest version.'
    : `${errorMessage}${active.error?.message ? `: ${active.error.message}` : ''}.`);

  // Loaded-rows search is presentation only: it narrows the rows already on the
  // current page and never queries the service or claims a complete search.
  const searchActive = loadedSearch && search.trim() !== '';
  const matchedRows = searchActive ? filterLoadedRows(active.rows, search, { columns }) : null;
  const matchedSet = matchedRows ? new Set(matchedRows) : null;
  const indexedRows = active.rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => !matchedSet || matchedSet.has(row));
  const showDrill = Boolean(drillLabel && onOpenRow);

  function openRowFromPointer(event, row) {
    const drill = event.currentTarget.querySelector?.('.report-rows-drill');
    if (drill && typeof drill.focus === 'function') drill.focus();
    onOpenRow?.(row);
  }

  const pinClass = (column, index) => (index === 1 && column.pinned ? 'report-rows-pin' : undefined);

  function renderLegacyCell(row, column) {
    if (column.render) return column.render(row);
    return fieldTypeFor(column.key, sortSpec) === 'date' ? datedText(row[column.key]) : row[column.key];
  }

  return (
    <section className="report-rows" aria-label={ariaLabel}>
      <style>{ROWS_STYLES}</style>
      {heading && <h2>{heading}</h2>}
      <p className="report-rows-summary">
        Applied filters: {appliedText}. {sortText}
      </p>
      {sortOptions.length > 0 && (
        <div className="report-rows-sort-control">
          <label htmlFor={sortId}>Sort by</label>
          <select
            id={sortId}
            value={`${activeSort.field}:${activeSort.direction}`}
            onChange={(event) => changeSortOption(event.target.value)}
          >
            {sortOptions.map((option) => (
              <option key={`${option.field}:${option.direction}`} value={`${option.field}:${option.direction}`}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {showFilters && (
        <form className="report-rows-filters" onSubmit={(event) => { event.preventDefault(); applyFilters(); }}>
          <fieldset>
            <legend>Quick filters</legend>
            {filterFields.map((field) => {
              const options = Array.isArray(field.options) ? field.options : [];
              return (
                <div className="report-rows-filter" key={field.key} role="group" aria-label={`${field.label ?? field.key} filter`}>
                  <span className="report-rows-filter-label">{field.label ?? field.key}</span>
                  {options.length === 0 && <span className="report-rows-filter-empty">No values in this scope.</span>}
                  {options.map((option) => {
                    const value = typeof option === 'string' ? option : option.value;
                    const label = typeof option === 'string' ? option : (option.label ?? option.value);
                    const pressed = draft[field.key] === value;
                    return (
                      <button
                        type="button"
                        key={value}
                        className={`chip${pressed ? ' active' : ''}`}
                        aria-pressed={pressed}
                        onClick={() => toggleDraft(field.key, value)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              );
            })}
            {filterHint && <p className="report-rows-filter-hint">{filterHint}</p>}
          </fieldset>
          <div className="report-rows-filter-actions">
            <button type="submit" className="btn primary sm">Apply filters</button>
            <button type="button" className="btn ghost sm" onClick={clearFilters}>Clear filters</button>
          </div>
        </form>
      )}
      {source ? null : loadedSearch ? (
        <>
          <div className="report-rows-search">
            <label htmlFor={searchId}>Search loaded rows</label>
            <input
              id={searchId}
              type="search"
              value={search}
              placeholder={searchPlaceholder}
              onChange={(event) => setSearch(event.target.value)}
            />
            <span className="report-rows-search-hint">Searches only the rows loaded on this page; the service has no free-text search contract.</span>
          </div>
          <p className="report-rows-note">
            Search loaded rows only: the service has no text-search contract for these rows. Filters and
            sorting are sent to the server; searching narrows only the rows already loaded on the current page.
          </p>
        </>
      ) : (
        <p className="report-rows-note">
          No free-text search: the service has no text-search contract for these rows. Filters and sorting
          are sent to the server; rows are never filtered or sorted in the browser.
        </p>
      )}
      {blocked && <p role="status">{blockedMessage}</p>}
      {!blocked && (
        <div
          ref={tableWrapRef}
          className={`table-wrap report-rows-table-wrap${scrollX ? ' report-rows-scroll-x' : ''}`}
          role="region"
          aria-label={tableLabel}
          tabIndex="0"
          onKeyDown={scrollTableWithKeyboard}
        >
          <table className={[tableClassName, stacked && 'report-rows-stacked'].filter(Boolean).join(' ') || undefined} ref={tableRef}>
            {tableLabel && <caption className="visually-hidden">{tableLabel}</caption>}
            <thead>
              <tr>
                {columns.map((column, columnIndex) => {
                  const canSort = column.sortable !== false && isAllowedField(column.key, sortSpec.allowed);
                  const isActive = canSort && activeSort.field === column.key;
                  const ariaSort = canSort
                    ? (isActive ? (activeSort.direction === 'asc' ? 'ascending' : 'descending') : 'none')
                    : undefined;
                  return (
                    <th key={column.key} scope="col" aria-sort={ariaSort} className={pinClass(column, columnIndex)}>
                      {canSort ? (
                        <button type="button" className="report-rows-sort" onClick={() => changeSort(column.key)}>
                          {column.label}
                          <span className="report-rows-sort-mark" aria-hidden="true">
                            {isActive ? (activeSort.direction === 'asc' ? ' ▲' : ' ▼') : ''}
                          </span>
                        </button>
                      ) : column.label}
                    </th>
                  );
                })}
                {showDrill && <th scope="col">{drillLabel}</th>}
              </tr>
            </thead>
            <tbody>
              {indexedRows.map(({ row, index }) => (
                <tr
                  key={rowKey ? rowKey(row, index) : index}
                  onClick={onOpenRow ? (event) => openRowFromPointer(event, row) : undefined}
                  data-drillable={onOpenRow ? 'true' : undefined}
                >
                  {columns.map((column, columnIndex) => {
                    const typed = resolveTypedColumn(row, column, activePreferences);
                    return (
                      <td
                        key={column.key}
                        className={[column.amount && 'amount', pinClass(column, columnIndex)].filter(Boolean).join(' ') || undefined}
                        data-state={typed?.state}
                        data-label={stacked ? column.label : undefined}
                      >
                        {typed ? <ReportNumber result={typed} /> : renderLegacyCell(row, column)}
                      </td>
                    );
                  })}
                  {showDrill && (
                    <td className="report-rows-drill-cell">
                      <button
                        type="button"
                        className="linkish report-rows-drill"
                        aria-label={typeof drillAriaLabel === 'function'
                          ? drillAriaLabel(row)
                          : drillName(drillLabel, row, drillIdentifier)}
                        onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
                      >
                        View <span aria-hidden="true">›</span>
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!blocked && active.status === 'loading' && (
        <>
          <p role="status">{loadingMessage}</p>
          <div className="report-rows-loading-skeleton" aria-hidden="true">
            <span /><span /><span />
          </div>
        </>
      )}
      {!blocked && active.status === 'error' && (
        <p role="alert" className="report-rows-error">
          {errorText}{' '}
          {active.error?.code === 'VersionChanged' && onRefresh
            ? <button type="button" className="linkish" onClick={onRefresh}>Refresh</button>
            : <button type="button" className="linkish" onClick={() => setRetry((n) => n + 1)}>Retry rows</button>}
        </p>
      )}
      {!blocked && active.status === 'ready' && !notice && (
        <p className="report-rows-count" role="status">
          {searchActive
            ? `${indexedRows.length} of ${active.rows.length} loaded rows on page ${info.page + 1} match "${search.trim()}" — search loaded rows only${info.totalKnown ? `; selection total ${formatCount(String(info.total), contextPreferences).text ?? info.total} rows` : ''}`
            : countTextFor(info, paged, contextPreferences)}
        </p>
      )}
      {!blocked && active.status === 'ready' && indexedRows.length === 0 && (
        <p role="status">
          {searchActive
            ? 'No loaded rows match this search. Search loaded rows only.'
            : (notice ?? emptyMessage)}
        </p>
      )}
      {!blocked && paged && active.status === 'ready' && !notice && (
        <div className="report-rows-pager">
          <button
            type="button"
            className="btn ghost sm"
            disabled={!info.hasPrev}
            onClick={() => goToPage(info.page - 1)}
          >
            Previous page
          </button>
          <span className="report-rows-page-number">
            Page {info.page + 1}{info.totalKnown ? ` of ${Math.max(1, info.totalPages)}` : ''}
          </span>
          <button
            type="button"
            className="btn ghost sm"
            disabled={!info.hasNext}
            onClick={() => goToPage(info.page + 1)}
          >
            Next page
          </button>
          <label className="report-rows-page-size">
            Rows per page
            <select value={pageSize} onChange={(event) => changePageSize(event.target.value)}>
              {pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
      )}
      {!blocked && !paged && active.status === 'ready' && active.rows.length > 0 && onShowAllRows && (
        <button type="button" className="btn ghost sm" onClick={onShowAllRows}>View full rows table</button>
      )}
    </section>
  );
}
