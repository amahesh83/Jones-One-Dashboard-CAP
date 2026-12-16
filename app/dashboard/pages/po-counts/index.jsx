import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useState } from 'react';
import { json, request, save, text } from '../../api.js';

const SERVICE = 'odata/v4/po-counts/';
const PAGE_SIZE = 200;

function collectionUrl(entity, companies, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const order = entity === 'Companies' ? 'company_code' : 'company_code,vendor_code,currency';
  return `${SERVICE}${entity}?companies=${encodeURIComponent(companies)}${expected}&$orderby=${order}&$top=${PAGE_SIZE}&$skip=${skip}`;
}

async function readCollection(entity, companies, expectedVersion = null) {
  const rows = [];
  let skip = 0;
  let version = expectedVersion;
  while (true) {
    const { value = [] } = await json(collectionUrl(entity, companies, skip, version));
    if (value.length && version === null) version = value[0].version;
    if (value.some((row) => row.version !== version)) {
      throw Object.assign(new Error('The service returned counts from different versions.'), { code: 'VersionChanged' });
    }
    rows.push(...value);
    if (value.length < PAGE_SIZE) return { rows, version };
    skip += value.length;
  }
}

async function readDataset(companies) {
  let companyCounts = await readCollection('Companies', companies);
  const vendorCounts = await readCollection('Vendors', companies, companyCounts.version);

  // Empty company results carry no version field. If the vendor view has data, pin
  // the empty company result to that same version before showing either view.
  if (companyCounts.version === null && vendorCounts.version !== null) {
    companyCounts = await readCollection('Companies', companies, vendorCounts.version);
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

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setData(null);
    setError(null);
    readDataset(view.companies).then((result) => {
      if (active) setData(result);
    }).catch((failure) => {
      if (active) setError(failure);
    });
    return () => { active = false; };
  }, [view, reload]);

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') setData(null);
  }

  const versionChanged = error?.code === 'VersionChanged';
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  return (
    <section className="po-counts" aria-label="Purchase order counts">
      <div className="po-counts-intro">
        <p className="eyebrow">PURCHASE ORDERS</p>
        <p className="po-counts-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
        <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
        <p>The selected dashboard date range is not applied to these service counts. Each row shows the service publication coverage used for its values.</p>
        <p>PO headers count distinct documents from the same eligible line population shown as eligible PO lines. Vendor ORDERED PO counts remain separate by company, vendor code and currency.</p>
      </div>
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="po-counts-error">
        {versionChanged ? 'The data version changed while this report was loading or exporting. The previous values are withheld. ' : `Purchase order counts could not be loaded: ${error.message}. `}
        {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh counts</button>}
      </p>}
      {!data && !error && <p role="status" className="po-counts-status">Loading purchase order counts…</p>}
      {data && <>
        <p className="po-counts-version">{data.version === null ? 'No count rows were returned. Publication state is unknown.' : `Data version ${data.version}`}</p>
        <section className="po-counts-section" aria-labelledby="po-company-heading">
          <h2 id="po-company-heading">PO counts by company</h2>
          <p>Header totals and eligible line totals are separate measures.</p>
          <CountsTable kind="company" rows={data.companies} />
        </section>
        <section className="po-counts-section" aria-labelledby="po-vendor-heading">
          <h2 id="po-vendor-heading">Distinct ORDERED POs by vendor</h2>
          <p>Vendor names are not included. Currency groups are kept separate.</p>
          <CountsTable kind="vendor" rows={data.vendors} />
        </section>
        {data.version !== null && <Exports companies={view.companies} version={data.version} onError={handleError} />}
      </>}
    </section>
  );
}

export default { id: 'po-counts', title: 'PO counts', order: 20, area: 'procurement', kind: 'report', Page };
