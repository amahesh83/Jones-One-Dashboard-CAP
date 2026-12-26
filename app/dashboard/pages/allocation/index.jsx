import { useEffect, useId, useRef, useState } from 'react';
import { json, request, text } from '../../api.js';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportRows } from '../../report-rows.jsx';
import { UnpublishedState } from '../../report-unpublished.jsx';
import {
  classifyServiceFailure, failureMessageFor, isUnpublishedFailure, isVersionChangedFailure,
} from '../../service-state.js';
import { ReportStatePanel } from '../../report-status.jsx';
import {
  BOOTSTRAP_PAGE_SIZE, COVERAGE_COLUMNS, EXPORT_ENTITIES,
  EUR_EXPORT_ENTITIES, GROUP_COLUMNS, GROUP_FIELDS, GROUP_SORT, LINE_COLUMNS, LINE_FIELDS, LINE_SORT,
  allocationConservationNote, allocationCoverageInfo, allocationFilterFields, companyScopeText,
  dataQualityNotes, exportDisclosure, exportFileName, presentAllocationCell, readAllocation,
  resolveNumberPreferences,
} from './logic.js';
import styles from './styles.js';
import {
  EUR_DEFINITION, EUR_EXPLANATION, EurFigureBlock, EurOverview, EurRows, EurStatus, eurCalculation, eurSummaryUrl,
} from './eur.jsx';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, eurTableStyles, usedTypes, useEurRead } from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { usePinned } from '../../use-pinned.js';

const SERVICE = 'odata/v4/allocation/';
const ALLOCATION_NOTES = notesFor('allocation');
const ROUTE_TABS = new Set(['rows', 'exports']);
const routeTabOf = (value) => (ROUTE_TABS.has(value) ? value : null);
const TOTAL_COLUMNS = [
  { key: 'company_code', label: 'Company', kind: 'companyKey' },
  { key: 'basis', label: 'Basis', kind: 'identifier' },
  { key: 'currency', label: 'Currency', kind: 'identifier' },
  { key: 'source_line_count', label: 'Source lines', amount: true, kind: 'count' },
  { key: 'allocated_share_count', label: 'Allocated shares', amount: true, kind: 'count' },
  { key: 'unassigned_line_count', label: 'Unassigned lines', amount: true, kind: 'count' },
  { key: 'source_total', label: 'Source total', amount: true, kind: 'amount' },
  { key: 'allocated_total', label: 'Allocated total', amount: true, kind: 'amount' },
];

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary, .topbar .scope-prompt')?.click();
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

// One typed cell through the shared exact formatter. The visible text follows the
// number preferences; the exact published source value and precision stay in the
// title, data attribute and visually hidden exact text whenever display differs.
function AllocationCell({ column, row, preferences }) {
  const cell = presentAllocationCell(column, row, preferences);
  if (!cell.ok) {
    return <span className="allocation-missing" title={cell.title}>—</span>;
  }
  const classes = ['allocation-value'];
  if (cell.numeric) classes.push('allocation-num');
  if (cell.isZero) classes.push('is-zero');
  if (cell.negative) classes.push('is-negative');
  return (
    <span
      className={classes.join(' ')}
      title={cell.title}
      data-status={cell.status}
      data-exact={cell.sourceValue ?? undefined}
    >
      {cell.text}
      {cell.hiddenExact ? <span className="visually-hidden"> {cell.hiddenExact}</span> : null}
    </span>
  );
}

function columnsWithRenderer(columns, preferences) {
  return columns.map((column) => ({
    ...column,
    render: (row) => <AllocationCell column={column} row={row} preferences={preferences} />,
  }));
}

function SimpleTable({ columns, rows, label, caption, emptyMessage, rowKey, preferences, cue }) {
  const cueId = useId();
  if (!rows.length) {
    return <p role="status" className="allocation-status">{emptyMessage}</p>;
  }
  return (
    <div className="allocation-table-block">
      <p className="allocation-scroll-cue" id={cueId}>
        {cue ?? 'Wide table: focus the table region and use the Left and Right arrow keys to scroll sideways.'}
      </p>
      <div className="allocation-table-wrap" role="region" aria-label={label} aria-describedby={cueId} tabIndex={0}
        onKeyDown={scrollTableWithKeyboard}>
        <table className="allocation-table">
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={column.amount ? 'amount' : undefined}>{column.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={rowKey(row, index)}>
                {columns.map((column, columnIndex) => (
                  columnIndex === 0
                    ? (
                      <th key={column.key} scope="row">
                        <AllocationCell column={column} row={row} preferences={preferences} />
                      </th>
                    )
                    : (
                      <td key={column.key} className={column.amount ? 'amount' : undefined}>
                        <AllocationCell column={column} row={row} preferences={preferences} />
                      </td>
                    )
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function QualityNotes({ notes, conservationNote, totalsConservationNote }) {
  return (
    <section className="allocation-section" aria-label="Data quality notes">
      <h2>Data quality notes</h2>
      <p className="allocation-section-note">
        Counts only, derived from the published rows already loaded. No amount is guessed, moved or inferred;
        each group keeps its own company, basis, currency and category.
      </p>
      <p className="allocation-conservation" role="note">{conservationNote}</p>
      <p className="allocation-conservation" role="note">{totalsConservationNote}</p>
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

function DownloadButtons({ entities, onRequestExport, running }) {
  return (
    <div className="allocation-exports">
      {entities.map(({ entity, label }) => (
        <div className="allocation-export-group" role="group" aria-label={`Export Allocation ${label.toLowerCase()}`} key={entity}>
          <span>{label}</span>
          <div className="allocation-export-actions">
            <button type="button" disabled={running([entity, 'csv'])} onClick={(event) => onRequestExport(entity, 'csv', event.currentTarget)}>Export CSV</button>
            <button type="button" disabled={running([entity, 'xlsx'])} onClick={(event) => onRequestExport(entity, 'xlsx', event.currentTarget)}>Export Excel</button>
          </div>
        </div>
      ))}
    </div>
  );
}

// Accessible export confirmation dialog: names the real entity, applied company
// scope, displayed live version, row cap, precision and file name before download.
function ExportDialog({ disclosure, onCancel, onConfirm, returnFocusRef }) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const opener = returnFocusRef?.current ?? (typeof document !== 'undefined' ? document.activeElement : null);
    dialogRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...(dialogRef.current?.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])') || [])];
      if (controls.length === 0) {
        event.preventDefault();
        return;
      }
      const first = controls[0];
      const last = controls[controls.length - 1];
      const active = document.activeElement;
      const dialog = dialogRef.current;
      const onBoundary = active === dialog || !dialog?.contains(active);
      if (onBoundary || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus?.();
    };
  }, [returnFocusRef]);
  return (
    <>
      <div className="allocation-dialog-backdrop" aria-hidden="true" onClick={onCancel} />
      <div className="allocation-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={dialogRef}>
        <h2 id={titleId}>Export {disclosure.entityLabel} · {disclosure.formatLabel}</h2>
        <p className="allocation-section-note">Review the export scope, version and precision before downloading.</p>
        <dl className="allocation-dialog-facts">
          <div><dt>Report</dt><dd>Allocation · {disclosure.entityLabel}</dd></div>
          <div><dt>Applied company scope</dt><dd>{disclosure.scope}</dd></div>
          <div><dt>Publication version</dt><dd>Version {disclosure.version}</dd></div>
          <div><dt>Row limit</dt><dd>Up to {disclosure.capText} rows; a larger result is refused with no partial file.</dd></div>
          <div><dt>Precision</dt><dd>{disclosure.precision}</dd></div>
          <div><dt>File name</dt><dd><code>{disclosure.fileName}</code></dd></div>
          <div><dt>Scope note</dt><dd>Filters, sort and loaded-row search do not change the export; it covers the full applied company scope at the displayed live version.</dd></div>
        </dl>
        <div className="allocation-dialog-actions">
          <button type="button" className="allocation-button" onClick={onCancel}>Cancel</button>
          <button type="button" className="allocation-button allocation-primary" onClick={onConfirm}>Download {disclosure.formatLabel}</button>
        </div>
      </div>
    </>
  );
}

function Page({ view, routeTab = null, onRouteState, numberPreferences, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('allocation');
  const origin = useDataOrigin('allocation');
  const preferences = resolveNumberPreferences(numberPreferences);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTabState] = useState(() => routeTabOf(routeTab) ?? 'overview');
  const [exportError, setExportError] = useState(null);
  const [pendingExport, setPendingExport] = useState(null);
  const exportTriggerRef = useRef(null);
  const exporting = useExportRun();
  const generationRef = useRef(0);
  const [eurReload, setEurReload] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  // Read in company currency too: Group EUR can be chosen only when the server has it.
  const eurSummary = useEurRead(eurSummaryUrl(view.companies), eurReload);
  const entities = groupEur ? EUR_EXPORT_ENTITIES : EXPORT_ENTITIES;
  const lastRouteRef = useRef(routeTabOf(routeTab));

  useEffect(() => {
    const next = routeTabOf(routeTab);
    if (lastRouteRef.current === next) return;
    lastRouteRef.current = next;
    setTabState(next ?? 'overview');
  }, [routeTab]);

  function changeTab(next) {
    const normalized = routeTabOf(next);
    if (lastRouteRef.current === normalized && tab === (normalized ?? 'overview')) return;
    lastRouteRef.current = normalized;
    setTabState(normalized ?? 'overview');
    onRouteState?.({ tab: normalized, slice: null });
  }

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    setData(null);
    setError(null);
    setExportError(null);
    setPendingExport(null);
    readAllocation(view, controller.signal, json).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [view, reload]);
  // A file asked for in one currency is not downloaded in the other.
  useEffect(() => { setPendingExport(null); setExportError(null); }, [groupEur]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function refreshReport() {
    generationRef.current += 1;
    setReload((value) => value + 1);
    setRateChanged(false);
    setEurReload((value) => value + 1);
  }

  // The administrator chose another rate type: the figures are read again at it.
  function rateTypeChanged() {
    generationRef.current += 1;
    setRateChanged(true);
    setEurReload((value) => value + 1);
  }

  function handleError(failure, startedGeneration = generationRef.current) {
    if (startedGeneration !== generationRef.current) return;
    if (failure.code === 'RateTypeChanged') {
      rateTypeChanged();
      return;
    }
    if (isVersionChangedFailure(failure)) {
      generationRef.current += 1;
      setData(null);
      setError(failure);
      return;
    }
    setExportError(failure);
  }

  async function runExport(entity, format) {
    const version = shown?.version;
    if (version === null || version === undefined) return;
    const startedGeneration = generationRef.current;
    // The EUR files are held to the rate type on screen.
    const rateType = entity.endsWith('Eur') ? `,expected_rate_type=${text(shown.eur.rate_type)}` : '';
    try {
      const response = await request(`${SERVICE}export${entity}(companies=${text(view.companies)},format='${format}',expected_version=${version}${rateType})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = exportFileName(entity, version, format);
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) handleError(failure, startedGeneration);
    }
  }

  function requestExport(entity, format, trigger) {
    if (!entities.some((item) => item.entity === entity)) return;
    if (format !== 'csv' && format !== 'xlsx') return;
    exportTriggerRef.current = trigger ?? null;
    setExportError(null);
    setPendingExport({ entity, format });
  }

  function confirmExport() {
    const pending = pendingExport;
    setPendingExport(null);
    if (!pending) return;
    exporting.run([pending.entity, pending.format], () => runExport(pending.entity, pending.format));
  }

  const companies = companyScopeText(view.companies);
  const versionChanged = isVersionChangedFailure(error);
  // A version that changed under the page withholds the EUR figures too, until the report is refreshed.
  const eurData = versionChanged ? null : eurSummary.data;
  // What is on screen: the EUR answer in Group EUR, the company currency read otherwise.
  const shown = groupEur ? eurData : data;
  const eur = groupEur ? eurData?.eur : null;
  const dashboardDates = view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'none selected';
  const failureKind = error ? classifyServiceFailure(error) : null;
  const status = isUnpublishedFailure(error) ? (
    <UnpublishedState
      service="Allocation"
      companies={companies}
      error={error}
      detail="Allocation has no active publication for this company scope. Missing publication is not an empty result and does not mean zero."
    />
  ) : failureKind === 'sign-in' ? (
    <ReportStatePanel state="sign-in" />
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
  const eurStatus = versionChanged ? status : <EurStatus summary={eurSummary} companies={companies} onRetry={refreshReport} />;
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
      <p className="allocation-synthetic">{originText(origin, 'Synthetic calculation with account-assignment mapping · not reconciled to SAP', 'Calculation with account-assignment mapping · not reconciled to SAP')}</p>
      <p className="allocation-scope-line">
        Applied company scope: <strong>{companies}</strong>
        {' · '}Scope change applies here and to every tab and export below; the global dashboard date range ({dashboardDates}) does not filter this publication.
      </p>
      {shown && (
        <p className="allocation-version">{shown.version === null
          ? 'No data version was returned for this company scope.'
          : `Data version ${shown.version}`}</p>
      )}
      <div className="eur-scope">
        <EurSwitch value={groupEur ? 'eur' : 'company'} available={Boolean(eurSummary.data)}
          reason={eurSummary.loading ? 'Checking whether EUR is available'
            // A EUR refusal gives its own reason; any other "not published" means there is nothing to show in EUR.
            : eurReason(!eurRefused(eurSummary.error) && isUnpublishedFailure(eurSummary.error)
              ? EUR_NOTHING_PUBLISHED : eurSummary.error)}
          onChange={(next) => onGroupEurChange?.(next === 'eur')} />
        {eur && <EurLabelLine reportId="allocation" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
        {(eur?.companies.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
        {groupEur && rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
        {groupEur && eurData?.not_published.length > 0 && (
          <p className="eur-label">Not published, so not in these figures: {eurData.not_published.join(', ')}.</p>
        )}
      </div>
    </section>
  );

  const notes = data ? dataQualityNotes({
    groups: data.groups, lines: data.lines, linesIncomplete: data.linesMore,
  }) : [];
  const conservationNote = data ? allocationConservationNote(data.groups, 'loaded groups') : '';
  const totalsConservationNote = data ? allocationConservationNote(data.summary?.totals ?? [], 'summary totals') : '';
  const coverageInfo = data && data.version !== null
    ? allocationCoverageInfo(data.summary, data.coverage, preferences)
    : null;
  const options = data ? {
    companies: data.filterOptions?.companies ?? [],
    bases: data.filterOptions?.bases ?? ['DOCUMENT', 'LOCAL'],
    currencies: data.filterOptions?.currencies ?? [],
    categories: data.filterOptions?.categories ?? [],
  } : { companies: [], bases: ['DOCUMENT', 'LOCAL'], currencies: [], categories: [] };
  const filterFields = allocationFilterFields(options);
  const groupColumns = columnsWithRenderer(GROUP_COLUMNS, preferences);
  const lineColumns = columnsWithRenderer(LINE_COLUMNS, preferences);

  const coverageSection = data && data.version !== null && (
    <section className="allocation-section" aria-label="Coverage by company">
      <h2>Coverage by company</h2>
      <p className="allocation-section-note">
        Source planned PO lines and account rows counted per company as published. Counts only.
      </p>
      <SimpleTable columns={COVERAGE_COLUMNS} rows={data.coverage}
        preferences={preferences}
        label="Allocation coverage table"
        caption="Allocation coverage by company with source line and account row counts"
        rowKey={(row) => row.company_code}
        emptyMessage="No coverage rows were returned for this company scope. Empty does not mean zero." />
    </section>
  );
  const eurRows = {
    companies: view.companies, summary: eurData, preferences, reload: eurReload, filterFields,
    onRefresh: refreshReport, onRateChanged: rateTypeChanged,
  };

  const overview = groupEur ? (
    <>
      {eurStatus}
      {/* Counts only, so it stands in either currency; not where it is from another version than the figures. */}
      {data?.version === eurSummary.data?.version && coverageSection}
      <EurOverview {...eurRows} />
    </>
  ) : (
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
          {coverageSection}
          <section className="allocation-section" aria-label="Totals by company, basis and currency">
            <h2>Totals by company, basis and currency</h2>
            <p className="allocation-section-note">
              Server totals across categories inside one company, basis and currency only. Currencies, bases and companies are never combined.
            </p>
            <SimpleTable columns={TOTAL_COLUMNS} rows={data.summary?.totals ?? []}
              preferences={preferences}
              label="Allocation summary totals table"
              caption="Allocation totals by company, basis and currency as returned by the summary"
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}`}
              emptyMessage="No summary totals were returned for this company scope. Empty does not mean zero." />
          </section>
          <section className="allocation-section" aria-label="Groups by company, basis, currency and category">
            <h2>Groups by company, basis, currency and category</h2>
            <p className="allocation-section-note">
              Showing the first loaded page of published groups. The Rows tab has the full server-paged table with filters and sort. Filter options cover every scoped published group, not only this page.
            </p>
            <SimpleTable columns={GROUP_COLUMNS} rows={data.groups}
              preferences={preferences}
              label="Allocation groups table"
              caption="Allocation groups by company, basis, currency and category with exact totals and counts"
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}`}
              emptyMessage="No Allocation groups were returned for this company scope. Empty does not mean zero." />
            {data.groupsMore && (
              <p className="allocation-section-note">More group rows exist beyond the first {BOOTSTRAP_PAGE_SIZE} loaded here; open Rows for paging. Filter options still cover every scoped published group.</p>
            )}
          </section>
          <QualityNotes notes={notes} conservationNote={conservationNote} totalsConservationNote={totalsConservationNote} />
        </>
      )}
    </>
  );

  const groupParams = [['companies', view.companies], ['$select', GROUP_FIELDS.join(',')]];
  if (data?.version !== null && data?.version !== undefined) groupParams.push(['expected_version', data.version]);
  const lineParams = [['companies', view.companies], ['$select', LINE_FIELDS.join(',')]];
  if (data?.version !== null && data?.version !== undefined) lineParams.push(['expected_version', data.version]);

  const rowsPanel = groupEur ? (
    <>
      {eurStatus}
      <EurRows {...eurRows} lineColumns={lineColumns} />
    </>
  ) : (
    <>
      {status}
      {loadingStatus}
      {data && data.version !== null && (
        <>
          <section className="allocation-section" aria-label="Allocation groups rows">
            <h2>Groups by company, basis, currency and category</h2>
            <p className="allocation-section-note">
              Exact published groups, a page at a time. Filters and sorting apply to all of them; no amount is summed in the browser.
            </p>
            <p className="allocation-scroll-cue">
              Wide rows table: focus the table region and use the Left and Right arrow keys to scroll sideways.
            </p>
            <ReportRows
              ariaLabel="Allocation groups rows"
              heading=""
              tableLabel="Allocation groups rows table"
              tableClassName="allocation-table"
              columns={groupColumns}
              rowKey={(row) => `${row.company_code}|${row.basis}|${row.currency}|${row.category}`}
              service={SERVICE}
              entity="Groups"
              params={groupParams}
              filterFields={filterFields}
              filterHint="Filter options come from every published group in your selection, not only the rows loaded here. Filtering by company, basis, currency or category applies to all groups; no date dimension applies and saved scope documents are not applied."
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
              One row per published share with its account-assignment keys. Blank keys show —; unassigned rows stay visible and are never dropped or moved. Filters and sorting are sent to the server; loaded-row search covers only this page.
            </p>
            <p className="allocation-scroll-cue">
              Wide rows table: focus the table region and use the Left and Right arrow keys to scroll sideways.
            </p>
            <ReportRows
              ariaLabel="Allocation share lines rows"
              heading=""
              tableLabel="Allocation share lines table"
              tableClassName="allocation-table"
              columns={lineColumns}
              rowKey={(row) => `${row.company_code}|${row.document_key}|${row.line_key}|${row.basis}|${row.account_line}`}
              service={SERVICE}
              entity="Lines"
              params={lineParams}
              filterFields={filterFields}
              filterHint="Filter options come from every scoped published group, not from the loaded share rows. Filtering by company, basis, currency or category applies to all share rows; loaded-row search narrows only the current page and saved scope documents are not applied."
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
      {groupEur ? eurStatus : status}
      {exportStatus}
      {!groupEur && loadingStatus}
      {shown && shown.version !== null && (
        <>
          <p className="allocation-section-note">
            Exports cover the full applied company scope and the displayed live version. Filters, sort and loaded-row search do not change the export.
            {EXPORT_LIMIT_TEXT}
          </p>
          <DownloadButtons entities={entities} onRequestExport={requestExport} running={exporting.running} />
          {exporting.status}
        </>
      )}
      {shown && shown.version === null && (
        <p role="status" className="allocation-status">Exports are available when a publication version is returned for this scope.</p>
      )}
    </>
  );

  const pendingDisclosure = pendingExport && shown && shown.version !== null
    ? exportDisclosure({ ...pendingExport, companies: view.companies, version: shown.version })
    : null;

  // Where the frame says something else in Group EUR: these stand in place of the props of company currency below.
  const eurFrame = {
    definition: EUR_DEFINITION,
    calculation: eurCalculation(ALLOCATION_NOTES),
    availableFilters: ['company_code', 'category'],
    currencyModes: undefined,
    explanation: EUR_EXPLANATION,
    figure: eur ? <EurFigureBlock eur={eur} preferences={preferences} /> : null,
    serviceState: shown && shown.version !== null ? 'ready' : undefined,
    dataVersion: shown?.version ?? undefined,
    // The reporting count comes from the company currency read: not shown beside figures of another version.
    coverage: data?.version === shown?.version ? coverageInfo : null,
  };

  return (
    <div className="allocation">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        ariaLabel="Allocation report"
        pinned={pinned}
        onTogglePin={togglePinned}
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
        serviceState={data && data.version !== null ? 'ready' : undefined}
        dataVersion={data?.version ?? undefined}
        coverage={coverageInfo}
        companyLabel={companies}
        onOpenCompanyPicker={openScopePicker}
        currencyModes={['DOCUMENT', 'LOCAL']}
        basisNote="Company and document currencies stay separate. The currency button also offers Group EUR, converted by the server, where it has it."
        question="Which account assignments receive each planned order?"
        explanation="Selected planned purchase order lines split once across their planned account lines. Amounts and assignment keys are shown as published; currencies, companies and bases stay separate, and no browser total is calculated."
        scopeBar={scopeBar}
        tab={tab}
        onTabChange={changeTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={shown && shown.version !== null
          ? <>Source: published allocation · Coverage: the applied company scope · Version {shown.version} · Read only · {originText(origin, 'synthetic calculation not reconciled to SAP', 'not reconciled to SAP')}</>
          : `Source: published allocation · Coverage: the applied company scope · Read only · ${originText(origin, 'synthetic calculation not reconciled to SAP', 'not reconciled to SAP')}`}
        {...(groupEur ? eurFrame : null)}
      />
      {pendingDisclosure && (
        <ExportDialog
          disclosure={pendingDisclosure}
          returnFocusRef={exportTriggerRef}
          onCancel={() => setPendingExport(null)}
          onConfirm={confirmExport}
        />
      )}
    </div>
  );
}

export default { id: 'allocation', title: 'Allocation', order: 123, area: 'group-finance', kind: 'report', Page };
