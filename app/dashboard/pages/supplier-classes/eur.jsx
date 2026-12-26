// Spend by supplier class in group currency EUR (decision 37): the server's total, companies and classes over the chosen
// companies and posting dates, its rate type and date rule, and its reasons when it has none. Nothing is converted or
// added here.
import { useEffect, useState } from 'react';
import { dated, text } from '../../api.js';
import { datedText } from '../../date-format.js';
import {
  EurCell, EurCompanies, EurFigure, eurReason, eurRefused, eurTableStyles, money, usedTypes, useEurRead,
} from '../../eur-figures.jsx';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { calculationLines, notesFor, SUPPLIER_CLASS_ORIGIN_NOTE } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { noStop } from '../../sentence.js';
import { classLabel } from './present.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const DEFINITION = 'Invoiced spend split into six exclusive supplier classes, in group currency EUR.';
const VALUATION = 'The server converts each invoice line to EUR at the translation date of its document, or at its posting '
  + 'date where it has none, and adds the lines up by supplier class. A class with lines without a rate is not a total.';
const NO_LINES = 'No supplier class amounts in this scope. An empty result does not establish a zero amount.';

// The summary in EUR gives the version and rate type the classes are held to, and is how the company-currency page
// learns whether EUR can be chosen.
export const eurSummaryUrl = (view) => `${SERVICE}summary(companies=${text(view.companies)}${dated(view)},currency_view='EUR')`;

function amount(bucket, preferences) {
  const missing = Number(bucket.lines_without_rate) || 0;
  const detail = missing ? `${missing} ${missing === 1 ? 'line has' : 'lines have'} no EUR rate` : null;
  if (bucket.amount === null || bucket.amount === undefined) return <EurAmount state="no-rate" detail={detail} />;
  return <EurAmount state={missing ? 'incomplete' : 'ready'} amount={money(bucket.amount, 'EUR', preferences)} detail={detail} />;
}

function Classes({ groups, bucketsOf, preferences }) {
  return groups.map((group) => (
    <section className="panel eur-panel" key={group.company_code} aria-label={`Supplier classes of ${group.company_code} in EUR`}>
      <h3>{group.company_code}</h3>
      <div className="eur-table-wrap" role="region" aria-label={`EUR amounts by supplier class, ${group.company_code}`} tabIndex={0}>
        <table className="plain-table eur-table">
          <thead><tr><th scope="col">Supplier class</th><th scope="col" className="amount">Invoiced, EUR</th></tr></thead>
          <tbody>
            {bucketsOf(group).map((bucket) => (
              <tr key={bucket.bucket}>
                <th scope="row">{classLabel(bucket.bucket)}</th>
                <td className="amount">{amount(bucket, preferences)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">All classes</th>
              <td className="amount">
                <EurCell cell={{ state: group.state, total: group.invoiced }} preferences={preferences} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  ));
}

export default function SupplierClassesEur({
  view, summary, reload, onReload, rateChanged, onRateChanged, windowRange, windowError, windowControls, sortControl,
  bucketsOf, preferences, onGroupEurChange, frame,
}) {
  const { data } = summary;
  // Dates outside the published ones have no classes to ask for.
  const ask = data && data.readiness !== 'wrong-period' && windowRange.valid;
  const spend = useEurRead(ask ? `${SERVICE}supplierSpend(companies=${text(view.companies)}${dated(windowRange)},`
    + `expected_version=${data.version},currency_view='EUR',expected_rate_type=${text(data.eur.rate_type)})` : null, reload);
  // Another rate type than the one on screen: the whole page is read again and says so.
  useEffect(() => {
    if (spend.error?.code === 'RateTypeChanged') onRateChanged();
  }, [spend.error]);

  // A version that changed under the page withholds the figures until the report is refreshed.
  const versionChanged = spend.error?.code === 'VersionChanged';
  const shown = versionChanged ? null : data;
  const eur = spend.data?.eur ?? shown?.eur;
  const figured = Boolean(spend.data) && spend.data.groups.length > 0;
  const coverage = data?.covered_from && data?.covered_to
    ? `${datedText(data.covered_from)} to ${datedText(data.covered_to)}` : 'unavailable';

  let status = null;
  if (versionChanged) {
    status = (
      <ReportStatePanel state="error" reason="The data version changed before this breakdown loaded. Previous figures are withheld."
        onRetry={onReload} retryLabel="Refresh report" />
    );
  } else if (summary.error) {
    status = eurRefused(summary.error) ? (
      <ReportStatePanel state="unsupported" title={eurReason(summary.error)}
        reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
    ) : (
      <ReportStatePanel state="error" reason={`Spend by supplier class in EUR could not be loaded: ${noStop(summary.error.message)}.`}
        onRetry={onReload} retryLabel="Refresh" />
    );
  } else if (!windowRange.valid) {
    status = <ReportStatePanel state="error" reason={windowError} />;
  } else if (data?.readiness === 'wrong-period') {
    status = <ReportStatePanel state="empty" reason={`No data for these dates. The data covers ${coverage}.`} />;
  } else if (spend.error && spend.error.code !== 'RateTypeChanged') {
    status = (
      <ReportStatePanel state="error" reason={`Supplier classes in EUR could not be loaded: ${noStop(spend.error.message)}.`}
        onRetry={onReload} retryLabel="Refresh" />
    );
  } else if (!spend.data) {
    status = <ReportStatePanel state="loading" skeleton="panel" />;
  } else if (!figured) {
    status = <ReportStatePanel state="empty" reason={NO_LINES} />;
  }

  // Said wherever a figure or a company is shown.
  const without = shown ? (
    <>
      {shown.not_published?.length > 0 && <p role="note">Not published: {shown.not_published.join(', ')}.</p>}
      {shown.no_activity?.length > 0 && (
        <p role="note">Of these, the load found no invoices for: {shown.no_activity.join(', ')} (not checked against SAP).</p>
      )}
      {shown.readiness === 'partial' && <p role="note">Only part of the selected dates is published. The data covers {coverage}.</p>}
    </>
  ) : null;

  const tables = figured && !versionChanged ? (
    <>
      <p className="muted">{SUPPLIER_CLASS_ORIGIN_NOTE} Supplier-key mapping is not certified or reconciled to SAP.</p>
      {sortControl}
      <Classes groups={spend.data.groups} bucketsOf={bucketsOf} preferences={preferences} />
    </>
  ) : null;

  const calculation = [...calculationLines(notesFor('supplier-classes')), { label: 'Group currency EUR', text: VALUATION }];

  return (
    <div className="supplier-classes">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        calculation={calculation}
        dataVersion={shown?.version}
        scopeBar={(
          <div className="eur-scope">
            <p><strong>Posting dates:</strong> {view.from && view.to ? `${datedText(view.from)} to ${datedText(view.to)}` : 'All posting dates'}</p>
            <EurSwitch value="eur" available={Boolean(data)} reason={summary.loading ? 'Checking whether EUR is available' : eurReason(summary.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!data && !summary.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="supplier-classes" rateType={eur.rate_type} postingDateLines={eur.posting_date_lines} usedTypes={usedTypes(eur)} />}
            {(eur?.companies?.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
            {windowControls}
          </div>
        )}
        figure={figured && !versionChanged ? (
          <div className="supplier-classes-figure">
            <p className="eyebrow">Invoiced, group currency EUR</p>
            <p className="supplier-classes-figure-big"><EurFigure eur={spend.data.eur} cell={spend.data.eur} preferences={preferences} /></p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {!figured && without}
            {figured && !versionChanged && (spend.data.eur.companies?.length ?? 0) > 1 && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={spend.data.eur} preferences={preferences} measure="Invoiced" />
              </section>
            )}
            {tables}
          </>
        )}
        rows={<section aria-label="Rows"><h2>Rows</h2>{status}{tables}</section>}
        exports={(
          <section aria-label="Exports">
            <h2>Exports</h2>
            {status}
            <p role="note" className="supplier-classes-hint">
              Supplier-class amounts have no export file. The Invoiced export holds the invoice lines with their EUR amounts.
            </p>
            <p><a className="btn ghost sm" href="#/report/invoiced">Open the Invoiced report</a></p>
          </section>
        )}
        exportAction={data ? <span className="tag">On-screen only</span> : null}
        footNote={(
          <>
            <span>Source: published invoices</span>
            {shown && <span>Data version {shown.version}</span>}
            <span>Read only · subject to reconciliation</span>
          </>
        )}
      />
    </div>
  );
}
