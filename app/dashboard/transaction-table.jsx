// Shared TransactionTable for report Transaction tabs (owner brief section B,
// slice S1). Reusable React component plus pure helpers in transaction-table.js.
//
// Parent contract for waves 2-4:
//   Props
//     columns        Column specs: { key, label, amount? | kind:'amount',
//                    currency?: ISO | (row)=>ISO, currencyField?, valueField?,
//                    render?(row,{preferences}), kind?:'date', optional?:true,
//                    required?:true, sortable?:false }. Default business columns
//                    are the 10-12 non-optional columns; optional extra fields
//                    start hidden and can be picked/reset. Amount cells are
//                    exact decimal strings, right-aligned with ISO currency.
//     sortSpec       { allowed: [...], keyFields: [...] } required; keyFields
//                    is the complete stable row key and every key field must
//                    be in allowed. The helpers append all key fields as
//                    ascending tie-breaks and throw if the key is missing.
//                    Optional: defaultField, defaultDirection, fieldTypes,
//                    fieldDirections, labels, lead, tieBreakers.
//     sort / onSortChange
//                    Controlled server sort ({field,direction}); a header or
//                    "Sort by" change emits the next sort and nothing more.
//     search / onSearchChange
//                    Controlled server search string; Search/Clear only emit
//                    the trimmed query. No row on the page is filtered here.
//     source         { key, mode?: 'offset' | 'marker', load(request, context?)
//                    -> Promise<{ rows, total?, nextMarker?, notice?,
//                    unpublished? }>, errorText?(error) }.
//                    request is { mode, page, pageSize, offset, marker, sort,
//                    orderBy, search, signal }. source.key (scope, filters,
//                    version) resets to page 0 and drops markers when changed.
//                    offset mode pages by page * pageSize; marker mode sends
//                    the saved marker for the current page and follows
//                    nextMarker, not the row count. total is the server count
//                    for the whole filtered population; null/absent is shown
//                    honestly as unavailable, never invented.
//     numberPreferences
//                    Optional user number prefs; otherwise follows the report
//                    number context or saved shell format (default exact,
//                    2 decimals, thousands separator, ISO currency).
//     unpublished    Boolean/string/{title,message} when the measure is not
//                    published for this scope; separately distinct from empty.
//     exportSlot / onExport / exportLabel / exportDisabled / exportHint
//                    Optional whole-filtered-population export control. The
//                    component never downloads; a report wires its audited
//                    full-population export separately from this page.
//     summarySlot / filterSlot
//                    Optional parent content: parent total/count once above
//                    the list, and report-owned typed server filters. Filters
//                    belong in source.key, never applied to loaded rows.
//     onOpenRow / rowActionLabel / drillIdentifier / drillAriaLabel
//                    Optional row detail action (button plus pointer row
//                    click). Parent owns detail/Back state and focus restore.
//     ariaLabel, heading, tableLabel, caption, messages
//                    Accessible section/region/table names and per-state text.
//   States: loading, ready, empty, notice, error, unpublished are separate
//   (`data-state`). There is no client fetch-all, no client sort/filter and no
//   silent cap. Keyboard focus uses the shared :focus-visible outline; the wide
//   table scrolls only inside its own region (ArrowLeft/ArrowRight when focused)
//   and stacks into cards at narrow widths.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { datedText } from './date-format.js';
import { formatCount } from './number-format.js';
import { normalizeNumberPreferences } from './preferences.js';
import { useReportNumberPreferences } from './report-values.jsx';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  drillName,
  isAllowedField,
  markersAfter,
  normalizePage,
  normalizePageSize,
  normalizeSort,
  parseCount,
  sortOptionsFor,
  toggleSort,
} from './report-rows.js';
import { noStop } from './sentence.js';
import {
  buildTransactionQuery,
  columnCellValue,
  columnPlan,
  currencyForColumn,
  formatTransactionAmount,
  normalizePagingMode,
  resetColumnSelection,
  resolveColumnSelection,
  toggleColumnSelection,
  transactionKeyFields,
  transactionOrderBy,
  transactionPageInfo,
  transactionPagingLabels,
  transactionSortSummary,
} from './transaction-table.js';
import { TRANSACTION_TABLE_STYLES } from './transaction-table-styles.js';

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function unpublishedDetails(value, fallbackMessage) {
  if (typeof value === 'string' && value.trim()) {
    return { title: 'Transactions not published', message: value.trim() };
  }
  if (value && typeof value === 'object') {
    const title = typeof value.title === 'string' && value.title.trim()
      ? value.title.trim() : 'Transactions not published';
    const message = typeof value.message === 'string' && value.message.trim()
      ? value.message.trim() : fallbackMessage;
    return { title, message };
  }
  return { title: 'Transactions not published', message: fallbackMessage };
}

function AmountCell({ value, iso, preferences }) {
  const result = formatTransactionAmount(value, { iso, preferences });
  if (!result.ok) {
    return <span className="txn-missing" data-state={result.status} title={result.title}>{result.display}</span>;
  }
  const needsAccessibleExact = result.accessibleText && result.accessibleText !== result.text;
  return (
    <span className="txn-money" data-state={result.status} title={result.title}>
      <span className="txn-money-display" aria-hidden={needsAccessibleExact ? 'true' : undefined}>{result.text}</span>
      {needsAccessibleExact ? <span className="visually-hidden">{result.accessibleText}</span> : null}
    </span>
  );
}

function isAmountColumn(column) {
  return column?.amount === true || column?.kind === 'amount' || column?.align === 'right';
}

export function TransactionTable({
  ariaLabel = 'Transactions',
  heading = null,
  tableLabel = 'Transactions table',
  caption = null,
  summarySlot = null,
  filterSlot = null,
  columns = [],
  sortSpec = {},
  sort,
  onSortChange,
  search = '',
  onSearchChange,
  searchLabel = 'Search all transactions',
  searchPlaceholder = 'Search all rows',
  source,
  numberPreferences,
  defaultPageSize = DEFAULT_PAGE_SIZE,
  emptyMessage = 'No transactions in this selection.',
  loadingMessage = 'Loading transactions…',
  errorMessage = 'Transactions could not be loaded',
  unpublished = false,
  unpublishedMessage = 'This measure is not published for the current selection. Nothing is shown rather than a zero or empty list.',
  onRefresh,
  onError,
  onOpenRow,
  rowKey,
  rowActionLabel = 'View',
  drillIdentifier,
  drillAriaLabel,
  exportSlot = null,
  onExport,
  exportLabel = 'Export whole filtered population',
  exportDisabled = false,
  exportHint = 'Exports cover the whole filtered population, not only the rows on this page.',
  sortLabel = 'Sort by',
}) {
  if (!source || typeof source.load !== 'function') {
    throw new Error('TransactionTable requires a source with a load(request) function.');
  }
  const contextPreferences = useReportNumberPreferences();
  const activePreferences = normalizeNumberPreferences(numberPreferences ?? contextPreferences);
  const plan = columnPlan(columns);
  const columnsSignature = plan.columns
    .map((column) => `${column.key}:${column.optional ? 'o' : 'd'}:${column.required ? 'r' : 'x'}`)
    .join('|');
  const [columnState, setColumnState] = useState(() => ({ key: columnsSignature, keys: plan.defaults }));
  const selectedKeys = columnState.key === columnsSignature ? columnState.keys : plan.defaults;
  const visibleColumns = resolveColumnSelection(columns, selectedKeys);
  const visibleKeySet = new Set(visibleColumns.map((column) => column.key));

  const activeSort = normalizeSort(sort, sortSpec);
  const orderBy = transactionOrderBy(activeSort, sortSpec);
  const rowKeyFields = transactionKeyFields(sortSpec);
  const sortOptions = sortOptionsFor(sortSpec, plan.columns);
  const sortSummary = transactionSortSummary(activeSort, sortSpec, plan.columns);
  const mode = normalizePagingMode(source.mode);

  const appliedSearch = typeof search === 'string' ? search.trim() : '';
  const [searchDraft, setSearchDraft] = useState(appliedSearch);
  useEffect(() => {
    setSearchDraft(appliedSearch);
  }, [appliedSearch]);

  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const searchId = `txn-search-${rawId}`;
  const sortId = `txn-sort-${rawId}`;

  const [pageState, setPageState] = useState(() => ({
    key: null,
    page: 0,
    size: normalizePageSize(defaultPageSize),
    markers: [''],
  }));
  const pageSize = normalizePageSize(pageState.size);
  const sourceKey = JSON.stringify(source.key ?? null);
  const criteriaKey = JSON.stringify([sourceKey, orderBy, appliedSearch, pageSize, mode]);
  const pageMatches = pageState.key === criteriaKey;
  const currentPage = pageMatches ? pageState.page : 0;
  const markers = pageMatches ? pageState.markers : [''];
  const currentMarker = mode === 'marker' ? (markers[currentPage] ?? '') : '';
  // Commit the reset when scope/filter/sort/search/page-size changes, so
  // returning to earlier criteria later starts at page 1 instead of reviving
  // the page that criteria once held.
  useEffect(() => {
    setPageState((current) => (current.key === criteriaKey
      ? current
      : { key: criteriaKey, page: 0, size: current.size, markers: [''] }));
  }, [criteriaKey]);
  const request = buildTransactionQuery({
    sort: activeSort,
    sortSpec,
    search: appliedSearch,
    page: currentPage,
    pageSize,
    marker: currentMarker,
    mode,
  });
  const stateKey = JSON.stringify([criteriaKey, currentPage, request.pageSize, request.marker]);

  const preventLoad = Boolean(unpublished);
  const [state, setState] = useState({
    key: null, status: 'loading', rows: [], total: null, nextMarker: '', notice: null, unpublished: null, error: null,
  });
  const [retry, setRetry] = useState(0);
  const seqRef = useRef(0);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const requestRef = useRef(request);
  requestRef.current = request;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const tableWrapRef = useRef(null);
  const tableRef = useRef(null);
  const [scrollX, setScrollX] = useState(false);

  useEffect(() => {
    if (preventLoad) {
      seqRef.current += 1;
      setState({
        key: stateKey, status: 'unpublished', rows: [], total: null, nextMarker: '', notice: null, unpublished: null, error: null,
      });
      return undefined;
    }
    const controller = new AbortController();
    const seq = ++seqRef.current;
    setState({
      key: stateKey, status: 'loading', rows: [], total: null, nextMarker: '', notice: null, unpublished: null, error: null,
    });
    const run = async () => {
      try {
        const answer = await sourceRef.current.load({ ...requestRef.current, signal: controller.signal });
        if (controller.signal.aborted || seq !== seqRef.current) return;
        const rows = Array.isArray(answer?.rows) ? answer.rows : [];
        const answerUnpublished = answer?.unpublished
          ?? (answer?.state === 'unpublished' ? (answer?.message ?? true) : null);
        if (answerUnpublished) {
          setState({
            key: stateKey, status: 'unpublished', rows: [], total: null, nextMarker: '',
            notice: null, unpublished: answerUnpublished, error: null,
          });
          return;
        }
        setState({
          key: stateKey,
          status: 'ready',
          rows,
          total: parseCount(answer?.total),
          nextMarker: typeof answer?.nextMarker === 'string' ? answer.nextMarker : '',
          notice: answer?.notice ?? null,
          unpublished: null,
          error: null,
        });
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted || seq !== seqRef.current) return;
        setState({
          key: stateKey, status: 'error', rows: [], total: null, nextMarker: '', notice: null, unpublished: null, error,
        });
        onErrorRef.current?.(error);
      }
    };
    run();
    return () => controller.abort();
  }, [stateKey, retry, preventLoad]);

  const active = state.key === stateKey
    ? state
    : {
      key: stateKey, status: 'loading', rows: [], total: null, nextMarker: '', notice: null, unpublished: null, error: null,
    };
  const info = transactionPageInfo({
    mode,
    page: currentPage,
    pageSize,
    rowCount: active.rows.length,
    total: active.total,
    nextMarker: active.nextMarker,
    more: active.rows.length === pageSize,
  });
  const labels = transactionPagingLabels(info, {
    formatCount: (value) => formatCount(String(value), activePreferences).text ?? String(value),
  });

  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    const table = tableRef.current;
    if (!wrap || !table) {
      setScrollX(false);
      return undefined;
    }
    const measure = () => {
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
  }, [stateKey, active.status, active.rows.length, visibleColumns.length, pageSize, preventLoad]);

  function goToPage(next) {
    const nextPage = normalizePage(next);
    const nextMarkers = mode === 'marker' && nextPage > currentPage
      ? markersAfter(markers, currentPage, active.nextMarker || '')
      : markers;
    setPageState({ key: criteriaKey, page: nextPage, size: pageSize, markers: nextMarkers });
  }

  function changePageSize(value) {
    const size = normalizePageSize(value);
    if (size === pageSize) return;
    setPageState({ key: criteriaKey, page: 0, size, markers: [''] });
  }

  function changeHeaderSort(field) {
    if (!isAllowedField(field, sortSpec.allowed)) return;
    onSortChange?.(toggleSort(activeSort, field, sortSpec));
  }

  function changeSortOption(value) {
    const option = sortOptions.find((item) => `${item.field}:${item.direction}` === value);
    if (!option) return;
    onSortChange?.(normalizeSort({ field: option.field, direction: option.direction }, sortSpec));
  }

  function submitSearch(event) {
    event.preventDefault();
    const next = searchDraft.trim();
    if (next !== appliedSearch) onSearchChange?.(next);
    else setSearchDraft(appliedSearch);
  }

  function clearSearch() {
    setSearchDraft('');
    if (appliedSearch !== '') onSearchChange?.('');
  }

  function toggleColumn(key) {
    const next = toggleColumnSelection(columns, selectedKeys, key);
    setColumnState({ key: columnsSignature, keys: next });
  }

  function resetColumns() {
    setColumnState({ key: columnsSignature, keys: resetColumnSelection(columns) });
  }

  function keyForRow(row, index) {
    if (typeof rowKey === 'function') return rowKey(row, index);
    const parts = rowKeyFields.map((field) => {
      const value = row?.[field];
      return value === null || value === undefined ? '' : String(value);
    });
    return parts.some((part) => part !== '') ? parts.join('\u001f') : `row-${index}`;
  }

  function openRowFromPointer(event, row) {
    const drill = event.currentTarget.querySelector?.('.txn-drill');
    if (drill && typeof drill.focus === 'function') drill.focus();
    onOpenRow?.(row);
  }

  function renderCell(row, column) {
    if (typeof column.render === 'function') return column.render(row, { preferences: activePreferences });
    const value = columnCellValue(column, row);
    if (isAmountColumn(column)) {
      return <AmountCell value={value} iso={currencyForColumn(column, row)} preferences={activePreferences} />;
    }
    if (column.kind === 'date' && value !== null && value !== undefined && value !== '') {
      return datedText(value);
    }
    if (value === null || value === undefined || value === '') return '—';
    return String(value);
  }

  function renderHeading() {
    return heading ? <h2>{heading}</h2> : null;
  }

  const showExport = Boolean(exportSlot) || typeof onExport === 'function';
  const unpublishedActive = preventLoad || active.status === 'unpublished';
  if (unpublishedActive) {
    const details = unpublishedDetails(preventLoad ? unpublished : active.unpublished, unpublishedMessage);
    return (
      <section className="transaction-table" aria-label={ariaLabel} data-state="unpublished">
        <style>{TRANSACTION_TABLE_STYLES}</style>
        {renderHeading()}
        {summarySlot}
        <div className="txn-state" data-state="unpublished" role="status">
          <p className="txn-state-title">{details.title}</p>
          <p>{details.message}</p>
        </div>
      </section>
    );
  }

  const isLoading = active.status === 'loading';
  const showDrill = Boolean(onOpenRow);
  const columnsForTable = visibleColumns;
  const errorOwnWords = active.error && typeof source.errorText === 'function'
    ? source.errorText(active.error) : undefined;
  const errorText = errorOwnWords ?? (active.error?.code === 'VersionChanged'
    ? 'The data has changed since this view was loaded. Refresh to load the latest version.'
    : `${errorMessage}${active.error?.message ? `: ${noStop(active.error.message)}` : ''}.`);
  const canShowPager = active.status === 'ready' && !active.notice && (active.rows.length > 0 || info.hasPrev || info.hasNext);
  const onlyOneColumn = columnsForTable.length <= 1;

  return (
    <section
      className="transaction-table"
      aria-label={ariaLabel}
      aria-busy={isLoading ? 'true' : undefined}
      data-state={active.status}
    >
      <style>{TRANSACTION_TABLE_STYLES}</style>
      {renderHeading()}
      {summarySlot}
      <div className="txn-toolbar">
        <form className="txn-search" role="search" aria-label={searchLabel} onSubmit={submitSearch}>
          <label htmlFor={searchId}>{searchLabel}</label>
          <input
            id={searchId}
            type="search"
            value={searchDraft}
            placeholder={searchPlaceholder}
            autoComplete="off"
            onChange={(event) => setSearchDraft(event.target.value)}
          />
          <button type="submit" className="btn primary sm">Search</button>
          {(searchDraft || appliedSearch) && (
            <button type="button" className="btn ghost sm" onClick={clearSearch}>Clear search</button>
          )}
        </form>
        <div className="txn-controls">
          {sortOptions.length > 0 && (
            <label className="txn-sort" htmlFor={sortId}>
              {sortLabel}
              <select id={sortId} value={`${activeSort.field}:${activeSort.direction}`} onChange={(event) => changeSortOption(event.target.value)}>
                {sortOptions.map((option) => (
                  <option key={`${option.field}:${option.direction}`} value={`${option.field}:${option.direction}`}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <details className="txn-column-picker">
            <summary>Choose columns ({columnsForTable.length} of {plan.columns.length})</summary>
            <fieldset>
              <legend>Columns</legend>
              {plan.columns.map((column) => {
                const checked = visibleKeySet.has(column.key);
                return (
                  <label key={column.key} className="txn-column-option">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={column.required || (onlyOneColumn && checked)}
                      onChange={() => toggleColumn(column.key)}
                    />
                    <span>
                      {column.label}
                      {column.optional ? <span className="txn-column-optional"> (optional)</span> : null}
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <button type="button" className="btn ghost sm" onClick={resetColumns}>Reset to default columns</button>
          </details>
          {exportSlot ? <div className="txn-export-slot">{exportSlot}</div> : null}
          {!exportSlot && typeof onExport === 'function' ? (
            <button
              type="button"
              className="btn ghost sm"
              disabled={exportDisabled}
              onClick={() => onExport()}
            >
              {exportLabel}
            </button>
          ) : null}
        </div>
      </div>
      {showExport && exportHint ? <p className="txn-export-hint">{exportHint}</p> : null}
      {filterSlot ? <div className="txn-filter-slot">{filterSlot}</div> : null}
      <p className="txn-sort-summary">{sortSummary}</p>
      <p className="txn-search-note">
        Search, sort and paging run on the server across every eligible row; the table never filters or sorts only this page.
      </p>
      {active.status === 'loading' && (
        <div className="txn-state" data-state="loading">
          <p role="status">{loadingMessage}</p>
          <div className="txn-skeleton" aria-hidden="true"><span /><span /><span /></div>
        </div>
      )}
      {active.status === 'error' && (
        <div className="txn-state" data-state="error" role="alert">
          <p>
            {errorText}{' '}
            {active.error?.code === 'VersionChanged' && typeof onRefresh === 'function'
              ? <button type="button" className="linkish" onClick={onRefresh}>Refresh</button>
              : <button type="button" className="linkish" onClick={() => setRetry((value) => value + 1)}>Retry transactions</button>}
          </p>
        </div>
      )}
      {active.status === 'ready' && active.rows.length === 0 && active.notice && (
        <div className="txn-state" data-state="notice" role="status">{active.notice}</div>
      )}
      {active.status === 'ready' && active.rows.length === 0 && !active.notice && (
        <>
          {info.totalKnown && <p className="txn-count" role="status">{labels.countText}</p>}
          <div className="txn-state" data-state="empty" role="status">{emptyMessage}</div>
        </>
      )}
      {active.status === 'ready' && active.rows.length > 0 && (
        <>
          <p className="txn-count" role="status">{labels.countText}</p>
          <div
            ref={tableWrapRef}
            className={`txn-table-wrap${scrollX ? ' txn-scroll-x' : ''}`}
            role="region"
            aria-label={tableLabel}
            tabIndex="0"
            onKeyDown={scrollTableWithKeyboard}
          >
            <table ref={tableRef} className={`txn-table txn-stacked`}>
              <caption className="visually-hidden">{caption ?? tableLabel}</caption>
              <thead>
                <tr>
                  {columnsForTable.map((column) => {
                    const canSort = column.sortable !== false && isAllowedField(column.key, sortSpec.allowed);
                    const isActive = canSort && activeSort.field === column.key;
                    const ariaSort = canSort
                      ? (isActive ? (activeSort.direction === 'asc' ? 'ascending' : 'descending') : 'none')
                      : undefined;
                    return (
                      <th
                        key={column.key}
                        scope="col"
                        aria-sort={ariaSort}
                        className={isAmountColumn(column) ? 'txn-amount' : undefined}
                      >
                        {canSort ? (
                          <button type="button" className="txn-sort-button" onClick={() => changeHeaderSort(column.key)}>
                            {column.label}
                            <span className="txn-sort-mark" aria-hidden="true">
                              {isActive ? (activeSort.direction === 'asc' ? ' ▲' : ' ▼') : ''}
                            </span>
                          </button>
                        ) : column.label}
                      </th>
                    );
                  })}
                  {showDrill && <th scope="col">{rowActionLabel}</th>}
                </tr>
              </thead>
              <tbody>
                {active.rows.map((row, index) => (
                  <tr
                    key={keyForRow(row, index)}
                    onClick={onOpenRow ? (event) => openRowFromPointer(event, row) : undefined}
                    data-drillable={onOpenRow ? 'true' : undefined}
                  >
                    {columnsForTable.map((column) => (
                      <td
                        key={column.key}
                        className={isAmountColumn(column) ? 'txn-amount' : undefined}
                        data-label={column.label}
                      >
                        {renderCell(row, column)}
                      </td>
                    ))}
                    {showDrill && (
                      <td className="txn-drill-cell" data-label={rowActionLabel}>
                        <button
                          type="button"
                          className="linkish txn-drill"
                          aria-label={typeof drillAriaLabel === 'function'
                            ? drillAriaLabel(row)
                            : drillName(rowActionLabel, row, drillIdentifier)}
                          onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
                        >
                          {rowActionLabel} <span aria-hidden="true">›</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {canShowPager && (
        <div className="txn-pager">
          <button
            type="button"
            className="btn ghost sm"
            disabled={!info.hasPrev}
            onClick={() => goToPage(info.page - 1)}
          >
            Previous page
          </button>
          <span className="txn-page-number">{labels.pageText}</span>
          <button
            type="button"
            className="btn ghost sm"
            disabled={!info.hasNext}
            onClick={() => goToPage(info.page + 1)}
          >
            Next page
          </button>
          <label className="txn-page-size">
            Rows per page
            <select value={pageSize} onChange={(event) => changePageSize(event.target.value)}>
              {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
      )}
    </section>
  );
}

export default TransactionTable;
