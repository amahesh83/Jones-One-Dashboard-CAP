// Down Payment Chains in group currency EUR (decision 37): the server's eight figures for each company and over the
// chosen companies, with its export, the rate type and date rule, and its reasons when it has none. Nothing is converted
// or added here.
import { useState } from 'react';
import { request, save, text } from '../../api.js';
import {
  EurCell, EurCompanies, EurFigure, eurReason, eurRefused, eurTableStyles, usedTypes,
} from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { noStop } from '../../sentence.js';
import { DPC_ACTIVITY_LABEL, DPC_NOT_CLOSING, MEASURES } from './present.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/down-payment-chains/';
const DEFINITION = `${DPC_ACTIVITY_LABEL}, ${DPC_NOT_CLOSING}, in group currency EUR.`;
const VALUATION = 'The server converts each chain from its document currency to EUR at the rate of the period end, and adds '
  + 'the chains up by company. A company with chains without a rate has no total: its figures are marked incomplete.';
const NO_CHAINS = 'No chains were returned for this company scope. Amounts are unknown, not zero.';

// The same read is how the company-currency page learns whether EUR can be chosen.
export const eurTotalsUrl = (view) => `${SERVICE}totalsEur(companies=${text(view.companies)})`;

const companyLabel = (code) => code || 'All chosen companies';

function Figures({ figures, preferences }) {
  return (
    <div className="eur-table-wrap" role="region" aria-label="Chain figures in EUR" tabIndex={0}>
      <table className="plain-table eur-table">
        <thead>
          <tr>
            <th scope="col">Company</th>
            {MEASURES.map(([key, label]) => <th scope="col" className="amount" key={key}>{label}, EUR</th>)}
            <th scope="col" className="amount">Chains</th>
            <th scope="col" className="amount">Without a rate</th>
          </tr>
        </thead>
        <tbody>
          {figures.map((row) => (
            <tr key={row.company_code}>
              <th scope="row">{companyLabel(row.company_code)}</th>
              {MEASURES.map(([key]) => (
                <td className="amount" key={key}>
                  <EurCell cell={{ state: row.state, total: row[key] }} preferences={preferences} />
                </td>
              ))}
              <td className="amount">{row.lines}</td>
              <td className="amount">{row.lines_without_rate}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Exports({ view, data, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportGroupsEur(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${data.version},expected_rate_type=${text(data.eur.rate_type)})`);
      await save(response, `jod_down-payment-chain-groups-eur_v${data.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="dpc-hint">The file holds the EUR figures of each company over the full company scope.</p>
      <div className="dpc-exports" role="group" aria-label="Export Down Payment Chains in EUR">
        <div role="group" aria-label="Company totals in EUR">
          <span>Company totals in EUR</span>
          {[['csv', 'CSV'], ['xlsx', 'Excel']].map(([format, label]) => (
            <button type="button" key={format} disabled={exporting.running(format)}
              onClick={() => exporting.run(format, () => download(format))}>{label}</button>
          ))}
        </div>
      </div>
      {exporting.status}
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </section>
  );
}

export default function DownPaymentEur({
  view, totals, onReload, rateChanged, onRateChanged, preferences, onGroupEurChange, onExports, frame,
}) {
  // A version that changed under the page withholds the figures until the report is refreshed. It is remembered with
  // the answer it was found on, so the next answer is shown again.
  const [stale, setStale] = useState(null);
  const versionChanged = Boolean(stale) && stale === totals.data;
  const data = versionChanged ? null : totals.data;
  const eur = data?.eur;
  const figured = (eur?.companies?.length ?? 0) > 0;
  const all = data?.figures.find((row) => row.company_code === '');

  let status = null;
  if (versionChanged) {
    status = (
      <ReportStatePanel state="error" reason="The publication version changed while this summary was open. Previous figures are withheld."
        onRetry={onReload} retryLabel="Refresh report" />
    );
  } else if (totals.error) {
    status = eurRefused(totals.error) ? (
      <ReportStatePanel state="unsupported" title={eurReason(totals.error)}
        reason="No figure is shown in Group EUR. Choose Document currency to see the figures of this report." />
    ) : (
      <ReportStatePanel state="error" reason={`Down Payment Chains in EUR could not be loaded: ${noStop(totals.error.message)}.`}
        onRetry={onReload} retryLabel="Refresh" />
    );
  } else if (!data) {
    status = <ReportStatePanel state="loading" skeleton="panel" />;
  } else if (!figured) {
    status = <ReportStatePanel state="no-activity" reason={NO_CHAINS} />;
  }

  // Said wherever a figure or a company is shown.
  const without = data?.not_published?.length > 0 ? <p role="note">Not published: {data.not_published.join(', ')}.</p> : null;

  const calculation = [...calculationLines(notesFor('down-payment-summary')), { label: 'Group currency EUR', text: VALUATION }];

  return (
    <>
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={data?.version}
        exportAction={figured ? <button type="button" className="btn primary sm" onClick={onExports}>Export</button> : null}
        scopeBar={(
          <div className="eur-scope">
            <p>{DPC_ACTIVITY_LABEL}, {DPC_NOT_CLOSING}. Dashboard dates are not applied.</p>
            <EurSwitch value="eur" available={Boolean(totals.data)} allowCompany={false} allowDocument
              reason={totals.loading ? 'Checking whether EUR is available' : eurReason(totals.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!totals.data && !totals.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show document currency</button>
            )}
            {eur && <EurLabelLine reportId="down-payment-summary" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {(eur?.companies?.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={figured ? (
          <div className="dpc-figure">
            <p className="eyebrow">Certified this period, group currency EUR</p>
            <p className="dpc-figure-big">
              <EurFigure eur={eur} cell={{ state: all.state, total: all.certified_period }} preferences={preferences} />
            </p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {!figured && without}
            {figured && (
              <>
                <section className="panel eur-panel" aria-label="Figures in EUR">
                  <h2>Chain figures by company</h2>
                  <p className="dpc-hint">The Certified running total is separate; it is not added to the period figures.</p>
                  <Figures figures={data.figures} preferences={preferences} />
                </section>
                <section className="panel eur-panel" aria-label="Companies in EUR">
                  <h2>Certified this period by company</h2>
                  <EurCompanies eur={eur} preferences={preferences} measure="Certified this period" />
                </section>
              </>
            )}
          </>
        )}
        rows={(
          <section aria-label="Rows">
            {status}
            {figured && <Figures figures={data.figures} preferences={preferences} />}
          </section>
        )}
        exports={(
          <>
            {status}
            {figured && <Exports view={view} data={data} onRateChanged={onRateChanged} onVersionChanged={() => setStale(totals.data)} />}
          </>
        )}
        footNote={data
          ? <>Source: published down payments · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published down payments · Read only · subject to reconciliation'}
      />
    </>
  );
}
