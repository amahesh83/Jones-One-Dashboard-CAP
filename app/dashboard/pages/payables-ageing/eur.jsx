// Payables Ageing in group currency EUR (decision 37): the server's total, companies and age groups, with the rate
// type and date rule, and its reasons when it has none. Nothing is converted or added here, and no other currency
// stands under a EUR label.
import { useEffect, useState } from 'react';
import { MIGRATED, MIGRATED_NOTE, bucketLabel } from '../../age-bucket.js';
import { json, text } from '../../api.js';
import {
  EurCompanies, EurFigure, eurGroupAmount, eurReason, eurRefused, eurTableStyles, usedTypes,
} from '../../eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { odataLiteral } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { failureMessageFor } from '../../service-state.js';
import styles from './styles.js';
import { AGEING_CONTRACT_FACTS, AGEING_EXPORTS_REASON, ageBasisText, ageingFailureInfo, asOfText } from './view.js';

const SERVICE = 'odata/v4/payables-ageing/';
const NOTES = notesFor('payables-ageing');
const DEFINITION = 'Open supplier invoice items aged by posting date into whole-day buckets, net of cash and credits through the as-of date, in group currency EUR; not certified to SAP.';
const VALUATION = 'Each open item is converted to EUR by the server at the rate of the key date and added into its age group. An item without a rate has no EUR amount and is not counted as zero.';
// Said on the page as in company currency, not only among the calculation notes.
const EXPLANATION = 'Invoice age — open since posting date. Only documents of the loaded year are included, so unpaid invoices from earlier years are missing. Each open item is converted to EUR by the server, which also adds the totals; the browser converts and totals nothing. Age does not imply a missed due date.';
const NO_GROUPS = 'No age-bucket groups in this selection.';
const SELECT = ['version', 'rate_type', 'company_code', 'bucket', 'age_basis', 'as_of', 'amount_eur', 'line_count', 'lines_without_rate', 'eur_status'];

// The total and the companies. Read in company currency too: Group EUR can be chosen only when the server has it.
export const eurTotalsUrl = (companies) => `${SERVICE}totalsEur(companies=${text(companies)})`;

// The as-of date of the publication, from its coverage: there is one even where nothing is open.
function useAsOf(companies, version) {
  const [state, setState] = useState({ url: null, asOf: null });
  const url = version === undefined ? null
    : `${SERVICE}Coverage?companies=${encodeURIComponent(companies)}&expected_version=${version}&$select=version,as_of&$top=1`;
  useEffect(() => {
    if (!url) return undefined;
    const controller = new AbortController();
    json(url, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setState({ url, asOf: data?.value?.[0]?.as_of ?? null }); })
      // Without it the heading keeps its dash; the age groups carry their own as-of date.
      .catch(() => {});
    return () => controller.abort();
  }, [url]);
  return state.url === url ? state.asOf : null;
}

const columns = (preferences) => [
  { key: 'company_code', label: 'Company' },
  {
    key: 'bucket',
    label: 'Bucket',
    render: (row) => <>{bucketLabel(row.bucket)}{row.bucket === MIGRATED && <><br /><small>{MIGRATED_NOTE}</small></>}</>,
  },
  { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => eurGroupAmount(row, preferences) },
  {
    key: 'line_count',
    label: 'Lines',
    amount: true,
    render: (row) => <ReportNumber value={String(row.line_count)} role="count" company={row.company_code} label="Lines" />,
  },
  { key: 'age_basis', label: 'Age basis', render: (row) => ageBasisText(row.age_basis) },
  { key: 'as_of', label: 'As of', render: (row) => asOfText(row.as_of) },
];

const SORT = {
  allowed: ['company_code', 'bucket', 'amount_eur', 'line_count'],
  tieBreakers: ['company_code', 'bucket'],
  defaultField: 'company_code',
  defaultDirection: 'asc',
  fieldTypes: { amount_eur: 'amount', line_count: 'count' },
  labels: { company_code: 'Company', bucket: 'Bucket', amount_eur: 'EUR amount', line_count: 'Lines' },
};

export default function PayablesAgeingEur({
  companies, summary, reload, onReload, rateChanged, onRateChanged, bucket, preferences, onGroupEurChange, onRows,
  frame,
}) {
  const data = summary.data;
  const eur = data?.eur;
  const asOf = useAsOf(companies, data?.version);
  const failed = summary.error && !eurRefused(summary.error)
    ? ageingFailureInfo(summary.error, failureMessageFor(summary.error, 'Payables Ageing')) : null;
  const status = summary.error ? (failed ? (
    <ReportStatePanel {...failed} onRetry={onReload} retryLabel="Refresh report" />
  ) : (
    <ReportStatePanel state="unsupported" title={eurReason(summary.error)}
      reason="No figure is shown in Group EUR. Choose Company currency to see the figures of this report." />
  )) : !data ? <ReportStatePanel state="loading" skeleton="panel" /> : null;

  const groups = (paged) => (data ? (
    <ReportRows
      key={reload}
      ariaLabel="Age-bucket groups"
      heading="Age-bucket groups"
      tableLabel="Payables Ageing EUR groups table"
      tableClassName="payables-ageing-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => `${row.company_code}|${row.bucket}`}
      service={SERVICE}
      entity="GroupsEur"
      params={[['companies', companies], ['$select', SELECT.join(',')], ['expected_version', data.version],
        ['expected_rate_type', eur.rate_type]]}
      basePredicates={bucket ? [`bucket eq ${odataLiteral(bucket)}`] : []}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      paged={paged}
      emptyMessage={`${NO_GROUPS} Empty rows do not establish a zero open amount.`}
      onRefresh={onReload}
      onError={(failure) => { if (failure.code === 'RateTypeChanged') onRateChanged(); }}
      onShowAllRows={paged ? undefined : onRows}
    />
  ) : null);

  const calculation = [
    ...calculationLines(NOTES).map((line, index) => (index === 0 ? { ...line, text: VALUATION } : line)),
    { label: 'Invoice age', text: AGEING_CONTRACT_FACTS.invoiceAge },
    { label: 'Normal and special G/L', text: AGEING_CONTRACT_FACTS.specialGl },
    { label: 'Due-date ageing', text: AGEING_CONTRACT_FACTS.dueDate },
  ];

  return (
    <div className="payables-ageing">
      <style>{styles}{eurPartStyles}{eurTableStyles}</style>
      <ReportFrame
        {...frame}
        definition={DEFINITION}
        explanation={EXPLANATION}
        calculation={calculation}
        dataVersion={data?.version}
        asOf={asOf ?? undefined}
        scopeBar={(
          <div className="eur-scope">
            <EurSwitch value="eur" available={Boolean(data)} reason={summary.loading ? 'Checking whether EUR is available' : eurReason(summary.error)}
              onChange={(next) => onGroupEurChange?.(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!data && !summary.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange?.(false)}>Show company currency</button>
            )}
            {eur && <EurLabelLine reportId="payables-ageing" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {(eur?.companies.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
            {data?.not_published.length > 0 && (
              <p className="eur-label">Not published, so not in these figures: {data.not_published.join(', ')}.</p>
            )}
          </div>
        )}
        figure={eur ? (
          <div className="payables-ageing-figure">
            <p className="eyebrow">Open invoices, group currency EUR</p>
            <p className="payables-ageing-eur-value"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            {/* The server's totals are not split by age group, so the filter cannot narrow them. */}
            {bucket && <p><strong>All age groups.</strong> The total and the companies are not narrowed to {bucketLabel(bucket)}; only the age-group rows are.</p>}
            <p className="muted">Invoice age is counted from the posting date; it is never a due date.</p>
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {eur && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Companies</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Open invoices" />
              </section>
            )}
            {groups(false)}
          </>
        )}
        rows={<>{status}{groups(true)}</>}
        exports={(
          <>
            {status}
            <ReportStatePanel state="unsupported" title="Export not available" reason={AGEING_EXPORTS_REASON} />
          </>
        )}
        footNote={data
          ? <>Source: published payables ageing · Version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published payables ageing · Read only · subject to reconciliation'}
      />
    </div>
  );
}
