// People in group currency EUR (decision 37): the server's groups and creators in EUR, each order line at its order
// date, held to the version of the coverage and to one rate type. Nothing is converted or added here.
import { useEffect, useState } from 'react';
import { json } from '../../api.js';
import { EUR_CELL_STATES, eurReason, eurRefused, eurTableStyles, money } from '../../eur-figures.jsx';
import { EurAmount, EurLabelLine, EurSwitch, eurPartStyles } from '../../eur-parts.jsx';
import { eurRateTypeChanged } from '../../eur-view.js';
import { ReportRows } from '../../report-rows.jsx';
import { ReportStatePanel } from '../../report-status.jsx';
import { ReportNumber } from '../../report-values.jsx';
import { noStop } from '../../sentence.js';

const SERVICE = 'odata/v4/people/';

export const PEOPLE_EUR_DEFINITION = 'PR and PO documents counted separately on the published document-date basis (not a creation date), grouped by company, document kind and creator classification, in group currency EUR; business classification figures are a floor.';
export const PEOPLE_EUR_VALUATION = 'PR and PO document counts by company, document kind and creator class, with each order line converted to EUR by the server at its order date. A line without a rate has no EUR amount and is not counted as zero.';

// One row of GroupsEur says whether EUR can be chosen and which rate type it holds. `url` null reads nothing.
export function usePeopleEur(view, version, loaded) {
  const [run, setRun] = useState(0);
  const [rateChanged, setRateChanged] = useState(false);
  // Query options, not function parameters: a quoted value would be taken as part of the company or the version.
  const pinned = version === null ? '' : `&expected_version=${encodeURIComponent(version)}`;
  const url = loaded ? `${SERVICE}GroupsEur?companies=${encodeURIComponent(view.companies)}${pinned}&$select=version,rate_type&$top=1` : null;
  const asked = `${run} ${url}`;
  const [state, setState] = useState({ asked: null });
  useEffect(() => {
    if (!url) return undefined;
    const controller = new AbortController();
    json(url, { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data?.value)) throw new Error('The service returned no EUR rows.');
        if (!controller.signal.aborted) setState({ asked, rateType: data.value[0]?.rate_type ?? null, error: null });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setState({ asked, rateType: null, error });
      });
    return () => controller.abort();
  }, [url, run]);
  const current = state.asked === asked ? state : null;
  return {
    loading: !current,
    ready: Boolean(current && !current.error),
    rateType: current?.rateType ?? null,
    error: current?.error ?? null,
    run,
    rateChanged,
    reload: () => setRun((value) => value + 1),
    onRateChanged: () => { setRateChanged(true); setRun((value) => value + 1); },
    forget: () => setRateChanged(false),
  };
}

export function PeopleEurScope({ groupEur, eur, onChange }) {
  return (
    <div className="eur-scope">
      <style>{eurPartStyles}{eurTableStyles}</style>
      <EurSwitch value={groupEur ? 'eur' : 'document'} available={eur.ready} allowCompany={false} allowDocument
        reason={eur.loading ? 'Checking whether EUR is available' : eurReason(eur.error)}
        onChange={(next) => onChange?.(next === 'eur')} />
      {/* The switch is off without EUR figures, so the way back has its own button. */}
      {groupEur && eur.error && (
        <button type="button" className="btn sm" onClick={() => onChange?.(false)}>Show document currency</button>
      )}
      {groupEur && eur.rateType && <EurLabelLine reportId="people" rateType={eur.rateType} />}
      {groupEur && eur.rateChanged && eur.rateType && <p role="status">{eurRateTypeChanged(eur.rateType)}</p>}
    </div>
  );
}

const count = (row, key, label) => (
  <ReportNumber value={row[key] === null || row[key] === undefined ? null : String(row[key])} role="count" company={row.company_code} label={label} />
);

function amount(row, preferences) {
  const missing = Number(row.lines_without_rate) || 0;
  return (
    <EurAmount state={EUR_CELL_STATES[row.eur_status] ?? 'ready'} amount={money(row.amount_eur, 'EUR', preferences)}
      detail={missing ? `${missing} ${missing === 1 ? 'line has' : 'lines have'} no EUR rate` : null} />
  );
}

// The columns after the company (and the creator) of both tables.
const valueColumns = (preferences) => [
  { key: 'document_kind', label: 'Document kind' },
  { key: 'classification', label: 'Classification' },
  { key: 'amount_eur', label: 'EUR amount', amount: true, render: (row) => amount(row, preferences) },
  { key: 'documents', label: 'Documents', amount: true, render: (row) => count(row, 'documents', 'Documents') },
  { key: 'lines', label: 'Lines', amount: true, render: (row) => count(row, 'lines', 'Lines') },
];

const GROUP_SORT = {
  allowed: ['company_code', 'document_kind', 'classification', 'amount_eur', 'documents', 'lines'],
  tieBreakers: ['company_code', 'document_kind', 'classification'],
  defaultField: 'documents',
  defaultDirection: 'desc',
  fieldTypes: { documents: 'count', lines: 'count', amount_eur: 'amount' },
  labels: { company_code: 'Company', document_kind: 'Document kind', classification: 'Classification', amount_eur: 'EUR amount', documents: 'Documents', lines: 'Lines' },
};

// Listed by company and creator ID, as in document currency: no ranking of people.
const CREATOR_SORT = {
  allowed: ['company_code', 'creator_id', 'document_kind', 'classification'],
  tieBreakers: ['company_code', 'creator_id', 'document_kind', 'classification'],
  defaultField: 'company_code',
  defaultDirection: 'asc',
  labels: { company_code: 'Company', creator_id: 'Creator ID', document_kind: 'Document kind', classification: 'Classification' },
};

const GROUP_SELECT = ['version', 'rate_type', 'company_code', 'document_kind', 'classification', 'amount_eur', 'documents', 'lines', 'lines_without_rate', 'eur_status'];

export function PeopleEurTables({
  view, version, eur, companyColumn, idsShown, labelsShown, blocked, preferences, onRefresh,
}) {
  if (eur.error) {
    return eurRefused(eur.error) ? (
      <ReportStatePanel state="unsupported" title={eurReason(eur.error)}
        reason="No amount is shown in Group EUR. Choose Document currency to see the amounts of this report." />
    ) : (
      <ReportStatePanel state="error" reason={`People in EUR could not be loaded: ${noStop(eur.error.message)}.`}
        onRetry={onRefresh} retryLabel="Refresh report" />
    );
  }
  if (!eur.ready) return <ReportStatePanel state="loading" skeleton="table" />;

  const params = (select) => [['companies', view.companies], ['$select', select.join(',')],
    ...(version === null ? [] : [['expected_version', version]]),
    ...(eur.rateType ? [['expected_rate_type', eur.rateType]] : [])];
  const shared = {
    tableClassName: 'people-table', service: SERVICE, paged: true, heading: null, blocked,
    numberPreferences: preferences, onRefresh,
    onError: (failure) => { if (failure.code === 'RateTypeChanged') eur.onRateChanged(); },
  };
  const creatorColumns = [
    companyColumn,
    { key: 'creator_id', label: 'Creator ID' },
    ...(labelsShown ? [{ key: 'creator_name', label: 'Creator name' }] : []),
    ...valueColumns(preferences),
  ];

  return (
    <>
      {idsShown && <>
        <h2>Creators by company, in EUR</h2>
        <p className="people-legend">One row for each creator, company, document kind and classification, listed by company and creator ID; no ranking of people is offered.</p>
        <ReportRows
          key={`creators ${eur.run}`}
          {...shared}
          ariaLabel="People creators rows"
          tableLabel="People creators table"
          columns={creatorColumns}
          rowKey={(row) => `${row.company_code}|${row.creator_id}|${row.document_kind}|${row.classification}`}
          entity="CreatorsEur"
          params={params([...GROUP_SELECT, 'creator_id', ...(labelsShown ? ['creator_name'] : [])])}
          sortSpec={CREATOR_SORT}
          blockedMessage="Creators are withheld until the report is refreshed."
          emptyMessage="No creator rows in this publication for this company scope. Creators are listed by a build made while creator display is on."
          loadingMessage="Loading creators…"
          errorMessage="Creators could not be loaded"
        />
      </>}
      <h2>Groups by document kind and classification, in EUR</h2>
      <p className="people-legend">Each row is the server’s amount for one company, document kind and classification; rows are not summed across companies. A row with a line that has no rate says so and is never shown as zero. Business classification figures are a floor.</p>
      <ReportRows
        key={`groups ${eur.run}`}
        {...shared}
        ariaLabel="People groups rows"
        tableLabel="People groups table"
        columns={[companyColumn, ...valueColumns(preferences)]}
        rowKey={(row) => `${row.company_code}|${row.document_kind}|${row.classification}`}
        entity="GroupsEur"
        params={params(GROUP_SELECT)}
        sortSpec={GROUP_SORT}
        blockedMessage="Groups are withheld until the report is refreshed."
        emptyMessage="No group rows were returned for this company scope. Empty rows do not establish a zero amount or zero document count."
        loadingMessage="Loading groups…"
        errorMessage="Groups could not be loaded"
      />
    </>
  );
}
