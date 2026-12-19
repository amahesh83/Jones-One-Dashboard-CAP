import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// Spend by supplier class inside ReportFrame: the applied scope, the headlined
// selected group (chips, class bars and exact table) on Overview, the same
// exact class rows grouped and labelled on Rows, and an honest unsupported
// state on Exports (the service has no class-bucket export; the Invoiced
// export covers invoice Lines).
//
// The summary is read first and supplierSpend is pinned to its version; a
// version conflict withholds previous values. Amounts are shown exactly as
// returned, separate by company, basis and currency, with no browser totals or
// shares. Bar lengths are relative within one group only.
import { useEffect, useState } from 'react';
import { dated, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const SUPPLIER_CLASSES_NOTES = notesFor('supplier-classes');

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'],
  ['SUBCONTRACTOR', 'Subcontractor'],
  ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'],
  ['PROVISIONAL_OTHER', 'Provisional other'],
  ['UNCLASSIFIED', 'Unclassified'],
];

async function read(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

function isUnpublished(error) {
  return error?.code === 'SourceNotPublished' || error?.status === 424;
}

function isVersionChanged(error) {
  return error?.code === 'VersionChanged' || error?.status === 409;
}

function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  return basis ?? '—';
}

function bucketLabel(bucket) {
  const entry = SUPPLIER_CLASSES.find(([key]) => key === bucket);
  return entry ? entry[1] : String(bucket ?? '—');
}

function groupKey(group) {
  return `${group.company_code}|${group.basis}|${group.currency}`;
}

// Exact decimal magnitude for bar widths only; displayed amounts are always the
// service strings verbatim. Unknown shapes return null and draw no bar fill.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount ?? ''));
  if (!match) return null;
  const magnitude = BigInt(`${match[2]}${(match[3] ?? '').padEnd(scale, '0')}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function barWidth(magnitude, maxMagnitude) {
  if (magnitude === null || maxMagnitude === null || maxMagnitude === 0n) return 0;
  const absolute = magnitude < 0n ? -magnitude : magnitude;
  if (absolute === 0n) return 0;
  return Math.max(Number((absolute * 10000n) / maxMagnitude) / 100, 0.5);
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const step = Math.round(event.currentTarget.clientWidth * 0.8);
  event.currentTarget.scrollLeft += event.key === 'ArrowRight' ? step : -step;
}

function SupplierClassChart({ group }) {
  const buckets = group.buckets ?? [];
  let scale = 0;
  for (const bucket of buckets) {
    const fraction = String(bucket.amount ?? '').split('.')[1]?.length ?? 0;
    if (fraction > scale) scale = fraction;
  }
  let maxMagnitude = null;
  const magnitudes = buckets.map((bucket) => {
    const magnitude = exactMagnitude(bucket.amount, scale);
    if (magnitude !== null) {
      const absolute = magnitude < 0n ? -magnitude : magnitude;
      if (maxMagnitude === null || absolute > maxMagnitude) maxMagnitude = absolute;
    }
    return magnitude;
  });

  return (
    <section className="supplier-classes-chart-card" aria-labelledby="supplier-classes-chart-heading">
      <h2 id="supplier-classes-chart-heading">Amounts by supplier class</h2>
      <p className="supplier-classes-hint">
        Bars compare buckets within this one group only. Exact amounts are shown beside each bar,
        in the legend and in the table below.
      </p>
      {buckets.length === 0 ? (
        <p role="status" className="supplier-classes-status">No supplier class buckets were returned for this group.</p>
      ) : (
        <>
          <div className="supplier-classes-chart" role="img"
            aria-label={`Supplier class amounts for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}`}>
            {buckets.map((bucket, index) => {
              const label = bucketLabel(bucket.bucket);
              const amount = bucket.amount ?? '—';
              const magnitude = magnitudes[index];
              const width = barWidth(magnitude, maxMagnitude);
              return (
                <div className="supplier-classes-bar-row" key={`${bucket.bucket}|${index}`} data-bucket={bucket.bucket}
                  title={`${label}: ${amount} ${group.currency ?? ''}`}>
                  <span className="supplier-classes-bar-label">{label}</span>
                  <span className="supplier-classes-track" aria-hidden="true">
                    <span className={`supplier-classes-fill${magnitude !== null && magnitude < 0n ? ' negative' : ''}`}
                      style={{ width: `${width}%` }} />
                  </span>
                  <span className="supplier-classes-bar-value">{amount}</span>
                </div>
              );
            })}
          </div>
          <ul className="supplier-classes-legend" aria-label="Supplier class legend">
            {buckets.map((bucket, index) => (
              <li key={`${bucket.bucket}|${index}`}>
                <span>{bucketLabel(bucket.bucket)}</span>
                <b>{bucket.amount ?? '—'} {group.currency ?? ''}</b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function SupplierClassTable({ group, regionLabel = 'Supplier class amounts table' }) {
  const buckets = group.buckets ?? [];
  if (buckets.length === 0) return null;
  return (
    <>
      <p className="supplier-classes-table-hint">On narrow screens, focus and scroll this table horizontally to reach every column.</p>
      <div className="supplier-classes-table-wrap" role="region" aria-label={regionLabel} tabIndex="0" onKeyDown={scrollTable}>
        <table className="supplier-classes-table">
          <caption className="visually-hidden">
            Exact supplier class amounts for {group.company_code}, {basisLabel(group.basis)} basis, {group.currency}
          </caption>
          <thead>
            <tr>
              <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
              <th scope="col">Supplier class</th><th scope="col">Amount ({group.currency ?? '—'})</th>
              <th scope="col">Invoiced group total</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket, index) => (
              <tr key={`${bucket.bucket}|${index}`} data-bucket={bucket.bucket}>
                <td>{group.company_code}</td>
                <td>{group.basis ?? '—'}</td>
                <td>{group.currency ?? '—'}</td>
                <td>{bucketLabel(bucket.bucket)}</td>
                <td className="amount">{bucket.amount ?? '—'}</td>
                <td className="amount">{group.invoiced ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function AppliedScope({ view, summary, coverage }) {
  const appliedCompanies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dateLabel = view.from && view.to ? `${view.from} to ${view.to}` : 'All posting dates';
  return (
    <section className="supplier-classes-scope panel" aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {appliedCompanies}</p>
      <p><strong>Posting dates:</strong> {dateLabel}</p>
      {summary && (
        <p className="supplier-classes-version">
          Data version {summary.version} · supplier-class request pinned to this version · published coverage: {coverage}
        </p>
      )}
      <p className="supplier-classes-synthetic" role="note">Synthetic calculation · not certified or reconciled to SAP</p>
    </section>
  );
}

const EMPTY_STATE = { summary: null, spend: null, spendError: null, error: null };

function Page({ view }) {
  const [state, setState] = useState({ ...EMPTY_STATE, loading: true });
  const [selected, setSelected] = useState(null);
  const [tab, setTab] = useState('overview');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setState({ ...EMPTY_STATE, loading: true });
    const load = async () => {
      let summary;
      try {
        summary = await read(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, controller.signal);
      } catch (failure) {
        if (active && !controller.signal.aborted) setState({ ...EMPTY_STATE, loading: false, error: failure });
        return;
      }
      if (!active || controller.signal.aborted) return;
      try {
        const spend = await read(
          `${SERVICE}supplierSpend(companies=${text(view.companies)}${dated(view)},expected_version=${summary.version})`,
          controller.signal,
        );
        if (spend.version !== summary.version) {
          throw Object.assign(new Error('The Invoiced and supplier-class versions differ.'), { code: 'VersionChanged' });
        }
        if (active && !controller.signal.aborted) {
          setState({ summary, spend, spendError: null, error: null, loading: false });
        }
      } catch (failure) {
        if (!active || controller.signal.aborted) return;
        if (isVersionChanged(failure)) {
          setState({ ...EMPTY_STATE, loading: false, error: failure });
        } else {
          setState({ summary, spend: null, spendError: failure, error: null, loading: false });
        }
      }
    };
    load();
    return () => { active = false; controller.abort(); };
  }, [view, reload]);

  const refresh = () => setReload((value) => value + 1);
  const { summary, spend, spendError, error, loading } = state;
  const groups = spend?.groups ?? [];
  const selectedGroup = groups.find((group) => groupKey(group) === selected) ?? groups[0] ?? null;
  const tooManyRows = spendError?.code === 'TooManyRows' || spendError?.status === 422;
  const coverage = summary?.covered_from && summary?.covered_to
    ? `${summary.covered_from} to ${summary.covered_to}` : 'unavailable';
  const rowCount = groups.reduce((count, group) => count + (group.buckets?.length ?? 0), 0);

  // Shared status and notes, shown at the top of whichever tab is active so a
  // loading, not-published, version-changed or error state is never hidden.
  const statusBlock = (
    <>
      {loading && <p role="status" className="supplier-classes-status">Loading spend by supplier class…</p>}

      {!loading && error && isUnpublished(error) && <UnpublishedStatus />}
      {!loading && error && !isUnpublished(error) && (
        <p role="alert" className="supplier-classes-error">
          {isVersionChanged(error)
            ? 'The data version changed before this breakdown loaded. Previous values are withheld. '
            : `Spend by supplier class could not be loaded: ${error.message}. `}
          <button className="btn sm" type="button" onClick={refresh}>Refresh report</button>
        </p>
      )}

      {!loading && !error && summary && (
        <>
          {summary.not_published?.length > 0 && (
            <p role="note" className="supplier-classes-hint">Invoiced not loaded yet for: {summary.not_published.join(', ')}.</p>
          )}
          {spend?.not_published?.length > 0 && (
            <p role="note" className="supplier-classes-hint">Supplier classes not loaded yet for: {spend.not_published.join(', ')}.</p>
          )}
          {summary.readiness === 'partial' && (
            <p role="status" className="supplier-classes-hint">
              Partial: the data covers {coverage}, and you asked for {view.from && view.to ? `${view.from} to ${view.to}` : 'all posting dates'}.
              The amounts below are for the covered dates only.
            </p>
          )}
          {summary.readiness === 'wrong-period' && (
            <p role="status" className="supplier-classes-hint">
              No data for these dates. The data covers {coverage}.
            </p>
          )}
          {summary.readiness === 'no-data' && (
            <p role="status" className="supplier-classes-hint">No invoices in this selection.</p>
          )}

          {tooManyRows && (
            <p role="note" className="supplier-classes-hint">
              The supplier-class request exceeds the service row limit. Narrow the supported posting-date range and retry.
            </p>
          )}
          {!tooManyRows && spendError && isUnpublished(spendError) && <UnpublishedStatus />}
          {!tooManyRows && spendError && !isUnpublished(spendError) && (
            <p role="alert" className="supplier-classes-error">
              Supplier-class breakdown could not be loaded: {spendError.message}. The scope and version above are from the Invoiced summary.{' '}
              <button className="btn sm" type="button" onClick={refresh}>Refresh report</button>
            </p>
          )}

          {!spendError && spend && groups.length === 0 && (
            <p role="status" className="supplier-classes-status">
              No supplier class amounts in this scope. An empty result does not establish a zero amount.
            </p>
          )}
        </>
      )}
    </>
  );

  const overview = (
    <>
      {statusBlock}
      {summary && (
        <p role="note" className="supplier-classes-hint">
          EUR group view: Coming later. There is no group total in EUR or any other currency;
          each company, basis and currency stays separate.
        </p>
      )}

      {!loading && !error && summary && !spendError && selectedGroup && (
        <>
          <div className="chips supplier-classes-chips" role="group" aria-label="Supplier class groups by company, basis and currency">
            {groups.map((group) => {
              const key = groupKey(group);
              const activeGroup = key === groupKey(selectedGroup);
              return (
                <button key={key} type="button" data-company={group.company_code} data-basis={group.basis}
                  data-currency={group.currency} aria-pressed={activeGroup}
                  className={`chip${activeGroup ? ' active' : ''}`} onClick={() => setSelected(key)}>
                  {group.company_code} · {basisLabel(group.basis)} · {group.currency}
                </button>
              );
            })}
          </div>

          <SupplierClassChart group={selectedGroup} />
          <SupplierClassTable group={selectedGroup} />
        </>
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {statusBlock}
      {!loading && !error && summary && !spendError && groups.length > 0 && (
        <>
          <p role="status" className="supplier-classes-hint">
            Showing {rowCount} supplier class row{rowCount === 1 ? '' : 's'} in {groups.length} group{groups.length === 1 ? '' : 's'}, as returned.
            All rows are shown; there is no paging.
          </p>
          {groups.map((group) => (
            <div className="supplier-classes-row-group" key={groupKey(group)}>
              <h3>{group.company_code} <span aria-hidden="true">·</span> {basisLabel(group.basis)} · {group.currency}</h3>
              <p className="supplier-classes-hint">
                Invoiced in this group: <strong>{group.invoiced ?? '—'}</strong> {group.currency}
              </p>
              <SupplierClassTable
                group={group}
                regionLabel={`Supplier class rows for ${group.company_code}, ${basisLabel(group.basis)} basis, ${group.currency}`}
              />
            </div>
          ))}
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <section aria-label="Exports">
      <h2>Exports</h2>
      {statusBlock}
      <p role="note" className="supplier-classes-hint">
        Supplier-class buckets have no export function in the Invoiced service. The Invoiced export covers invoice Lines,
        not supplier-class buckets, so no export file is created on this page. Use the Invoiced report&apos;s Exports tab
        for invoice Lines.
      </p>
      <p>
        <a className="btn ghost sm" href="#/report/invoiced">Open the Invoiced report</a>
      </p>
    </section>
  );

  const headline = selectedGroup ? (
    <>
      <div className="txt">
        <span className="big">{selectedGroup.invoiced ?? '—'}{selectedGroup.currency ? ` ${selectedGroup.currency}` : ''}</span>
        <span className="cap">
          {selectedGroup.company_code} · {basisLabel(selectedGroup.basis)} basis invoiced total as returned for this group
        </span>
      </div>
      <span className="spacer" />
      <span className="badge eur">{selectedGroup.currency ?? '—'} · {selectedGroup.basis ?? '—'}</span>
    </>
  ) : null;

  const calculation = [
    ...calculationLines(SUPPLIER_CLASSES_NOTES),
    ...(summary ? [{
      label: 'Data version',
      text: coverage !== 'unavailable'
        ? `Data version ${summary.version}, covering ${coverage}.`
        : `Data version ${summary.version}; published coverage is unavailable.`,
    }] : []),
  ];

  return (
    <div className="supplier-classes">
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Spend by supplier class"
        eyebrow="Suppliers / report"
        definition={SUPPLIER_CLASSES_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} summary={summary} coverage={coverage} />}
        headline={headline}
        tab={tab}
        onTabChange={setTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={(
          <>
            <span>Source: Invoiced service (summary and supplierSpend)</span>
            {summary && <span>Data version {summary.version}</span>}
            <span>Read only · subject to reconciliation</span>
          </>
        )}
      />
    </div>
  );
}

export default { id: 'supplier-classes', title: 'Spend by supplier class', order: 120, area: 'suppliers', kind: 'report', Page };
