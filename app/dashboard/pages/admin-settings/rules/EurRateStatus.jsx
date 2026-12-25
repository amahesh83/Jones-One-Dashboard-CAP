// What a rate type would give, shown under the rate type choice before it is saved (decisions 37 and 38): the live
// reports ready, incomplete or held back for each type, and every missing rate. The server's counts, no amounts.
import { useEffect, useState } from 'react';
import { json } from '../../../api.js';
import { datedText } from '../../../date-format.js';
import { eurTableStyles } from '../../../eur-figures.jsx';
import { noStop } from '../../../sentence.js';

const REPORTS = {
  allocation: 'Allocation', 'commitment-ageing': 'Commitment Ageing', committed: 'Committed',
  'down-payment-chains': 'Down Payment Chains', 'fiscal-periods': 'Fiscal periods', 'incomplete-origin': 'Incomplete origin',
  intercompany: 'Intercompany', invoiced: 'Invoiced', lifecycle: 'Order statuses', 'open-commitment': 'Open Commitment',
  paid: 'Paid', 'payables-ageing': 'Payables Ageing', people: 'People', received: 'Received',
};
const REASONS = {
  no_rate: 'No rate', rate_too_old: 'The rate is too old', first_rate_later: 'The first rate is from a later date',
  only_from_eur: 'Only a rate from EUR exists', no_factors: 'No rate factors', rate_zero: 'The rate is zero',
  unreadable: 'The rate cannot be read', no_payment: 'No payment date to take a rate at',
};
const STATES = { ready: 'Ready', incomplete: 'Incomplete', failed: 'Held back' };

const report = (id) => REPORTS[id] ?? id;
const counted = (number, word) => `${number} ${number === 1 ? word : `${word}s`}`;
const reasonText = (gap) => `${REASONS[gap.reason] ?? gap.reason}${gap.first_rate ? ` (from ${datedText(gap.first_rate)})` : ''}`;

// What saving the chosen type would mean, in one sentence.
function meaning(type, counts) {
  if (!counts) return null;
  const { ready, incomplete, failed } = counts;
  if (!ready && !incomplete && !failed) return `No report has EUR figures for ${type} yet.`;
  if (!incomplete && !failed) return `With ${type}, every report with EUR figures is ready.`;
  const parts = [
    incomplete ? `${counted(incomplete, 'report')} would be incomplete` : null,
    failed ? `${counted(failed, 'report')} would be held back` : null,
  ].filter(Boolean);
  return `With ${type}, ${parts.join(' and ')}. You can still save this choice.`;
}

// `saved` is the stored setting: the states are read again when it changes, so the type in use is never an old one.
export default function EurRateStatus({ chosen, saved }) {
  const [run, setRun] = useState(0);
  const [state, setState] = useState({ data: null, error: null });
  useEffect(() => {
    const controller = new AbortController();
    setState({ data: null, error: null });
    json('odata/v4/settings/eurStatus()', { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data?.rate_types)) throw new Error('The service returned no report states');
        if (!controller.signal.aborted) setState({ data, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ data: null, error });
      });
    return () => controller.abort();
  }, [run, saved]);

  const { data, error } = state;
  if (error) {
    return (
      <p role="alert" className="admin-setting-action-error">
        Ready reports and missing rates could not be read: {noStop(error.message)}. The rate type can still be changed.{' '}
        <button type="button" className="btn" onClick={() => setRun((value) => value + 1)}>Read again</button>
      </p>
    );
  }
  if (!data) return <p role="status">Checking which reports are ready…</p>;

  const notReady = (data.reports ?? []).filter((row) => row.rate_type === chosen && row.state !== 'ready');
  const missing = data.missing ?? [];
  return (
    <div className="admin-eur-status">
      <style>{eurTableStyles}{'.admin-eur-status .why { min-width: 16em; }'}</style>
      <div className="eur-table-wrap" role="region" aria-label="Reports by rate type" tabIndex={0}>
        <table className="plain-table eur-table">
          <thead>
            <tr>
              <th scope="col">Rate type</th><th scope="col" className="amount">Ready</th>
              <th scope="col" className="amount">Incomplete</th><th scope="col" className="amount">Held back</th>
            </tr>
          </thead>
          <tbody>
            {data.rate_types.map((row) => (
              <tr key={row.rate_type}>
                <th scope="row">{row.rate_type}{row.rate_type === data.rate_type ? ' (in use)' : ''}</th>
                <td className="amount">{row.ready}</td><td className="amount">{row.incomplete}</td><td className="amount">{row.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p role="status">{meaning(chosen, data.rate_types.find((row) => row.rate_type === chosen))}</p>
      {notReady.length > 0 && (
        <ul aria-label={`Reports not ready with ${chosen}`}>
          {notReady.map((row) => (
            <li key={row.report}>{report(row.report)}: {STATES[row.state] ?? row.state}{row.reason ? `, ${row.reason}` : ''}</li>
          ))}
        </ul>
      )}
      {missing.length === 0 ? <p>No missing rates are recorded.</p> : (
        <details>
          <summary>Missing rates ({missing.length})</summary>
          <div className="eur-table-wrap" role="region" aria-label="Missing rates" tabIndex={0}>
            <table className="plain-table eur-table">
              <thead>
                <tr>
                  <th scope="col">Rate type</th><th scope="col">Currency</th><th scope="col" className="why">Why</th>
                  <th scope="col">First month</th><th scope="col">Last month</th><th scope="col">Reports</th>
                  <th scope="col">Companies</th><th scope="col" className="amount">Lines</th>
                </tr>
              </thead>
              <tbody>
                {missing.map((gap) => (
                  <tr key={`${gap.rate_type}|${gap.currency}|${gap.reason}`}>
                    <th scope="row">{gap.rate_type}</th><td>{gap.currency}</td><td className="why">{reasonText(gap)}</td>
                    <td>{gap.first_month}</td><td>{gap.last_month}</td>
                    <td>{(gap.reports ?? []).map(report).join(', ')}</td>
                    <td>{(gap.companies ?? []).join(', ')}</td><td className="amount">{gap.lines}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
