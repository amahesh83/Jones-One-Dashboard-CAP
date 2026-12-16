// The report scope picker: company checkboxes and an optional complete
// posting-date range. Nothing is pre-selected; "All companies I can access"
// is an explicit choice (ui-revamp-v2 rule 8).
import { useState } from 'react';

export function CompanyPicker({ companies, view, onApply }) {
  const [chosen, setChosen] = useState(view?.companies && view.companies !== 'all' ? view.companies.split(',') : []);
  const [all, setAll] = useState(view?.companies === 'all');
  const [from, setFrom] = useState(view?.from ?? '');
  const [to, setTo] = useState(view?.to ?? '');
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? companies.filter((company) =>
        company.code.toLowerCase().includes(needle) || (company.name ?? '').toLowerCase().includes(needle))
    : companies;
  const toggle = (code) => setChosen((now) => (now.includes(code) ? now.filter((c) => c !== code) : [...now, code]));
  const submit = (event) => {
    event.preventDefault();
    onApply({ companies: all ? 'all' : chosen.join(','), from, to });
  };

  return (
    <form className="scope-form" onSubmit={submit} aria-label="Report scope">
      <fieldset className="company-options">
        <legend>Company codes</legend>
        <label className="scope-option all-option">
          <input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />
          <span>All companies I can access</span>
        </label>
        <label className="company-search">Search companies
          <input aria-label="Search companies" type="search" value={query}
            onChange={(event) => setQuery(event.target.value)} />
        </label>
        {visible.length ? (
        <div className="company-list">
          {visible.map((company) => (
            <label className="scope-option" key={company.code}>
              <input type="checkbox" disabled={all} checked={all || chosen.includes(company.code)}
                onChange={() => toggle(company.code)} />
              <span>{company.code}{company.name ? ` · ${company.name}` : ''}</span>
            </label>
          ))}
        </div>
        ) : <p className="company-search-empty">No matching companies</p>}
      </fieldset>
      <fieldset className="date-options">
        <legend>Posting date</legend>
        <label>From <input aria-label="Posted from" type="date" value={from}
          required={!!to} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>To <input aria-label="Posted to" type="date" value={to}
          required={!!from} onChange={(event) => setTo(event.target.value)} /></label>
      </fieldset>
      <button className="button button-primary apply-scope" type="submit" disabled={!all && !chosen.length}>
        Show <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}
