// The intercompany report: the overview of the companies in scope, one pair, and the lines of a figure of it. What is
// open is held only in this component's memory. Every amount shown is one the service added up; the page adds and
// converts nothing.
import { useEffect, useRef, useState } from 'react';
import { datedText } from '../../date-format.js';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { usePinned } from '../../use-pinned.js';
import Items from './items.jsx';
import { Answer, Money, Refresh, useAction } from './shared.jsx';
import styles from './styles.js';
import { HELD_BACK, NO_ACCESS, bookTables, directionWords, figureOfBlock, figureOfPair, holds, matchWords,
  outcomeWords, pairCounts, pairKey, pointWords, rowWords, splitPairs, stateWords } from './words.js';

/** A figure of a pair: an amount, nothing, or that the other book is not the person's to see. */
function Figure({ row, figure, value, label, onFigure }) {
  if (!holds(row, figure)) return <span className="intercompany-none">{NO_ACCESS}</span>;
  const amount = <Money value={value} currency={row.currency} label={label} />;
  if (!onFigure || value === null) return amount;
  return <button type="button" className="linkish" aria-label={`${label}: show the lines`}
    onClick={() => onFigure(figureOfPair(row, figure))}>{amount}</button>;
}

function Table({ label, head, children }) {
  return (
    <div className="intercompany-table-wrap" role="region" aria-label={label} tabIndex="0">
      <table className="plain-table">
        <thead><tr>{head.map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function PairTable({ label, rows, onOpen, onFigure }) {
  return (
    <Table label={label} head={['Pair', 'State', 'Sold (seller)', 'Bought (buyer)', 'Difference', 'Result', 'Paid']}>
      {rows.map((row) => (
        <tr key={pairKey(row)}>
          <th scope="row">
            {onOpen ? <button type="button" className="linkish" onClick={() => onOpen(row)}>{row.seller} to {row.buyer}</button>
              : `${row.seller} to ${row.buyer}`}
          </th>
          <td>{stateWords(row.state)}</td>
          <td><Figure row={row} figure="SOLD" value={row.sold} label="Sold" onFigure={onFigure} /></td>
          <td><Figure row={row} figure="BOUGHT" value={row.bought} label="Bought" onFigure={onFigure} /></td>
          <td><Money value={row.difference} currency={row.currency} label="Difference" /></td>
          <td>{outcomeWords(row)}</td>
          <td><Figure row={row} figure="PAID" value={row.paid} label="Paid" onFigure={onFigure} /></td>
        </tr>
      ))}
    </Table>
  );
}

function Cell({ cell, currency, label }) {
  if (!cell) return <span className="intercompany-none">—</span>;
  return <><Money value={cell.amount} currency={currency} label={label} /> <small>({cell.lines})</small></>;
}

function Overview({ answer, onOpen }) {
  const [compared, rest] = splitPairs(answer.pairs);
  const counts = pairCounts(answer.pairs);
  return (
    <>
      <p className="intercompany-note">Published {datedText(String(answer.published_at).slice(0, 10))}. Companies: {answer.companies.join(', ')}.</p>
      {answer.account_list_changed && <p role="status" className="intercompany-warning">
        The account list has changed since this report was built. The change shows after the next load.</p>}
      {!answer.account_groups_set && <p className="intercompany-warning">
        No account groups set: group companies are recognised by the other signs only.</p>}

      <section className="panel" aria-labelledby="intercompany-booked">
        <h2 id="intercompany-booked">Booked invoices</h2>
        <p className="intercompany-note">Your companies' books, in company currency. Line counts in brackets.</p>
        {bookTables(answer.totals).map((table) => (
          <div key={table.key}>
            <h3>{table.currency} · {stateWords(table.state)}</h3>
            <Table label={`Booked invoices ${table.currency} ${stateWords(table.state)}`} head={['What', 'Bought', 'Sold']}>
              {table.rows.map((row) => (
                <tr key={`${row.nature}|${row.reason}`} className={row.nature === 'ALL' ? 'intercompany-all' : undefined}>
                  <th scope="row">{rowWords(row)}{row.none ? ': none' : ''}</th>
                  <td><Cell cell={row.BOUGHT} currency={table.currency} label={`Bought, ${rowWords(row)}`} /></td>
                  <td><Cell cell={row.SOLD} currency={table.currency} label={`Sold, ${rowWords(row)}`} /></td>
                </tr>
              ))}
            </Table>
          </div>
        ))}
      </section>

      <section className="panel" aria-labelledby="intercompany-pairs">
        <h2 id="intercompany-pairs">Pairs of companies</h2>
        <p className="intercompany-note">Goods and services only, in document currency. {counts.agree} of {counts.both} seen in
          both books agree; {counts.one} seen in one book only. A company pair to be confirmed is shown apart.</p>
        {compared.length ? <PairTable label="Pairs compared" rows={compared} onOpen={onOpen} />
          : <p>No pair with an invoice to compare.</p>}
        {rest.length > 0 && <>
          <h3>Nothing to compare: payments, loans, dividends or held back lines only</h3>
          <PairTable label="Pairs not compared" rows={rest} onOpen={onOpen} />
        </>}
      </section>

      <section className="panel" aria-labelledby="intercompany-points">
        <h2 id="intercompany-points">Points to check</h2>
        {answer.points.length ? <ul>{answer.points.map((point) => <li key={point.name}>{pointWords(point.name)}: {point.lines}</li>)}</ul>
          : <p>None.</p>}
      </section>
    </>
  );
}

function PairView({ pair, version, onBack }) {
  const [figure, setFigure] = useState(null);
  const heading = useRef(null);
  useEffect(() => { if (!figure) heading.current?.focus(); }, [figure]);
  const result = useAction('pair', { seller: pair.seller, buyer: pair.buyer, expected_version: version }, pairKey(pair));
  if (figure) {
    return <Items at={{ seller: pair.seller, buyer: pair.buyer, ...figure }} version={version} onBack={() => setFigure(null)} />;
  }
  return (
    <section aria-labelledby="intercompany-pair">
      <button type="button" className="linkish" onClick={onBack}>Back to all pairs</button>
      <h2 id="intercompany-pair" ref={heading} tabIndex={-1}>{pair.seller} sells to {pair.buyer}</h2>
      <Answer result={result}>{(answer) => (
        <>
          <section className="panel" aria-label="Comparison">
            <h3>Goods and services compared</h3>
            <PairTable label="This pair by currency" rows={answer.pairs} onFigure={setFigure} />
            {answer.pairs.some((row) => row.migration_count > 0) && <p>Migration entries are apart and not compared.</p>}
          </section>
          <section className="panel" aria-label="Every invoice of this pair">
            <h3>Everything booked as an invoice</h3>
            <p className="intercompany-note">Dividends and loans are not purchases and are never compared.</p>
            <Table label="Booked invoices of this pair" head={['Currency', 'State', 'Book', 'What', 'Amount', 'Lines', 'Open']}>
              {answer.blocks.map((block) => (
                <tr key={Object.values(block).join('|')}>
                  <td>{block.currency}</td>
                  <td>{stateWords(block.state)}</td>
                  <td>{block.figure === 'BOUGHT' ? `Bought by ${pair.buyer}` : `Sold by ${pair.seller}`}</td>
                  <th scope="row">{rowWords(block)}{block.direction ? `, ${directionWords(block.direction)}` : ''}</th>
                  <td><Money value={block.amount} currency={block.currency} label="Amount" /></td>
                  <td>{block.lines}</td>
                  <td><button type="button" className="linkish" onClick={() => setFigure(figureOfBlock(block))}
                    aria-label={`Show the lines: ${block.currency} ${stateWords(block.state)} ${block.figure} ${rowWords(block)}`}>
                    Lines</button></td>
                </tr>
              ))}
            </Table>
          </section>
          <section className="panel" aria-label="Partner documents">
            <h3>Partner documents</h3>
            {answer.matches.length ? <ul>{answer.matches.map((row) => <li key={row.name}>{matchWords(row.name)}: {row.lines}</li>)}</ul>
              : <p>Shown only with both books.</p>}
            {answer.held_back.length > 0 && <>
              <h3>Not in any figure above</h3>
              <ul>{answer.held_back.map((row) => (
                <li key={Object.values(row).join('|')}>
                  <button type="button" className="linkish" onClick={() => setFigure({ currency: row.currency, state: row.state, figure: row.figure })}>
                    {HELD_BACK[row.figure] ?? row.figure}, {row.currency}, {stateWords(row.state)}: {row.lines} lines</button>
                </li>
              ))}</ul>
            </>}
          </section>
        </>
      )}</Answer>
    </section>
  );
}

function Report({ companies }) {
  const [pair, setPair] = useState(null);
  const overview = useAction('overview', { companies }, companies);
  const version = overview.answer?.version;
  const refresh = () => {
    setPair(null);
    overview.retry();
  };
  return (
    <Answer result={overview}>{(answer) => (pair
      ? <Refresh.Provider value={refresh}><PairView pair={pair} version={version} onBack={() => setPair(null)} /></Refresh.Provider>
      : <Overview answer={answer} onOpen={setPair} />)}</Answer>
  );
}

const NOTES = notesFor('intercompany');
const DEFINITION = [
  { label: 'Whose books', text: 'A company pair shows what each company booked. You see the book of each company you hold.' },
  { label: 'Not shown', text: "Whether a price is arm's length, why two books differ, or that cash left the bank. Export is not available yet." },
];

const CURRENCIES = {
  label: 'Company and document currency',
  note: 'Booked totals are in company currency; pairs and their lines in document currency. Group EUR is not on this screen yet. The browser converts and adds nothing.',
};

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary')?.click();
}

const companyScopeText = (companies) => {
  if (companies === 'all') return 'All companies I can access';
  return companies ? `Companies: ${String(companies).split(',').join(', ')}` : 'No company selected';
};

function Page({ view }) {
  const [pinned, togglePinned] = usePinned('intercompany');
  return (
    <div className="intercompany-page">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Intercompany"
        reportTitle="Intercompany"
        pinned={pinned}
        onTogglePin={togglePinned}
        backLabel="Finance & Payables"
        backHref="#/area/payables"
        eyebrow="Finance & Payables / report"
        definition={NOTES.definition}
        calculation={calculationLines(NOTES)}
        definitionDetails={DEFINITION}
        availableFilters={['company_code']}
        dateSemantics="data-load"
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        currencyStated={CURRENCIES}
        question="Do the companies of the group agree what they bought and sold?"
        explanation="Goods and services each company booked as bought, against what the other booked as sold. Dividends, loans and migration entries stand apart."
        tabs={[['overview', 'Overview']]}
        // A new company selection starts at the overview again.
        overview={<Report key={view.companies} companies={view.companies} />}
        footNote="Source: published intercompany report · Read only · subject to reconciliation"
      />
    </div>
  );
}

export default { id: 'intercompany', title: 'Intercompany', order: 45, area: 'payables', kind: 'report', Page };
