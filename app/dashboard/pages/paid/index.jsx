import { UnpublishedStatus } from '../../report-status.jsx';
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import paidStyles from './styles.js';

const SERVICE = 'odata/v4/paid/';
const PAGE_SIZE = 200;
const COLUMNS = [
  'version', 'company_code', 'month', 'entry_class', 'basis', 'currency', 'source_year',
  'payment_key', 'line_key', 'event_key', 'amount',
];
const ORDER = [
  'company_code', 'month', 'basis', 'currency', 'entry_class', 'source_year',
  'payment_key', 'line_key', 'event_key',
];

function monthScope(view) {
  if (!view.from && !view.to) return null;
  if (!view.from || !view.to || view.from > view.to) return { invalid: true };
  return { from: view.from.slice(0, 7), to: view.to.slice(0, 7) };
}

function linesUrl(view, period, skip, version) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const filter = period ? `&$filter=month ge '${period.from}' and month le '${period.to}'` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readLines(view, period, skip, version, signal) {
  const response = await fetch(linesUrl(view, period, skip, version), { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  const { value = [] } = await response.json();
  const rowVersion = version ?? value[0]?.version ?? null;
  if (value.some((row) => row.version !== rowVersion)) {
    throw Object.assign(new Error('The service returned Paid rows from different versions.'), { code: 'VersionChanged' });
  }
  return { rows: value, version: rowVersion, more: value.length === PAGE_SIZE };
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function LinesTable({ rows }) {
  if (!rows.length) {
    return <p role="status" className="paid-status">No Paid rows were returned for this scope. This does not mean that a zero amount was observed.</p>;
  }
  return (
    <>
      <p className="paid-table-hint">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
      <div className="paid-table-wrap" role="region" aria-label="Paid rows table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="paid-table">
          <caption className="visually-hidden">Paid payment, settlement and down-payment rows by selected month</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Month</th><th scope="col">Entry class</th>
            <th scope="col">Basis</th><th scope="col">Currency</th><th scope="col">Source year</th>
            <th scope="col">Payment key</th><th scope="col">Line key</th><th scope="col">Event key</th><th scope="col">Amount</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={`${row.company_code}|${row.month}|${row.basis}|${row.currency}|${row.entry_class}|${row.source_year}|${row.payment_key}|${row.line_key}|${row.event_key}`}>
              <th scope="row">{row.company_code}</th><td>{row.month}</td><td>{row.entry_class}</td>
              <td>{row.basis}</td><td>{row.currency}</td><td>{row.source_year}</td>
              <td>{row.payment_key}</td><td>{row.line_key}</td><td>{row.event_key}</td>
              <td className="amount">{row.amount}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function Exports({ companies, period, version, onError }) {
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportLines(companies=${text(companies)},date_from='${period.from}',date_to='${period.to}',format='${format}',expected_version=${version})`);
      await save(response, `jod_paid_v${version}.${format}`);
    } catch (failure) {
      onError(failure);
    }
  }
  return (
    <div className="paid-exports" aria-label="Export Paid rows">
      <button type="button" onClick={() => download('csv')}>Export CSV</button>
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </div>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);
  const controllerRef = useRef(null);
  const period = monthScope(view);

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    setData(null);
    setError(null);
    setLoadingMore(false);
    if (period?.invalid) {
      setError(Object.assign(new Error('Choose a complete, forward-moving dashboard date range to filter Paid by month.'), { code: 'InvalidMonthRange' }));
      return () => {
        controller.abort();
        if (controllerRef.current === controller) controllerRef.current = null;
      };
    }
    readLines(view, period, 0, null, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || loadingMore || !controller || controller.signal.aborted || period?.invalid) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await readLines(view, period, data.rows.length, data.version, controller.signal);
      if (!controller.signal.aborted) {
        setData((current) => current && current.version === next.version
          ? { ...current, rows: [...current.rows, ...next.rows], more: next.more }
          : current);
      }
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure);
        if (failure.code === 'VersionChanged') {
          setData(null);
          controller.abort();
        }
      }
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  function handleError(failure) {
    setError(failure);
    if (failure.code === 'VersionChanged') {
      controllerRef.current?.abort();
      setData(null);
    }
  }

  const versionChanged = error?.code === 'VersionChanged';
  const appliedMonths = period?.invalid ? 'Invalid date range'
    : period ? `${period.from} through ${period.to}` : 'All available months (no dashboard date range selected)';
  return (
    <section className="paid-report" aria-label="Paid report">
      <style>{paidStyles}</style>
      <div className="paid-intro">
        <p className="eyebrow">PAYMENTS AND SETTLEMENTS</p>
        <p className="paid-synthetic">Synthetic implementation · not certified or reconciled to SAP</p>
        <p>Paid rows stay separate by entry class, DOCUMENT/LOCAL basis and currency. Zero-valued rows are shown when observed; no rows do not imply a zero amount. Net Paid is withheld.</p>
        {period && !period.invalid && <p>A selected dashboard date range is applied at month granularity to the months it touches.</p>}
        <p>Applied company scope: <strong>{view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ')}</strong></p>
        <p>Applied month scope: <strong>{appliedMonths}</strong></p>
      </div>
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="paid-error">
        {versionChanged ? 'The data version changed while this report was loading, paging or exporting. Previous rows are withheld. ' : `Paid rows could not be loaded: ${error.message}. `}
        {versionChanged && <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>}
      </p>}
      {!data && !error && <p role="status" className="paid-status">Loading Paid rows…</p>}
      {!period && <p className="paid-export-note">Select a dashboard date range to enable month-scoped CSV and Excel exports.</p>}
      {data && <>
        <p className="paid-version">{data.version === null ? 'No Paid row version was returned for this scope.' : `Data version ${data.version}`}</p>
        <LinesTable rows={data.rows} />
        {data.more && <button className="paid-more" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading rows…' : 'More rows'}
        </button>}
        {loadingMore && <p role="status" className="paid-status">Loading more Paid rows…</p>}
        {data.version !== null && period && !period.invalid && <Exports companies={view.companies} period={period} version={data.version} onError={handleError} />}
      </>}
    </section>
  );
}

export default { id: 'paid', title: 'Paid', order: 40, area: 'payables', kind: 'report', Page };
