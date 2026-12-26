// The Down Payment Chain List in group currency EUR (decision 37): the server's chains with their EUR figures, the
// original certified amount beside them and the rate, the rate type and date rule, and its reasons when it has none.
// Nothing is converted or added here.
import { useState } from 'react';
import { request, save, text } from '../../api.js';
import {
  EUR_FIELD_TYPES, EurCompanies, EurFigure, eurAmountColumns, eurReason, eurRefused, eurTableStyles, money, usedTypes,
} from '../../eur-figures.jsx';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { EUR_SUM_NOTE, eurRateTypeChanged } from '../../eur-view.js';
import { isExportBusy } from '../../export-limits.js';
import { useExportRun } from '../../export-run.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { ReportFrame } from '../../report-frame.jsx';
import { ReportRows } from '../../report-rows.jsx';
import { normalizeSort } from '../../report-rows.js';
import { ReportStatePanel } from '../../report-status.jsx';
import { noStop } from '../../sentence.js';
import { CHAIN_MEASURES } from './present.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/down-payment-chains/';
const DEFINITION = 'One row per published down payment chain of FY2025, not a balance at 31 December 2025, in group currency EUR.';
const VALUATION = 'The server converts each chain from its document currency to EUR at the rate of the period end. A chain '
  + 'without a rate has no EUR amount and is not counted as zero.';
const NO_CHAINS = 'No chains were returned for this company scope. Amounts are unknown, not zero.';
const ORDER = ['company_code', 'chain_id', 'original_currency'];
// Only the fields the list shows or reads: names are not shown here, so they are not asked for either.
const SELECT = ['version', 'company_code', 'chain_id', 'original_currency', 'rate_type', 'purchase_order',
  'purchase_order_item', 'vendor_code', ...CHAIN_MEASURES.map(([key]) => key), 'amount_eur', 'original_amount',
  'eur_status', 'eur_date', 'rate', 'rate_valid_from', 'rate_type_used', 'rate_direction', 'rate_factor_from',
  'rate_factor_to'];

// The same read is how the company-currency page learns whether EUR can be chosen.
export const eurTotalsUrl = (view) => `${SERVICE}totalsEur(companies=${text(view.companies)})`;

// The certified amount of the period is the view's EUR amount; it takes the place of the shared "EUR amount" column.
const columns = (preferences) => {
  const [certified, ...original] = eurAmountColumns(preferences, 'eur_date');
  return [
    { key: 'company_code', label: 'Company' },
    { key: 'chain_id', label: 'Chain' },
    { key: 'purchase_order', label: 'Purchase order' },
    { key: 'purchase_order_item', label: 'PO item' },
    { key: 'vendor_code', label: 'Supplier code' },
    ...CHAIN_MEASURES.map(([key, label]) => (key === 'certified_period'
      ? { ...certified, label: `${label}, EUR` }
      : {
        key,
        label: `${label}, EUR`,
        amount: true,
        render: (row) => (row.eur_status === 'missing_rate' ? <EurAmount state="no-rate" />
          : money(row[key], 'EUR', preferences) ?? '—'),
      })),
    ...original,
  ];
};
const SORT = {
  allowed: columns().map(({ key }) => key),
  tieBreakers: ORDER,
  defaultField: 'still_to_pay',
  defaultDirection: 'desc',
  fieldTypes: {
    ...EUR_FIELD_TYPES,
    ...Object.fromEntries(CHAIN_MEASURES.filter(([key]) => key !== 'certified_period').map(([key]) => [key, 'amount'])),
  },
  labels: Object.fromEntries(columns().map(({ key, label }) => [key, label])),
};

function Exports({ view, data, onRateChanged, onVersionChanged }) {
  const exporting = useExportRun();
  const [failure, setFailure] = useState('');
  async function download(format) {
    setFailure('');
    try {
      const response = await request(`${SERVICE}exportChainsEur(companies=${text(view.companies)},format='${format}',`
        + `expected_version=${data.version},expected_rate_type=${text(data.eur.rate_type)})`);
      await save(response, `jod_down-payment-chains-eur_v${data.version}.${format}`);
    } catch (error) {
      if (isExportBusy(error)) throw error;
      if (error.code === 'RateTypeChanged') onRateChanged();
      else if (error.code === 'VersionChanged') onVersionChanged();
      else setFailure(error.message);
    }
  }
  return (
    <section aria-label="Exports">
      <p className="dpcl-hint">The file holds every chain in EUR over the full company scope, with the original amount and the rate.</p>
      <div className="dpcl-exports" role="group" aria-label="Export Down Payment Chain List in EUR">
        <span>Chains in EUR</span>
        {[['csv', 'CSV'], ['xlsx', 'Excel']].map(([format, label]) => (
          <button type="button" key={format} disabled={exporting.running(format)}
            onClick={() => exporting.run(format, () => download(format))}>{label}</button>
        ))}
        {exporting.status}
      </div>
      {failure && <p role="alert">The file could not be created: {noStop(failure)}.</p>}
    </section>
  );
}

export default function ChainListEur({
  view, totals, reload, onReload, rateChanged, onRateChanged, preferences, onGroupEurChange, onExports, frame,
}) {
  const [sort, setSort] = useState(() => normalizeSort(null, SORT));
  // A version that changed under the page withholds the figures until the report is refreshed. It is remembered with
  // the answer it was found on, so the next answer is shown again.
  const [stale, setStale] = useState(null);
  const versionChanged = Boolean(stale) && stale === totals.data;
  const data = versionChanged ? null : totals.data;
  const onVersionChanged = () => setStale(totals.data);
  const eur = data?.eur;
  const figured = (eur?.companies?.length ?? 0) > 0;

  let status = null;
  if (versionChanged) {
    status = (
      <ReportStatePanel state="error" reason="The publication version changed while this list was open. Previous rows are withheld."
        onRetry={onReload} retryLabel="Refresh report" />
    );
  } else if (totals.error) {
    status = eurRefused(totals.error) ? (
      <ReportStatePanel state="unsupported" title={eurReason(totals.error)}
        reason="No figure is shown in Group EUR. Choose Document currency to see the figures of this report." />
    ) : (
      <ReportStatePanel state="error" reason={`The chain list in EUR could not be loaded: ${noStop(totals.error.message)}.`}
        onRetry={onReload} retryLabel="Refresh" />
    );
  } else if (!data) {
    status = <ReportStatePanel state="loading" skeleton="panel" />;
  } else if (!figured) {
    status = <ReportStatePanel state="no-activity" reason={NO_CHAINS} />;
  }

  // Said wherever a figure or a company is shown.
  const without = data?.not_published?.length > 0 ? <p role="note">Not published: {data.not_published.join(', ')}.</p> : null;

  const rows = figured ? (
    <ReportRows
      key={reload}
      ariaLabel="Rows"
      heading="Chains"
      tableLabel="Down Payment Chain rows in EUR"
      tableClassName="plain-table dpcl-table"
      columns={columns(preferences)}
      numberPreferences={preferences}
      rowKey={(row) => ORDER.map((key) => row[key]).join('|')}
      service={SERVICE}
      entity="ChainsEur"
      params={[['companies', view.companies], ['$select', SELECT.join(',')], ['expected_version', data.version],
        ['expected_rate_type', eur.rate_type]]}
      filterFields={[]}
      showFilters={false}
      sortSpec={SORT}
      sort={sort}
      onSortChange={setSort}
      paged
      emptyMessage={NO_CHAINS}
      onRefresh={onReload}
      onError={(failure) => {
        if (failure.code === 'RateTypeChanged') onRateChanged();
        if (failure.code === 'VersionChanged') onVersionChanged();
      }}
    />
  ) : null;

  const calculation = [...calculationLines(notesFor('dpc-chain-list')), { label: 'Group currency EUR', text: VALUATION }];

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
            <p>FY2025 activity (1 January to 31 December 2025), not a balance at 31 December 2025. Dashboard dates are not applied.</p>
            <EurSwitch value="eur" available={Boolean(totals.data)} allowCompany={false} allowDocument
              reason={totals.loading ? 'Checking whether EUR is available' : eurReason(totals.error)}
              onChange={(next) => onGroupEurChange(next === 'eur')} />
            {/* The switch is off without EUR figures, so the way back has its own button. */}
            {!totals.data && !totals.loading && (
              <button type="button" className="btn sm" onClick={() => onGroupEurChange(false)}>Show document currency</button>
            )}
            {eur && <EurLabelLine reportId="dpc-chain-list" rateType={eur.rate_type} usedTypes={usedTypes(eur)} />}
            {(eur?.companies?.length ?? 0) > 1 && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {rateChanged && eur && <p role="status">{eurRateTypeChanged(eur.rate_type)}</p>}
          </div>
        )}
        figure={figured ? (
          <div className="dpcl-figure">
            <p className="eyebrow">Certified this period, group currency EUR</p>
            <p className="dpcl-figure-big"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            {without}
          </div>
        ) : null}
        overview={(
          <>
            {status}
            {!figured && without}
            {figured && (
              <section className="panel eur-panel" aria-label="Companies in EUR">
                <h2>Certified this period by company</h2>
                <EurCompanies eur={eur} preferences={preferences} measure="Certified this period" />
              </section>
            )}
            {rows}
          </>
        )}
        rows={<>{status}{rows}</>}
        exports={(
          <>
            {status}
            {figured && <Exports view={view} data={data} onRateChanged={onRateChanged} onVersionChanged={onVersionChanged} />}
          </>
        )}
        footNote={data
          ? <>Source: published down payments · Data version {data.version} · Read only · subject to reconciliation</>
          : 'Source: published down payments · Read only · subject to reconciliation'}
      />
    </>
  );
}
