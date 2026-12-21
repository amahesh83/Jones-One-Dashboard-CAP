// Published People aggregates: company coverage and exact creator-class groups, read from the live version.
// Amounts are displayed as the exact returned text and are never parsed, rounded or summed.
// Coverage is read first to learn the publication version that pins Groups; Coverage uses the
// shared rows helpers directly so its first request stays unpinned and every later page, sort
// or scope change is pinned, while Groups uses the shared ReportRows table (which cannot report
// the response version back to the page before its first request).
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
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
import { UnpublishedState } from '../../report-unpublished.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
} from '../../service-state.js';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import styles from './styles.js';

const SERVICE = 'odata/v4/people/';
const PEOPLE_NOTES = notesFor('people');
const COVERAGE_SELECT = ['version', 'company_code', 'date_from', 'date_to', 'state', 'documents', 'unclassified_documents', 'reason'];
const GROUP_SELECT = ['version', 'company_code', 'document_kind', 'classification', 'currency_code', 'amount_text', 'documents'];

const COVERAGE_FIELDS = [
  { key: 'company_code', label: 'Company' },
  { key: 'date_from', label: 'Period' },
  { key: 'state', label: 'State' },
  { key: 'documents', label: 'Documents', amount: true },
  { key: 'unclassified_documents', label: 'Unclassified documents', amount: true },
  { key: 'reason', label: 'Reason' },
];

const GROUP_FIELDS = [
  { key: 'company_code', label: 'Company' },
  { key: 'document_kind', label: 'Document kind' },
  { key: 'classification', label: 'Classification' },
  { key: 'currency_code', label: 'Currency' },
  { key: 'amount_text', label: 'Amount (document currency)', amount: true },
  { key: 'documents', label: 'Documents', amount: true },
];

// Server-side sort allow-lists: real OData fields only, with the old default order kept as
// the stable tie-break order.
const COVERAGE_SORT = {
  allowed: COVERAGE_FIELDS.map(({ key }) => key),
  tieBreakers: ['company_code'],
  defaultField: 'documents',
  defaultDirection: 'desc',
  fieldTypes: { documents: 'count', unclassified_documents: 'count', date_from: 'date' },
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
  return row.date_from && row.date_to ? `${row.date_from} – ${row.date_to}` : valueText(row.date_from ?? row.date_to);
}

function stateText(row) {
  const state = valueText(row.state);
  return row.state === 'available' ? state : `${state} · classification not available`;
}

function amountText(value) {
  return value === null || value === undefined ? 'Not available' : String(value);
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
    case 'documents': return valueText(row.documents);
    case 'unclassified_documents': return valueText(row.unclassified_documents);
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
      {status === 'loading' && <p role="status" className="people-status">Loading coverage rows…</p>}
      {status === 'error' && (
        <p role="alert" className="report-rows-error">
          {errorText}{' '}
          {versionChanged && onRefreshReport
            ? <button type="button" className="linkish" onClick={onRefreshReport}>Refresh report</button>
            : <button type="button" className="linkish" onClick={onRetry}>Retry coverage</button>}
        </p>
      )}
      {status === 'ready' && (
        <p className="report-rows-count" role="status">{countTextFor(info, true)}</p>
      )}
      {status === 'ready' && rows.length === 0 && (
        <p role="status" className="people-status">No coverage rows were returned for this company scope. Publication state is unknown.</p>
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

function groupColumns(onVersion) {
  return GROUP_FIELDS.map((column) => {
    if (column.key === 'company_code') {
      return { ...column, render: (row) => <GroupCompanyCell row={row} onVersion={onVersion} /> };
    }
    if (column.key === 'amount_text') {
      return { ...column, render: (row) => amountText(row.amount_text) };
    }
    return { ...column, render: (row) => valueText(row[column.key]) };
  });
}

function AppliedScope({ view, version, loaded }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  return (
    <section className="people-scope panel" aria-label="Applied scope">
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this publication; each company&apos;s published period is shown in coverage.</p>
      {loaded && <p className="people-version">{version === null
        ? 'No row version was returned for this company scope. Publication state is unknown.'
        : `Data version ${version}`}</p>}
    </section>
  );
}

function Page({ view }) {
  const [version, setVersion] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [pinCoverage, setPinCoverage] = useState(false);
  const [coverageSort, setCoverageSort] = useState(() => normalizeSort(null, COVERAGE_SORT));
  const [pageState, setPageState] = useState({ key: null, page: 0, size: DEFAULT_PAGE_SIZE });
  const [coverageState, setCoverageState] = useState({
    key: null, status: 'loading', rows: [], total: null, more: false, error: null,
  });
  const [groupVersionError, setGroupVersionError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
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
  const versionChanged = isVersionConflict(initialError);
  const initialFailureKind = initialError ? classifyServiceFailure(initialError) : null;
  const companyScope = view.companies === 'all' ? 'all accessible companies' : String(view.companies).split(',').join(', ');
  const status = isUnpublishedFailure(initialError) ? (
    <UnpublishedState
      service="People"
      companies={companyScope}
      error={initialError}
      detail={`People has no active publication for this company scope. Missing publication is not an empty result and does not mean zero.`}
    />
  ) : initialError && (
    <p role="alert" className="people-error">
      {versionChanged ? 'The publication version changed while this report was loading. Previous values are withheld. '
        : `${failureMessageFor(initialError, 'People')} `}
      {versionChanged
        ? <button type="button" onClick={() => refreshReport()}>Refresh report</button>
        : initialFailureKind !== 'access-denied' && initialFailureKind !== 'sign-in'
          ? <button type="button" onClick={() => refreshReport()}>Retry report</button>
          : null}
    </p>
  );
  const loading = !loaded && !initialError ? <p role="status" className="people-status">Checking People aggregates…</p> : null;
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
    setPageState({ key: null, page: 0, size: pageSize });
    setCoverageState({ key: null, status: 'loading', rows: [], total: null, more: false, error: null });
    setRetry(0);
    setReload((value) => value + 1);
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
  const columns = groupColumns(handleGroupVersion);

  const overview = (
    <>
      <p className="people-note" role="note">
        <span className="people-synthetic">Synthetic calculation · not reconciled or certified to SAP</span>
        {' '}PR and PO documents are grouped by company, document kind, creator classification and document currency.
        Business classification figures are a floor; amounts stay in the document currency.
      </p>
      {status}
      {loading}
      {loaded && (
        <section className="people-section report-rows people-coverage-rows" aria-labelledby="people-coverage-heading">
          <h2 id="people-coverage-heading">Coverage by company</h2>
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
      <h2>Groups by document kind, classification and currency</h2>
      {status}
      {loading}
      {loaded && <>
        <p className="people-legend">Amounts are shown exactly as published in the document currency. Rows are not rounded, converted, or summed across rows or currencies; no combined total is shown. Business classification figures are a floor: creators the identity map does not name as a person stay unclassified and are not counted in business.</p>
        {groupVersionError && (
          <p role="alert" className="people-error">
            The publication version changed while this report was loading. Previous values are withheld.{' '}
            <button type="button" onClick={refreshReport}>Refresh report</button>
          </p>
        )}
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
      <span className="cap">No single headline figure: exact amounts stay by company, document kind, classification and currency.</span>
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
        eyebrow="Procurement / report"
        definition={PEOPLE_NOTES.definition}
        question="Who is creating the orders?"
        calculation={calculationLines(PEOPLE_NOTES)}
        scopeBar={<AppliedScope view={view} version={version} loaded={loaded} />}
        headline={headline}
        tab={tab}
        onTabChange={setTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={version !== null
          ? <>Source: PeopleService · Version {version} · Read only · subject to reconciliation</>
          : 'Source: PeopleService · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'people', title: 'People', order: 85, area: 'procurement', kind: 'report', Page };
