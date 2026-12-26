// The lines of one figure of a pair, and one document of them. The rows are held only in this component's memory:
// no document number, reference or text goes to the address, storage or the console.
import { useContext, useEffect, useRef, useState } from 'react';
import { actionWithCsrf } from '../../api.js';
import { datedText } from '../../date-format.js';
import { ReportRows } from '../../report-rows.jsx';
import { Eur, EurValue, eurLineColumns } from './eur.jsx';
import { Answer, Money, Refresh, SERVICE, useAction } from './shared.jsx';
import { NO_ACCESS, accountWords, errorWords, figureWords, matchWords, natureOfLine, routeWords } from './words.js';

const day = (value) => (value ? datedText(value) : '—');

function columns(named, eur) {
  const shown = [
    { key: 'posting_date', label: 'Date', render: (row) => day(row.posting_date) },
    { key: 'document_number', label: 'Document', render: (row) => `${row.company_code} ${row.document_number}/${row.item}` },
    { key: 'document_type', label: 'Type' },
    ...(named ? [{ key: 'reference_text', label: 'Reference', render: (row) => row.reference_text ?? 'Not copied' }] : []),
    { key: 'order_number', label: 'Order', render: (row) => row.order_number ?? '—' },
    { key: 'route', label: 'Booking route', render: (row) => routeWords(row.route) },
    { key: 'accounts', label: 'Account', render: accountWords },
    { key: 'nature', label: 'Nature', render: natureOfLine },
    { key: 'amount', label: 'Amount', amount: true,
      render: (row) => <Money value={row.amount} currency={row.currency} label="Amount" /> },
    { key: 'match_label', label: 'Partner document', render: (row) => (row.match_label ? matchWords(row.match_label) : '—') },
    { key: 'clearing_document', label: 'Cleared by', render: (row) => row.clearing_document ?? 'Open' },
  ];
  return (eur ? eurLineColumns(shown, eur) : shown).map((column) => ({ ...column, sortable: false }));
}

function DocumentTable({ label, rows }) {
  const shown = columns(rows.some((row) => 'reference_text' in row), useContext(Eur));
  return (
    <div className="intercompany-table-wrap" role="region" aria-label={label} tabIndex="0">
      <table className="plain-table">
        <thead><tr>{shown.map((column) => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.line_no}>{shown.map((column) => <td key={column.key}>{column.render ? column.render(row) : row[column.key]}</td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Document({ at, version, currency, line, onBack }) {
  const heading = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const result = useAction('document', { ...at, line_no: line, expected_version: version, ...currency },
    `${line} ${currency.expected_rate_type ?? ''}`);
  return (
    <section aria-label="Document">
      <button type="button" className="linkish" onClick={onBack}>Back to the lines</button>
      <h3 ref={heading} tabIndex={-1}>Document</h3>
      <Answer result={result}>{(answer) => {
        const first = answer.lines[0];
        return (
          <>
            <p className="intercompany-note">
              {first.company_code} {first.document_number}, {first.fiscal_year}, posted {day(first.posting_date)}.
              {first.header_text ? ` ${first.header_text}` : ''}
            </p>
            {answer.lines.some((row) => row.nature === 'DIVIDEND' || row.nature === 'LOAN') && <p>This is not a purchase.</p>}
            <h4>Lines of this document</h4>
            <DocumentTable label="Lines of this document" rows={answer.lines} />
            <h4>Partner document</h4>
            {!answer.partner_book ? <p>{NO_ACCESS}</p>
              : answer.partner_lines.length ? <DocumentTable label="Partner document" rows={answer.partner_lines} />
                : <p>No partner document is linked.</p>}
            {answer.chain.length > 0 && <>
              <h4>Other lines of the same order, in your books</h4>
              <DocumentTable label="Same order" rows={answer.chain} />
            </>}
          </>
        );
      }}</Answer>
    </section>
  );
}

/** `at` is the figure that was opened: the pair, currency, state, figure and, for a block row, nature and reason. */
export default function Items({ at, version, currency, onBack }) {
  const eur = useContext(Eur);
  const [line, setLine] = useState(null);
  const [total, setTotal] = useState(null);
  const [named, setNamed] = useState(false);
  const heading = useRef(null);
  const title = figureWords(at);
  const refresh = useContext(Refresh);
  // On opening, and on coming back from a document.
  useEffect(() => { if (line === null) heading.current?.focus(); }, [line]);

  const source = {
    key: JSON.stringify([at, version, currency]),
    errorText: errorWords,
    async load({ marker, pageSize, signal }) {
      setTotal(null);
      const response = await actionWithCsrf(SERVICE, `${SERVICE}lines`,
        { ...at, expected_version: version, top: pageSize, ...(marker ? { marker } : {}), ...currency }, { signal })
        .catch((error) => {
          // The rows table then offers Refresh in place of Retry.
          if (error.status === 409) error.code = 'VersionChanged';
          throw error;
        });
      const data = await response.json();
      if (signal.aborted) return { rows: [] };
      if (data.state !== 'READY') {
        return { rows: [], notice: 'The totals do not agree with their lines, so nothing is shown.' };
      }
      setTotal({ amount: data.total, eur: data.eur, lines: data.total_lines });
      setNamed(data.rows.some((row) => 'reference_text' in row));
      return { rows: data.rows, total: data.total_lines, nextMarker: data.next_marker };
    },
  };

  // The lines stay in place under an open document, so that coming back shows the same page of them.
  return (
    <>
    {line !== null && <Document at={at} version={version} currency={currency} line={line} onBack={() => setLine(null)} />}
    <section aria-label="Lines" hidden={line !== null}>
      <button type="button" className="linkish" onClick={onBack}>Back to the pair</button>
      <h3 ref={heading} tabIndex={-1}>{title}</h3>
      {total && <p>Total <strong>{eur ? <EurValue part={total.eur} />
        : <Money value={total.amount} currency={at.currency} label="Total of these lines" />}</strong>,
        {' '}{total.lines} {total.lines === 1 ? 'line' : 'lines'}.</p>}
      <ReportRows
        ariaLabel="Lines of the figure"
        heading=""
        tableLabel={title}
        columns={columns(named, eur)}
        rowKey={(row) => row.line_no}
        source={source}
        paged
        pageSizes={[25, 50, 100]}
        defaultPageSize={25}
        onOpenRow={(row) => setLine(row.line_no)}
        drillLabel="Open document"
        drillIdentifier={(row) => `${row.document_number} item ${row.item}`}
        loadingMessage="Loading lines…"
        emptyMessage="No lines."
        onRefresh={refresh}
      />
    </section>
    </>
  );
}
