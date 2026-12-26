import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { parseSlice, routeTabFromValue, routeTabToHashPart, serializeSlice } from '../../report-slice.js';
import { panelStateForFailure, scopedRouteCompany, typedCount } from '../po-overview/procurement-cf.js';
// The PO counts page inside ReportFrame: a company chart and the shared
// report rows tables for Companies and Vendors on Overview, the same shared
// tables with server paging on Rows, and the exports on their own tab. The
// parent readDataset pins the version (Companies first, Vendors pinned to it);
// the tables stay pinned to that same version and query the server for each
// sorted, filtered and paged view. Nothing is summed or sorted in the browser.
//
// Slice drill-down: activating a company bar sets a slice of company_code, a
// field on both Companies and Vendors, so the counts re-query the server with
// a $filter and keep the same one-version pinning at a smaller size. Clearing
// the slice restores the unfiltered Companies/Vendors reads. Exports always
// cover the full company scope. Counts are shown exactly as returned, per
// company and measure; nothing is combined across companies.
import { useEffect, useRef, useState } from 'react';
import { json, request, text } from '../../api.js';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort, odataLiteral } from '../../report-rows.js';
import styles from './styles.js';
import { originText, useDataOrigin } from '../../data-origin.js';
import { datedText } from '../../date-format.js';
import { useExportRun } from '../../export-run.jsx';
import { EXPORT_LIMIT_TEXT, isExportBusy } from '../../export-limits.js';
import { noStop } from '../../sentence.js';
import { usePinned } from '../../use-pinned.js';
import { EurNoAmounts, eurPartStyles } from '../../eur-parts.jsx';

const SERVICE = 'odata/v4/po-counts/';
const PO_COUNTS_NOTES = notesFor('po-counts');
const PAGE_SIZE = 200;
const CHART_PREVIEW_SIZE = 8;

function collectionUrl(entity, companies, skip, version, slice = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const order = entity === 'Companies' ? 'company_code' : 'company_code,vendor_code,currency';
  const filter = slice?.company_code
    ? `&$filter=${encodeURIComponent(`company_code eq ${odataLiteral(slice.company_code)}`)}`
    : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readCollection(entity, companies, expectedVersion = null, slice = null, firstPageOnly = false) {
  const rows = [];
  let skip = 0;
  let version = expectedVersion;
  while (true) {
    const { value = [] } = await json(collectionUrl(entity, companies, skip, version, slice));
    if (value.length && version === null) version = value[0].version;
    if (value.some((row) => row.version !== version)) {
      throw Object.assign(new Error('The service returned counts from different versions.'), { code: 'VersionChanged' });
    }
    rows.push(...value);
    // Vendors needs only its pinned version and publication check here; the
    // shared rows table fetches the vendor rows themselves a page at a time.
    if (firstPageOnly || value.length < PAGE_SIZE) return { rows, version };
    skip += value.length;
  }
}

async function readDataset(companies, slice = null) {
  let companyCounts = await readCollection('Companies', companies, null, slice);
  const vendorCounts = await readCollection('Vendors', companies, companyCounts.version, slice, true);

  // Empty company results carry no version field. If the vendor view has data, pin
  // the empty company result to that same version before showing either view.
  if (companyCounts.version === null && vendorCounts.version !== null) {
    companyCounts = await readCollection('Companies', companies, vendorCounts.version, slice);
  }
  return {
    companies: companyCounts.rows,
    vendors: vendorCounts.rows,
    version: companyCounts.version ?? vendorCounts.version,
  };
}

function Coverage({ row }) {
  const dateText = (value) => (value === null || value === undefined ? 'Not available' : datedText(String(value)));
  return <>{dateText(row.date_from)} – {dateText(row.date_to)}</>;
}

// Shared rows table columns and server-side sort allow-lists. Name columns are
// never requested, displayed, filtered or sorted: the service withholds them
// for roles that may not see them, and a sort on one would be refused.
const COMPANY_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'date_from', label: 'Service coverage', render: (row) => <Coverage row={row} /> },
  { key: 'po_headers', label: 'PO headers', amount: true, render: (row) => <ReportNumber value={row.po_headers === null || row.po_headers === undefined ? null : String(row.po_headers)} role="count" label="PO headers" /> },
  { key: 'po_lines', label: 'Eligible PO lines', amount: true, render: (row) => <ReportNumber value={row.po_lines === null || row.po_lines === undefined ? null : String(row.po_lines)} role="count" label="Eligible PO lines" /> },
];

const COMPANY_SORT = {
  allowed: COMPANY_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code'],
  defaultField: 'po_headers',
  defaultDirection: 'desc',
  fieldTypes: { po_headers: 'count', po_lines: 'count' },
  labels: Object.fromEntries(COMPANY_COLUMNS.map(({ key, label }) => [key, label])),
};

const VENDOR_COLUMNS = [
  { key: 'company_code', label: 'Company' },
  { key: 'vendor_code', label: 'Supplier code' },
  { key: 'currency', label: 'Currency' },
  { key: 'date_from', label: 'Service coverage', render: (row) => <Coverage row={row} /> },
  { key: 'po_count', label: 'Distinct ORDERED POs', amount: true, render: (row) => <ReportNumber value={row.po_count === null || row.po_count === undefined ? null : String(row.po_count)} role="count" label="Distinct ORDERED POs" /> },
];

const VENDOR_SORT = {
  allowed: VENDOR_COLUMNS.map(({ key }) => key),
  tieBreakers: ['company_code', 'vendor_code', 'currency'],
  defaultField: 'po_count',
  defaultDirection: 'desc',
  fieldTypes: { po_count: 'count' },
  labels: Object.fromEntries(VENDOR_COLUMNS.map(({ key, label }) => [key, label])),
};

const TABLE_HINT = 'On narrow screens, focus and scroll this table horizontally to reach every column.';

// The slice is a company_code filter on both datasets. It stays in the table's
// allow-listed filter fields so the query predicate and the visible applied
// filter summary are built from the same validated value; Clear slice in the
// frame removes it.
const SLICE_FILTER_FIELDS = [
  {
    key: 'company_code',
    label: 'Company',
    test: (value) => /^[A-Z0-9]{1,4}$/.test(value),
    predicate: (value) => `company_code eq ${odataLiteral(value)}`,
  },
];

function companyRowKey(row) {
  return `${row.company_code}|${row.date_from}|${row.date_to}`;
}

function vendorRowKey(row) {
  return `${row.company_code}|${row.vendor_code}|${row.currency}|${row.date_from}|${row.date_to}`;
}

// Counts come back as integers (or integer strings). Bar scaling uses BigInt
// only, like the PO Overview chart, so a large count never loses precision;
// the width quotient is the only Number conversion.
function countInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function countBarStyle(value, max) {
  const count = countInteger(value);
  if (count === null || max === 0n || count === 0n) return { width: '0%', minWidth: '0px' };
  const width = Number((count * 100000000000000n) / max) / 1000000000000;
  return { width: `${width}%`, minWidth: '1px' };
}

function valueText(value) {
  if (value === null) return 'Not available';
  if (value === undefined) return 'Not returned';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

const CHART_MEASURES = [
  { key: 'po_headers', label: 'Distinct eligible PO documents', singular: 'document', plural: 'documents' },
  { key: 'po_lines', label: 'Eligible PO lines', singular: 'line', plural: 'lines' },
];

function CompanyChart({ rows, version, sliceCompany, onSlice }) {
  const chartRows = rows.slice(0, CHART_PREVIEW_SIZE);
  return (
    <figure className="po-counts-chart" aria-labelledby="po-counts-chart-title">
      <figcaption id="po-counts-chart-title"><strong>PO counts company comparison</strong>
        <span>Service version {version === null ? 'unknown' : version} · Activate a bar to filter rows by that company.</span>
      </figcaption>
      <p className="po-counts-chart-hint">Chart preview shows the first {chartRows.length} of {rows.length} loaded company rows in service order; the exact table below shows the same data with server sorting and paging. Dashboard dates are not applied; service coverage dates remain in the exact table.</p>
      <p className="po-counts-chart-hint">Each measure uses its own relative scale. A 1px minimum mark distinguishes positive counts from zero; exact values are shown beside the bars and in the table. PO documents and PO lines are separate counts, not additive. A PO with several items counts once as a distinct eligible header; its eligible lines are counted separately, and joined rows never multiply either count. Service coverage totals are not split into months.</p>
      {rows.length ? (
        <div className="po-counts-chart-grid">{CHART_MEASURES.map(({ key, label, singular, plural }) => {
          const known = chartRows.map((row) => countInteger(row[key])).filter((value) => value !== null);
          const max = known.reduce((highest, value) => (value > highest ? value : highest), 0n);
          return (
            <section className="po-counts-chart-measure" aria-label={`${label} chart`} key={key}>
              <h2 className="po-counts-chart-measure-title">{label}</h2>
              <ol>{chartRows.map((row) => {
                const count = typedCount(row[key]);
                const countLabel = count.ok ? count.display : count.stateWord;
                const shown = row[key] === null || row[key] === undefined ? countLabel : `${countLabel} ${row[key] === '1' || row[key] === 1 ? singular : plural}`;
                const ariaLabel = `${row.company_code} ${shown}, ${label}, ${count.ok ? count.ariaLabel : count.stateWord}, filter rows by company ${row.company_code}, service version ${version === null ? 'unknown' : version}`;
                return (
                  <li key={row.company_code}>
                    <button
                      type="button"
                      className="po-counts-chart-slice"
                      aria-label={ariaLabel}
                      aria-pressed={sliceCompany === row.company_code}
                      title={ariaLabel}
                      onClick={() => onSlice({ company_code: row.company_code, label: `Company ${row.company_code}` })}
                    >
                      <span className="po-counts-chart-company">{row.company_code}{' '}</span>
                      <span className="po-counts-chart-value">{shown}</span>
                    </button>
                    <span className="po-counts-chart-track" aria-hidden="true"><span style={countBarStyle(row[key], max)} /></span>
                  </li>
                );
              })}</ol>
            </section>
          );
        })}</div>
      ) : <p role="status" className="po-counts-chart-status">No company rows returned. Chart values remain unknown; absence does not establish zero.</p>}
    </figure>
  );
}

function Exports({ companies, version, generationRef, onError }) {
  const exporting = useExportRun();
  async function download(view, format) {
    const startedGeneration = generationRef.current;
    try {
      const response = await request(`${SERVICE}export${view}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      if (generationRef.current !== startedGeneration) return;
      const blob = await response.blob();
      if (generationRef.current !== startedGeneration) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `jod_po-counts-${view.toLowerCase()}_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (failure) {
      if (isExportBusy(failure)) throw failure;
      if (generationRef.current === startedGeneration) onError(failure, startedGeneration);
    }
  }
  return (
    <div className="po-counts-exports" aria-label="Export PO counts">
      {['Companies', 'Vendors'].map((dataset) => {
        const datasetLabel = dataset === 'Companies' ? 'company counts' : 'vendor counts';
        const legend = dataset === 'Companies' ? 'Company counts' : 'Supplier counts';
        return (
          <fieldset key={dataset}>
            <legend>{legend}</legend>
            {['csv', 'xlsx'].map((format) => (
              <button type="button" key={format} aria-label={`Export ${format === 'csv' ? 'CSV' : 'Excel'} for ${datasetLabel}`}
                disabled={exporting.running([dataset, format])} onClick={() => exporting.run([dataset, format], () => download(dataset, format))}>
                Export {format === 'csv' ? 'CSV' : 'Excel'}
              </button>
            ))}
          </fieldset>
        );
      })}
      {exporting.status}
      <p>Exports include the service publication coverage shown above. The dashboard date range is not applied. Rows filters, sort and slice do not change the export. {EXPORT_LIMIT_TEXT}</p>
    </div>
  );
}

function AppliedScope({ view, data, groupEur, onGroupEurChange }) {
  const origin = useDataOrigin('po-counts');
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="po-counts-applied-scope panel" aria-label="Applied scope">
      <p className="po-counts-synthetic">{originText(origin, 'Synthetic calculation · not certified or reconciled to SAP', 'Not certified or reconciled to SAP')}</p>
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p>The selected dashboard date range is not applied to these service counts. Each row shows the service publication coverage used for its values.</p>
      <p>PO headers count distinct documents from the same eligible line population shown as eligible PO lines. Vendor ORDERED PO counts remain separate by company, vendor code and currency. PO documents and eligible lines are not added together, and service totals are not split into monthly counts.</p>
      <p><strong>Data version:</strong> {data?.version ?? '—'}</p>
      <p>Service publication coverage is shown per row in the tables.</p>
      <p>Counts only: no amounts or currency basis.</p>
      <EurNoAmounts value={groupEur} onChange={onGroupEurChange} />
    </section>
  );
}

function Headline({ data, error, slice }) {
  if (!data) {
    return (
      <span className="txt">
        <span className="cap">PO counts</span>
        <span className="big">{error ? 'Unavailable' : 'Loading…'}</span>
        <span className="cap">{error ? 'No figures are shown until the report loads.' : 'Loading PO counts…'}</span>
      </span>
    );
  }
  if (data.companies.length === 0) {
    return (
      <span className="txt">
        <span className="cap">PO counts</span>
        <span className="big">No rows</span>
        <span className="cap">No company count rows were returned; values are unknown, not zero.</span>
      </span>
    );
  }
  return (
    <>
      <span className="txt">
        <span className="cap">PO counts by company</span>
        <span className="po-counts-headline-note">Exact counts as returned, separately by company and measure. No combined count.</span>
      </span>
      {data.companies.map((row) => (
        <span
          className={`txt po-counts-headline-figure${slice?.company_code === row.company_code ? ' active' : ''}`}
          key={`${row.company_code}|${row.date_from}|${row.date_to}`}
        >
          <span className="big"><ReportNumber value={row.po_headers === null || row.po_headers === undefined ? null : String(row.po_headers)} role="count" company={row.company_code} label="PO headers" /></span>
          <span className="cap">{row.company_code} · PO headers · coverage {datedText(row.date_from ?? 'not returned')} – {datedText(row.date_to ?? 'not returned')}</span>
          <span className="big"><ReportNumber value={row.po_lines === null || row.po_lines === undefined ? null : String(row.po_lines)} role="count" company={row.company_code} label="Eligible PO lines" /></span>
          <span className="cap">{row.company_code} · eligible PO lines · coverage {datedText(row.date_from ?? 'not returned')} – {datedText(row.date_to ?? 'not returned')}</span>
        </span>
      ))}
    </>
  );
}

function Page({ view, routeTab = null, routeSlice = null, onRouteState, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('po-counts');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const routeParsed = parseSlice(routeSlice ?? '');
  const initialCompany = scopedRouteCompany(routeParsed.company, view.companies);
  const [tab, setTab] = useState(() => routeTabFromValue(routeTab));
  const [slice, setSlice] = useState(() => (initialCompany
    ? { company_code: initialCompany, label: `Company ${initialCompany}` }
    : null));
  const [companySort, setCompanySort] = useState(() => normalizeSort(null, COMPANY_SORT));
  const [vendorSort, setVendorSort] = useState(() => normalizeSort(null, VENDOR_SORT));
  const generationRef = useRef(0);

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
      if (current?.company_code === allowed) return current;
      return { company_code: allowed, label: `Company ${allowed}` };
    });
  }, [routeTab, routeSlice, view.companies]);

  function updateRoute(nextTab, nextSlice) {
    onRouteState?.({
      tab: routeTabToHashPart(nextTab),
      slice: serializeSlice(nextSlice?.company_code ? { company: nextSlice.company_code } : {}) || null,
    });
  }

  useEffect(() => {
    let active = true;
    setData(null);
    setError(null);
    readDataset(view.companies, slice).then((result) => {
      if (active) setData(result);
    }).catch((failure) => {
      if (active) setError(failure);
    });
    return () => { active = false; };
  }, [view, reload, slice]);

  useEffect(() => {
    generationRef.current += 1;
  }, [view, reload]);
  useEffect(() => () => { generationRef.current += 1; }, []);

  function refresh() {
    generationRef.current += 1;
    setReload((value) => value + 1);
  }

  function handleError(failure, startedGeneration = generationRef.current) {
    if (startedGeneration !== generationRef.current) return;
    if (failure?.status === 409 || failure?.code === 'VersionChanged') {
      generationRef.current += 1;
      setData(null);
    }
    setError(failure);
  }

  function applySlice(next) {
    const allowed = scopedRouteCompany(next?.company_code, view.companies);
    if (!allowed) return;
    const safe = { ...next, company_code: allowed, label: `Company ${allowed}` };
    setSlice(safe);
    setTab('rows');
    updateRoute('rows', safe);
  }

  function onSliceChange(next) {
    setSlice(next);
    updateRoute(tab, next);
  }

  function changeTab(next) {
    setTab(next);
    updateRoute(next, slice);
  }

  // Shared state panel: one distinct worded state with its own recovery; no
  // missing value is ever shown as zero and a version conflict withholds data.
  const failurePanel = error
    ? panelStateForFailure(error, {
      subject: 'Purchase order counts',
      versionMessage: 'The data version changed while this report was loading or exporting. The previous values are withheld.',
      fallback: `Purchase order counts could not be loaded: ${noStop(error.message)}. Change the scope and choose Show again, or refresh the page.`,
      retryLabel: 'Refresh counts',
    })
    : null;
  const status = failurePanel ? (
    <>
      <ReportStatePanel
        state={failurePanel.state}
        title={failurePanel.title}
        reason={failurePanel.reason}
        hint={failurePanel.state === 'unpublished'
          ? 'Choose a different company scope, then choose Show again.'
          : undefined}
        onRetry={failurePanel.retryLabel ? refresh : undefined}
        retryLabel={failurePanel.retryLabel}
        skeleton="panel"
      />
    </>
  ) : !data ? (
    <ReportStatePanel state="loading" skeleton="panel" />
  ) : null;

  const versionLine = data ? (
    <p className="po-counts-version">{data.version === null ? 'No count rows were returned. Publication state is unknown.' : `Data version ${data.version}`}</p>
  ) : null;

  // Both shared tables are pinned to the one version readDataset pinned:
  // Companies first, Vendors pinned to that same version. When no version
  // exists (both reads empty) no table query is made.
  const tableBlocked = !data || data.version === null;
  const tableBlockedMessage = (kind) => `No ${kind} count groups in this published scope.`;
  const tableParams = data && data.version !== null
    ? [['companies', view.companies], ['expected_version', data.version]]
    : [];
  const appliedCompanyFilter = slice?.company_code ? { company_code: slice.company_code } : {};

  function companyRows(paged) {
    return (
      <ReportRows
        ariaLabel="Company PO count rows"
        heading={null}
        tableLabel="PO header and eligible line counts by company with service publication coverage"
        tableClassName="plain-table po-counts-table"
        columns={COMPANY_COLUMNS}
        rowKey={companyRowKey}
        service={SERVICE}
        entity="Companies"
        params={tableParams}
        filterFields={SLICE_FILTER_FIELDS}
        filters={appliedCompanyFilter}
        sortSpec={COMPANY_SORT}
        sort={companySort}
        onSortChange={setCompanySort}
        paged={paged}
        blocked={tableBlocked}
        blockedMessage={tableBlockedMessage('company')}
        emptyMessage={tableBlockedMessage('company')}
        loadingMessage="Loading company counts…"
        errorMessage="Company PO counts could not be loaded"
        onRefresh={refresh}
      />
    );
  }

  function vendorRows(paged) {
    return (
      <ReportRows
        ariaLabel="Supplier PO count rows"
        heading={null}
        tableLabel="Distinct ordered PO counts by company, vendor code and currency with service publication coverage"
        tableClassName="plain-table po-counts-table"
        columns={VENDOR_COLUMNS}
        rowKey={vendorRowKey}
        service={SERVICE}
        entity="Vendors"
        params={tableParams}
        filterFields={SLICE_FILTER_FIELDS}
        filters={appliedCompanyFilter}
        sortSpec={VENDOR_SORT}
        sort={vendorSort}
        onSortChange={setVendorSort}
        paged={paged}
        blocked={tableBlocked}
        blockedMessage={tableBlockedMessage('vendor')}
        emptyMessage={tableBlockedMessage('vendor')}
        loadingMessage="Loading vendor counts…"
        errorMessage="Supplier PO counts could not be loaded"
        onRefresh={refresh}
      />
    );
  }

  const companySection = (paged) => (
    <section className="po-counts-section" aria-labelledby="po-company-heading">
      <h2 id="po-company-heading">PO counts by company</h2>
      <p>Header totals and eligible line totals are separate measures.</p>
      <p className="po-counts-table-hint">{TABLE_HINT}</p>
      {companyRows(paged)}
    </section>
  );
  const vendorSection = (paged) => (
    <section className="po-counts-section" aria-labelledby="po-vendor-heading">
      <h2 id="po-vendor-heading">Distinct ORDERED POs by vendor</h2>
      <p>Supplier names are not included. Currency groups are kept separate.</p>
      <p className="po-counts-table-hint">{TABLE_HINT}</p>
      {vendorRows(paged)}
    </section>
  );

  const overview = (
    <>
      {status}
      {data && (
        <>
          {versionLine}
          <CompanyChart rows={data.companies} version={data.version} sliceCompany={slice?.company_code} onSlice={applySlice} />
          {companySection(false)}
          {vendorSection(false)}
          {data.vendors.length > 0 && <p>Overview shows the first page of vendor rows. The Rows tab pages, sorts and filters on the server.</p>}
          <div className="po-counts-overview-actions">
            <button type="button" onClick={() => changeTab('rows')}>View full rows table</button>
          </div>
        </>
      )}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && (
        <>
          {versionLine}
          {companySection(true)}
          {vendorSection(true)}
        </>
      )}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="po-counts-exports-note">Exports cover the full company scope in the scope bar above. Rows filters, sort and slice do not change the export.</p>
          <Exports companies={view.companies} version={data.version} generationRef={generationRef} onError={handleError} />
        </section>
      ) : data ? (
        <p role="status">Exports are available when count rows are shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  return (
    <div className="po-counts-page">
      <style>{styles}{eurPartStyles}</style>
      <ReportFrame
        ariaLabel="Purchase order counts"
        reportTitle="PO counts"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Procurement"
        backHref="#/area/procurement"
        eyebrow="Procurement / report"
        definition={PO_COUNTS_NOTES.definition}
        explanation="Only orders with a counted line are counted here. People also counts orders without one, so its number of orders can be higher."
        question="How many orders and lines were placed?"
        calculation={calculationLines(PO_COUNTS_NOTES)}
        scopeBar={<AppliedScope view={view} data={data} groupEur={groupEur} onGroupEurChange={onGroupEurChange} />}
        headline={<Headline data={data} error={error} slice={slice} />}
        tab={tab}
        onTabChange={changeTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="po-counts-slice-note">Rows are filtered on the server by company. Exports cover the full company scope.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: published PO counts · version {data.version} · Read only · subject to reconciliation</>
          : data
            ? 'Source: published PO counts · version unknown · Read only · subject to reconciliation'
            : 'Source: published PO counts · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'po-counts', title: 'PO counts', order: 20, area: 'procurement', kind: 'report', Page };
