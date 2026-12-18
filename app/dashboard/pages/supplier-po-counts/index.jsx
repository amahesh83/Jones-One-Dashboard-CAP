import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useState } from 'react';
import { request, save, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/po-counts/';
const SUPPLIER_PO_COUNTS_NOTES = notesFor('supplier-po-counts');
const PAGE_SIZE = 200;
const CHART_SIZE = 8;

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

function isUnpublished(error) {
  return error?.code === 'SourceNotPublished' || error?.status === 424;
}

function isVersionChanged(error) {
  return error?.code === 'VersionChanged' || error?.status === 409;
}

// First-read version capture, mirroring the PO counts page: the first page pins
// the version and every later page is read with expected_version.
async function readVendors(companies, signal) {
  const rows = [];
  let skip = 0;
  let version = null;
  while (true) {
    const expected = version === null ? '' : `&expected_version=${version}`;
    const url = `${SERVICE}Vendors?companies=${encodeURIComponent(companies)}${expected}`
      + `&$orderby=company_code,vendor_code,currency&$top=${PAGE_SIZE}&$skip=${skip}`;
    const { value = [] } = await read(url, signal);
    if (value.length && version === null) version = value[0].version ?? null;
    if (value.some((row) => (row.version ?? null) !== version)) {
      throw Object.assign(new Error('The service returned counts from different versions.'), { code: 'VersionChanged' });
    }
    rows.push(...value);
    if (value.length < PAGE_SIZE) return { rows, version };
    skip += value.length;
  }
}

function countInteger(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return null;
}

function countText(value) {
  return countInteger(value) === null ? '—' : String(value);
}

function coverageText(row) {
  return row.date_from && row.date_to ? `${row.date_from} – ${row.date_to}` : '—';
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = Math.round(event.currentTarget.clientWidth * 0.8);
  event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? step : -step;
}

function CountChart({ rows, currency }) {
  if (!rows.length) return null;
  const chartRows = rows.slice(0, CHART_SIZE);
  let max = null;
  for (const row of chartRows) {
    const count = countInteger(row.po_count);
    if (count !== null && (max === null || count > max)) max = count;
  }
  return (
    <section className="supplier-po-chart-card" aria-labelledby="supplier-po-chart-heading">
      <h2 id="supplier-po-chart-heading">Distinct ORDERED POs by supplier</h2>
      <p className="supplier-po-hint">
        First {chartRows.length} returned groups for {currency} in service order (not ranked); the exact table lists
        every returned group for this currency. Counts are not sorted, added or combined here.
      </p>
      <div className="supplier-po-chart" role="img"
        aria-label={`Distinct ORDERED PO counts for currency ${currency}, first ${chartRows.length} groups in service order`}>
        {chartRows.map((row, index) => {
          const count = countInteger(row.po_count);
          const width = count !== null && max !== null && max > 0n && count > 0n
            ? Math.max(Number((count * 10000n) / max) / 100, 0.5) : 0;
          const label = `${row.company_code ?? '—'} ${row.vendor_code ?? '—'}`;
          const titleParts = [row.company_code, row.vendor_code, row.vendor_name, row.currency]
            .filter((part) => part !== null && part !== undefined && part !== '');
          return (
            <div className="supplier-po-bar-row" key={`${row.company_code}|${row.vendor_code}|${row.currency}|${index}`}
              title={`${titleParts.join(' · ')}: ${countText(row.po_count)} purchase orders`}>
              <span className="supplier-po-bar-label">{label}</span>
              <span className="supplier-po-track" aria-hidden="true">
                <span className="supplier-po-fill" style={{ width: `${width}%` }} />
              </span>
              <span className="supplier-po-bar-value">{countText(row.po_count)}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function CountsTable({ rows, showVendorName }) {
  if (!rows.length) return null;
  return (
    <>
      <p className="supplier-po-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
      <div className="supplier-po-table-wrap" role="region" aria-label="Supplier PO counts table" tabIndex="0" onKeyDown={scrollTable}>
        <table className="supplier-po-table">
          <caption className="visually-hidden">
            Distinct ORDERED PO counts by company, vendor code and currency with service publication coverage
          </caption>
          <thead>
            <tr>
              <th scope="col">Company</th><th scope="col">Vendor code</th>
              {showVendorName && <th scope="col">Vendor name</th>}
              <th scope="col">Currency</th><th scope="col">Service coverage</th><th scope="col">Distinct ORDERED POs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={`${row.company_code}|${row.vendor_code}|${row.currency}|${row.date_from}|${row.date_to}|${index}`}>
                <th scope="row">{row.company_code ?? '—'}</th>
                <td>{row.vendor_code ?? '—'}</td>
                {showVendorName && <td>{row.vendor_name ?? '—'}</td>}
                <td>{row.currency ?? '—'}</td>
                <td>{coverageText(row)}</td>
                <td className="amount">{countText(row.po_count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Exports({ companies, version, onError }) {
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportVendors(companies=${text(companies)},format='${format}',expected_version=${version})`);
      await save(response, `jod_po-counts-vendors_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="supplier-po-exports" aria-label="Export supplier PO counts">
      <fieldset>
        <legend>Vendor counts</legend>
        {['csv', 'xlsx'].map((format) => (
          <button className="btn sm" type="button" key={format}
            aria-label={`Export ${format === 'csv' ? 'CSV' : 'Excel'} for vendor counts`}
            onClick={() => download(format)}>
            Export {format === 'csv' ? 'CSV' : 'Excel'}
          </button>
        ))}
      </fieldset>
      <p>Exports include the service publication coverage shown above. The dashboard date range is not applied.</p>
    </div>
  );
}

function AppliedScope({ view, data }) {
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="supplier-po-scope panel" aria-label="Applied scope">
      <p className="supplier-po-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p>The selected dashboard date range is not applied to these service counts. Each row shows the service publication coverage used for its values.</p>
      {data && (
        <p className="supplier-po-version">
          {data.version === null
            ? 'No vendor count rows were returned. Publication state is unknown.'
            : `Data version ${data.version}`}
        </p>
      )}
    </section>
  );
}

function Headline({ data, selectedCurrency, filteredRows }) {
  if (!data || filteredRows.length === 0) {
    return (
      <div className="supplier-po-headline">
        <div className="txt">
          <span className="big">—</span>
          <span className="cap">
            {data
              ? 'No vendor count groups in this currency; counts are unknown, not zero.'
              : 'No vendor count figure is shown until the report loads.'}
          </span>
        </div>
      </div>
    );
  }
  return (
    <div className="supplier-po-headline">
      <div className="txt">
        <span className="big">{selectedCurrency}</span>
        <span className="cap">
          Distinct ORDERED PO counts by supplier in this currency · {filteredRows.length} returned groups currently loaded — not a total of purchase orders
        </span>
      </div>
      <span className="spacer" />
      <span className="badge eur">{selectedCurrency}</span>
    </div>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState('overview');

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setData(null);
    setError(null);
    readVendors(view.companies, controller.signal).then((result) => {
      if (active && !controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (active && !controller.signal.aborted) setError(failure);
    });
    return () => { active = false; controller.abort(); };
  }, [view, reload]);

  function handleError(failure) {
    setError(failure);
    if (isVersionChanged(failure)) setData(null);
  }

  const refresh = () => setReload((value) => value + 1);
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const rows = data?.rows ?? [];
  const currencies = [...new Set(rows.map((row) => row.currency ?? '—'))];
  const selectedCurrency = currencies.includes(selected) ? selected : currencies[0] ?? null;
  const filteredRows = selectedCurrency === null ? [] : rows.filter((row) => (row.currency ?? '—') === selectedCurrency);
  const showVendorName = rows.some((row) => row.vendor_name !== null && row.vendor_name !== undefined && row.vendor_name !== '');

  // One status block, rendered in the active tab panel, so each worded state
  // (loading, not published, version changed, error) stays distinct and offers
  // a way to recover.
  const status = error && isUnpublished(error) ? (
    <UnpublishedStatus />
  ) : error ? (
    <p role="alert" className="supplier-po-error">
      {isVersionChanged(error)
        ? 'The data version changed while this report was loading or exporting. The previous values are withheld. '
        : `Suppliers by PO count could not be loaded: ${error.message}. `}
      <button className="btn sm" type="button" onClick={refresh}>
        {isVersionChanged(error) ? 'Refresh counts' : 'Retry counts'}
      </button>
    </p>
  ) : !data ? (
    <p role="status" className="supplier-po-status">Loading suppliers by PO count…</p>
  ) : null;

  const emptyStatus = data && rows.length === 0 ? (
    <p role="status" className="supplier-po-status">
      No vendor count groups in this published scope. An empty result does not establish a zero count.
    </p>
  ) : null;

  const rowCount = data && rows.length > 0 ? (
    <p className="supplier-po-row-count">
      Showing {filteredRows.length} of {rows.length} returned vendor count group{rows.length === 1 ? '' : 's'} for {selectedCurrency}.
      All service pages are loaded; counts stay separate by company, vendor and currency.
    </p>
  ) : null;

  const filterBar = data && rows.length > 0 ? (
    <div className="supplier-po-chips" role="group" aria-label="Supplier PO count currencies">
      {currencies.map((currency) => (
        <button key={currency} type="button" data-currency={currency} aria-pressed={currency === selectedCurrency}
          className={`chip${currency === selectedCurrency ? ' active' : ''}`} onClick={() => setSelected(currency)}>
          {currency}
        </button>
      ))}
    </div>
  ) : null;

  const overview = (
    <>
      {status}
      {emptyStatus}
      {data && rows.length > 0 && (
        <>
          {rowCount}
          <CountChart rows={filteredRows} currency={selectedCurrency} />
          <CountsTable rows={filteredRows} showVendorName={showVendorName} />
        </>
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {status}
      {emptyStatus}
      {data && rows.length > 0 && (
        <>
          {rowCount}
          <CountsTable rows={filteredRows} showVendorName={showVendorName} />
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <>
      {status}
      {data && data.version !== null ? (
        <section aria-label="Exports">
          <h2>Exports</h2>
          <p className="supplier-po-export-note">
            Exports cover the applied company scope ({appliedCompanies}) at data version {data.version}. The selected
            dashboard date range is not applied, and each exported row carries its service publication coverage. The
            currency chip does not change the export.
          </p>
          <Exports companies={view.companies} version={data.version} onError={handleError} />
        </section>
      ) : data ? (
        <p role="status" className="supplier-po-status">
          Exports are available when vendor count rows are shown for this scope. Publication state is unknown.
        </p>
      ) : null}
    </>
  );

  const calculation = [
    ...calculationLines(SUPPLIER_PO_COUNTS_NOTES),
    ...(data && data.version !== null && data.version !== undefined
      ? [{ label: 'Data version', text: `Data version ${data.version}.` }]
      : []),
  ];

  return (
    <div className="supplier-po-counts">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Suppliers by PO count"
        eyebrow="Suppliers / report"
        definition={SUPPLIER_PO_COUNTS_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} data={data} />}
        headline={<Headline data={data} selectedCurrency={selectedCurrency} filteredRows={filteredRows} />}
        tab={tab}
        onTabChange={setTab}
        filterBar={filterBar}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={data
          ? (
            <>
              <span>Source: PO counts service (Vendors)</span>
              <span>{data.version === null ? 'Data version unknown' : `Data version ${data.version}`}</span>
              <span>Vendor names are shown only where the service returns them</span>
              <span>Read only · subject to reconciliation</span>
            </>
          )
          : 'Source: PO counts service (Vendors) · Vendor names are shown only where the service returns them · Read only · subject to reconciliation'}
      />
    </div>
  );
}

export default { id: 'supplier-po-counts', title: 'Suppliers by PO count', order: 121, area: 'suppliers', kind: 'report', Page };
