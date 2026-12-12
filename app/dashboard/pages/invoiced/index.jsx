// The Invoiced page: the card with its explanation, the rows, and the export.
// One view stays on one data version; if a newer one is live the user is asked to refresh.
import { useEffect, useState } from 'react';
import { dated, json, request, save, text } from '../../api.js';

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

function Card({ card, view }) {
  return (
    <section aria-label="Invoiced">
      <h2>Invoiced</h2>
      {card.not_published.length > 0 && <p role="note">Not published yet: {card.not_published.join(', ')}.</p>}
      {card.readiness === 'partial' && (
        <p role="status" className="partial">
          Partial: the data covers {card.covered_from} to {card.covered_to}, and you asked for {view.from} to {view.to}.
          The totals below are for the covered dates only.
        </p>
      )}
      {MESSAGES[card.readiness] && <p role="status">{MESSAGES[card.readiness](card)}</p>}
      {card.totals.length > 0 && (
        <table>
          <thead><tr><th>Company</th><th>Basis</th><th>Currency</th><th>Source</th><th>Total</th><th>Lines</th></tr></thead>
          <tbody>
            {card.totals.map((t) => (
              <tr key={`${t.company_code} ${t.basis} ${t.currency} ${t.origin}`}>
                <td>{t.company_code}</td>
                <td>{t.basis === 'LOCAL' ? 'Local' : 'Document'}</td>
                <td>{t.currency}</td>
                <td>{t.origin === 'PO' ? 'PO' : 'No PO'}</td>
                <td className="amount">{t.total}</td>
                <td className="amount">{t.lines}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Explanation card={card} />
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

  async function load(skip) {
    const filter = view.from ? `&$filter=posting_date ge ${view.from} and posting_date le ${view.to}` : '';
    try {
      const { value } = await json(`${SERVICE}Lines?companies=${encodeURIComponent(view.companies)}&expected_version=${version}`
        + `&$orderby=company_code,posting_date,document_key,line_key&$top=${PAGE}&$skip=${skip}${filter}`);
      setRows((now) => (skip ? [...now, ...value] : value));
      setMore(value.length === PAGE);
    } catch (error) {
      onError(error);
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
  async function download(format) {
    try {
      const response = await request(`${SERVICE}exportLines(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${version}${dated(view)})`);
      await save(response, `jod_invoiced_v${version}.${format}`);
    } catch (error) {
      onError(error);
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

  async function load() {
    setCard(null);
    setError(null);
    try {
      setCard(await json(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`));
      setRun((n) => n + 1);
    } catch (failure) {
      setError(failure);
    }
  }
  useEffect(() => { load(); }, []);

  const changed = error?.code === 'VersionChanged';
  return (
    <>
      {error && (
        <p role="alert">
          {changed ? 'The data has changed since this view was loaded. ' : `${error.message} `}
          {changed && <button type="button" onClick={load}>Refresh</button>}
        </p>
      )}
      {card && (
        <>
          <Card card={card} view={view} />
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

export default { id: 'invoiced', title: 'Invoiced', order: 10, Page };