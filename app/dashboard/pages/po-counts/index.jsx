import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// The PO counts page inside ReportFrame: a company chart and the first vendor
// rows on Overview, the full company and vendor tables on Rows, and the
// exports on their own tab. Companies and Vendors are read together on one
// pinned version (see readDataset below); that pinning is kept exactly.
//
// Slice drill-down: activating a company bar sets a slice of company_code, a
// field on both Companies and Vendors, so the counts re-query the server with
// a $filter and keep the same one-version pinning at a smaller size. Clearing
// the slice restores the unfiltered Companies/Vendors reads. Exports always
// cover the full company scope. Counts are shown exactly as returned, per
// company and measure; nothing is combined across companies.
import { useEffect, useState } from 'react';
import { json, request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/po-counts/';
const PO_COUNTS_NOTES = notesFor('po-counts');
const PAGE_SIZE = 200;
const CHART_PREVIEW_SIZE = 8;
const VENDOR_PREVIEW_SIZE = 8;

function collectionUrl(entity, companies, skip, version, slice = null) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const order = entity === 'Companies' ? 'company_code' : 'company_code,vendor_code,currency';
  const filter = slice?.company_code
    ? `&$filter=${encodeURIComponent(`company_code eq '${String(slice.company_code).replaceAll("'", "''")}'`)}`
    : '';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readCollection(entity, companies, expectedVersion = null, slice = null) {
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
    if (value.length < PAGE_SIZE) return { rows, version };
    skip += value.length;
  }
}

async function readDataset(companies, slice = null) {
  let companyCounts = await readCollection('Companies', companies, null, slice);
  const vendorCounts = await readCollection('Vendors', companies, companyCounts.version, slice);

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
  return <>{row.date_from} – {row.date_to}</>;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CountsTable({ kind, rows }) {
  if (!rows.length) return <p role="status" className="po-counts-status">No {kind === 'company' ? 'company' : 'vendor'} count groups in this published scope.</p>;
  if (kind === 'company') {
    return (
      <>
        <p className="po-counts-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
        <div className="po-counts-table-wrap" role="region" aria-label="Company PO counts table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
          <table className="po-counts-table">
            <caption className="visually-hidden">PO header and eligible line counts by company with service publication coverage</caption>
            <thead><tr><th scope="col">Company</th><th scope="col">Service coverage</th><th scope="col">PO headers</th><th scope="col">Eligible PO lines</th></tr></thead>
            <tbody>{rows.map((row, index) => (
              <tr key={`${row.company_code}|${row.date_from}|${row.date_to}|${index}`}>
                <th scope="row">{row.company_code}</th><td><Coverage row={row} /></td>
                <td className="amount">{row.po_headers}</td><td className="amount">{row.po_lines}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>
    );
  }
  return (
    <>
      <p className="po-counts-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
      <div className="po-counts-table-wrap" role="region" aria-label="Vendor PO counts table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="po-counts-table">
          <caption className="visually-hidden">Distinct ordered PO counts by company, vendor code and currency with service publication coverage</caption>
          <thead><tr><th scope="col">Company</th><th scope="col">Vendor code</th><th scope="col">Currency</th><th scope="col">Service coverage</th><th scope="col">Distinct ORDERED POs</th></tr></thead>
          <tbody>{rows.map((row, index) => (
            <tr key={`${row.company_code}|${row.vendor_code}|${row.currency}|${row.date_from}|${row.date_to}|${index}`}>
              <th scope="row">{row.company_code}</th><td>{row.vendor_code}</td><td>{row.currency}</td><td><Coverage row={row} /></td>
              <td className="amount">{row.po_count}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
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
      <p className="po-counts-chart-hint">Chart preview shows the first {chartRows.length} of {rows.length} company rows currently loaded in service order; the exact table below lists every loaded company row. Dashboard dates are not applied; service coverage dates remain in the exact table.</p>
      <p className="po-counts-chart-hint">Each measure uses its own relative scale. A 1px minimum mark distinguishes positive counts from zero; exact values are shown beside the bars and in the table. PO documents and PO lines are separate counts, not additive.</p>
      {rows.length ? (
        <div className="po-counts-chart-grid">{CHART_MEASURES.map(({ key, label, singular, plural }) => {
          const known = chartRows.map((row) => countInteger(row[key])).filter((value) => value !== null);
          const max = known.reduce((highest, value) => (value > highest ? value : highest), 0n);
          return (
            <section className="po-counts-chart-measure" aria-label={`${label} chart`} key={key}>
              <h2 className="po-counts-chart-measure-title">{label}</h2>
              <ol>{chartRows.map((row) => {
                const shown = row[key] === null || row[key] === undefined ? valueText(row[key]) : `${valueText(row[key])} ${valueText(row[key]) === '1' ? singular : plural}`;
                const ariaLabel = `${row.company_code} ${shown}, ${label}, filter rows by company ${row.company_code}, service version ${version === null ? 'unknown' : version}`;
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

function Exports({ companies, version, onError }) {
  async function download(view, format) {
    try {
      const response = await request(`${SERVICE}export${view}(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_po-counts-${view.toLowerCase()}_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="po-counts-exports" aria-label="Export PO counts">
      {['Companies', 'Vendors'].map((dataset) => {
        const datasetLabel = dataset === 'Companies' ? 'company counts' : 'vendor counts';
        const legend = dataset === 'Companies' ? 'Company counts' : 'Vendor counts';
        return (
          <fieldset key={dataset}>
            <legend>{legend}</legend>
            {['csv', 'xlsx'].map((format) => (
              <button type="button" key={format} aria-label={`Export ${format === 'csv' ? 'CSV' : 'Excel'} for ${datasetLabel}`}
                onClick={() => download(dataset, format)}>
                Export {format === 'csv' ? 'CSV' : 'Excel'}
              </button>
            ))}
          </fieldset>
        );
      })}
      <p>Exports include the service publication coverage shown above. The dashboard date range is not applied.</p>
    </div>
  );
}

function AppliedScope({ view, data }) {
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="po-counts-applied-scope panel" aria-label="Applied scope">
      <p className="po-counts-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p>The selected dashboard date range is not applied to these service counts. Each row shows the service publication coverage used for its values.</p>
      <p>PO headers count distinct documents from the same eligible line population shown as eligible PO lines. Vendor ORDERED PO counts remain separate by company, vendor code and currency.</p>
      <p><strong>Data version:</strong> {data?.version ?? '—'}</p>
      <p>Service publication coverage is shown per row in the tables.</p>
    </section>
  );
}

function Headline({ data, error, slice }) {
  if (!data) {
    return (
      <span className="txt">
        <span className="cap">PO counts</span>
        <span className="big">—</span>
        <span className="cap">{error ? 'No figures are shown until the report loads.' : 'Loading PO counts…'}</span>
      </span>
    );
  }
  if (data.companies.length === 0) {
    return (
      <span className="txt">
        <span className="cap">PO counts</span>
        <span className="big">—</span>
        <span className="cap">No company count rows were returned; values are unknown.</span>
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
          <span className="big">{row.po_headers}</span>
          <span className="cap">{row.company_code} · PO headers · coverage {row.date_from} – {row.date_to}</span>
          <span className="big">{row.po_lines}</span>
          <span className="cap">{row.company_code} · eligible PO lines · coverage {row.date_from} – {row.date_to}</span>
        </span>
      ))}
    </>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);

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

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') setData(null);
  }

  function applySlice(next) {
    setSlice(next);
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
  }

  const versionChanged = error?.code === 'VersionChanged';
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, version changed, error) is distinct
  // and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert" className="po-counts-error">
      {versionChanged ? 'The data version changed while this report was loading or exporting. The previous values are withheld. ' : `Purchase order counts could not be loaded: ${error.message}. Change the scope and choose Show again, or refresh the page. `}
      {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh counts</button>}
    </p>
  ) : !data ? (
    <p role="status" className="po-counts-status">Loading purchase order counts… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const versionLine = data ? (
    <p className="po-counts-version">{data.version === null ? 'No count rows were returned. Publication state is unknown.' : `Data version ${data.version}`}</p>
  ) : null;
  const vendorPreview = data ? data.vendors.slice(0, VENDOR_PREVIEW_SIZE) : [];

  const companySection = (
    <section className="po-counts-section" aria-labelledby="po-company-heading">
      <h2 id="po-company-heading">PO counts by company</h2>
      <p>Header totals and eligible line totals are separate measures.</p>
      <CountsTable kind="company" rows={data ? data.companies : []} />
    </section>
  );
  const vendorSection = (rows) => (
    <section className="po-counts-section" aria-labelledby="po-vendor-heading">
      <h2 id="po-vendor-heading">Distinct ORDERED POs by vendor</h2>
      <p>Vendor names are not included. Currency groups are kept separate.</p>
      <CountsTable kind="vendor" rows={rows} />
    </section>
  );

  const overview = (
    <>
      {status}
      {data && (
        <>
          {versionLine}
          <CompanyChart rows={data.companies} version={data.version} sliceCompany={slice?.company_code} onSlice={applySlice} />
          {companySection}
          {vendorSection(vendorPreview)}
          {data.vendors.length > 0 && <p>Preview shows the first {vendorPreview.length} of {data.vendors.length} vendor rows currently loaded. The Rows tab shows every loaded vendor row.</p>}
          <div className="po-counts-overview-actions">
            <button type="button" onClick={() => setTab('rows')}>View full rows table</button>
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
          {companySection}
          {vendorSection(data.vendors)}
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
          <p className="po-counts-exports-note">Exports cover the full company scope in the scope bar above. A Rows slice does not change the export.</p>
          <Exports companies={view.companies} version={data.version} onError={handleError} />
        </section>
      ) : data ? (
        <p role="status">Exports are available when count rows are shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Purchase order counts"
        eyebrow="Procurement / report"
        definition={PO_COUNTS_NOTES.definition}
        calculation={calculationLines(PO_COUNTS_NOTES)}
        scopeBar={<AppliedScope view={view} data={data} />}
        headline={<Headline data={data} error={error} slice={slice} />}
        tab={tab}
        onTabChange={setTab}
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
          ? <>Source: PoCountsService · version {data.version} · Read only · subject to reconciliation</>
          : data
            ? 'Source: PoCountsService · version unknown · Read only · subject to reconciliation'
            : 'Source: PoCountsService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'po-counts', title: 'PO counts', order: 20, area: 'procurement', kind: 'report', Page };
