// The companies of the new Home, when several are chosen: a table, and cards on a phone. In company currency there is
// no line for all companies and no share; in group currency EUR the companies are ranked by the server's amounts, and
// the shares and the last line come from the server's totals.
import { eurShortfall } from '../eur-figures.jsx';
import { SHORT_LIST, ShortListToggle, shortList } from '../short-list.jsx';
import { figureView, orderCompanies, orderCompaniesEur, shareOf } from './model.js';
import { moneyText } from './money.js';

const WORDS = { unpublished: 'Not published', 'no-invoices': 'No invoices' };

function EurAmount({ result, code, exactFirst, preferences }) {
  const { eur, cell } = result;
  const row = { currency: 'EUR', total: cell.total };
  const short = cell.state !== 'ready';
  const shortfall = short ? eurShortfall({ eur, cell, company: code, preferences }) : null;
  return (
    <span title={shortfall ?? moneyText(row, preferences, 'exact')}>
      {cell.state !== 'none' && moneyText(row, preferences, exactFirst ? 'exact' : 'compact')}
      {short && <span className="hn-short"> Incomplete</span>}
      {shortfall && <span className="visually-hidden"> {shortfall}</span>}
    </span>
  );
}

function Cell({ result, code, label, exactFirst, preferences }) {
  if (result.kind === 'loading') return <span className="hn-wait small" aria-hidden="true" />;
  if (result.kind === 'eur') {
    return <EurAmount result={result} code={code} exactFirst={exactFirst} preferences={preferences} />;
  }
  if (result.kind === 'amounts') {
    const [row] = result.amounts;
    return <span title={moneyText(row, preferences, 'exact')}>{moneyText(row, preferences, exactFirst ? 'exact' : 'compact')}</span>;
  }
  if (WORDS[result.kind]) return <span className="hn-muted">{WORDS[result.kind]}</span>;
  // The column heading says once what went wrong; a cell only shows that it has no figure.
  const reason = result.kind === 'eur-refused' ? result.reason
    : result.kind === 'no-amounts' ? 'No amounts in this period' : `${label} could not be loaded`;
  return (
    <span className="hn-muted" title={reason}>
      <span aria-hidden="true">–</span><span className="visually-hidden">{reason}</span>
    </span>
  );
}

// The last line of the EUR table: the server's own figure over all chosen companies, with its state.
function TotalCell({ figure, result, exactFirst, preferences }) {
  if (result.kind === 'loading') return <span className="hn-wait small" aria-hidden="true" />;
  if (result.kind === 'eur') {
    return <EurAmount result={result} code="" exactFirst={exactFirst} preferences={preferences} />;
  }
  if (WORDS[result.kind]) return <span className="hn-muted">{WORDS[result.kind]}</span>;
  const reason = result.kind === 'eur-refused' ? result.reason
    : result.kind === 'no-amounts' ? 'No amounts in this period'
      : result.kind === 'stale' ? 'Data was updated.' : `${figure.label} could not be loaded`;
  return (
    <span className="hn-muted" title={reason}>
      <span aria-hidden="true">–</span><span className="visually-hidden">{reason}</span>
    </span>
  );
}

export function Companies({
  figures, companies, exactFirst, preferences, onSelectCompany, eur = false,
  sort, onSort, expanded, onExpanded, homeCompany = '',
}) {
  const invoiced = figures.find(({ figure }) => figure.key === 'invoiced')?.result;
  const completeInvoiced = eur && invoiced?.kind === 'eur' && invoiced.eur.state === 'ready';
  const rows = companies.map((company) => {
    const cells = Object.fromEntries(figures.map(({ figure, state }) => [figure.key, figureView(state, [company.code], eur)]));
    const cell = cells.invoiced;
    const share = completeInvoiced && cell?.kind === 'eur' && cell.cell.state === 'ready'
      ? shareOf(cell.cell.total, invoiced.eur.total, preferences) : null;
    return { code: company.code, name: company.name || company.code, currency: company.currency, cells, share };
  });
  const ordered = eur ? orderCompaniesEur(rows, sort, homeCompany) : orderCompanies(rows, sort, homeCompany);
  const shown = expanded ? ordered : shortList(ordered);
  const totalShare = completeInvoiced ? shareOf(invoiced.eur.total, invoiced.eur.total, preferences) : null;
  const more = !expanded && ordered.length > SHORT_LIST;
  const open = (code) => {
    onSelectCompany(code);
    globalThis.scrollTo?.(0, 0);
  };
  return (
    <section className="hn-panel hn-companies" aria-label="Companies">
      <div className="hn-panel-head">
        <h2>Companies</h2>
        <label className="hn-sort">Sort
          <select aria-label="Sort companies" value={sort} onChange={(event) => onSort?.(event.target.value)}>
            {figures.map(({ figure }) => <option key={figure.key} value={figure.key}>{figure.label}</option>)}
            <option value="code">Company code</option>
          </select>
        </label>
      </div>
      <table className="hn-table">
        <thead>
          <tr>
            <th scope="col">Company</th>
            {figures.flatMap(({ figure, result, retry, when }) => {
              const head = (
                <th scope="col" key={figure.key} aria-sort={sort === figure.key ? 'descending' : undefined}>
                  <button type="button" className="hn-column" onClick={() => onSort?.(figure.key)}>{figure.label}</button>
                  <small>{when}</small>
                  {result.kind === 'eur-refused' && <small>{result.reason}</small>}
                  {(result.kind === 'error' || result.kind === 'stale') && (
                    <small>
                      {result.kind === 'stale' ? 'Data was updated. ' : `${figure.label} could not be loaded `}
                      <button type="button" className="hn-link" onClick={retry}>{result.kind === 'stale' ? 'Refresh' : 'Try again'}</button>
                    </small>
                  )}
                </th>
              );
              if (!(eur && figure.key === 'invoiced')) return [head];
              return [head, <th scope="col" key="share" className="hn-share-col">Share<small>of Invoiced</small></th>];
            })}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.code} data-company={row.code}>
              <th scope="row">
                <button type="button" className="hn-company" onClick={() => open(row.code)}>
                  <b>{row.name}</b>
                  <small>
                    {[row.code, eur ? null : row.currency].filter(Boolean).join(' · ')}
                    {row.code === homeCompany && <> <span className="hn-home-tag">Home company</span></>}
                  </small>
                </button>
              </th>
              {figures.flatMap(({ figure }) => {
                const cell = (
                  <td key={figure.key} data-label={figure.label}>
                    <Cell result={row.cells[figure.key]} code={row.code} label={figure.label} exactFirst={exactFirst} preferences={preferences} />
                  </td>
                );
                if (!(eur && figure.key === 'invoiced')) return [cell];
                return [cell, (
                  <td key="share" className="hn-share-col" data-label="Share of Invoiced">
                    {row.share && (
                      <span className="hn-share-wrap">
                        <span className="hn-share-track" aria-hidden="true"><i style={{ width: `${row.share.width}%` }} /></span>
                        <span className="hn-share-value">{row.share.text}</span>
                      </span>
                    )}
                  </td>
                )];
              })}
            </tr>
          ))}
        </tbody>
        {eur && (
          <tfoot>
            <tr>
              <th scope="row">All {ordered.length} {ordered.length === 1 ? 'company' : 'companies'} in EUR</th>
              {figures.flatMap(({ figure, result }) => {
                const cell = (
                  <td key={figure.key} data-label={figure.label}>
                    <TotalCell figure={figure} result={result} exactFirst={exactFirst} preferences={preferences} />
                  </td>
                );
                if (figure.key !== 'invoiced') return [cell];
                return [cell, (
                  <td key="share" className="hn-share-col" data-label="Share of Invoiced">
                    {totalShare && <span className="hn-share-value">{totalShare.text}</span>}
                  </td>
                )];
              })}
            </tr>
          </tfoot>
        )}
      </table>
      <ShortListToggle total={ordered.length} expanded={expanded} onChange={onExpanded} />
      <p className="hn-text">{eur
        ? `${more ? `8 of ${ordered.length} shown. The last line covers all ${ordered.length}. ` : ''}`
          + 'EUR amounts. An incomplete company is not ranked among the complete ones. Trade between group companies is not removed.'
        : 'No line for all companies: different currencies are not added.'}</p>
    </section>
  );
}
