// The Open Commitment chart in group currency EUR: the server's company and category figures, as bars on one scale,
// since all are EUR. Companies stand in code order, so one with lines without a rate is not ranked among complete ones.
import { useEffect, useState } from 'react';
import { json } from '../../api.js';
import { eurGroupAmount } from '../../eur-figures.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { isVersionChangedFailure } from '../../service-state.js';
import { noStop } from '../../sentence.js';
import { absolute, parseAmountUnits, percentWidth } from './bars.js';

const SERVICE = 'odata/v4/open-commitment/';
const PAGE_SIZE = 200;

const chartUrl = (companies, version, rateType) => `${SERVICE}GroupsEur?companies=${encodeURIComponent(companies)}`
  + `&expected_version=${version}&expected_rate_type=${encodeURIComponent(rateType)}`
  + `&$orderby=company_code,category&$top=${PAGE_SIZE}&$skip=0`;

function byCompany(rows) {
  const series = new Map();
  for (const row of rows) {
    if (!series.has(row.company_code)) series.set(row.company_code, []);
    series.get(row.company_code).push(row);
  }
  return [...series];
}

export default function EurChart({
  companies, version, rateType, preferences, onReload, onRateChanged, onVersionChanged, onPick,
}) {
  const [answer, setAnswer] = useState({ rows: null, error: null });
  useEffect(() => {
    const controller = new AbortController();
    json(chartUrl(companies, version, rateType), { signal: controller.signal })
      .then((body) => {
        const rows = Array.isArray(body?.value) ? body.value : [];
        if (rows.some((row) => row.version !== version)) {
          throw Object.assign(new Error('The data version changed'), { code: 'VersionChanged' });
        }
        if (!controller.signal.aborted) setAnswer({ rows, error: null });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.code === 'RateTypeChanged') onRateChanged();
        else if (isVersionChangedFailure(error)) onVersionChanged?.();
        else setAnswer({ rows: null, error });
      });
    return () => controller.abort();
  }, []);

  const { rows, error } = answer;
  if (error) {
    return <ReportStatePanel state="error" reason={`The chart in EUR could not be drawn: ${noStop(error.message)}.`}
      onRetry={onReload} retryLabel="Refresh report" />;
  }
  if (!rows?.length) return null;

  const more = rows.length === PAGE_SIZE;
  const series = byCompany(rows);
  // The last company of a full page may go on in the next one.
  if (more) series.pop();
  const units = (row) => (row.amount_eur === null || row.amount_eur === undefined ? null : parseAmountUnits(row.amount_eur));
  const maximum = series.flatMap(([, items]) => items).map(units).filter((value) => value !== null)
    .reduce((largest, value) => (absolute(value) > largest ? absolute(value) : largest), 0n);

  return (
    <section className="open-commitment-chart" aria-label="Open commitment chart in EUR">
      <h2 className="open-commitment-chart-title">Open commitment by company, EUR</h2>
      <div className="legend open-commitment-chart-legend" aria-label="Bar colours">
        <div><span className="dot" aria-hidden="true" />Open commitment</div>
        <div><span className="dot" aria-hidden="true" />Negative amount</div>
      </div>
      <p className="open-commitment-chart-note">All bars share one scale in EUR. Companies are in code order, not ranked. A figure marked incomplete draws the converted part only.</p>
      {more && <p className="open-commitment-chart-note">The chart holds the first companies only; the Rows tab has them all.</p>}
      <div className="open-commitment-chart-series-list">
        {series.map(([company, items]) => (
          <figure className="open-commitment-chart-series" key={company}>
            <figcaption>{company} · EUR</figcaption>
            <ul>{items.map((row) => {
              const value = units(row);
              return (
                <li className="open-commitment-chart-row" key={row.category}>
                  <span className="open-commitment-chart-category">{row.category}</span>
                  <button type="button" className="open-commitment-chart-bar-button"
                    aria-label={`Show rows: ${company}, category ${row.category}`}
                    onClick={() => onPick(company, row.category)}>
                    <span className="open-commitment-chart-track" aria-hidden="true">
                      {value !== null && (
                        <span className={`open-commitment-chart-bar${value < 0n ? ' negative' : ''}`}
                          style={{ width: percentWidth(value, maximum), minWidth: value === 0n ? '0px' : '1px' }} />
                      )}
                    </span>
                  </button>
                  <span className="open-commitment-chart-amount">{eurGroupAmount(row, preferences)}</span>
                </li>
              );
            })}</ul>
          </figure>
        ))}
      </div>
    </section>
  );
}
