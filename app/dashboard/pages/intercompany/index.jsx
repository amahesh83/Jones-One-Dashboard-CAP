// The intercompany report: the overview of the companies in scope, one pair, and the lines of a figure of it. What is
// open is held only in this component's memory. Every amount shown is one the service added up; the page adds and
// converts nothing. In group EUR the same views show the service's EUR figures.
import { useContext, useEffect, useRef, useState } from 'react';
import { request, save, text } from '../../api.js';
import { datedText } from '../../date-format.js';
import { EUR_NOTHING_PUBLISHED, eurReason, eurRefused, eurTableStyles, usedTypes } from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { eurRateTypeChanged } from '../../eur-view.js';
import { isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { usePinned } from '../../use-pinned.js';
import { Eur, EurText, EurValue } from './eur.jsx';
import Items from './items.jsx';
import { Answer, Money, Refresh, SERVICE, isStale, useAction } from './shared.jsx';
import styles from './styles.js';
import { HELD_BACK, MIGRATION_ENTRIES_WORDS, MIGRATION_LIST, NO_ACCESS, bookTables, directionWords, eurTotalRows,
  exportErrorWords, figureOfBlock, figureOfPair, holds, matchWords, lineCount, migrationListNotice, migrationListState,
  outcomeWords, pairCounts, pairKey, pointWords, rowWords, splitPairs, stateWords } from './words.js';

/** A figure of a pair: an amount, nothing, or that the other book is not the person's to see. */
function Figure({ row, figure, value, label, onFigure }) {
  const eur = useContext(Eur);
  if (!holds(row, figure)) return <span className="intercompany-none">{NO_ACCESS}</span>;
  const amount = eur ? <EurValue part={row.eur?.find((cell) => cell.name === figure.toLowerCase())?.eur} />
    : <Money value={value} currency={row.currency} label={label} />;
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
  const eur = useContext(Eur);
  // In EUR no amount names the currency it was booked in, so the row does.
  const head = ['Pair', 'State', ...(eur ? ['Booked in'] : []), 'Sold (seller)', 'Bought (buyer)', 'Difference', 'Result', 'Paid'];
  return (
    <Table label={label} head={head}>
      {rows.map((row) => (
        <tr key={pairKey(row)}>
          <th scope="row">
            {onOpen ? <button type="button" className="linkish" onClick={() => onOpen(row)}>{row.seller} to {row.buyer}</button>
              : `${row.seller} to ${row.buyer}`}
          </th>
          <td>{stateWords(row.state)}</td>
          {eur && <td>{row.currency}</td>}
          <td><Figure row={row} figure="SOLD" value={row.sold} label="Sold" onFigure={onFigure} /></td>
          <td><Figure row={row} figure="BOUGHT" value={row.bought} label="Bought" onFigure={onFigure} /></td>
          <td>{eur ? <EurText value={row.eur_difference} />
            : <Money value={row.difference} currency={row.currency} label="Difference" />}</td>
          <td>{outcomeWords(row)}</td>
          <td><Figure row={row} figure="PAID" value={row.paid} label="Paid" onFigure={onFigure} /></td>
        </tr>
      ))}
    </Table>
  );
}

function Cell({ cell, currency, label }) {
  const eur = useContext(Eur);
  if (!cell) return <span className="intercompany-none">—</span>;
  // A EUR figure can say what is missing under it, so its count goes on a line of its own.
  if (eur) return <><EurValue part={cell.amount} /><small className="intercompany-count">({cell.lines})</small></>;
  return <><Money value={cell.amount} currency={currency} label={label} /> <small>({cell.lines})</small></>;
}

// What the group partner list took out, so that nothing leaves the report unsaid.
function LeftOut({ answer }) {
  const eur = useContext(Eur);
  if (!answer.outside?.length) return null;
  return (
    <section className="panel" aria-labelledby="intercompany-outside">
      <h2 id="intercompany-outside">Left out by the group partner list</h2>
      <p className="intercompany-note">Invoices and credit notes of numbers the list marks as no group company. They are
        in none of the figures above. Payments and special G/L items are not counted.</p>
      <ul>
        {eur ? <li><EurValue part={answer.outside_eur} />
          <span className="intercompany-count">{lineCount(answer.outside_eur.lines)}</span></li>
          : answer.outside.map((row) => (
            <li key={row.currency}>
              <Money value={row.amount} currency={row.currency} label="Left out" /> in company currency, {lineCount(row.lines)}</li>
          ))}
      </ul>
    </section>
  );
}

// The pair table as a file: the server makes it for the companies on screen, in the currency shown.
function PairExport({ companies, version, currency, onRefresh }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState(null);
  async function download(format) {
    setFailure(null);
    const { currency_view = '', expected_rate_type = '' } = currency;
    try {
      const response = await request(`${SERVICE}exportPairs(companies=${text(companies)},format='${format}',`
        + `expected_version=${version},currency_view='${currency_view}',expected_rate_type='${expected_rate_type}')`);
      await save(response, `jod_intercompany-pairs${currency_view ? '-eur' : ''}_v${version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      setFailure(error);
    }
  }
  const button = (format, label) => (
    <button type="button" className="btn ghost sm" disabled={exporting.running(format)}
      onClick={() => exporting.run(format, () => download(format))}>{label}</button>
  );
  return (
    <div className="intercompany-export" role="group" aria-label="Export the pairs">
      {button('csv', 'Export pairs CSV')}
      {button('xlsx', 'Export pairs Excel')}
      <span className="intercompany-note">Every pair below, with each company's country.</span>
      {exporting.status}
      {failure && <p role="alert" className="intercompany-warning">{exportErrorWords(failure)}
        {isStale(failure) && <>{' '}<button type="button" className="linkish" onClick={onRefresh}>Refresh</button></>}</p>}
    </div>
  );
}

function Overview({ answer, onOpen, files }) {
  const eur = useContext(Eur);
  const [compared, rest] = splitPairs(answer.pairs);
  const counts = pairCounts(answer.pairs);
  const migrationState = migrationListState(answer);
  return (
    <>
      <p className="intercompany-note">Published {datedText(String(answer.published_at).slice(0, 10))}. Companies: {answer.companies.join(', ')}.</p>
      {answer.account_list_changed && <p role="status" className="intercompany-warning">
        The account list has changed since this report was built. The change shows after the next load.</p>}
      {answer.partner_list_changed && <p role="status" className="intercompany-warning">
        The group partner list has changed since this report was built. The change shows after the next load.</p>}
      {migrationState === MIGRATION_LIST.CHANGED && <p role="status" className="intercompany-warning">
        {migrationListNotice(answer)}</p>}
      {!answer.account_groups_set && <p className="intercompany-warning">
        No account groups set: group companies are recognised by the other signs only.</p>}

      <section className="panel" aria-labelledby="intercompany-booked">
        <h2 id="intercompany-booked">Booked invoices</h2>
        <p className="intercompany-note">Your companies' books, in {eur ? 'group EUR' : 'company currency'}. Line counts
          in brackets.</p>
        <p className="intercompany-note" role="note">{MIGRATION_ENTRIES_WORDS}</p>
        {migrationState !== MIGRATION_LIST.CHANGED && <p className="intercompany-note" role="note">
          {migrationListNotice(answer)}</p>}
        {bookTables(eur ? eurTotalRows(answer.eur_totals) : answer.totals).map((table) => (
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
        <p className="intercompany-note">Goods and services only, in {eur ? 'group EUR' : 'document currency'}.
          {eur ? ' Whether a pair agrees is decided in the currency the invoices were booked in.' : ''} {counts.agree} of
          {' '}{counts.both} seen in both books agree; {counts.one} seen in one book only. A company pair to be confirmed
          is shown apart.</p>
        {answer.pairs.length > 0 && files}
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
      <LeftOut answer={answer} />
    </>
  );
}

// `currency` is what every request adds in EUR: the view, and the rate type on screen.
function PairView({ pair, version, currency, onBack }) {
  const eur = useContext(Eur);
  const [figure, setFigure] = useState(null);
  const heading = useRef(null);
  useEffect(() => { if (!figure) heading.current?.focus(); }, [figure]);
  const result = useAction('pair', { seller: pair.seller, buyer: pair.buyer, expected_version: version, ...currency },
    `${pairKey(pair)} ${currency.expected_rate_type ?? ''}`);
  if (figure) {
    return <Items at={{ seller: pair.seller, buyer: pair.buyer, ...figure }} version={version} currency={currency}
      onBack={() => setFigure(null)} />;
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
            {answer.pairs.some((row) => row.migration_count > 0) &&
              <p className="intercompany-note">{MIGRATION_ENTRIES_WORDS}</p>}
          </section>
          <section className="panel" aria-label="Every invoice of this pair">
            <h3>Everything booked as an invoice</h3>
            <p className="intercompany-note">Dividends and loans are not purchases and are never compared.</p>
            <Table label="Booked invoices of this pair"
              head={[eur ? 'Booked in' : 'Currency', 'State', 'Book', 'What', 'Amount', 'Lines', 'Open']}>
              {answer.blocks.map((block) => (
                <tr key={Object.values(block).join('|')}>
                  <td>{block.currency}</td>
                  <td>{stateWords(block.state)}</td>
                  <td>{block.figure === 'BOUGHT' ? `Bought by ${pair.buyer}` : `Sold by ${pair.seller}`}</td>
                  <th scope="row">{rowWords(block)}{block.direction ? `, ${directionWords(block.direction)}` : ''}</th>
                  <td>{eur ? <EurValue part={block.eur} />
                    : <Money value={block.amount} currency={block.currency} label="Amount" />}</td>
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

function Report({ companies, groupEur, onGroupEurChange, preferences }) {
  const [pair, setPair] = useState(null);
  // Read in company currency too: Group EUR can be chosen only when the server has it.
  const inEur = useAction('overview', { companies, currency_view: 'EUR' }, companies);
  const plain = useAction(groupEur ? null : 'overview', { companies }, companies);
  const overview = groupEur ? inEur : plain;
  const head = inEur.answer?.group_eur;
  const version = overview.answer?.version;
  const refresh = () => {
    setPair(null);
    inEur.retry();
    plain.retry();
  };
  // Another rate type than the one first shown here.
  const firstType = useRef(null);
  if (groupEur && head) firstType.current ??= head.rate_type;
  const eur = groupEur && head ? { rate_type: head.rate_type, preferences } : null;
  const currency = eur ? { currency_view: 'EUR', expected_rate_type: eur.rate_type } : {};
  const refused = groupEur && eurRefused(inEur.error);
  // A 424 that is not about EUR: the report itself holds nothing for these companies.
  const unchosen = inEur.error?.status === 424 && !eurRefused(inEur.error) ? EUR_NOTHING_PUBLISHED : inEur.error;
  return (
    <>
      <div className="eur-scope">
        <EurSwitch value={groupEur ? 'eur' : 'company'} companyText="Company and document currency"
          available={Boolean(head)} reason={inEur.loading ? 'Checking whether EUR is available' : eurReason(unchosen)}
          onChange={(next) => onGroupEurChange?.(next === 'eur')} />
        {eur && <EurLabelLine reportId="intercompany" rateType={eur.rate_type} postingDateLines={head.posting_date_lines}
          usedTypes={usedTypes(head)} />}
        {eur && firstType.current !== eur.rate_type && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
      </div>
      {refused ? <ReportStatePanel state="unsupported" title={eurReason(inEur.error)}
        reason="No figure is shown in Group EUR. Choose Company and document currency to see this report." />
        : <Answer result={overview}>{(answer) => (
          // Company amounts never stand under a EUR choice.
          groupEur && answer.state === 'READY' && !answer.group_eur
            ? <ReportStatePanel state="unsupported" title={eurReason(null)} reason="No figure is shown in Group EUR." />
            : <Eur.Provider value={eur}>
              {pair ? <Refresh.Provider value={refresh}>
                <PairView pair={pair} version={version} currency={currency} onBack={() => setPair(null)} />
              </Refresh.Provider> : <Overview answer={answer} onOpen={setPair}
                files={<PairExport key={currency.currency_view ?? ''} companies={companies} version={version} currency={currency}
                  onRefresh={refresh} />} />}
            </Eur.Provider>)}</Answer>}
    </>
  );
}

const NOTES = notesFor('intercompany');
const DEFINITION = [
  { label: 'Whose books', text: 'A company pair shows what each company booked. You see the book of each company you hold.' },
  { label: 'Not shown', text: "Whether a price is arm's length, why two books differ, or that cash left the bank." },
];

const CURRENCIES = {
  label: 'Company and document currency',
  note: 'Booked totals are in company currency; pairs and their lines in document currency. The browser converts and adds nothing.',
};
const EUR_CURRENCIES = {
  label: 'Group EUR',
  note: 'Amounts in group EUR, converted by the server from the invoice currency at the translation date. Lines show the original amount beside. The browser converts and adds nothing.',
};
const EUR_DIFFERENCE = {
  label: 'Group EUR',
  text: 'Every company is converted from the invoice currency, so that both sides of a pair start from the same amount. A company with books in EUR can therefore show another EUR amount here than in Invoiced, for an invoice in another currency. Whether a pair agrees is decided in the booked currency.',
};

function openScopePicker() {
  if (typeof document === 'undefined') return;
  document.querySelector('.topbar .scope-summary')?.click();
}

const companyScopeText = (companies) => {
  if (companies === 'all') return 'All companies I can access';
  return companies ? `Companies: ${String(companies).split(',').join(', ')}` : 'No company selected';
};

function Page({ view, numberPreferences, groupEur = false, onGroupEurChange }) {
  const [pinned, togglePinned] = usePinned('intercompany');
  return (
    <div className="intercompany-page">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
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
        definitionDetails={groupEur ? [...DEFINITION, EUR_DIFFERENCE] : DEFINITION}
        availableFilters={['company_code']}
        dateSemantics="data-load"
        companyLabel={companyScopeText(view.companies)}
        onOpenCompanyPicker={openScopePicker}
        currencyStated={groupEur ? EUR_CURRENCIES : CURRENCIES}
        question="Do the companies of the group agree what they bought and sold?"
        explanation="Goods and services each company booked as bought, against what the other booked as sold. Dividends, loans and migration entries stand apart."
        tabs={[['overview', 'Overview']]}
        // A new company selection starts at the overview again.
        overview={<Report key={view.companies} companies={view.companies} preferences={numberPreferences}
          groupEur={groupEur} onGroupEurChange={onGroupEurChange} />}
        footNote="Source: published intercompany report · Read only · subject to reconciliation"
      />
    </div>
  );
}

export default { id: 'intercompany', title: 'Intercompany', order: 45, area: 'payables', kind: 'report', Page };
