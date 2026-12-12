// The screen: a banner, the company picker, and one section for each page found under pages/.
// The picker chooses what every page shows; each page asks the service itself.
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { json } from './api.js';

function CompanyPicker({ companies, onShow }) {
  const [chosen, setChosen] = useState([]);
  const [all, setAll] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const toggle = (code) => setChosen((now) => (now.includes(code) ? now.filter((c) => c !== code) : [...now, code]));
  const submit = (event) => {
    event.preventDefault();
    onShow({ companies: all ? 'all' : chosen.join(','), from, to });
  };
  return (
    <form onSubmit={submit}>
      <fieldset>
        <legend>Companies</legend>
        <label><input type="checkbox" checked={all} onChange={() => setAll(!all)} /> All companies I can access</label>
        {companies.map((company) => (
          <label key={company.code}>
            <input type="checkbox" disabled={all} checked={all || chosen.includes(company.code)}
              onChange={() => toggle(company.code)} />{' '}
            {company.code}{company.name ? ` ${company.name}` : ''}
          </label>
        ))}
      </fieldset>
      <label>Posted from <input type="date" value={from} required={!!to} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>to <input type="date" value={to} required={!!from} onChange={(e) => setTo(e.target.value)} /></label>
      <button type="submit" disabled={!all && !chosen.length}>Show</button>
    </form>
  );
}

function App({ pages }) {
  const [companies, setCompanies] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  // Each Show starts every page afresh, also when the choice is the same as before.
  const [run, setRun] = useState(0);

  useEffect(() => { json('odata/v4/companies/myCompanies()').then((r) => setCompanies(r.value), setError); }, []);

  return (
    <>
      <header>
        <h1>Jones One Dashboard</h1>
        <p>Unaudited management information</p>
      </header>
      <main>
        {error && <p role="alert">{error.message}</p>}
        {companies && <CompanyPicker companies={companies} onShow={(next) => { setView(next); setRun((n) => n + 1); }} />}
        {view && pages.map(({ id, Page }) => <Page key={`${id} ${run}`} view={view} />)}
      </main>
    </>
  );
}

export function start(pages) {
  createRoot(document.getElementById('app')).render(<App pages={[...pages].sort((a, b) => a.order - b.order)} />);
}