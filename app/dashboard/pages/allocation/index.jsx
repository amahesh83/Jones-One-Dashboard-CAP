import { useEffect, useRef, useState } from 'react';
import { json, request, text } from '../../api.js';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { UnpublishedState } from '../../report-unpublished.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
} from '../../service-state.js';
import {
  COVERAGE_FIELDS, COVERAGE_COLUMNS, GROUP_COLUMNS, GROUP_FIELDS, GROUP_SORT, LINE_COLUMNS, LINE_FIELDS,
  LINE_SORT, allocationFilterFields, dataQualityNotes, rowsVersion,
} from './logic.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/allocation/';
const ALLOCATION_NOTES = notesFor('allocation');
const PAGE_SIZE = 200;
const TOTAL_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'basis', label: 'Basis' },
  { key: 'currency', label: 'Currency' },
  { key: 'source_line_count', label: 'Source lines', amount: true },
  { key: 'allocated_share_count', label: 'Allocated shares', amount: true },
  { key: 'unassigned_line_count', label: 'Unassigned lines', amount: true },
  { key: 'source_total', label: 'Source total', amount: true },
  { key: 'allocated_total', label: 'Allocated total', amount: true },
];

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary, .topbar .scope-prompt')?.click();
}

function companyScopeText(companies) {
  if (companies === 'all') return 'All companies I can access';
  if (!companies) return 'No company selected';
  return String(companies).split(',').filter(Boolean).join(', ');
}

const cellText = (value) => (value === null || value === undefined || value === '' ? '—' : String(value));

function entityUrl(entity, companies, version, fields, order) {
  const pin = version === null || version === undefined ? '' : `&expected_version=${encodeURIComponent(version)}`;
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${pin}`
    + `&$select=${fields.join(',')}&$orderby=${order.join(',')}&$top=${PAGE_SIZE}&$skip=0`;
}

async function readAllocation(view, signal) {
  const summary = await json(`${SERVICE}summary(companies=${text(view.companies)})`, { signal });
  const version = summary?.version ?? null;
  const read = async (entity, fields, order) => {
    const body = await json(entityUrl(entity, view.companies, version, fields, order), { signal });
    const rows = Array.isArray(body?.value) ? body.value : null;
    if (rows === null) throw new Error(`The service returned an invalid ${entity} response.`);
    const rowVersion = rowsVersion(rows, entity);
    if (rowVersion !== null && version !== null && rowVersion !== version) {
      throw Object.assign(new Error(`The ${entity} rows are from a different publication version than the summary.`), {
        code: 'VersionChanged',
      });
    }
    return rows;
  };
  const [coverage, groups, lines] = await Promise.all([
    read('Coverage', COVERAGE_FIELDS, ['company_code']),
    read('Groups', GROUP_FIELDS, ['company_code', 'basis', 'currency', 'category']),
    read('Lines', LINE_FIELDS, ['company_code', 'document_key', 'line_key', 'basis', 'account_line']),
  ]);
  return {
    summary: summary ?? null, version, coverage, groups, lines,
    coverageMore: coverage.length === PAGE_SIZE,
    groupsMore: groups.length === PAGE_SIZE,
    linesMore: lines.length === PAGE_SIZE,
  };
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function SimpleTable({ columns, rows, label, caption, emptyMessage, rowKey }) {
  if (!rows.length) {
    return <p role="status" className="allocation-status">{emptyMessage}</p>;
  }
  return (
    <div className="allocation-table-wrap" role="region" aria-label={label} tabIndex={0}
      onKeyDown={scrollTableWithKeyboard}>
      <table className="allocation-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>{columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column, columnIndex) => (
                columnIndex === 0
                  ? <th key={column.key} scope="row">{cellText(row[column.key])}</th>
                  : <td key={column.key} className={column.amount ? 'amount' : undefined}>{cellText(row[column.key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function QualityNotes({ notes }) {
  return (
    <section className="allocation-section" aria-label="Data quality notes">
      <h2>Data quality notes</h2>
      <p className="allocation-section-note">
        Counts only, derived from the published rows already loaded. No amount is guessed, moved or inferred;
        each group keeps its own company, basis, currency and category.
      </p>
      {notes.length === 0 ? (
        <p role="status" className="allocation-status">No data quality notes in the loaded rows.</p>
      ) : (
        <ul className="allocation-notes">
          {notes.map((note) => (
            <li key={`${note.code}|${note.scope}`} className={`allocation-note ${note.severity === 'warn' ? 'warn' : ''}`}
              role="note" aria-label={`${note.title}: ${note.scope}`}>
              <div className="allocation-note-head">
                <strong>{note.title}</strong>
                <span>{note.scope}</span>
                <code>{note.code}</code>
              </div>
              <p>{note.detail}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DownloadButtons({ companies, version, generationRef, onError }) {
  async function download(entity, format) {
    const startedGeneration = generationRef.current;
    try {
      const response = await request(`${SERVICE}export${entity}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_allocation-${entity.toLowerCase()}_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  const groups = [
    ['Coverage', 'Coverage'],
    ['Groups', 'Groups'],
    ['Lines', 'Share lines'],
  ];
  return (
    <div className="allocation-exports">
      {groups.map(([entity, label]) => (
        <div className="allocation-export-group" role="group" aria-label={`Export Allocation ${label.toLowerCase()}`} key={entity}>
          <span>{label}</span>
          <button type="button" onClick={() => download(entity, 'csv')}>Export CSV</button>
          <button type="button" onClick={() => download(entity, 'xlsx')}>Export Excel</button>
        </div>
      ))}
    </div>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [exportError, setExportError] = useState(null);
  const generationRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    setData(null);
    setError(null);
    setExportError(null);
    readAllocation(view, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [view, reload]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function refreshReport() {
    generationRef.current += 1;
    setReload((value) => value + 1);
  }

  function handleError(failure, startedGeneration = generationRef.current) {
    if (startedGeneration !== generationRef.current) return;
    if (isVersionChangedFailure(failure)) {
      generationRef.current += 1;
      setData(null);
      setError(failure);
      return;
    }
    setExportError(failure);
  }

  const companies = companyScopeText(view.companies);
  const dashboardDates = view.from && view.to ? `${view.from} to ${view.to}` : 'none selected';
  const versionChanged = isVersionChangedFailure(error);
  const failureKind = error ? classifyServiceFailure(error) : null;
  const status = isUnpublishedFailure(error) ? (
    <UnpublishedState
      service="Allocation"
      companies={companies}
      error={error}
      detail="Allocation has no active publication for this company scope. Missing publication is not an empty result and does not mean zero."
    />
  ) : error ? (
    <p role="alert" className="allocation-error">
      {versionChanged
        ? 'The publication version changed while this report was loading. Previous values are withheld. '
        : `${failureMessageFor(error, 'Allocation')} `}
      {versionChanged
        ? <button type="button" onClick={refreshReport}>Refresh report</button>
        : (failureKind !== 'access-denied' && failureKind !== 'sign-in'
          ? <button type="button" onClick={() => setReload((value) => value + 1)}>Retry report</button>
          : null)}
    </p>
  ) : null;
  const loadingStatus = !data && !error
    ? <p role="status" className="allocation-status">Loading Allocation publication…</p>
    : null;
  const exportStatus = exportError ? (
    <p role="alert" className="allocation-error">
      {isVersionChangedFailure(exportError)
        ? 'The publication version changed while exporting. No file was produced. Refresh the report before exporting again.'
        : `${failureMessageFor(exportError, 'Allocation export')} No file was produced.`}
      {isVersionChangedFailure(exportError) && (
        <button type="button" onClick={refreshReport}>Refresh report</button>
      )}
    </p>
  ) : null;

  const scopeBar = (
    <section className="allocation-intro panel" aria-label="Applied scope">
      <p className="allocation-synthetic">Synthetic calculation plus EKKN account-assignment mapping evidence · not reconciled to SAP</p>
      <p>The global dashboard date range ({dashboardDates}) does not filter this publication.</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      {data && (
        <p className="allocation-version">{data.version === null
          ? 'No data version was returned for this company scope.'
          : `Data version ${data.version}`}</p>
      )}
    </section>
  );

  const notes = data ? dataQualityNotes({
    groups: data.groups, lines: data.lines, linesIncomplete: data.linesMore,
  }) : [];
  const options = data ? {
    companies: [...new Set([
      ...data.coverage.map((row) => row.company_code), ...data.groups.map((row) => row.company_code),
      ...data.lines.map((row) => row.company_code),
    ].filter(Boolean))].sort(),
    currencies: [...new Set([
      ...data.groups.map((row) => row.currency), ...data.lines.map((row) => row.currency),
    ].filter(Boolean))].sort(),
    categories: [...new Set([
      ...data.groups.map((row) => row.category), ...data.lines.map((row) => row.category),
    ].filter(Boolean))].sort(),
  } : { companies: [], currencies: [], categories: [] };
  const filterFields = allocationFilterFields(options);

  const overview = (
    <>
      {status}
      {loadingStatus}
      {data && data.version === null && (
        <p role="status" className="allocation-status">
          No Allocation publication version was returned for this company scope. Empty rows are not shown as zero.
        </p>
      )}
      {data && data.version !== null && (
        <>
          <section className="allocation-section" aria-label="Coverage by company">
            <h2>Coverage by company</h2>
            <p className="allocation-section-note">
              Source planned PO lines and account rows counted per company as published. Counts only.
            </p>
            <SimpleTable columns={COVERAGE_COLUMNS} rows={data.coverage}
              label="Allocation coverage table"
              caption="Allocation coverage by company with source line and account row counts"
              rowKey={(row) => row.company_code}
              emptyMessage="No coverage rows were returned for this company scope. Empty does not mean zero." />
          </section>
          <section className="allocation-section" aria-label="Totals by company, basis and currency">
            <h2>Totals by company, basis and currency</h2>
            <p className="allocation-section-note">
              Server totals across categories inside one company, basis and currency only. Currencies, bases and companies are never combined.
            </p>
            <SimpleTable columns={TOTAL_COLUMNS} rows={data.summary?.totals ?? []}
              label="Allocation summary totals table"
              caption="Allocation totals by company, basis and currency as returned by the summary"
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}`}
              emptyMessage="No summary totals were returned for this company scope. Empty does not mean zero." />
          </section>
          <section className="allocation-section" aria-label="Groups by company, basis, currency and category">
            <h2>Groups by company, basis, currency and category</h2>
            <p className="allocation-section-note">
              Showing the first loaded page of published groups. The Rows tab has the full server-paged table with filters and sort.
            </p>
            <SimpleTable columns={GROUP_COLUMNS} rows={data.groups}
              label="Allocation groups table"
              caption="Allocation groups by company, basis, currency and category with exact totals and counts"
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}`}
              emptyMessage="No Allocation groups were returned for this company scope. Empty does not mean zero." />
            {data.groupsMore && (
              <p className="allocation-section-note">More group rows exist beyond the first {PAGE_SIZE} loaded here; open Rows for paging.</p>
            )}
          </section>
          <QualityNotes notes={notes} />
        </>
      )}
    </>
  );

  const groupParams = [['companies', view.companies], ['$select', GROUP_FIELDS.join(',')]];
  if (data?.version !== null && data?.version !== undefined) groupParams.push(['expected_version', data.version]);
  const lineParams = [['companies', view.companies], ['$select', LINE_FIELDS.join(',')]];
  if (data?.version !== null && data?.version !== undefined) lineParams.push(['expected_version', data.version]);

  const rowsPanel = (
    <>
      {status}
      {loadingStatus}
      {data && data.version !== null && (
        <>
          <section className="allocation-section" aria-label="Allocation groups rows">
            <h2>Groups by company, basis, currency and category</h2>
            <p className="allocation-section-note">
              Server-paged exact groups returned by AllocationService.Groups. Filters and sorting are sent to the server; no amount is summed in the browser.
            </p>
            <ReportRows
              ariaLabel="Allocation groups rows"
              heading=""
              tableLabel="Allocation groups rows table"
              tableClassName="allocation-table"
              columns={GROUP_COLUMNS}
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}`}
              service={SERVICE}
              entity="Groups"
              params={groupParams}
              filterFields={filterFields}
              filterHint="Company, basis, currency and category are sent to the server as allow-listed $filter predicates. No date dimension applies."
              showFilters
              sortSpec={GROUP_SORT}
              paged
              defaultPageSize={50}
              pageSizes={[25, 50, 100]}
              loadedSearch
              searchPlaceholder="Search loaded group rows"
              emptyMessage="No Allocation groups were returned for this company scope. Empty does not mean zero."
              loadingMessage="Loading Allocation groups…"
              errorMessage="Allocation groups could not be loaded"
              onRefresh={refreshReport}
            />
          </section>
          <section className="allocation-section" aria-label="Allocation share lines rows">
            <h2>Share lines and account-assignment fields</h2>
            <p className="allocation-section-note">
              One row per published share with the carried EKKN account-assignment keys. Blank keys stay blank; unassigned rows stay visible and are never dropped or moved. Filters and sorting are sent to the server; loaded-row search covers only this page.
            </p>
            <ReportRows
              ariaLabel="Allocation share lines rows"
              heading=""
              tableLabel="Allocation share lines table"
              tableClassName="allocation-table"
              columns={LINE_COLUMNS}
              rowKey={(row) => `${row.company_code}|${row.document_key}|${row.line_key}|${row.basis}|${row.account_line}`}
              service={SERVICE}
              entity="Lines"
              params={lineParams}
              filterFields={filterFields}
              filterHint="Company, basis, currency and category are sent to the server as allow-listed $filter predicates. Loaded-row search narrows only the current page."
              showFilters
              sortSpec={LINE_SORT}
              paged
              defaultPageSize={50}
              pageSizes={[25, 50, 100]}
              loadedSearch
              searchPlaceholder="Search loaded share rows"
              emptyMessage="No Allocation share lines were returned for this company scope. Empty does not mean zero."
              loadingMessage="Loading Allocation share lines…"
              errorMessage="Allocation share lines could not be loaded"
              onRefresh={refreshReport}
            />
          </section>
        </>
      )}
      {data && data.version === null && (
        <p role="status" className="allocation-status">
          No Allocation publication version was returned for this company scope. Empty rows are not shown as zero.
        </p>
      )}
    </>
  );

  const exportsPanel = (
    <>
      {status}
      {exportStatus}
      {loadingStatus}
      {data && data.version !== null && (
        <>
          <p className="allocation-section-note">
            Exports cover the full applied company scope and the displayed live version. Filters, sort and loaded-row search do not change the export.
            The service caps each export at 5,000 rows; a larger result is refused.
          </p>
          <DownloadButtons companies={view.companies} version={data.version}
            generationRef={generationRef} onError={handleError} />
        </>
      )}
      {data && data.version === null && (
        <p role="status" className="allocation-status">Exports are available when a publication version is returned for this scope.</p>
      )}
    </>
  );

  return (
    <div className="allocation">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Allocation report"
        reportTitle="Allocation"
        backLabel="Group finance"
        backHref="#/area/group-finance"
        eyebrow="Group finance / report"
        definition={ALLOCATION_NOTES.definition}
        calculation={calculationLines(ALLOCATION_NOTES)}
        availableFilters={['company_code', 'basis', 'currency', 'category']}
        dateSemantics="none"
        from={view.from}
        to={view.to}
        companyLabel={companies}
        onOpenCompanyPicker={openScopePicker}
        currencyModes={['DOCUMENT', 'LOCAL']}
        question="Which account assignments receive each planned order?"
        explanation="Selected planned purchase order lines split once across their planned account lines. Amounts and assignment keys are shown as published; currencies, companies and bases stay separate, and no browser total is calculated."
        scopeBar={scopeBar}
        tab={tab}
        onTabChange={setTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data && data.version !== null
          ? <>Source: AllocationService · Coverage: the applied company scope · Version {data.version} · Read only · synthetic calculation not reconciled to SAP</>
          : 'Source: AllocationService · Coverage: the applied company scope · Read only · synthetic calculation not reconciled to SAP'}
      />
    </div>
  );
}

export default { id: 'allocation', title: 'Allocation', order: 123, area: 'group-finance', kind: 'report', Page };
