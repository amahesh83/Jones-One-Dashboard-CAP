// Published People aggregates: company coverage, exact creator-class groups and, while creator display is on,
// one row per creator, read from the live version.
// Amounts are displayed as the exact returned text and are never parsed, rounded or summed.
// Coverage is read first to learn the publication version that pins Groups; Coverage uses the
// shared rows helpers directly so its first request stays unpinned and every later page, sort
// or scope change is pinned, while Groups uses the shared ReportRows table (which cannot report
// the response version back to the page before its first request).
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  buildRowsQuery,
  normalizePage,
  normalizePageSize,
  normalizeSort,
  orderByClause,
  pageInfo,
  parseCount,
  sortOptionsFor,
  toggleSort,
} from '../../report-rows.js';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
} from '../../service-state.js';
import { canonicalDecimalText, panelStateForFailure } from '../po-overview/procurement-cf.js';
import styles from './styles.js';
import {
  PEOPLE_EUR_DEFINITION, PEOPLE_EUR_VALUATION, PeopleEurScope, PeopleEurTables, usePeopleEur,
} from './eur.jsx';
import { EUR_NOTHING_PUBLISHED } from '../../eur-figures.jsx';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { usePinned } from '../../use-pinned.js';
import { routeTabFromValue, routeTabToHashPart } from '../../report-slice.js';

const SERVICE = 'odata/v4/people/';
const PEOPLE_NOTES = notesFor('people');
// The shared note still says "created in the selected period"; the supported
// source basis is the PO document date (EKKO-BEDAT), explicitly not a creation
// date, so the page states the supported basis and keeps the limitation visible.
const PEOPLE_DEFINITION = 'PR and PO documents counted separately on the published document-date basis (not a creation date), grouped by company, document kind, creator classification and document currency; business classification figures are a floor and amounts stay in the document currency.';
// Page-local override of the shared People note: the shared report-notes
// wording still says "Creation date", which contradicts the supported PO
// document-date basis (EKKO-BEDAT). Replace only the Date rule line here so
// the opened calculation disclosure matches the page without editing the
// shared notes module.
const PEOPLE_CALCULATION = calculationLines(PEOPLE_NOTES).map((line) => (line.label === 'Date rule'
  ? {
    ...line,
    text: 'Date basis: PO document date (EKKO.BEDAT), ordered inclusive; the measure groups by each company publication period, from its first to its last date. The dashboard date range is ignored, and no creation timestamp or last-change date is used.',
  }
  : line));
// What the frame says instead while the page is read in group currency EUR.
const EUR_FRAME = {
  definition: PEOPLE_EUR_DEFINITION,
  calculation: PEOPLE_CALCULATION.map((line) => (line.label === 'Valuation' ? { ...line, text: PEOPLE_EUR_VALUATION } : line)),
};
const COVERAGE_SELECT = ['version', 'company_code', 'date_from', 'date_to', 'state', 'documents', 'unclassified_documents', 'unvalued_documents', 'reason', 'ids_shown', 'labels_shown'];
const GROUP_SELECT = ['version', 'company_code', 'document_kind', 'classification', 'currency_code', 'amount_text', 'documents'];
// The creator rows: read only while an administrator has creator display switched on (Coverage says so).
const CREATOR_SELECT = ['version', 'company_code', 'creator_id', 'document_kind', 'classification', 'currency_code', 'amount_text', 'documents'];

const COVERAGE_FIELDS = [
  { key: 'company_code', label: 'Company' },
  { key: 'date_from', label: 'Period', render: (row) => periodText(row) },
  { key: 'state', label: 'State' },
  { key: 'documents', label: 'Documents', amount: true },
  { key: 'unclassified_documents', label: 'Unclassified documents', amount: true },
  { key: 'unvalued_documents', label: 'Orders with no currency', amount: true },
  { key: 'reason', label: 'Reason' },
];

const GROUP_FIELDS = [
  { key: 'company_code', label: 'Company' },
  { key: 'document_kind', label: 'Document kind' },
  { key: 'classification', label: 'Classification' },
  { key: 'currency_code', label: 'Currency' },
  { key: 'amount_text', label: 'Amount (document currency, to be confirmed)', amount: true },
  { key: 'documents', label: 'Documents', amount: true, render: (row) => <ReportNumber value={row.documents === null || row.documents === undefined ? null : String(row.documents)} role="count" company={row.company_code} label="Documents" /> },
];

const CREATOR_FIELDS = [
  GROUP_FIELDS[0],
  { key: 'creator_id', label: 'Creator ID' },
  ...GROUP_FIELDS.slice(1),
];
// With the reader allowed to see names (Coverage says so), the name stands beside the ID. Asking for it otherwise
// is refused by the service.
const NAMED_CREATOR_FIELDS = [
  ...CREATOR_FIELDS.slice(0, 2),
  { key: 'creator_name', label: 'Creator name' },
  ...CREATOR_FIELDS.slice(2),
];

// Server-side sort allow-lists: real OData fields only, with the old default order kept as
// the stable tie-break order.
const COVERAGE_SORT = {
  allowed: COVERAGE_FIELDS.map(({ key }) => key),
  tieBreakers: ['company_code'],
  defaultField: 'documents',
  defaultDirection: 'desc',
  fieldTypes: { documents: 'count', unclassified_documents: 'count', unvalued_documents: 'count', date_from: 'date' },
  labels: Object.fromEntries(COVERAGE_FIELDS.map(({ key, label }) => [key, label])),
};

const GROUP_SORT = {
  allowed: GROUP_FIELDS.map(({ key }) => key),
  tieBreakers: ['company_code', 'document_kind', 'currency_code', 'classification'],
  defaultField: 'documents',
  defaultDirection: 'desc',
  fieldTypes: { documents: 'count', amount_text: 'amount' },
  labels: Object.fromEntries(GROUP_FIELDS.map(({ key, label }) => [key, label])),
};

// Listed by company and creator ID. Sorting creators by count or amount is not offered: the page ranks no individual.
const CREATOR_SORT = {
  allowed: ['company_code', 'creator_id', 'document_kind', 'classification', 'currency_code'],
  tieBreakers: ['company_code', 'creator_id', 'document_kind', 'currency_code', 'classification'],
  defaultField: 'company_code',
  defaultDirection: 'asc',
  labels: Object.fromEntries(CREATOR_FIELDS.map(({ key, label }) => [key, label])),
};

function isVersionConflict(failure) {
  return isVersionChangedFailure(failure);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function valueText(value) {
  return value === null || value === undefined ? 'Not available' : String(value);
}

function periodText(row) {
  return datedText(row.date_from && row.date_to ? `${row.date_from} – ${row.date_to}` : valueText(row.date_from ?? row.date_to));
}

function stateText(row) {
  const state = valueText(row.state);
  return row.state === 'available' ? state : `${state} · classification not available`;
}

function countTextFor(info, paged) {
  if (info.totalKnown) {
    if (info.total === 0) return '0 rows in this selection.';
    return `Showing ${info.rangeStart}–${info.rangeEnd} of ${info.total} rows`;
  }
  const rows = info.rowCount;
  const base = rows === 0
    ? `No rows on page ${info.page + 1}`
    : `Showing ${rows} row${rows === 1 ? '' : 's'} on page ${info.page + 1}`;
  if (!paged) return base;
  return `${base} · ${info.hasNext ? 'more rows may be available' : 'end of rows on this page'}`;
}

function coverageCell(row, key) {
  switch (key) {
    case 'company_code': return valueText(row.company_code);
    case 'date_from': return periodText(row);
    case 'state': return stateText(row);
    case 'documents':
      return row.documents === null || row.documents === undefined
        ? <ReportNumber value={null} role="count" company={row.company_code} label="Documents" />
        : <ReportNumber value={String(row.documents)} role="count" company={row.company_code} label="Documents" />;
    case 'unclassified_documents':
      return row.unclassified_documents === null || row.unclassified_documents === undefined
        ? <ReportNumber value={null} role="count" company={row.company_code} label="Unclassified documents" />
        : <ReportNumber value={String(row.unclassified_documents)} role="count" company={row.company_code} label="Unclassified documents" />;
    case 'unvalued_documents':
      return <ReportNumber value={row.unvalued_documents === null || row.unvalued_documents === undefined ? null : String(row.unvalued_documents)} role="count" company={row.company_code} label="Orders with no currency" />;
    case 'reason': return row.reason ? String(row.reason) : '—';
    default: return valueText(row[key]);
  }
}

function CoverageRows({
  state, sort, onSortChange, onSortOptionChange, page, pageSize, onPage, onPageSizeChange, onRetry, onRefreshReport,
}) {
  const { status, rows, total, more, error } = state;
  const info = pageInfo({ page, pageSize, rowCount: rows.length, total, more });
  const showTable = status === 'ready' && rows.length > 0;
  const versionChanged = isVersionConflict(error);
  const errorText = versionChanged
    ? 'The data has changed since this view was loaded. Refresh to load the latest version.'
    : `${failureMessageFor(error, 'Coverage rows', 'Coverage rows could not be loaded')}`;
  const sortId = `people-sort-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const sortOptions = sortOptionsFor(COVERAGE_SORT, COVERAGE_FIELDS);

  return (
    <>
      {sortOptions.length > 0 && (
        <div className="report-rows-sort-control">
          <label htmlFor={sortId}>Sort by</label>
          <select
            id={sortId}
            value={`${sort.field}:${sort.direction}`}
            onChange={(event) => {
              const option = sortOptions.find((item) => `${item.field}:${item.direction}` === event.target.value);
              if (option) onSortOptionChange?.({ field: option.field, direction: option.direction });
            }}
          >
            {sortOptions.map((option) => (
              <option key={`${option.field}:${option.direction}`} value={`${option.field}:${option.direction}`}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {showTable && (
        <div
          className="people-table-wrap"
          role="region"
          aria-label="People coverage table"
          tabIndex="0"
          onKeyDown={scrollTableWithKeyboard}
        >
          <table className="people-table">
            <caption className="visually-hidden">People publication coverage by company, showing period, state and document counts</caption>
            <thead>
              <tr>
                {COVERAGE_FIELDS.map((column) => {
                  const sortable = COVERAGE_SORT.allowed.includes(column.key);
                  const isActive = sortable && sort.field === column.key;
                  const ariaSort = sortable
                    ? (isActive ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none')
                    : undefined;
                  return (
                    <th key={column.key} scope="col" aria-sort={ariaSort}>
                      {sortable ? (
                        <button type="button" className="report-rows-sort" onClick={() => onSortChange(column.key)}>
                          {column.label}
                          <span className="report-rows-sort-mark" aria-hidden="true">
                            {isActive ? (sort.direction === 'asc' ? ' ▲' : ' ▼') : ''}
                          </span>
                        </button>
                      ) : column.label}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.company_code}>
                  {COVERAGE_FIELDS.map((column) => (
                    column.key === 'company_code'
                      ? <th key={column.key} scope="row">{coverageCell(row, column.key)}</th>
                      : (
                        <td key={column.key} className={column.amount ? 'amount' : undefined}>
                          {coverageCell(row, column.key)}
                        </td>
                      )
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {status === 'loading' && <ReportStatePanel state="loading" skeleton="table" />}
      {status === 'error' && (
        <ReportStatePanel
          state="error"
          title={versionChanged ? 'Version changed' : 'Could not load coverage'}
          reason={errorText}
          onRetry={versionChanged && onRefreshReport
            ? onRefreshReport
            : onRetry}
          retryLabel={versionChanged && onRefreshReport ? 'Refresh report' : 'Retry coverage'}
        />
      )}
      {status === 'ready' && (
        <p className="report-rows-count" role="status">{countTextFor(info, true)}</p>
      )}
      {status === 'ready' && rows.length === 0 && (
        <ReportStatePanel state="empty" title="No coverage rows" reason="No coverage rows were returned for this company scope. Publication state is unknown." />
      )}
      {status === 'ready' && rows.length > 0 && (
        <div className="report-rows-pager">
          <button
            type="button"
            className="btn ghost sm"
            disabled={!info.hasPrev}
            onClick={() => onPage(info.page - 1)}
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
            onClick={() => onPage(info.page + 1)}
          >
            Next page
          </button>
          <label className="report-rows-page-size">
            Rows per page
            <select value={pageSize} onChange={(event) => onPageSizeChange(event.target.value)}>
              {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
      )}
    </>
  );
}

function GroupCompanyCell({ row, onVersion }) {
  const ref = useRef(null);
  useEffect(() => {
    onVersion?.(row.version);
  }, [row.version, onVersion]);
  useEffect(() => {
    const cell = ref.current?.closest('td');
    if (!cell) return undefined;
    // Shared ReportRows renders every body cell as a <td>; restore the old
    // Groups row-header semantics on the owning cell.
    cell.setAttribute('role', 'rowheader');
    return () => cell.removeAttribute('role');
  }, []);
  return <span ref={ref}>{valueText(row.company_code)}</span>;
}

function rowColumns(fields, onVersion) {
  return fields.map((column) => {
    if (column.key === 'company_code') {
      return { ...column, render: (row) => <GroupCompanyCell row={row} onVersion={onVersion} /> };
    }
    if (column.typed) return column;
    if (column.key === 'amount_text') {
      return {
        ...column,
        render: (row) => (
          <ReportNumber
            value={row.amount_text === null || row.amount_text === undefined ? null : canonicalDecimalText(String(row.amount_text))}
            role="amount"
            iso={row.currency_code}
            company={row.company_code}
            label="Document currency amount"
          />
        ),
      };
    }
    return { ...column, render: (row) => valueText(row[column.key]) };
  });
}

function AppliedScope({ view, version, loaded, children }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  return (
    <section className="people-scope panel" aria-label="Applied scope">
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this publication; each company&apos;s published period is shown in coverage.</p>
      {loaded && <p className="people-version">{version === null
        ? 'No row version was returned for this company scope. Publication state is unknown.'
        : `Data version ${version}`}</p>}
      {children}
    </section>
  );
}

function Page({ view, routeTab = null, onRouteState, numberPreferences, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('people');
  const origin = useDataOrigin('people');
  const [version, setVersion] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [pinCoverage, setPinCoverage] = useState(false);
  const [coverageSort, setCoverageSort] = useState(() => normalizeSort(null, COVERAGE_SORT));
  const [pageState, setPageState] = useState({ key: null, page: 0, size: DEFAULT_PAGE_SIZE });
  const [coverageState, setCoverageState] = useState({
    key: null, status: 'loading', rows: [], total: null, more: false, error: null,
  });
  const [groupVersionError, setGroupVersionError] = useState(false);
  const [idsShown, setIdsShown] = useState(false);
  const [labelsShown, setLabelsShown] = useState(false);
  const [retry, setRetry] = useState(0);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState(() => routeTabFromValue(routeTab));
  useEffect(() => { setTab(routeTabFromValue(routeTab)); }, [routeTab]);
  function changeTab(next) {
    setTab(routeTabFromValue(next));
    onRouteState?.({ tab: routeTabToHashPart(next), slice: null });
  }
  const seqRef = useRef(0);
  const groupVersionSeenRef = useRef(null);
  const sortKey = orderByClause(coverageSort, COVERAGE_SORT);
  const criteriaKey = JSON.stringify({ companies: view.companies, sort: sortKey });
  const pageSize = normalizePageSize(pageState.size, PAGE_SIZES);
  const currentPage = pageState.key === criteriaKey ? pageState.page : 0;
  const expectedVersion = pinCoverage && version !== null ? version : null;
  const coverageParams = [['companies', view.companies], ['$select', COVERAGE_SELECT.join(',')]];
  if (expectedVersion !== null) coverageParams.push(['expected_version', expectedVersion]);
  const coverageUrl = buildRowsQuery({
    service: SERVICE,
    entity: 'Coverage',
    params: coverageParams,
    sort: coverageSort,
    sortSpec: COVERAGE_SORT,
    page: currentPage,
    pageSize,
    count: true,
  });

  useEffect(() => {
    const controller = new AbortController();
    const seq = ++seqRef.current;
    setCoverageState({ key: coverageUrl, status: 'loading', rows: [], total: null, more: false, error: null });
    const load = async () => {
      try {
        const response = await fetch(coverageUrl, { signal: controller.signal });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
            status: response.status, code: body.error?.code,
          });
        }
        const body = await response.json();
        if (controller.signal.aborted || seq !== seqRef.current) return;
        if (!Array.isArray(body?.value)) throw new Error('The service returned an invalid Coverage response.');
        const value = body.value;
        const rowVersion = expectedVersion !== null ? expectedVersion : (value[0]?.version ?? null);
        if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
          throw Object.assign(new Error('The service returned Coverage rows from different or unknown versions.'), { code: 'VersionChanged' });
        }
        if (version !== null && rowVersion !== null && String(rowVersion) !== String(version)) {
          throw Object.assign(new Error('The service returned Coverage rows from a different version.'), { code: 'VersionChanged' });
        }
        const total = parseCount(body?.['@odata.count']);
        setCoverageState({
          key: coverageUrl, status: 'ready', rows: value, total, more: value.length === pageSize, error: null,
        });
        setLoaded(true);
        if (value.length) {
          setIdsShown(value[0].ids_shown === true);
          setLabelsShown(value[0].labels_shown === true);
        }
        if (rowVersion !== null && version === null) setVersion(rowVersion);
      } catch (error) {
        if (error?.name === 'AbortError' || controller.signal.aborted || seq !== seqRef.current) return;
        setCoverageState({ key: coverageUrl, status: 'error', rows: [], total: null, more: false, error });
      }
    };
    load();
    return () => controller.abort();
  }, [coverageUrl, retry, reload]);

  const activeCoverage = coverageState.key === coverageUrl
    ? coverageState
    : { key: coverageUrl, status: 'loading', rows: [], total: null, more: false, error: null };
  const initialError = !loaded ? activeCoverage.error : null;
  const unasked = !initialError ? null : isUnpublishedFailure(initialError) ? EUR_NOTHING_PUBLISHED : initialError;
  const eur = usePeopleEur(view, version, loaded, unasked);
  useEffect(() => { eur.forget(); }, [groupEur]);
  const failurePanel = initialError
    ? panelStateForFailure(initialError, {
      subject: 'People',
      versionMessage: 'The publication version changed while this report was loading. Previous values are withheld.',
      retryLabel: 'Refresh report',
    })
    : null;
  const status = failurePanel ? (
    <ReportStatePanel
      state={failurePanel.state}
      title={failurePanel.title}
      reason={failurePanel.reason}
      onRetry={failurePanel.state === 'error' ? refreshReport : undefined}
      retryLabel={failurePanel.retryLabel}
      skeleton="panel"
    />
  ) : null;
  const loading = !loaded && !initialError ? <ReportStatePanel state="loading" skeleton="table" /> : null;
  // Coverage is server-paged, so this warning names only the unavailable
  // companies visible on the current Coverage page, not the whole scope.
  const unavailable = activeCoverage.status === 'ready'
    ? activeCoverage.rows.filter((row) => row.state !== 'available')
    : [];

  function refreshReport() {
    seqRef.current += 1;
    groupVersionSeenRef.current = null;
    setVersion(null);
    setLoaded(false);
    setPinCoverage(false);
    setGroupVersionError(false);
    setIdsShown(false);
    setLabelsShown(false);
    setPageState({ key: null, page: 0, size: pageSize });
    setCoverageState({ key: null, status: 'loading', rows: [], total: null, more: false, error: null });
    setRetry(0);
    setReload((value) => value + 1);
    eur.reload();
  }

  function changeCoverageSort(field) {
    if (!COVERAGE_SORT.allowed.includes(field)) return;
    setPinCoverage(true);
    setCoverageSort((current) => toggleSort(current, field, COVERAGE_SORT));
  }

  function changeCoverageSortOption(next) {
    if (!next || !COVERAGE_SORT.allowed.includes(next.field)) return;
    setPinCoverage(true);
    setCoverageSort(normalizeSort(next, COVERAGE_SORT));
  }

  function goToCoveragePage(next) {
    setPinCoverage(true);
    setPageState({ key: criteriaKey, page: normalizePage(next), size: pageSize });
  }

  function changeCoveragePageSize(value) {
    setPinCoverage(true);
    setPageState({ key: criteriaKey, page: 0, size: normalizePageSize(value, PAGE_SIZES) });
  }

  const handleGroupVersion = useCallback((value) => {
    if (value === null || value === undefined || value === '') {
      setGroupVersionError(true);
      return;
    }
    if (version !== null) {
      if (String(version) !== String(value)) setGroupVersionError(true);
      return;
    }
    if (groupVersionSeenRef.current !== null && String(groupVersionSeenRef.current) !== String(value)) {
      setGroupVersionError(true);
      return;
    }
    groupVersionSeenRef.current = value;
    setVersion(value);
    setPinCoverage(true);
  }, [version]);

  const groupParams = [['companies', view.companies], ['$select', GROUP_SELECT.join(',')]];
  if (version !== null) groupParams.push(['expected_version', version]);
  const groupsBlocked = groupVersionError;
  const columns = rowColumns(GROUP_FIELDS, handleGroupVersion);
  const creatorSelect = labelsShown ? [...CREATOR_SELECT, 'creator_name'] : CREATOR_SELECT;
  const creatorParams = [['companies', view.companies], ['$select', creatorSelect.join(',')]];
  if (version !== null) creatorParams.push(['expected_version', version]);

  const overview = (
    <>
      <p className="people-note" role="note">
        <span className="people-synthetic">{originText(origin, 'Synthetic calculation · not reconciled or certified to SAP', 'Not reconciled or certified to SAP')}</span>
        {' '}PR and PO documents are counted separately by document kind and never added into one count. Creator classifications are technical, business and unclassified: business is a floor, unmatched creators stay unclassified, and unknowns remain visible. {groupEur ? 'Amounts are in group currency EUR, converted by the server, and are not summed across companies.' : 'Amounts stay in the document currency and are never converted or summed here.'} Date basis: PO activity uses PO document dates (EKKO-BEDAT), not a creation date; PR activity and creator detail beyond PO headers are not published in this scope. Privacy: {idsShown ? labelsShown
          ? 'creator IDs and names are shown because an administrator has switched creator display on and your role may see names'
          : 'creator IDs are shown because an administrator has switched creator display on; no names are requested or shown' : 'no creator IDs or names are requested or shown'}; purchasing-group breakdown is not published by the People service in this scope, so none is shown or inferred; and no individual performance ranking is shown or inferred.
      </p>
      {status}
      {loading}
      {loaded && (
        <section className="people-section report-rows people-coverage-rows" aria-labelledby="people-coverage-heading">
          <h2 id="people-coverage-heading">Coverage by company</h2>
          <p className="people-legend">An order with no currency is left out of the counts and amounts. The table shows how many there are for each company, and each one is listed in the run&apos;s exception report.</p>
          <CoverageRows
            state={activeCoverage}
            sort={coverageSort}
            onSortChange={changeCoverageSort}
            onSortOptionChange={changeCoverageSortOption}
            page={currentPage}
            pageSize={pageSize}
            onPage={goToCoveragePage}
            onPageSizeChange={changeCoveragePageSize}
            onRetry={() => setRetry((value) => value + 1)}
            onRefreshReport={refreshReport}
          />
          {unavailable.length > 0 && <p className="people-warning">
            Classification is not available for {unavailable.map((row) => valueText(row.company_code)).join(', ')} on this coverage page.
            Only coverage counts are shown for {unavailable.length === 1 ? 'that company' : 'those companies'} on this page; no zero class figures are inferred.
          </p>}
        </section>
      )}
    </>
  );

  const rowsPanel = (
    <section className="people-section" aria-label="Rows">
      {!groupEur && loaded && idsShown && <>
        <h2>Creators by company</h2>
        <p className="people-legend">One row for each creator, company, document kind, classification and currency. Counts and amounts are checked against the source when the data is built; what the amounts include is still to be confirmed. Rows are listed by company and creator ID; no ranking of people is offered.</p>
        <ReportRows
          ariaLabel="People creators rows"
          heading={null}
          tableLabel="People creators table"
          tableClassName="people-table"
          columns={rowColumns(labelsShown ? NAMED_CREATOR_FIELDS : CREATOR_FIELDS, handleGroupVersion)}
          rowKey={(row) => `${row.company_code}|${row.creator_id}|${row.document_kind}|${row.currency_code}|${row.classification}`}
          service={SERVICE}
          entity="Creators"
          params={creatorParams}
          sortSpec={CREATOR_SORT}
          paged
          blocked={groupsBlocked}
          blockedMessage="Creators are withheld until the report is refreshed."
          emptyMessage="No creator rows in this publication for this company scope. Creators are listed by a build made while creator display is on."
          loadingMessage="Loading creators…"
          errorMessage="Creators could not be loaded"
          onRefresh={refreshReport}
        />
      </>}
      {groupEur ? <>
        {status}
        {loading}
      </> : <>
        <h2>Groups by document kind, classification and currency</h2>
        {status}
        {loading}
      </>}
      {loaded && <>
        {groupVersionError && (
          <ReportStatePanel
            state="error"
            title="Version changed"
            reason="The publication version changed while this report was loading. Previous values are withheld."
            onRetry={refreshReport}
            retryLabel="Refresh report"
          />
        )}
        {groupEur ? (
          <PeopleEurTables view={view} version={version} eur={eur} idsShown={idsShown} labelsShown={labelsShown}
            blocked={groupsBlocked} preferences={numberPreferences} onRefresh={refreshReport}
            companyColumn={{ key: 'company_code', label: 'Company', render: (row) => <GroupCompanyCell row={row} onVersion={handleGroupVersion} /> }} />
        ) : <>
        <p className="people-legend">Amounts are shown exactly as published in the document currency. Rows are not rounded, converted, or summed across rows or currencies; no combined total is shown. Business classification figures are a floor: creators the identity map does not name as a person stay unclassified and are not counted in business. PR and PO document counts stay separate by document kind. Purchasing-group breakdown is not published by the People service in this scope, so none is shown or inferred; {labelsShown ? 'this table carries no creator IDs or names' : idsShown ? 'names are not requested or displayed' : 'creator IDs and names are not requested or displayed'}, and no individual performance ranking is offered.</p>
        <ReportRows
          ariaLabel="People groups rows"
          heading={null}
          tableLabel="People groups table"
          tableClassName="people-table"
          columns={columns}
          rowKey={(row) => `${row.company_code}|${row.document_kind}|${row.currency_code}|${row.classification}`}
          service={SERVICE}
          entity="Groups"
          params={groupParams}
          sortSpec={GROUP_SORT}
          paged
          blocked={groupsBlocked}
          blockedMessage="Groups are withheld until the report is refreshed."
          emptyMessage="No group rows were returned for this company scope. Empty rows do not establish a zero amount or zero document count."
          loadingMessage="Loading groups…"
          errorMessage="Groups could not be loaded"
          onRefresh={refreshReport}
        />
        </>}
      </>}
    </section>
  );

  const exportsPanel = (
    <section className="people-section" aria-label="Exports">
      <h2>Exports</h2>
      {status}
      <p role="status" className="people-status">Exports are not available for People. The People service declares no export functions, so no CSV or Excel file can be produced from this screen.</p>
    </section>
  );

  let headline = (
    <span className="txt">
      <span className="cap">People</span>
      <span className="big">—</span>
      <span className="cap">No single headline figure: exact amounts stay by company, document kind{groupEur ? ' and classification' : ', classification and currency'}.</span>
    </span>
  );
  if (!loaded && !initialError) {
    headline = (
      <span className="txt">
        <span className="cap">People</span>
        <span className="big">…</span>
        <span className="cap">Checking published People aggregates…</span>
      </span>
    );
  } else if (isUnpublishedFailure(initialError)) {
    headline = (
      <span className="txt">
        <span className="cap">People</span>
        <span className="big">Not published</span>
        <span className="cap">No active People publication for this selection; no figures are shown.</span>
      </span>
    );
  } else if (initialError) {
    headline = (
      <span className="txt">
        <span className="cap">People</span>
        <span className="big">Unavailable</span>
        <span className="cap">People could not be loaded; see the status below. No figures are shown.</span>
      </span>
    );
  }

  return (
    <div className="people">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="People report"
        reportTitle="People"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Procurement"
        backHref="#/area/procurement"
        eyebrow="Procurement / report"
        definition={PEOPLE_DEFINITION}
        explanation="Orders without a counted line are included here, so there can be more orders than in PO counts."
        question="Who is creating the orders?"
        calculation={PEOPLE_CALCULATION}
        {...(groupEur ? EUR_FRAME : null)}
        scopeBar={['denied', 'sign-in'].includes(failurePanel?.state) ? null : (
          <AppliedScope view={view} version={version} loaded={loaded}>
            {(loaded || groupEur) && <PeopleEurScope groupEur={groupEur} eur={eur} onChange={onGroupEurChange} />}
          </AppliedScope>
        )}
        headline={headline}
        tab={tab}
        onTabChange={changeTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={version !== null
          ? <>Source: published people activity · Version {version} · Read only · subject to reconciliation</>
          : 'Source: published people activity · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'people', title: 'People', order: 85, area: 'procurement', kind: 'report', Page };
