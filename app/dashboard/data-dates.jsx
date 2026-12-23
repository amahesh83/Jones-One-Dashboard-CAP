// AUD-08: says what dates the figures on a report: which date each measure goes
// by, what that covers, when it was published and loaded, and where the load came
// from. Everything is read from information/dating; nothing is worked out here
// beyond saying when the measures shown are not from one load. A date is shown
// only when it belongs to the version of the figures that were last read.
import { useEffect, useState } from 'react';
import { json, text } from './api.js';
import { subscribeODataReads } from './request-guard.js';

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

// A measure is read from the service of the same name. Its answers carry the
// version they came from, at the top or on each row.
export const measureOfUrl = (url) => /odata\/v4\/([a-z-]+)\//.exec(url)?.[1] ?? '';

export function versionOf(body) {
  const version = Number(body?.version ?? body?.value?.[0]?.version);
  return Number.isInteger(version) && version > 0 ? version : null;
}

// For each measure, the version of the figures last read for it.
function useFigureVersions(measures) {
  const [versions, setVersions] = useState({});
  useEffect(() => {
    if (!measures) return undefined;
    let open = true;
    const stop = subscribeODataReads((url, body) => {
      const measure = measureOfUrl(url);
      if (!measures.includes(measure)) return;
      body.then((answer) => {
        const version = versionOf(answer);
        if (!open || !version) return;
        setVersions((seen) => (seen[measure] === version ? seen : { ...seen, [measure]: version }));
      });
    });
    return () => { open = false; stop(); };
  }, [measures]);
  return versions;
}

// Reads the dates once there are figures to date, and again whenever a version on
// screen changes.
function useDating(companies, versions) {
  const [answer, setAnswer] = useState(null);
  const seen = Object.entries(versions).map((entry) => entry.join(':')).sort().join(',');
  useEffect(() => {
    if (!companies || !seen) return undefined;
    const controller = new AbortController();
    json(`odata/v4/information/dating(companies=${text(companies)})`, { signal: controller.signal })
      .then((body) => setAnswer({ companies, rows: Array.isArray(body?.measures) ? body.measures : [] }))
      .catch((error) => {
        if (error?.name !== 'AbortError') setAnswer({ companies, failed: true });
      });
    return () => controller.abort();
  }, [companies, seen]);
  return answer?.companies === companies ? answer : null;
}

export function DataDates({ pageId, companies }) {
  const measures = PAGE_MEASURES[pageId];
  const versions = useFigureVersions(measures);
  const answer = useDating(measures ? companies : null, versions);
  if (!answer) return null;
  const unavailable = <p className="data-dates muted">Data dates are not available.</p>;
  if (answer.failed) return unavailable;
  const rows = answer.rows.filter((row) => measures.includes(row.measure));
  if (!rows.length) return null;
  const onScreen = (row) => versions[row.measure] === Number(row.version);
  const matched = rows.filter(onScreen);
  if (!matched.length) return unavailable;
  const mixed = fromDifferentLoads(matched);
  let summary = 'Data dates';
  if (mixed) summary = 'Data dates: these figures come from different loads';
  else if (rows.length === 1) {
    const only = describeDating(rows[0]);
    summary = `Data dates: ${[only.basis, only.dates].filter(Boolean).join(' ')}, published ${only.published}`;
  }
  return <details className="data-dates">
    <summary>{summary}</summary>
    <ul>
      {rows.map((row) => {
        const line = describeDating(row);
        return <li key={row.measure}>
          <strong>{line.measure}</strong>: {onScreen(row)
            ? `${[line.basis, line.dates].filter(Boolean).join(' ')}; published ${line.published}; loaded ${line.loaded}; source ${line.source}.`
            : 'dates are not available.'}
        </li>;
      })}
    </ul>
    <p>For the chosen companies, before any date filter. A range is the first and last dated record, not a promise that every day between is complete.</p>
  </details>;
}
