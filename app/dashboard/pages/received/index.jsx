import { useEffect, useState } from 'react';
import { json, request, save, text } from '../../api.js';

const SERVICE = 'odata/v4/received/';
const PAGE_SIZE = 200;
const COLUMNS = [
  'version', 'company_code', 'posting_date', 'document_key', 'line_key', 'year_key',
  'receipt_key', 'receipt_line', 'account_assignment', 'amount_document', 'currency_document',
  'amount_local', 'currency_local',
];
const ORDER = [
  'company_code', 'posting_date', 'document_key', 'line_key', 'year_key', 'receipt_key',
  'receipt_line', 'account_assignment',
];

function eventUrl(view, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const dates = view.from && view.to ? `&$filter=posting_date ge ${view.from} and posting_date le ${view.to}` : '';
  return `${SERVICE}Events?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${dates}`;
}

async function readEvents(view) {
  const events = [];
  let skip = 0;
  let version = null;
  while (true) {
    const { value = [] } = await json(eventUrl(view, skip, version));
    if (value.length && version === null) version = value[0].version;
    if (value.some((event) => event.version !== version)) {
      throw Object.assign(new Error('The service returned receipt events from different versions.'), { code: 'VersionChanged' });
    }
    events.push(...value);
    if (value.length < PAGE_SIZE) return { events, version };
    skip += value.length;
  }
}

function scopeDescription(view) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to}` : 'all posting dates';
  return `${companies} · posting date ${dates}`;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function EventsTable({ events }) {
  if (!events.length) {
    return <p role="status" className="received-status">No receipt events were returned for this scope. This does not establish that the received total is zero.</p>;
  }
  return (
    <>
      <p className="received-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
      <div className="received-table-wrap" role="region" aria-label="Received events table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="received-table">
          <caption className="visually-hidden">Synthetic goods receipt events with document and local currency amounts shown separately</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Posting date</th><th scope="col">PO document</th>
            <th scope="col">PO line</th><th scope="col">Year</th><th scope="col">Receipt document</th>
            <th scope="col">Receipt line</th><th scope="col">Account assignment</th>
            <th scope="col">Document amount</th><th scope="col">Document currency</th>
            <th scope="col">Local amount</th><th scope="col">Local currency</th>
          </tr></thead>
          <tbody>{events.map((event) => (
            <tr key={`${event.company_code}|${event.document_key}|${event.line_key}|${event.year_key}|${event.receipt_key}|${event.receipt_line}|${event.account_assignment}`}>
              <th scope="row">{event.company_code}</th><td>{event.posting_date}</td>
              <td>{event.document_key}</td><td>{event.line_key}</td><td>{event.year_key}</td>
              <td>{event.receipt_key}</td><td>{event.receipt_line}</td><td>{event.account_assignment}</td>
              <td className="amount">{event.amount_document}</td><td>{event.currency_document}</td>
              <td className="amount">{event.amount_local}</td><td>{event.currency_local}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Exports({ view, version, onError }) {
  async function download(format) {
    const dates = view.from && view.to ? `,date_from=${view.from},date_to=${view.to}` : '';
    try {
      const response = await request(`${SERVICE}exportEvents(companies=${text(view.companies)}${dates},format='${format}',expected_version=${version})`);
      await save(response, `jod_received_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="received-exports" aria-label="Export received events">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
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
    readEvents(view).then((result) => {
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
  return (
    <section className="received" aria-label="Received report">
      <div className="received-intro">
        <p className="eyebrow">GOODS RECEIPTS</p>
        <p className="received-synthetic">Synthetic calculation · not certified or reconciled to SAP</p>
        <p>Received values are shown as individual events. Document currency and local currency stay separate; amounts are exact service strings.</p>
        <p>Applied scope: <strong>{scopeDescription(view)}</strong></p>
      </div>
      {error && <p role="alert" className="received-error">
        {versionChanged ? 'The data version changed while this report was loading or exporting. Previous values are withheld. ' : `Received events could not be loaded: ${error.message}. `}
        {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
      </p>}
      {!data && !error && <p role="status" className="received-status">Loading received events…</p>}
      {data && <>
        <p className="received-version">{data.version === null ? 'No event version was returned for this scope.' : `Data version ${data.version}`}</p>
        <EventsTable events={data.events} />
        {data.version !== null && <Exports view={view} version={data.version} onError={handleError} />}
      </>}
    </section>
  );
}

export default { id: 'received', title: 'Received', order: 25, Page };
