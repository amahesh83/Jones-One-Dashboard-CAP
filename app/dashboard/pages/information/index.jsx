import { useEffect, useState } from 'react';
import { NUMBER_FORMAT_DEFAULTS } from '../../number-format.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import styles from './styles.js';
import { dated } from '../../date-format.js';
import { noStop } from '../../sentence.js';

// Reference worked examples are literal numbers at the source precision, so
// they use the shared exact formatter with original precision kept on screen.
const EXACT_EXAMPLE_PREFERENCES = Object.freeze({
  ...NUMBER_FORMAT_DEFAULTS,
  decimalPlaces: 'original',
});

const SERVICES = [
  { key: 'measures', url: 'odata/v4/information/measures()', title: 'Measure definitions' },
  { key: 'examples', url: 'odata/v4/information/examples()', title: 'Worked examples' },
  { key: 'currency', url: 'odata/v4/information/currencyPolicy()', title: 'Currency policy' },
];

function unavailable(value) {
  return value === null || value === undefined || value === '' ? 'Not available' : String(value);
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8)
    : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function useService(url, list) {
  const [state, setState] = useState({ loading: true, value: null, error: null });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, value: null, error: null });
    fetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error?.message ?? `Request failed (${response.status})`);
      }
      const result = await response.json();
      if (list && !Array.isArray(result.value)) throw new Error('The service returned an invalid list.');
      if (!list && (!result || typeof result !== 'object' || Array.isArray(result))) throw new Error('The service returned an invalid policy.');
      return list ? result.value : result;
    }).then((value) => { if (!controller.signal.aborted) setState({ loading: false, value, error: null }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ loading: false, value: null, error }); });
    return () => controller.abort();
  }, [url, list, retry]);
  return { ...state, retry: () => setRetry((value) => value + 1) };
}

function ServiceSection({ service, children, empty }) {
  const result = useService(service.url, service.key !== 'currency');
  return (
    <section className="information-section panel" aria-labelledby={`information-${service.key}`}>
      <h2 id={`information-${service.key}`}>{service.title}</h2>
      {result.loading && <ReportStatePanel state="loading" skeleton="panel" />}
      {result.error && (
        <ReportStatePanel
          state="error"
          reason={`${service.title} could not be loaded: ${noStop(result.error.message)}.`}
          onRetry={result.retry}
          retryLabel="Retry"
        />
      )}
      {!result.loading && !result.error && service.key !== 'currency' && result.value.length === 0 && (
        <ReportStatePanel state="empty" reason={empty} />
      )}
      {!result.loading && !result.error && (service.key === 'currency' || result.value.length > 0) && children(result.value)}
    </section>
  );
}

function measureAnchor(row) {
  return `information-measure-${String(row.sheet ?? 'measure').replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
}

function MeasureList({ rows }) {
  return <div className="information-measures">{rows.map((row) => (
    <article className="information-measure" id={measureAnchor(row)} key={row.sheet}>
      <div className="information-measure-title"><h3 tabIndex={-1}>{row.title}</h3><code>{row.sheet}</code></div>
      <p className="information-status">{row.status}</p>
      <p>{row.definition}</p>
      {row.tooltip && <p className="information-tooltip"><strong>In brief:</strong> {row.tooltip}</p>}
      <dl className="information-asof">
        <div><dt>Live version</dt><dd>{unavailable(row.live_version)}</dd></div>
        <div><dt>Live since</dt><dd>{unavailable(dated(row.live_since))}</dd></div>
        <div><dt>Data loaded at</dt><dd>{unavailable(dated(row.loaded_at))}</dd></div>
      </dl>
    </article>
  ))}</div>;
}

function MeasuresSection({ empty }) {
  const service = SERVICES[0];
  const result = useService(service.url, true);
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const rows = result.value ?? [];
  const visible = rows.filter((row) => !needle || [row.title, row.sheet, row.status, row.definition, row.tooltip]
    .some((field) => typeof field === 'string' && field.toLocaleLowerCase().includes(needle)));
  function jumpToMeasure(row) {
    const card = document.getElementById(measureAnchor(row));
    if (!card) return;
    card.scrollIntoView({ block: 'start' });
    card.querySelector('h3')?.focus({ preventScroll: true });
  }
  return (
    <section className="information-section panel" aria-labelledby={`information-${service.key}`}>
      <h2 id={`information-${service.key}`}>{service.title}</h2>
      {result.loading && <ReportStatePanel state="loading" skeleton="panel" />}
      {result.error && (
        <ReportStatePanel
          state="error"
          reason={`${service.title} could not be loaded: ${noStop(result.error.message)}.`}
          onRetry={result.retry}
          retryLabel="Retry"
        />
      )}
      {!result.loading && !result.error && rows.length === 0 && (
        <ReportStatePanel state="empty" reason={empty} />
      )}
      {!result.loading && !result.error && rows.length > 0 && <>
        <div className="information-index">
          <div className="information-search">
            <label htmlFor="information-measure-search">Search measures</label>
            <input id="information-measure-search" type="search" value={query} placeholder="Search by title or definition" onChange={(event) => setQuery(event.target.value)} />
          </div>
          {visible.length > 0 && (
            <nav aria-label="Measure index"><ul className="information-index-list">{visible.map((row) => (
              <li key={row.sheet}><button type="button" onClick={() => jumpToMeasure(row)}>{row.title}</button></li>
            ))}</ul></nav>
          )}
        </div>
        {visible.length === 0 && <p role="status">No measures match that search.</p>}
        <MeasureList rows={visible} />
      </>}
    </section>
  );
}

function ExampleList({ rows }) {
  return <div className="information-examples">{rows.map((example) => (
    <details className="information-example" key={example.id}>
      <summary><h3>{example.title}</h3></summary>
      <p>{example.intro}</p>
      <p className="information-synthetic">Invented company {example.company} · synthetic example</p>
      <div className="information-table-wrap" role="region" aria-label={`${example.title} input lines`} tabIndex="0" onKeyDown={scrollTable}>
        <table><caption>Input lines returned by the Information service</caption><thead><tr>
          <th scope="col">Document</th><th scope="col">Date</th><th scope="col">What</th><th scope="col">Origin</th><th scope="col">Amount</th><th scope="col">Currency</th>
        </tr></thead><tbody>{example.lines.map((line, index) => <tr key={`${line.document}-${index}`}>
          <th scope="row">{line.document}</th><td>{dated(line.date)}</td><td>{line.what}</td><td>{line.origin}</td>
          <td><ReportNumber value={line.amount} role="amount" iso={line.currency} preferences={EXACT_EXAMPLE_PREFERENCES} label="Input amount" /></td>
          <td>{line.currency}</td>
        </tr>)}</tbody></table>
      </div>
      <div className="information-table-wrap" role="region" aria-label={`${example.title} supplied results`} tabIndex="0" onKeyDown={scrollTable}>
        <table><caption>Supplied results, shown without front-end recalculation</caption><thead><tr>
          <th scope="col">Result</th><th scope="col">Basis</th><th scope="col">Origin</th><th scope="col">Currency</th><th scope="col">Exact result</th>
        </tr></thead><tbody>{example.results.map((result, index) => <tr key={`${result.label}-${index}`}>
          <th scope="row">{result.label}</th><td>{result.basis}</td><td>{result.origin}</td><td>{result.currency}</td>
          <td><ReportNumber value={result.total} role="amount" iso={result.currency} basis={result.basis} preferences={EXACT_EXAMPLE_PREFERENCES} label="Exact result" /></td>
        </tr>)}</tbody></table>
      </div>
      <p className="information-example-note">{example.note}</p>
    </details>
  ))}</div>;
}

function CurrencyPolicy({ policy }) {
  return <>
    <p><strong>EUR view:</strong> {policy.eur_view_on === true ? 'On' : policy.eur_view_on === false ? 'Off' : 'Not available'}</p>
    <h3>In force</h3><p>{unavailable(policy.in_force)}</p>
    <h3>Planned</h3><p>{unavailable(policy.planned)}</p>
  </>;
}

function Page() {
  return <>
    <style>{styles}</style>
    <section className="information-page" aria-label="Information reference">
      <p className="information-eyebrow">Reference</p>
      <h2 className="information-question">How is each figure defined and counted?</h2>
      <p className="information-intro">Measure definitions, worked examples and the currency policy — how every figure is counted.</p>
      <p className="information-scope">This page is global. Dashboard company and date selections do not apply.</p>
      <p className="information-synthetic">Reference information · measure statuses come from the generated measure catalogue (docs/measures) and are not SAP or Finance certification</p>
      <ServiceSection service={SERVICES[2]} empty="">
        {(policy) => <CurrencyPolicy policy={policy} />}
      </ServiceSection>
      <MeasuresSection empty="No measure definitions were returned. Definitions, publication versions and data times are unknown." />
      <ServiceSection service={SERVICES[1]} empty="No worked examples were returned. No examples have been invented in the page.">
        {(rows) => <ExampleList rows={rows} />}
      </ServiceSection>
    </section>
  </>;
}

export default { id: 'information', title: 'Information', order: 0, scopeFree: true, area: null, kind: 'reference', Page };
