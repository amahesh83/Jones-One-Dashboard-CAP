import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral, sanitizeFilters } from '../../report-rows.js';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { parseSlice, routeTabFromValue, routeTabToHashPart, serializeSlice } from '../../report-slice.js';
import { panelStateForFailure, scopedRouteCompany } from '../po-overview/procurement-cf.js';
import { useEffect, useRef, useState } from 'react';
import { request, text } from '../../api.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';
import { usePinned } from '../../use-pinned.js';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { eurDataForVersion, isEurVersionChanged } from '../../eur-refused-export.js';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import {
  EUR_AMOUNT_FIELDS, EUR_FIELD_TYPES, EurCompanies, EurFigure, eurReason, eurRefused as isRefused, eurTableStyles, usedTypes,
} from '../../eur-figures.jsx';
import { eurColumns, useEurSummary } from './eur.jsx';

// Committed inside ReportFrame: a bounded metadata read establishes the live
// version, the company/currency filter options and the document-date scope;
// the shared ReportRows table then reads and pages Lines on the server, pinned
// to that version. The inclusive PO document-date filter, the export contract
// and the version-change guard are unchanged. A company chip is the slice:
// Lines rows are re-queried on the server with a company_code predicate while
// the summary scope stays put. Committed has no headline total of its own:
// signed document and local amounts stay on each row in their own currency,
// and nothing is summed in the browser. In Group EUR the server gives the
// total, the company figures and each line's EUR amount (./eur.jsx).
const SERVICE = 'odata/v4/committed/';
const COMMITTED_NOTES = notesFor('committed');
const PROBE_ROWS = 200;
const PROBE_SELECT = ['version', 'company_code', 'currency_document', 'currency_local'];
const ORDER = ['company_code', 'document_date', 'document_key', 'line_key'];
const LINES_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'document_date', label: 'PO document date' },
  { key: 'document_key', label: 'Document key' },
  { key: 'line_key', label: 'Line key' },
  { key: 'category', label: 'Category' },
  { key: 'amount_document', label: 'Document amount', amount: true, typed: { role: 'amount', isoField: 'currency_document', companyField: 'company_code', basis: 'DOCUMENT', datesField: 'document_date' } },
  { key: 'currency_document', label: 'Document currency' },
  { key: 'amount_local', label: 'Local amount', amount: true, typed: { role: 'amount', isoField: 'currency_local', companyField: 'company_code', basis: 'LOCAL', datesField: 'document_date' } },
  { key: 'currency_local', label: 'Local currency' },
];
// Server-side sort allow-list: Lines fields only, with the stable key as tie-break.
const LINES_SORT = {
  allowed: LINES_COLUMNS.map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'document_date',
  defaultDirection: 'desc',
  fieldTypes: { document_date: 'date', amount_document: 'amount', amount_local: 'amount' },
  labels: Object.fromEntries(LINES_COLUMNS.map(({ key, label }) => [key, label])),
};
const EUR_SORT = {
  allowed: ['company_code', 'document_date', 'document_key', 'line_key', 'category', ...EUR_AMOUNT_FIELDS],
  tieBreakers: ORDER,
  defaultField: 'document_date',
  defaultDirection: 'desc',
  fieldTypes: { document_date: 'date', ...EUR_FIELD_TYPES },
  labels: Object.fromEntries(eurColumns().map(({ key, label }) => [key, label])),
};
const EUR_DEFINITION = 'The signed value of purchase order and scheduling agreement lines for the selected purchase order dates, '
  + 'in group currency EUR, with returns reducing the total.';
const EUR_VALUATION = 'Signed PO and scheduling agreement line values, each converted to EUR by the server at its order date, '
  + 'with returns negated. A line without a rate has no EUR amount and is not counted as zero.';
const LINES_FILTER_HINT = 'Company and currency filters match the Lines entity fields '
  + 'company_code, currency_document and currency_local. Document and local amounts '
  + 'stay separate in their own currencies.';

function documentDateScope(view) {
  if (!view.from && !view.to) return null;
  if (!view.from || !view.to || view.from > view.to) return { invalid: true };
  return { from: view.from, to: view.to };
}

function probeUrl(view, period) {
  const predicates = [];
  if (period) predicates.push(`document_date ge ${period.from} and document_date le ${period.to}`);
  const filter = predicates.length ? `&$filter=${predicates.join(' and ')}` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}`
    + `&$select=${PROBE_SELECT.join(',')}&$orderby=${ORDER.join(',')}&$top=${PROBE_ROWS}&$skip=0${filter}`;
}

async function readProbe(view, period, signal) {
  const response = await fetch(probeUrl(view, period), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  if (!Array.isArray(value)) throw new Error('The service returned an invalid Committed rows response.');
  const rowVersion = value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion) || (value.length && rowVersion === null)) {
    throw Object.assign(new Error('The service returned Committed rows from different or unknown versions.'), { code: 'VersionChanged' });
  }
  const unique = (field) => [...new Set(value.map((row) => row[field]).filter(Boolean))].sort();
  return {
    version: rowVersion,
    companies: unique('company_code'),
    documentCurrencies: unique('currency_document'),
    localCurrencies: unique('currency_local'),
  };
}

function isVersionConflict(failure) {
  return failure?.status === 409 || failure?.code === 'VersionChanged';
}

function rowsFilterFields(probe, view, slice) {
  const companies = new Set();
  if (view.companies !== 'all') {
    String(view.companies).split(',').filter(Boolean).forEach((code) => companies.add(code));
  }
  for (const code of probe?.companies ?? []) companies.add(code);
  if (slice?.company_code) companies.add(slice.company_code);
  return [
    {
      key: 'company_code',
      label: 'Company',
      options: [...companies].sort().map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z0-9]{1,4}$/.test(value),
      predicate: (value) => `company_code eq ${odataLiteral(value)}`,
    },
    {
      key: 'currency_document',
      label: 'Document currency',
      options: (probe?.documentCurrencies ?? []).map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z]{3}$/.test(value),
      predicate: (value) => `currency_document eq ${odataLiteral(value)}`,
    },
    {
      key: 'currency_local',
      label: 'Local currency',
      options: (probe?.localCurrencies ?? []).map((value) => ({ value, label: value })),
      test: (value) => /^[A-Z]{3}$/.test(value),
      predicate: (value) => `currency_local eq ${odataLiteral(value)}`,
    },
  ];
}

function Exports({ view, period, version, rateType, generationRef, onError }) {
  const exporting = useExportRun();
  async function download(format) {
    const startedGeneration = generationRef.current;
    try {
      // In EUR the file is the EUR lines, held to the rate type on screen.
      const eurType = rateType ? `,expected_rate_type=${text(rateType)}` : '';
      const response = await request(`${SERVICE}${rateType ? 'exportLinesEur' : 'exportLines'}(companies=${text(view.companies)},date_from='${period.from}',date_to='${period.to}',format='${format}',expected_version=${version}${eurType})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_committed_${rateType ? 'eur_' : ''}v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return <div className="committed-exports" aria-label="Export Committed rows">
    <button type="button" disabled={exporting.running('csv')} onClick={() => exporting.run('csv', () => download('csv'))}>Export CSV</button>
    <button type="button" disabled={exporting.running('xlsx')} onClick={() => exporting.run('xlsx', () => download('xlsx'))}>Export Excel</button>
    {exporting.status}
  </div>;
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, numberPreferences, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('committed');
  const origin = useDataOrigin('committed');
  const [probe, setProbe] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const routeParsed = parseSlice(routeSlice ?? '');
  const initialCompany = scopedRouteCompany(routeParsed.company, view.companies);
  const [tab, setTab] = useState(() => routeTabFromValue(routeTab));
  const [slice, setSlice] = useState(() => (initialCompany ? {
    company_code: initialCompany,
    companies: view.companies,
    label: `Company ${initialCompany}`,
  } : null));
  const [rowFilters, setRowFilters] = useState({});
  const [rowsSort, setRowsSort] = useState(() => normalizeSort(null, LINES_SORT));
  const [eurSort, setEurSort] = useState(() => normalizeSort(null, EUR_SORT));
  const [rateChanged, setRateChanged] = useState(false);
  const generationRef = useRef(0);
  const period = documentDateScope(view);
  const effectiveSlice = slice && slice.companies === view.companies
    && scopedRouteCompany(slice.company_code, view.companies) === slice.company_code
    ? slice
    : null;
  const eurSummary = useEurSummary(view, period, reload);
  // A version that changed under an EUR export, row or read withholds the EUR answer until the report is refreshed.
  const versionChanged = isEurVersionChanged(error) || (groupEur && isEurVersionChanged(eurSummary.error));
  const eurData = eurDataForVersion(groupEur, versionChanged, eurSummary.data);
  const eur = groupEur ? eurData?.eur : null;
  // What the page is drawn from: the EUR summary, or the first rows in company currency. No version, no rows.
  const data = !groupEur ? probe : eurData ? {
    version: eur.lines ? eurData.version : null,
    companies: (eur.companies ?? []).map((row) => row.company_code),
  } : null;
  const allFields = rowsFilterFields(data, view, effectiveSlice);
  // EUR rows are not filtered by the two currency fields, which they do not have.
  const filterFields = groupEur ? allFields.slice(0, 1) : allFields;

  useEffect(() => {
    const nextTab = routeTabFromValue(routeTab);
    const next = parseSlice(routeSlice ?? '');
    const allowed = scopedRouteCompany(next.company, view.companies);
    setTab(nextTab);
    if (next.company && !allowed) {
      onRouteState?.({ tab: routeTabToHashPart(nextTab), slice: null });
    }
    setSlice((current) => {
      if (!allowed) return current === null ? current : null;
      if (current?.company_code === allowed && current.companies === view.companies) return current;
      return { company_code: allowed, companies: view.companies, label: `Company ${allowed}` };
    });
  }, [routeTab, routeSlice, view.companies]);

  function updateRoute(nextTab, nextSlice) {
    onRouteState?.({
      tab: routeTabToHashPart(nextTab),
      slice: serializeSlice(nextSlice?.company_code ? { company: nextSlice.company_code } : {}) || null,
    });
  }

  function changeTab(next) {
    setTab(next);
    updateRoute(next, effectiveSlice);
  }

  useEffect(() => {
    generationRef.current += 1;
    const controller = new AbortController();
    setProbe(null);
    setError(null);
    if (period?.invalid) {
      setError(Object.assign(new Error('Choose a complete, forward-moving dashboard date range for PO document dates.'), { code: 'InvalidDateRange' }));
      return () => controller.abort();
    }
    // In Group EUR nothing in company currency is read or shown.
    if (groupEur) return () => controller.abort();
    readProbe(view, period, controller.signal).then((result) => {
      if (!controller.signal.aborted) setProbe(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setError(failure);
        if (isVersionConflict(failure)) setProbe(null);
      }
    });
    return () => controller.abort();
  }, [view, reload, groupEur]);
  useEffect(() => { setRowFilters({}); setRateChanged(false); }, [groupEur]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function handleError(failure, generation = generationRef.current) {
    if (generation !== generationRef.current) return;
    // Another rate type by now: everything is read again, so that two types are never on one page.
    if (failure?.code === 'RateTypeChanged') {
      reloadReport();
      setRateChanged(true);
      return;
    }
    if (isVersionConflict(failure)) generationRef.current += 1;
    setError(failure);
    if (isVersionConflict(failure)) setProbe(null);
  }

  function reloadReport() {
    generationRef.current += 1;
    setRateChanged(false);
    setSlice(null);
    setRowFilters({});
    setError(null);
    setProbe(null);
    onRouteState?.({ tab: routeTabToHashPart(tab), slice: null });
    setReload((value) => value + 1);
  }

  function applyCompanySlice(companyCode) {
    if (data?.version === null || data?.version === undefined) return;
    const allowed = scopedRouteCompany(companyCode, view.companies);
    if (!allowed) return;
    const next = {
      company_code: allowed,
      companies: view.companies,
      label: `Company ${allowed}`,
    };
    setSlice(next);
    setTab('rows');
    updateRoute('rows', next);
  }

  function onSliceChange(next) {
    setSlice(next);
    updateRoute(tab, next);
  }

  const applyFilters = (next) => setRowFilters(sanitizeFilters(next, filterFields));

  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const appliedDates = period?.invalid ? 'Invalid range'
    : period ? `${datedText(period.from)} to ${datedText(period.to)} inclusive`
      : 'All available PO document dates (no dashboard date range selected)';
  const companyOptions = view.companies === 'all'
    ? (data?.companies ?? [])
    : view.companies.split(',');
  const eurError = groupEur ? eurSummary.error : null;
  const eurRefused = isRefused(eurError);
  const shownError = error ?? (eurRefused ? null : eurError);
  const failurePanel = shownError
    ? panelStateForFailure(shownError, {
      subject: 'Committed rows',
      versionMessage: groupEur && versionChanged
        ? 'The data version changed while this report was loading, paging, or exporting. Previous figures, rows and actions are withheld.'
        : 'The data version changed while this report was loading, paging, or exporting. Previous rows and actions are withheld.',
      fallback: `Committed rows could not be loaded or exported: ${noStop(shownError.message)}.`,
      retryLabel: 'Refresh report',
    })
    : null;
  const status = eurRefused ? (
    <ReportStatePanel state="unsupported" title={eurReason(eurError)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  ) : failurePanel ? (
    <ReportStatePanel
      state={failurePanel.state}
      title={failurePanel.title}
      reason={failurePanel.reason}
      onRetry={failurePanel.retryLabel ? reloadReport : undefined}
      retryLabel={failurePanel.retryLabel}
      skeleton="panel"
    />
  ) : !data ? <ReportStatePanel state="loading" skeleton="table" /> : null;
  const scopeBar = (
    <section className="committed-intro" aria-label="Applied scope">
      <p className="committed-synthetic">{originText(origin, 'Synthetic calculation · Finance approval pending · not reconciled to SAP', 'Finance approval pending · not reconciled to SAP')}</p>
      <p>Applied company scope: <strong>{companies}</strong></p>
      <p>Applied document-date scope: <strong>{appliedDates}</strong></p>
      <p>PO document-date basis only: both boundary dates are inclusive on the PO document date. No posting date, creation date or other date adjustment is substituted.</p>
      {data && <p className="committed-version">{data.version === null ? 'Data version unavailable for this empty scope.' : `Data version ${data.version}`}</p>}
      <div className="eur-scope">
        <EurSwitch value={groupEur ? 'eur' : 'company'} available={Boolean(eurSummary.data)}
          reason={eurSummary.loading ? 'Checking whether EUR is available' : eurReason(eurSummary.error)}
          onChange={(next) => onGroupEurChange?.(next === 'eur')} />
        {eur && <EurLabelLine reportId="committed" rateType={eur.rate_type} postingDateLines={eur.posting_date_lines}
          usedTypes={usedTypes(eur)} />}
        {eur && companyOptions.length > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
        {groupEur && rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
      </div>
    </section>
  );
  const basePredicates = [];
  if (period?.from && period?.to && !period.invalid) {
    basePredicates.push(`document_date ge ${period.from}`, `document_date le ${period.to}`);
  }
  if (effectiveSlice?.company_code) {
    basePredicates.push(`company_code eq ${odataLiteral(effectiveSlice.company_code)}`);
  }
  const noRowsStatus = (
    <ReportStatePanel
      state="empty"
      title="No Committed row version was returned for this empty scope."
      reason="No Committed rows were returned for this scope. This does not establish a zero committed amount."
    />
  );
  const renderRows = (paged) => {
    if (!data || data.version === null) return null;
    return (
      <ReportRows
        ariaLabel="Committed rows"
        heading={paged ? 'Rows' : ''}
        tableLabel="Committed rows table"
        tableClassName="plain-table committed-table"
        key={groupEur ? 'eur' : 'company'}
        columns={groupEur ? eurColumns(numberPreferences) : LINES_COLUMNS}
        numberPreferences={numberPreferences}
        rowKey={(row) => `${row.company_code}|${row.document_date}|${row.document_key}|${row.line_key}`}
        service={SERVICE}
        entity={groupEur ? 'LinesEur' : 'Lines'}
        params={[['companies', view.companies], ['expected_version', data.version],
          ...(groupEur ? [['expected_rate_type', eur.rate_type]] : [])]}
        onError={(failure) => {
          if (failure.code === 'RateTypeChanged' || isEurVersionChanged(failure)) handleError(failure);
        }}
        basePredicates={basePredicates}
        filterFields={filterFields}
        filters={rowFilters}
        onApplyFilters={applyFilters}
        onClearFilters={() => setRowFilters({})}
        filterHint={groupEur ? 'The company filter matches company_code of the EUR lines.' : LINES_FILTER_HINT}
        showFilters={paged}
        sortSpec={groupEur ? EUR_SORT : LINES_SORT}
        sort={groupEur ? eurSort : rowsSort}
        onSortChange={groupEur ? setEurSort : setRowsSort}
        paged={paged}
        blocked={Boolean(period?.invalid)}
        blockedMessage="Choose a complete, forward-moving dashboard date range for PO document dates."
        emptyMessage="No Committed rows were returned for this scope. This does not establish a zero committed amount."
        loadingMessage="Loading Committed rows…"
        errorMessage="Committed rows could not be loaded"
        onRefresh={reloadReport}
        onShowAllRows={paged ? undefined : () => changeTab('rows')}
      />
    );
  };
  const overview = (
    <>
      {status}
      {data && (data.version === null ? noRowsStatus : <>
        {eur && <EurCompanies eur={eur} preferences={numberPreferences} measure="Committed" />}
        <p className="committed-table-hint">{groupEur
          ? 'Preview of the first page of EUR lines from the server; the Rows tab shows every page. Returns are negative, and the original amount stands beside each EUR amount.'
          : 'Preview of the first page of rows from the server; the Rows tab shows every page. Eligible signed lines include returns (negative) and scheduling agreements; document and company local currency columns are shown separately and never added together.'}</p>
        {renderRows(false)}
      </>)}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && (data.version === null ? noRowsStatus : renderRows(true))}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && !period && <p className="committed-export-note">Select a complete dashboard date range to enable CSV and Excel exports; exports require both PO document-date boundaries.</p>}
      {data && data.version !== null && period && !period.invalid && <>
        <p className="committed-table-hint">Exports cover the full company and document-date scope above. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
        <Exports view={view} period={period} version={data.version} rateType={eur?.rate_type}
          generationRef={generationRef} onError={handleError} />
      </>}
      {data && period && !period.invalid && data.version === null && <p role="status" className="committed-status">Exports are available when a row version is returned for this scope.</p>}
    </>
  );

  return <div className="committed-report">
    <style>{styles}{eurPartStyles}{eurTableStyles}</style>
    <ReportFrame
      ariaLabel="Committed report"
      reportTitle="Committed"
      pinned={pinned}
      onTogglePin={togglePinned}
      backLabel="Procurement"
      backHref="#/area/procurement"
      eyebrow="Procurement / report"
      definition={groupEur ? EUR_DEFINITION : COMMITTED_NOTES.definition}
      question="What did we commit to buying?"
      calculation={groupEur
        ? calculationLines(COMMITTED_NOTES).map((line, index) => (index === 0 ? { ...line, text: EUR_VALUATION } : line))
        : calculationLines(COMMITTED_NOTES)}
      scopeBar={scopeBar}
      headline={(
        <span className="txt">
          <span className="cap">{groupEur ? 'Committed, group currency EUR' : 'Committed'}</span>
          <span className="big">{eur ? <EurFigure eur={eur} cell={eur} preferences={numberPreferences} /> : '—'}</span>
          {!groupEur && <span className="cap">No combined total is shown here; signed document and local amounts stay on each row in their own currency.</span>}
        </span>
      )}
      tab={tab}
      onTabChange={changeTab}
      slice={effectiveSlice}
      onSliceChange={onSliceChange}
      sliceLabel={effectiveSlice?.label}
      filterBar={data && data.version !== null && !effectiveSlice && companyOptions.length > 0 ? (
        <span className="committed-company-chips" role="group" aria-label="Filter rows by company">
          {companyOptions.map((code) => (
            <button key={code} type="button" className="chip" aria-label={`Filter rows by company ${code}`}
              onClick={() => applyCompanySlice(code)}>{code}</button>
          ))}
          {view.companies === 'all' && <span className="committed-slice-note">Company chips come from the loaded rows.</span>}
        </span>
      ) : effectiveSlice ? (
        <span className="committed-slice-note">{groupEur
          ? 'Rows are filtered on the server by company. The figure above stays over all chosen companies.'
          : 'Rows are filtered on the server by company. Document and local amounts remain separate on each row.'}</span>
      ) : null}
      overview={overview}
      rows={rowsPanel}
      exports={exportsPanel}
      footNote={data && data.version !== null
        ? <>Source: published purchase orders · Coverage: PO document dates · {appliedDates} · Version {data.version} · Read only · subject to reconciliation</>
        : <>Source: published purchase orders · Coverage: PO document dates · {appliedDates} · Read only · subject to reconciliation</>}
    />
  </div>;
}

export default { id: 'committed', title: 'Committed', order: 60, area: 'procurement', kind: 'report', Page };
