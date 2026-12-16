import { ReportFrame } from '../../report-frame.jsx';
import { UnpublishedStatus } from '../../report-status.jsx';
// The Invoiced page inside ReportFrame: the summary card (scope bar, headline
// totals, company bars, supplier classes), the rows (first page on Overview,
// the full paged table on Rows) and the exports on their own tab.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
//
// Slice drill-down: clicking a company bar sets a slice of company, basis,
// currency and origin. Those are Lines fields, so Rows re-queries the server
// with a $filter (basis DOCUMENT filters currency_document, LOCAL filters
// currency_local, mirroring srv/summary.ts). Clicking a supplier-class bar sets
// company, basis and currency the same way; the class itself has no Lines
// field, so it is kept in slice state and shown in the chip but is never used
// to filter rows (and rows are never filtered client-side). Clearing the slice
// restores the unfiltered Lines query. Exports always cover the full scope.
import { useEffect, useRef, useState } from 'react';
import { dated, json, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const PAGE = 50;

const MESSAGES = {
  'wrong-period': (card) => `No data for these dates. The data covers ${card.covered_from} to ${card.covered_to}.`,
  'no-data': () => 'No invoices in this selection.',
};

const basisLabel = (basis) => (basis === 'LOCAL' ? 'Local' : 'Document');
const originLabel = (origin) => (origin === 'PO' ? 'PO' : 'No PO');

function Explanation({ card }) {
  return (
    <details>
      <summary>How is this calculated?</summary>
      <p>Supplier invoices, signed and net of tax, with credit notes and reversals netted, by posting date.</p>
      <p>PO invoices come from purchase order history; invoices without a PO from invoice verification and
        finance postings. Down payments are not invoices.</p>
      <p>Each currency is totalled on its own. Document currency is what the supplier billed; local currency
        is the company&apos;s own. Nothing is converted.</p>
      <p>Data version {card.version}, covering {card.covered_from} to {card.covered_to}.</p>
    </details>
  );
}

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(value, max) {
  if (max <= 0n) return 0;
  const magnitude = value < 0n ? -value : value;
  return Number((magnitude * 5000n) / max) / 100;
}

function SupplierClassGroup({ group, onSlice }) {
  const amounts = SUPPLIER_CLASSES.map(([key]) => group.buckets.find((entry) => entry.bucket === key)?.amount ?? '0');
  const scale = Math.max(0, ...amounts.map((amount) => String(amount).split('.')[1]?.length ?? 0));
  const magnitudes = amounts.map((amount) => exactMagnitude(amount, scale));
  const max = magnitudes.reduce((largest, value) => {
    const magnitude = value < 0n ? -value : value;
    return magnitude > largest ? magnitude : largest;
  }, 0n);

  return (
    <article className="supplier-class-group">
      <h3>{group.company_code} <span aria-hidden="true">·</span> {basisLabel(group.basis)} · {group.currency}</h3>
      <div className="supplier-class-chart" role="group"
        aria-label={`Supplier class amounts for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}. Activate a bar to filter rows by this company and currency.`}>
        {SUPPLIER_CLASSES.map(([key, label], index) => {
          const amount = amounts[index];
          const value = magnitudes[index];
          // The accessible name starts with the visible label and amount; the
          // space in the label span below keeps the button text separated too.
          const ariaLabel = `${label} ${amount} ${group.currency}, supplier class, ${group.company_code}, ${basisLabel(group.basis)} basis. Filter rows by this company and currency.`;
          return (
            <button
              type="button"
              className="supplier-class-bar-row invoiced-bar"
              key={key}
              data-bucket={key}
              aria-label={ariaLabel}
              title={ariaLabel}
              onClick={() => onSlice({
                company_code: group.company_code,
                basis: group.basis,
                currency: group.currency,
                bucket: key,
                label: `${group.company_code} · ${basisLabel(group.basis)} · ${group.currency} · ${label}`,
              })}
            >
              <span>{label}{' '}</span>
              <span className="supplier-class-track" aria-hidden="true">
                <span className={`supplier-class-fill${value < 0n ? ' negative' : ''}`}
                  style={{ width: `${barWidth(value, max)}%` }} />
              </span>
              <span className="supplier-class-chart-value">{amount}</span>
            </button>
          );
        })}
      </div>
      <table className="supplier-class-table">
        <caption className="visually-hidden">
          {group.company_code}, {basisLabel(group.basis)} basis, {group.currency} supplier class amounts
        </caption>
        <thead><tr><th>Supplier class</th><th>Amount ({group.currency})</th></tr></thead>
        <tbody>
          {SUPPLIER_CLASSES.map(([key, label], index) => (
            <tr key={key}><th scope="row">{label}</th><td className="amount">{amounts[index]}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="supplier-class-total">Invoiced in this group: <strong>{group.invoiced}</strong> {group.currency}</p>
    </article>
  );
}

function SupplierClasses({ view, version, onRefresh, onSlice }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setResult(null);
      setError(null);
      try {
        const data = await json(`${SERVICE}supplierSpend(companies=${text(view.companies)}${dated(view)},expected_version=${version})`);
        if (active) setResult(data);
      } catch (failure) {
        if (active) setError(failure);
      }
    };
    load();
    return () => { active = false; };
  }, [view, version]);

  return (
    <section className="supplier-class-panel" aria-label="Supplier classes">
      <div className="supplier-class-heading">
        <div><p className="eyebrow">INVOICED BREAKDOWN</p><h2>Supplier classes</h2></div>
        <span className="supplier-class-tag">Synthetic calculation</span>
      </div>
      <p className="supplier-class-note" role="note">
        Supplier-key mapping is not certified or reconciled to SAP. Amounts stay separate by company, basis and currency.
      </p>
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && <p role="alert" className="supplier-class-error">
        {error.code === 'VersionChanged' ? 'The data version changed before this breakdown loaded. ' : `Supplier classes could not be loaded: ${error.message}. `}
        {error.code === 'VersionChanged' ? <><button type="button" onClick={onRefresh}>Refresh report</button></>
          : 'Change the scope and choose Show again, or refresh the page.'}
      </p>}
      {!result && !error && <p role="status" className="supplier-class-status">Loading supplier classes…</p>}
      {result && result.groups.length === 0 && <p role="status" className="supplier-class-status">No supplier class amounts in this scope.</p>}
      {result?.groups.map((group) => (
        <SupplierClassGroup key={`${group.company_code}|${group.basis}|${group.currency}`} group={group} onSlice={onSlice} />
      ))}
      {result?.not_published?.length > 0 && <p role="note" className="supplier-class-status">Not loaded yet for: {result.not_published.join(', ')}.</p>}
    </section>
  );
}

function sliceMatchesTotal(slice, item) {
  // A supplier-class (bucket) slice filters rows only by company and currency,
  // never by origin or class, so it must not mark a company bar or headline
  // figure for one origin as the active slice.
  return Boolean(slice)
    && !slice.bucket
    && item.company_code === slice.company_code
    && item.basis === slice.basis
    && item.currency === slice.currency
    && (!slice.origin || item.origin === slice.origin);
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function CompanyBars({ totals, slice, onSlice }) {
  const groups = Map.groupBy(totals, (item) => `${item.basis}|${item.currency}`);

  return (
    <section className="company-bars" aria-label="Invoiced by company">
      <h2>Invoiced by company</h2>
      <p>Each bar is one invoice source. Company, basis, currency and source remain separate. Activate a bar to filter the rows to that company, currency and source.</p>
      <div className="legend invoiced-chart-legend" role="group" aria-label="Bar colours">
        <div><span className="dot" aria-hidden="true" />PO source</div>
        <div><span className="dot invoiced-legend-nonpo" aria-hidden="true" />No PO source</div>
        <div><span className="dot invoiced-legend-negative" aria-hidden="true" />Negative amount</div>
      </div>
      <div className="company-bars-visual" role="group" aria-label="Company totals with PO and No PO sources shown separately, grouped by basis and currency">
        {[...groups].map(([key, items]) => {
          const [basis, currency] = key.split('|');
          const scale = Math.max(0, ...items.map((item) => String(item.total).split('.')[1]?.length ?? 0));
          const magnitudes = items.map((item) => exactMagnitude(item.total, scale));
          const max = magnitudes.reduce((largest, value) => {
            const magnitude = value < 0n ? -value : value;
            return magnitude > largest ? magnitude : largest;
          }, 0n);
          return (
            <div className="company-bars-group" key={key}>
              <h3>{basisLabel(basis)} · {currency}</h3>
              {items.map((item, index) => {
                const value = magnitudes[index];
                const ariaLabel = `${item.company_code} · ${originLabel(item.origin)} ${item.total} ${item.currency}, ${basisLabel(item.basis)} basis, ${originLabel(item.origin)} source, ${item.lines} lines`;
                return (
                  <button
                    type="button"
                    className="company-bar-row invoiced-bar"
                    data-origin={item.origin}
                    key={`${item.company_code}|${item.origin}`}
                    aria-label={ariaLabel}
                    aria-pressed={sliceMatchesTotal(slice, item)}
                    title={ariaLabel}
                    onClick={() => onSlice({
                      company_code: item.company_code,
                      basis: item.basis,
                      currency: item.currency,
                      origin: item.origin,
                      label: `${item.company_code} · ${basisLabel(item.basis)} · ${item.currency} · ${originLabel(item.origin)}`,
                    })}
                  >
                    <span>{item.company_code} · {originLabel(item.origin)}</span>
                    <span className="company-bar-track" aria-hidden="true">
                      <span className={`company-bar-fill${value < 0n ? ' negative' : ''}`}
                        style={{ width: `${barWidth(value, max)}%` }} />
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
      <p className="company-bars-table-hint">On narrow screens, scroll the exact totals table horizontally to read every amount.</p>
      <div className="company-bars-table-wrap" role="region" aria-label="Exact company totals table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="company-bars-table">
          <caption className="visually-hidden">Exact Invoiced amounts and line counts by company, basis, currency and source</caption>
          <thead><tr><th>Company</th><th>Basis</th><th>Currency</th><th>Source</th><th>Total</th><th>Lines</th></tr></thead>
          <tbody>
            {totals.map((item) => (
              <tr key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}>
                <td>{item.company_code}</td>
                <td>{basisLabel(item.basis)}</td>
                <td>{item.currency}</td>
                <td>{originLabel(item.origin)}</td>
                <td className="amount">{item.total}</td>
                <td className="amount">{item.lines}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Readiness({ card, view }) {
  return (
    <>
      {card.not_published.length > 0 && <p role="note">Not loaded yet: {card.not_published.join(', ')}.</p>}
      {card.readiness === 'partial' && (
        <p role="status" className="partial">
          Partial: the data covers {card.covered_from} to {card.covered_to}, and you asked for {view.from} to {view.to}.
          The totals below are for the covered dates only.
        </p>
      )}
      {MESSAGES[card.readiness] && <p role="status">{MESSAGES[card.readiness](card)}</p>}
    </>
  );
}

function Headline({ card, slice }) {
  if (card.totals.length === 0) {
    return (
      <span className="txt">
        <span className="cap">Invoiced</span>
        <span className="big">—</span>
        <span className="cap">No invoiced totals in this scope.</span>
      </span>
    );
  }
  return (
    <>
      <span className="txt">
        <span className="cap">Invoiced</span>
        <span className="invoiced-headline-note">Exact totals as returned, separately by company, basis, currency and source. No combined total.</span>
      </span>
      {card.totals.map((item) => (
        <span
          className={`txt invoiced-headline-figure${sliceMatchesTotal(slice, item) ? ' active' : ''}`}
          key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}
        >
          <span className="big">{item.total}</span>
          <span className="cap">{item.company_code} · {basisLabel(item.basis)} · {item.currency} · {originLabel(item.origin)} · {item.lines} lines</span>
        </span>
      ))}
    </>
  );
}

function AppliedScope({ view, card }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to} (inclusive)` : 'All posting dates';
  return (
    <section className="invoiced-applied-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied invoice posting-date range:</strong> {dates}</p>
      <p className="invoiced-scope-basis">The date range applies to invoice posting date.</p>
      <p><strong>Currency basis:</strong> Document and local, shown separately per currency.</p>
      <p><strong>Data version:</strong> {card ? card.version : '—'}</p>
      <p><strong>Data covers:</strong> {card ? `${card.covered_from} to ${card.covered_to}` : '—'}</p>
    </section>
  );
}

const COLUMNS = [
  ['company_code', 'Company'], ['posting_date', 'Posted'], ['document_key', 'Document'], ['line_key', 'Line'],
  ['net_document', 'Amount'], ['currency_document', 'Currency'], ['net_local', 'Local amount'], ['currency_local', 'Local'],
];

// Server-side Lines query. The posting-date range and every supported slice
// dimension go in one $filter; a supplier-class bucket has no Lines field and
// is deliberately not sent.
function linesUrl(view, version, slice, skip) {
  const predicates = [];
  if (view.from) predicates.push(`posting_date ge ${view.from}`, `posting_date le ${view.to}`);
  if (slice) {
    const literal = (value) => `'${String(value).replaceAll("'", "''")}'`;
    const currencyField = slice.basis === 'LOCAL' ? 'currency_local' : 'currency_document';
    predicates.push(`company_code eq ${literal(slice.company_code)}`);
    predicates.push(`${currencyField} eq ${literal(slice.currency)}`);
    if (slice.origin) predicates.push(`origin eq ${literal(slice.origin)}`);
  }
  const filter = predicates.length ? `&$filter=${encodeURIComponent(predicates.join(' and '))}` : '';
  return `${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}&expected_version=${version}`
    + `&$orderby=company_code,posting_date,document_key,line_key&$top=${PAGE}&$skip=${skip}${filter}`;
}

function Rows({ view, version, slice, paged, onError, onOpenRow, onShowAllRows }) {
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const mounted = useRef(true);
  const loadSeq = useRef(0);

  useEffect(() => () => { mounted.current = false; }, []);

  async function load(skip) {
    const seq = ++loadSeq.current;
    try {
      const { value } = await json(linesUrl(view, version, slice, skip));
      if (!mounted.current || seq !== loadSeq.current) return;
      setRows((now) => (skip ? [...now, ...value] : value));
      setMore(value.length === PAGE);
      setLoaded(true);
    } catch (error) {
      if (mounted.current && seq === loadSeq.current) onError(error);
    }
  }
  useEffect(() => {
    setLoaded(false);
    setRows([]);
    load(0);
  }, [view, version, slice]);

  return (
    <section aria-label="Rows">
      <h2>Rows</h2>
      <p className="invoiced-rows-foot">Focus and scroll this table horizontally to reach every column; use the arrow keys when it has focus.</p>
      <div className="table-wrap" role="region" aria-label="Invoiced rows table" tabIndex="0" onKeyDown={scrollTableWithKeyboard}>
        <table className="plain-table invoiced-rows-table">
          <thead><tr>{COLUMNS.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.company_code} ${row.document_key} ${row.line_key}`} onClick={() => onOpenRow(row)}>
                {COLUMNS.map(([key]) => (
                  <td key={key} className={key.startsWith('net_') ? 'amount' : ''}>
                    {key === 'document_key' ? (
                      <button
                        type="button"
                        className="linkish invoiced-row-open"
                        aria-label={`Details for document ${row.document_key} line ${row.line_key}`}
                        onClick={(event) => { event.stopPropagation(); onOpenRow(row); }}
                      >
                        {row.document_key}
                      </button>
                    ) : row[key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!loaded && <p role="status">Loading rows…</p>}
      {loaded && rows.length === 0 && (
        <p role="status">No invoice lines in this selection. Clear the slice, or change the scope and choose Show again.</p>
      )}
      {paged && more && <button type="button" onClick={() => load(rows.length)}>More rows</button>}
      {!paged && loaded && rows.length > 0 && (
        <button type="button" onClick={onShowAllRows}>View full rows table</button>
      )}
      {paged && loaded && rows.length > 0 && (
        <p className="invoiced-rows-foot">{more ? `Showing ${rows.length} lines; load more for the next ${PAGE}.` : 'End of rows in this selection.'}</p>
      )}
    </section>
  );
}

function RowDrawer({ row, onClose }) {
  const amount = (value, currency) => (value === undefined || value === null || !currency ? '—' : `${value} ${currency}`);
  const facts = [
    ['Company', row.company_code ?? '—'],
    ['Posting date', row.posting_date ?? '—'],
    ['Document', row.document_key ?? '—'],
    ['Line', row.line_key ?? '—'],
    ['Source', row.origin ? originLabel(row.origin) : '—'],
    ['Event kind', row.event_kind ?? '—'],
    ['Net document', amount(row.net_document, row.currency_document)],
    ['Net local', amount(row.net_local, row.currency_local)],
    ['Reversal', row.reversal_document ? `${row.reversal_document}/${row.reversal_line}` : '—'],
  ];
  return (
    <>
      <div className="drawer-head">
        <div>
          <p className="drawer-kicker">Invoiced line</p>
          <h2>{row.document_key}</h2>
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
        <p className="invoiced-drawer-note">Values are shown exactly as returned for this line. Amounts stay in their own currency; nothing is converted or totalled here.</p>
      </div>
    </>
  );
}

function Export({ view, version, onError }) {
  const controllers = useRef(new Set());

  useEffect(() => () => {
    controllers.current.forEach((controller) => controller.abort());
    controllers.current.clear();
  }, []);

  async function download(format) {
    const controller = new AbortController();
    controllers.current.add(controller);
    try {
      const response = await fetch(`${SERVICE}exportLines(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${version}${dated(view)})`, { signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `jod_invoiced_v${version}.${format}`;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (error) {
      if (!controller.signal.aborted) onError(error);
    } finally {
      controllers.current.delete(controller);
    }
  }
  return (
    <section aria-label="Exports">
      <h2>Exports</h2>
      <p className="invoiced-exports-note">Exports cover the company scope and posting dates in the scope bar above. A Rows slice does not change the export.</p>
      <p>
        <button type="button" onClick={() => download('csv')}>Export CSV</button>{' '}
        <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
      </p>
    </section>
  );
}

function Page({ view }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(0);
  const [tab, setTab] = useState('overview');
  const [slice, setSlice] = useState(null);
  const [selectedRow, setSelectedRow] = useState(null);
  const summaryRequest = useRef(null);

  async function load() {
    summaryRequest.current?.abort();
    const controller = new AbortController();
    summaryRequest.current = controller;
    setCard(null);
    setError(null);
    try {
      const response = await fetch(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, { signal: controller.signal });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
          status: response.status, code: body.error?.code,
        });
      }
      const result = await response.json();
      if (controller.signal.aborted || summaryRequest.current !== controller) return;
      setCard(result);
      setRun((n) => n + 1);
    } catch (failure) {
      if (!controller.signal.aborted && summaryRequest.current === controller) setError(failure);
    }
  }
  useEffect(() => {
    load();
    return () => summaryRequest.current?.abort();
  }, []);

  function applySlice(next) {
    setSlice(next);
    setSelectedRow(null);
    setTab('rows');
  }

  function onSliceChange(next) {
    setSlice(next);
    if (!next) setSelectedRow(null);
  }

  const changed = error?.code === 'VersionChanged';
  // One status block, rendered at the top of the active panel only, so its
  // worded state (loading, not published, version changed, error) is distinct
  // and each carries a way to recover.
  const status = error?.code === 'SourceNotPublished' ? (
    <>
      <UnpublishedStatus />
      <p>Choose a different company scope or posting dates, then choose Show again.</p>
    </>
  ) : error ? (
    <p role="alert">
      {changed ? 'The data has changed since this view was loaded. Refresh to load the latest version. ' : `${error.message} `}
      <button type="button" onClick={load}>Refresh</button>
    </p>
  ) : !card ? (
    <p role="status">Loading invoiced data… If this does not finish, change the scope and choose Show again.</p>
  ) : null;

  const totalsShown = Boolean(card && card.totals.length > 0);
  const overview = (
    <>
      {status}
      {card && <Readiness card={card} view={view} />}
      {totalsShown && <CompanyBars totals={card.totals} slice={slice} onSlice={applySlice} />}
      {card && <SupplierClasses view={view} version={card.version} onRefresh={load} onSlice={applySlice} />}
      {totalsShown && (
        <Rows
          key={run}
          view={view}
          version={card.version}
          slice={slice}
          paged={false}
          onError={setError}
          onOpenRow={setSelectedRow}
          onShowAllRows={() => setTab('rows')}
        />
      )}
      {card && <Explanation card={card} />}
    </>
  );
  const rowsPanel = (
    <>
      {status}
      {totalsShown ? (
        <Rows
          key={run}
          view={view}
          version={card.version}
          slice={slice}
          paged
          onError={setError}
          onOpenRow={setSelectedRow}
          onShowAllRows={() => setTab('rows')}
        />
      ) : card ? (
        <p role="status">No invoice lines in this selection. Clear the slice, or change the scope and choose Show again.</p>
      ) : null}
    </>
  );
  const exportsPanel = (
    <>
      {status}
      {totalsShown ? (
        <Export view={view} version={card.version} onError={setError} />
      ) : card ? (
        <p role="status">Exports are available when invoiced totals are shown for this scope. Change the scope and choose Show again.</p>
      ) : null}
    </>
  );

  return (
    <>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Invoiced"
        eyebrow="Payables / report"
        definition="Supplier invoices, signed and net of tax, with credit notes and reversals netted, by posting date."
        scopeBar={<AppliedScope view={view} card={card} />}
        headline={card ? <Headline card={card} slice={slice} /> : (
          <span className="txt">
            <span className="cap">Invoiced</span>
            <span className="big">—</span>
            <span className="cap">{error ? 'No totals until the report loads.' : 'Loading totals…'}</span>
          </span>
        )}
        tab={tab}
        onTabChange={setTab}
        slice={slice}
        onSliceChange={onSliceChange}
        sliceLabel={slice?.label}
        filterBar={slice?.bucket ? (
          <span className="invoiced-slice-note">Rows are filtered on the server by company and currency. Supplier class is not a Lines field, so rows are not filtered by class.</span>
        ) : null}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        drawer={selectedRow ? <RowDrawer row={selectedRow} onClose={() => setSelectedRow(null)} /> : null}
        onCloseDrawer={() => setSelectedRow(null)}
        drawerLabel="Invoice line details"
        footNote={card
          ? <>Source: InvoicedService · Data version {card.version} · Read only · subject to reconciliation</>
          : 'Source: InvoicedService · Read only · subject to reconciliation'}
      />
    </>
  );
}

export default { id: 'invoiced', title: 'Invoiced', order: 10, area: 'payables', kind: 'report', Page };
