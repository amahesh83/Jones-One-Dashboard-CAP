// The companies of the new Home, when several are chosen: a table, and cards on a phone. Company currency only, so
// there is no line for all companies and no share.
import { useState } from 'react';
import { ShortListToggle, shortList } from '../short-list.jsx';
import { figureView, orderCompanies } from './model.js';
import { moneyText } from './money.js';

const WORDS = { unpublished: 'Not published', 'no-invoices': 'No invoices' };

function Cell({ result, label, exactFirst, preferences }) {
  if (result.kind === 'loading') return <span className="hn-wait small" aria-hidden="true" />;
  if (result.kind === 'amounts') {
    const [row] = result.amounts;
    return <span title={moneyText(row, preferences, 'exact')}>{moneyText(row, preferences, exactFirst ? 'exact' : 'compact')}</span>;
  }
  if (WORDS[result.kind]) return <span className="hn-muted">{WORDS[result.kind]}</span>;
  // The column heading says once what went wrong; a cell only shows that it has no figure.
  const reason = result.kind === 'no-amounts' ? 'No amounts in this period' : `${label} could not be loaded`;
  return (
    <span className="hn-muted" title={reason}>
      <span aria-hidden="true">–</span><span className="visually-hidden">{reason}</span>
    </span>
  );
}

export function Companies({ figures, companies, exactFirst, preferences, onSelectCompany }) {
  const [sort, setSort] = useState('invoiced');
  const [expanded, setExpanded] = useState(false);
  const rows = companies.map((company) => ({
    code: company.code,
    name: company.name || company.code,
    currency: company.currency,
    cells: Object.fromEntries(figures.map(({ figure, state }) => [figure.key, figureView(state, [company.code])])),
  }));
  const ordered = orderCompanies(rows, sort);
  const shown = expanded ? ordered : shortList(ordered);
  const open = (code) => {
    onSelectCompany(code);
    globalThis.scrollTo?.(0, 0);
  };
  return (
    <section className="hn-panel hn-companies" aria-label="Companies">
      <div className="hn-panel-head">
        <h2>Companies</h2>
        <label className="hn-sort">Sort
          <select aria-label="Sort companies" value={sort} onChange={(event) => setSort(event.target.value)}>
            {figures.map(({ figure }) => <option key={figure.key} value={figure.key}>{figure.label}</option>)}
            <option value="code">Company code</option>
          </select>
        </label>
      </div>
      <table className="hn-table">
        <thead>
          <tr>
            <th scope="col">Company</th>
            {figures.map(({ figure, result, retry, when }) => (
              <th scope="col" key={figure.key} aria-sort={sort === figure.key ? 'descending' : undefined}>
                <button type="button" className="hn-column" onClick={() => setSort(figure.key)}>{figure.label}</button>
                <small>{when}</small>
                {(result.kind === 'error' || result.kind === 'stale') && (
                  <small>
                    {result.kind === 'stale' ? 'Data was updated. ' : `${figure.label} could not be loaded `}
                    <button type="button" className="hn-link" onClick={retry}>{result.kind === 'stale' ? 'Refresh' : 'Try again'}</button>
                  </small>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={row.code} data-company={row.code}>
              <th scope="row">
                <button type="button" className="hn-company" onClick={() => open(row.code)}>
                  <b>{row.name}</b>
                  <small>{[row.code, row.currency].filter(Boolean).join(' · ')}</small>
                </button>
              </th>
              {figures.map(({ figure }) => (
                <td key={figure.key} data-label={figure.label}>
                  <Cell result={row.cells[figure.key]} label={figure.label} exactFirst={exactFirst} preferences={preferences} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ShortListToggle total={ordered.length} expanded={expanded} onChange={setExpanded} />
      <p className="hn-text">No line for all companies: different currencies are not added.</p>
    </section>
  );
}
