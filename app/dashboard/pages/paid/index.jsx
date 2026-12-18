import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// The Paid page inside ReportFrame: the applied scope, the headline band, the
// rows preview/full table and the exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Slice drill-down: clicking a company/basis/currency/entry-class slice sets
// that slice and re-queries Lines on the server with a $filter (all four are
// Lines fields). Clearing the slice restores the unfiltered Lines query — the
// URL with no slice is exactly the one this page called before ReportFrame.
// Rows are never filtered in the browser and amounts are never summed here;
// the headline band shows no total because Net Paid is withheld. Exports
// always cover the full company and month scope.
import { useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import paidStyles from './styles.js';

const SERVICE = 'odata/v4/paid/';
const PAID_NOTES = notesFor('paid');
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

// Server-side Lines query. The month range is the same $filter this page has
// always sent; a slice adds company, basis, currency and entry-class
// predicates to that one $filter. With no slice the URL is unchanged.
function linesUrl(view, period, skip, version, slice) {
  const expected = version === null ? '' : `&expected_version=${version}`;
  const predicates = [];
  if (period) predicates.push(`month ge '${period.from}'`, `month le '${period.to}'`);
  if (slice) {
    const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
    predicates.push(`company_code eq ${literal(slice.company_code)}`);
    predicates.push(`basis eq ${literal(slice.basis)}`);
    predicates.push(`currency eq ${literal(slice.currency)}`);
    predicates.push(`entry_class eq ${literal(slice.entry_class)}`);
  }
  const filter = predicates.length ? `&$filter=${predicates.join(' and ')}` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}${expected}`
    + `&$select=${COLUMNS.join(',')}&$orderby=${ORDER.join(',')}&$top=${PAGE_SIZE}&$skip=${skip}${filter}`;
}

async function readLines(view, period, skip, version, signal, slice) {
  const response = await fetch(linesUrl(view, period, skip, version, slice), { signal });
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

function LinesTable({ rows, onOpenRow }) {
  if (!rows.length) {
    return <p role="status" className="paid-status">No Paid rows were returned for this scope. This does not mean that a zero amount was observed.</p>;
  }
  return (
    <>
      <div className="paid-table-wrap" role="region" aria-label="Paid rows table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="paid-table">
          <caption className="visually-hidden">Paid payment, settlement and down-payment rows by selected month</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Month</th><th scope="col">Entry class</th>
            <th scope="col">Basis</th><th scope="col">Currency</th><th scope="col">Source year</th>
            <th scope="col">Payment key</th><th scope="col">Line key</th><th scope="col">Event key</th><th scope="col">Amount</th>
          </tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={`${row.company_code}|${row.month}|${row.basis}|${row.currency}|${row.entry_class}|${row.source_year}|${row.payment_key}|${row.line_key}|${row.event_key}`} onClick={() => onOpenRow(row)}>
              <th scope="row">{row.company_code}</th><td>{row.month}</td><td>{row.entry_class}</td>
              <td>{row.basis}</td><td>{row.currency}</td><td>{row.source_year}</td>
              <td>
                <button
                  type="button"
                  className="linkish paid-row-open"
                  onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
                >
                  {row.payment_key}
                </button>
              </td><td>{row.line_key}</td><td>{row.event_key}</td>
              <td className="amount">{row.amount}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function RowDrawer({ row, onClose }) {
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Month', row.month ?? '—'],
    ['Entry class', row.entry_class ?? '—'],
    ['Basis', row.basis ?? '—'],
    ['Currency', row.currency ?? '—'],
    ['Source year', row.source_year ?? '—'],
    ['Payment key', row.payment_key ?? '—'],
    ['Line key', row.line_key ?? '—'],
    ['Event key', row.event_key ?? '—'],
    ['Amount', row.amount === undefined || row.amount === null ? '—' : `${row.amount} ${row.currency ?? ''}`.trim()],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Paid line</p>
          <h2>{row.payment_key}</h2>
        </div>
        <button type="button" className="btn ghost sm" onClick={onClose} aria-label="Close row details">Close</button>
      </div>
      <div className="drawer-body">
        <h3>Line facts</h3>
        <div className="facts">
          {facts.map(([label, value]) => (
            <div key={label}><span>{label}</span><b>{value}</b></div>
          ))}
        </div>
        <p className="paid-drawer-note">Values are shown exactly as returned for this line. Amounts stay in their own currency and entry class; nothing is converted or totalled here.</p>
      </div>
    </>
  );
}

// Slice choices are the company/basis/currency/entry-class combinations the
// service returned in the loaded rows. Activating one sets the slice; the
// rows themselves always come from the server $filter query.
function SliceOptions({ rows, slice, onSlice }) {
  const seen = new Map();
  for (const row of rows) {
    const key = `${row.company_code}|${row.basis}|${row.currency}|${row.entry_class}`;
    if (!seen.has(key)) seen.set(key, row);
  }
  const options = [...seen.values()];
  if (!options.length) return null;
  const active = (row) => Boolean(slice)
    && row.company_code === slice.company_code
    && row.basis === slice.basis
    && row.currency === slice.currency
    && row.entry_class === slice.entry_class;
  return (
    <section aria-label="Filter Paid rows">
      <h2>Filter Paid rows</h2>
      <p className="paid-slice-note">Choose a company, basis, currency and entry class. The rows are re-queried on the server with a $filter; they are never filtered in the browser.</p>
      <div className="paid-slice-options">
        {options.map((row) => {
          const ariaLabel = `${row.company_code} · ${row.basis} · ${row.currency} · ${row.entry_class} — Filter rows: company ${row.company_code}, basis ${row.basis}, currency ${row.currency}, entry class ${row.entry_class}`;
          return (
            <button
              type="button"
              key={`${row.company_code}|${row.basis}|${row.currency}|${row.entry_class}`}
              className={`paid-slice-button${active(row) ? ' active' : ''}`}
              aria-label={ariaLabel}
              aria-pressed={active(row)}
              title={ariaLabel}
              onClick={() => onSlice({
                company_code: row.company_code,
                basis: row.basis,
                currency: row.currency,
                entry_class: row.entry_class,
                label: `${row.company_code} · ${row.basis} · ${row.currency} · ${row.entry_class}`,
              })}
            >
              {row.company_code} · {row.basis} · {row.currency} · {row.entry_class}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Headline({ error }) {
  return (
    <span className="txt">
      <span className="cap">Paid</span>
      <span className="big">—</span>
      <span className="cap paid-headline-note">
        {error?.code === 'VersionChanged'
          ? 'Previous rows are withheld until the report is refreshed.'
          : 'No Paid total is shown here. Amounts are shown exactly as returned in the rows, separately by entry class, basis and currency; Net Paid is withheld.'}
      </span>
    </span>
  );
}

function AppliedScope({ view, period, data }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const appliedMonths = period?.invalid ? 'Invalid date range'
    : period ? `${period.from} through ${period.to}` : 'All available months (no dashboard date range selected)';
  return (
    <section className="paid-applied-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied month scope:</strong> {appliedMonths}</p>
      <p className="paid-scope-basis">Currency basis: Document and local stay separate, by entry class and currency. A dashboard date range applies at month granularity to the months it touches.</p>
      <p>{data
        ? (data.version === null ? 'No Paid row version was returned for this scope.' : `Data version ${data.version}`)
        : 'Data version —'}</p>
    </section>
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
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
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
    readLines(view, period, 0, null, controller.signal, slice).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => {
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [view, reload, slice]);

  async function loadMore() {
    const controller = controllerRef.current;
    if (!data?.more || loadingMore || !controller || controller.signal.aborted || period?.invalid) return;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await readLines(view, period, data.rows.length, data.version, controller.signal, slice);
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

  function applySlice(next) {
    setSlice(next);
    setSelectedRow(null);
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
    if (!next) setSelectedRow(null);
  }

  const versionChanged = error?.code === 'VersionChanged';
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, invalid range, version changed,
  // error) is distinct and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope or posting dates, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert" className="paid-error">
      {versionChanged ? 'The data version changed while this report was loading, paging or exporting. Previous rows are withheld. ' : `Paid rows could not be loaded: ${error.message}. `}
      {versionChanged
        ? <button type="button" onClick={() => setReload((value) => value + 1)}>Refresh report</button>
        : 'Change the scope and choose Show again, or refresh the page.'}
    </p>
  ) : !data ? (
    <p role="status" className="paid-status">Loading Paid rows… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const exportable = Boolean(data && data.version !== null && period && !period.invalid);
  const overview = (
    <>
      {status}
      <div className="paid-intro">
        <p className="paid-synthetic">Synthetic implementation · not certified or reconciled to SAP</p>
        {period && !period.invalid && <p>A selected dashboard date range is applied at month granularity to the months it touches.</p>}
      </div>
      {data && <SliceOptions rows={data.rows} slice={slice} onSlice={applySlice} />}
      {data && (
        <section aria-label="Paid rows preview">
          <h2>Paid rows</h2>
          <LinesTable rows={data.rows} onOpenRow={setSelectedRow} />
          {data.more && <button className="paid-more" type="button" onClick={() => setTab('rows')}>View full rows table</button>}
          {loadingMore && <p role="status" className="paid-status">Loading more Paid rows…</p>}
        </section>
      )}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {data && (
        <section aria-label="Rows">
          <h2>Rows</h2>
          <LinesTable rows={data.rows} onOpenRow={setSelectedRow} />
          {data.more && <button className="paid-more" type="button" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? 'Loading rows…' : 'More rows'}
          </button>}
          {loadingMore && <p role="status" className="paid-status">Loading more Paid rows…</p>}
          {data.rows.length > 0 && (
            <p className="paid-rows-foot">{data.more ? `Showing ${data.rows.length} lines; load more for the next ${PAGE_SIZE}.` : 'End of rows in this selection.'}</p>
          )}
        </section>
      )}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      <section aria-label="Exports">
        <h2>Exports</h2>
        {exportable ? (
          <>
            <p className="paid-export-note">Exports cover the company scope and month range in the scope bar above. A Rows slice does not change the export.</p>
            <Exports companies={view.companies} period={period} version={data.version} onError={handleError} />
          </>
        ) : data ? (
          !period
            ? <p className="paid-export-note">Select a dashboard date range to enable month-scoped CSV and Excel exports.</p>
            : <p role="status" className="paid-status">Exports are available when Paid rows and a data version are shown for this scope. Change the scope and choose Show again.</p>
        ) : null}
      </section>
    </>
  );

  const calculation = data && data.version !== null ? [
    ...calculationLines(PAID_NOTES),
    { label: 'Data version', text: `Data version ${data.version}.` },
  ] : undefined;

  return (
    <>
      <style>{paidStyles}</style>
      <ReportFrame
        ariaLabel="Paid report"
        eyebrow="Payables / report"
        definition={PAID_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} period={period} data={data} />}
        headline={<Headline error={error} />}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice ? (
          <span className="paid-slice-note">Rows were re-queried on the server by company, basis, currency and entry class. Clear the slice to restore the full scope.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Paid line details"
        footNote={data?.version !== null && data?.version !== undefined
          ? <>Source: PaidService · version {data.version} · Read only · subject to reconciliation</>
          : 'Source: PaidService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'paid', title: 'Paid', order: 40, area: 'payables', kind: 'report', Page };
