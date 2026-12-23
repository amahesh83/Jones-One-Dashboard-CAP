// AUD-08: says what dates the figures on a report: which date each measure goes
// by, what that covers, when it was published and loaded, and where the load came
// from. Everything is read from information/dating; nothing is worked out here
// beyond saying when the measures shown are not from one load.
import { useEffect, useState } from 'react';
import { json, text } from './api.js';

export const PAGE_MEASURES = {
  invoiced: ['invoiced'],
  'invoiced-by-company': ['invoiced'],
  'supplier-classes': ['invoiced'],
  paid: ['paid'],
  committed: ['committed'],
  received: ['received'],
  people: ['people'],
  timing: ['invoice-timing'],
  'payables-ageing': ['payables-ageing'],
  'commitment-ageing': ['commitment-ageing'],
  'open-commitment': ['open-commitment'],
  'po-counts': ['po-counts'],
  'supplier-po-counts': ['po-counts'],
  'po-overview': ['po-counts', 'open-commitment', 'commitment-ageing', 'lifecycle'],
  'down-payment-summary': ['down-payment-chains'],
  'dpc-chain-list': ['down-payment-chains'],
  'fiscal-trend': ['fiscal-periods'],
  allocation: ['allocation'],
};

const MEASURE_NAMES = {
  invoiced: 'Invoiced', paid: 'Paid', committed: 'Committed', received: 'Received', people: 'People',
  'invoice-timing': 'Invoice timing', 'payables-ageing': 'Payables ageing',
  'commitment-ageing': 'Commitment ageing', 'open-commitment': 'Open commitment', 'po-counts': 'PO counts',
  lifecycle: 'PO lifecycle', 'down-payment-chains': 'Down payments', 'fiscal-periods': 'Monthly periods',
  allocation: 'Allocation',
};

const day = (value) => (typeof value === 'string' ? value.slice(0, 10) : '');

export function describeDating(row) {
  let dates = 'no date stored';
  if (row.effective_date) dates = `as of ${row.effective_date}`;
  else if (row.covered_from && row.covered_to) dates = `${row.covered_from} to ${row.covered_to}`;
  return {
    measure: MEASURE_NAMES[row.measure] ?? row.measure,
    // A snapshot already reads "as of"; repeating "as-of date" says nothing more.
    basis: !row.effective_date && row.covered_from ? row.date_basis : '',
    dates,
    published: day(row.published_at) || 'not available',
    loaded: day(row.loaded_at) || 'not available',
    source: row.source === 'synthetic' ? 'synthetic practice data' : row.source || 'not available',
  };
}

export const fromDifferentLoads = (rows) => new Set(rows.map((row) => row.loaded_at)).size > 1;

function useDating(measures, companies) {
  const [answer, setAnswer] = useState(null);
  const wanted = Boolean(measures && companies);
  const key = wanted ? companies : '';
  useEffect(() => {
    setAnswer(null);
    if (!key) return undefined;
    const controller = new AbortController();
    json(`odata/v4/information/dating(companies=${text(key)})`, { signal: controller.signal })
      .then((body) => setAnswer({ key, rows: Array.isArray(body?.measures) ? body.measures : [] }))
      .catch((error) => {
        if (error?.name !== 'AbortError') setAnswer({ key, failed: true });
      });
    return () => controller.abort();
  }, [key]);
  return answer?.key === key ? answer : null;
}

export function DataDates({ pageId, companies }) {
  const measures = PAGE_MEASURES[pageId];
  const answer = useDating(measures, companies);
  if (!answer) return null;
  if (answer.failed) return <p className="data-dates muted">Data dates are not available.</p>;
  const rows = answer.rows.filter((row) => measures.includes(row.measure));
  if (!rows.length) return null;
  const lines = rows.map(describeDating);
  const mixed = fromDifferentLoads(rows);
  let summary = 'Data dates';
  if (mixed) summary = 'Data dates: these figures come from different loads';
  else if (lines.length === 1) {
    const [only] = lines;
    summary = `Data dates: ${[only.basis, only.dates].filter(Boolean).join(' ')}, published ${only.published}`;
  }
  return <details className="data-dates">
    <summary>{summary}</summary>
    <ul>
      {lines.map((line) => <li key={line.measure}>
        <strong>{line.measure}</strong>: {[line.basis, line.dates].filter(Boolean).join(' ')}; published {line.published}; loaded {line.loaded}; source {line.source}.
      </li>)}
    </ul>
    <p>For the chosen companies, before any date filter. A range is the first and last dated record, not a promise that every day between is complete.</p>
  </details>;
}
