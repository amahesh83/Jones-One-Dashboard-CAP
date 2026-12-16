import { UnpublishedStatus } from '../../report-status.jsx';
// The Invoiced page: the card with its explanation, the rows, and the export.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
import { useEffect, useRef, useState } from 'react';
import { dated, json, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const PAGE = 50;

const MESSAGES = {
  'wrong-period': (card) => `No data for these dates. The data covers ${card.covered_from} to ${card.covered_to}.`,
  'no-data': () => 'No invoices in this selection.',
};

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

function SupplierClassGroup({ group }) {
  const max = Math.max(0, ...group.buckets.map(({ amount }) => {
    const value = Number(amount);
    return Number.isFinite(value) ? Math.abs(value) : 0;
  }));

  return (
    <article className="supplier-class-group">
      <h3>{group.company_code} <span aria-hidden="true">·</span> {group.basis === 'LOCAL' ? 'Local' : 'Document'} · {group.currency}</h3>
      <div className="supplier-class-chart" role="img"
        aria-label={`Supplier class amounts for ${group.company_code}, ${group.basis === 'LOCAL' ? 'local' : 'document'} basis, ${group.currency}`}>
        {SUPPLIER_CLASSES.map(([key, label]) => {
          const bucket = group.buckets.find((entry) => entry.bucket === key);
          const amount = bucket?.amount ?? '0';
          const value = Number(amount);
          const width = max && Number.isFinite(value) ? Math.min(50, Math.abs(value) / max * 50) : 0;
          return (
            <div className="supplier-class-bar-row" key={key} data-bucket={key}>
              <span>{label}</span>
              <span className="supplier-class-track" aria-hidden="true">
                <span className={`supplier-class-fill${value < 0 ? ' negative' : ''}`}
                  style={{ width: `${width}%` }} />
              </span>
              <span className="supplier-class-chart-value">{amount}</span>
            </div>
          );
        })}
      </div>
      <table className="supplier-class-table">
        <caption className="visually-hidden">
          {group.company_code}, {group.basis === 'LOCAL' ? 'local' : 'document'} basis, {group.currency} supplier class amounts
        </caption>
        <thead><tr><th>Supplier class</th><th>Amount ({group.currency})</th></tr></thead>
        <tbody>
          {SUPPLIER_CLASSES.map(([key, label]) => {
            const bucket = group.buckets.find((entry) => entry.bucket === key);
            return <tr key={key}><th scope="row">{label}</th><td className="amount">{bucket?.amount ?? '0'}</td></tr>;
          })}
        </tbody>
      </table>
      <p className="supplier-class-total">Invoiced in this group: <strong>{group.invoiced}</strong> {group.currency}</p>
    </article>
  );
}

function SupplierClasses({ view, version, onRefresh }) {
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
        {error.code === 'VersionChanged' && <button type="button" onClick={onRefresh}>Refresh report</button>}
      </p>}
      {!result && !error && <p role="status" className="supplier-class-status">Loading supplier classes…</p>}
      {result && result.groups.length === 0 && <p role="status" className="supplier-class-status">No supplier class amounts in this scope.</p>}
      {result?.groups.map((group) => (
        <SupplierClassGroup key={`${group.company_code}|${group.basis}|${group.currency}`} group={group} />
      ))}
      {result?.not_published?.length > 0 && <p role="note" className="supplier-class-status">Not loaded yet for: {result.not_published.join(', ')}.</p>}
    </section>
  );
}

function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function CompanyBars({ totals }) {
  const groups = Map.groupBy(totals, (item) => `${item.basis}|${item.currency}`);

  return (
    <section className="company-bars" aria-label="Invoiced by company">
      <h3>Invoiced by company</h3>
      <p>Each bar is one invoice source. Company, basis, currency and source remain separate.</p>
      <div className="company-bars-visual" role="img" aria-label="Company totals with PO and No PO sources shown separately, grouped by basis and currency">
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
              <h4>{basis === 'LOCAL' ? 'Local' : 'Document'} · {currency}</h4>
              {items.map((item, index) => {
                const value = magnitudes[index];
                const width = max > 0n ? Number((value < 0n ? -value : value) * 5000n / max) / 100 : 0;
                return (
                  <div className="company-bar-row" data-origin={item.origin} key={`${item.company_code}|${item.origin}`}>
                    <span>{item.company_code} · {item.origin === 'PO' ? 'PO' : 'No PO'}</span>
                    <span className="company-bar-track" aria-hidden="true">
                      <span className={`company-bar-fill${value < 0n ? ' negative' : ''}`}
                        style={{ width: `${width}%` }} />
                    </span>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <p className="company-bars-table-hint">On narrow screens, scroll the exact totals table horizontally to read every amount.</p>
      <div className="company-bars-table-wrap" role="region" aria-label="Exact company totals table" tabIndex="0">
        <table className="company-bars-table">
          <caption className="visually-hidden">Exact Invoiced amounts and line counts by company, basis, currency and source</caption>
          <thead><tr><th>Company</th><th>Basis</th><th>Currency</th><th>Source</th><th>Total</th><th>Lines</th></tr></thead>
          <tbody>
            {totals.map((item) => (
              <tr key={`${item.company_code}|${item.basis}|${item.currency}|${item.origin}`}>
                <td>{item.company_code}</td>
                <td>{item.basis === 'LOCAL' ? 'Local' : 'Document'}</td>
                <td>{item.currency}</td>
                <td>{item.origin === 'PO' ? 'PO' : 'No PO'}</td>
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

function Card({ card, view }) {
  return (
    <section aria-label="Invoiced">
      <h2>Invoiced</h2>
      {card.not_published.length > 0 && <p role="note">Not loaded yet: {card.not_published.join(', ')}.</p>}
      {card.readiness === 'partial' && (
        <p role="status" className="partial">
          Partial: the data covers {card.covered_from} to {card.covered_to}, and you asked for {view.from} to {view.to}.
          The totals below are for the covered dates only.
        </p>
      )}
      {MESSAGES[card.readiness] && <p role="status">{MESSAGES[card.readiness](card)}</p>}
      {card.totals.length > 0 && (
        <CompanyBars totals={card.totals} />
      )}
      <Explanation card={card} />
    </section>
  );
}

function AppliedScope({ view }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to} (inclusive)` : 'All posting dates';
  return (
    <section className="invoiced-applied-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied invoice posting-date range:</strong> {dates}</p>
      <p className="invoiced-scope-basis">The date range applies to invoice posting date.</p>
    </section>
  );
}

const COLUMNS = [
  ['company_code', 'Company'], ['posting_date', 'Posted'], ['document_key', 'Document'], ['line_key', 'Line'],
  ['net_document', 'Amount'], ['currency_document', 'Currency'], ['net_local', 'Local amount'], ['currency_local', 'Local'],
];

function Rows({ view, version, onError }) {
  const [rows, setRows] = useState([]);
  const [more, setMore] = useState(false);
  const mounted = useRef(true);

  useEffect(() => () => { mounted.current = false; }, []);

  async function load(skip) {
    const filter = view.from ? `&$filter=posting_date ge ${view.from} and posting_date le ${view.to}` : '';
    try {
      const { value } = await json(`${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}&expected_version=${version}`
        + `&$orderby=company_code,posting_date,document_key,line_key&$top=${PAGE}&$skip=${skip}${filter}`);
      if (!mounted.current) return;
      setRows((now) => (skip ? [...now, ...value] : value));
      setMore(value.length === PAGE);
    } catch (error) {
      if (mounted.current) onError(error);
    }
  }
  useEffect(() => { load(0); }, []);

  return (
    <section aria-label="Rows">
      <h2>Rows</h2>
      <table>
        <thead><tr>{COLUMNS.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.company_code} ${row.document_key} ${row.line_key}`}>
              {COLUMNS.map(([key]) => <td key={key} className={key.startsWith('net_') ? 'amount' : ''}>{row[key]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {more && <button type="button" onClick={() => load(rows.length)}>More rows</button>}
    </section>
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
    <p>
      <button type="button" onClick={() => download('csv')}>Export CSV</button>{' '}
      <button type="button" onClick={() => download('xlsx')}>Export Excel</button>
    </p>
  );
}

function Page({ view }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(0);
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

  const changed = error?.code === 'VersionChanged';
  return (
    <>
      <style>{styles}</style>
      <AppliedScope view={view} />
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && (
        <p role="alert">
          {changed ? 'The data has changed since this view was loaded. ' : `${error.message} `}
          {changed && <button type="button" onClick={load}>Refresh</button>}
        </p>
      )}
      {card && (
        <>
          <Card card={card} view={view} />
          <SupplierClasses view={view} version={card.version} onRefresh={load} />
          {card.totals.length > 0 && (
            <>
              <Export view={view} version={card.version} onError={setError} />
              <Rows key={run} view={view} version={card.version} onError={setError} />
            </>
          )}
        </>
      )}
    </>
  );
}

export default { id: 'invoiced', title: 'Invoiced', order: 10, area: 'payables', kind: 'report', Page };
