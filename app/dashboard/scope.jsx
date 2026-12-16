// The report scope picker: company checkboxes and an optional complete
// posting-date range. Nothing is pre-selected; "All companies I can access"
// is an explicit choice (ui-revamp-v2 rule 8).
import { useState } from 'react';

export function CompanyPicker({ companies, view, onApply }) {
  const [chosen, setChosen] = useState(view?.companies && view.companies !== 'all' ? view.companies.split(',') : []);
  const [all, setAll] = useState(view?.companies === 'all');
  const [from, setFrom] = useState(view?.from ?? '');
  const [to, setTo] = useState(view?.to ?? '');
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
        <div className="company-list">
          {companies.map((company) => (
            <label className="scope-option" key={company.code}>
              <input type="checkbox" disabled={all} checked={all || chosen.includes(company.code)}
                onChange={() => toggle(company.code)} />
              <span>{company.code}{company.name ? ` · ${company.name}` : ''}</span>
            </label>
          ))}
        </div>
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
