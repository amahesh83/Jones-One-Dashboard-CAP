import { ReportFrame } from '../../report-frame.jsx';
import { calculationLines, notesFor } from '../../report-notes.js';
import { UnpublishedStatus } from '../../report-status.jsx';
// Invoiced by company (Group finance): per-company invoiced totals from the
// published summary only. Amounts arrive as exact decimal text and are shown
// verbatim, one basis and currency at a time; PO and No PO rows stay separate
// bars. Bar lengths are relative within the selected basis and currency only.
// Inside ReportFrame: the summary bars, chips and selected totals table on
// Overview; every returned summary row with a visible count on Rows; an honest
// unsupported state on Exports (the summary service declares no export).
import { useEffect, useState } from 'react';
import { dated, text } from '../../api.js';
import styles from './styles.js';

const SERVICE = 'odata/v4/invoiced/';
const PREFIX = 'invoiced-by-company';
const INVOICED_BY_COMPANY_NOTES = notesFor('invoiced-by-company');

async function readSummary(view, signal) {
  const response = await fetch(`${SERVICE}summary(companies=${text(view.companies)}${dated(view)})`, { signal });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error?.message ?? `Request failed (${response.status})`), {
      status: response.status, code: body.error?.code,
    });
  }
  return response.json();
}

function basisLabel(basis) {
  if (basis === 'LOCAL') return 'Local';
  if (basis === 'DOCUMENT') return 'Document';
  return '—';
}

function originLabel(origin) {
  if (origin === 'PO') return 'PO';
  if (origin === 'NON_PO') return 'No PO';
  return origin ? String(origin) : '—';
}

const keyOf = (item) => `${item.company_code}|${item.basis}|${item.currency}|${item.origin}`;
const comboKeyOf = (item) => `${item.basis}|${item.currency}`;

// Exact signed magnitude at a shared scale, for relative bar length and sign
// only; the amount itself is always displayed exactly as returned.
function exactMagnitude(amount, scale) {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(amount));
  if (!match) return 0n;
  const fraction = (match[3] ?? '').padEnd(scale, '0');
  const magnitude = BigInt(`${match[2]}${fraction}`);
  return match[1] === '-' ? -magnitude : magnitude;
}

function widthPercent(magnitude, largest) {
  if (largest === 0n) return '0';
  const absolute = magnitude < 0n ? -magnitude : magnitude;
  const scaled = (absolute * 5000n) / largest;
  const whole = scaled / 100n;
  const fraction = scaled % 100n;
  return fraction === 0n ? `${whole}` : `${whole}.${`${fraction}`.padStart(2, '0')}`;
}

function basisRank(basis) {
  if (basis === 'DOCUMENT') return 0;
  if (basis === 'LOCAL') return 1;
  return 2;
}

// Basis and currency combinations present in the returned totals, Document
// basis first, then currency. Selection only: rows are never combined.
function combosOf(totals) {
  const byKey = new Map();
  for (const item of totals) {
    const key = comboKeyOf(item);
    const combo = byKey.get(key) ?? { key, basis: item.basis, currency: item.currency, rows: [] };
    combo.rows.push(item);
    byKey.set(key, combo);
  }
  return [...byKey.values()].sort((left, right) => (basisRank(left.basis) - basisRank(right.basis))
    || String(left.currency).localeCompare(String(right.currency))
    || String(left.basis).localeCompare(String(right.basis)));
}

function scrollTable(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += (event.key === 'ArrowRight' ? 1 : -1) * Math.round(event.currentTarget.clientWidth * 0.8);
}

function CompanyBars({ combo, chosenKey, onChoose }) {
  let scale = 0;
  for (const item of combo.rows) {
    const places = String(item.total).split('.')[1]?.length ?? 0;
    if (places > scale) scale = places;
  }
  const magnitudes = combo.rows.map((item) => exactMagnitude(item.total, scale));
  let largest = 0n;
  for (const magnitude of magnitudes) {
    const absolute = magnitude < 0n ? -magnitude : magnitude;
    if (absolute > largest) largest = absolute;
  }
  return (
    <div className={`${PREFIX}-bars`} role="group" aria-label="Invoiced amount bars by company">
      {combo.rows.map((item, index) => {
        const magnitude = magnitudes[index];
        const key = keyOf(item);
        const label = `${item.company_code} · ${originLabel(item.origin)} ${item.total} ${item.currency}, ${originLabel(item.origin)} source, ${basisLabel(item.basis)} basis, ${item.currency}, exact amount ${item.total} ${item.currency}, ${item.lines} lines`;
        return (
          <button type="button" key={key} className={`${PREFIX}-bar`} data-origin={item.origin}
            aria-pressed={chosenKey === key} aria-label={label} title={`Exact amount: ${item.total} ${item.currency}`}
            onClick={() => onChoose(key)}>
            <span className={`${PREFIX}-bar-label`}>{item.company_code} · {originLabel(item.origin)}{' '}</span>
            <span className={`${PREFIX}-bar-track`} aria-hidden="true">
              <span className={`${PREFIX}-bar-fill${magnitude < 0n ? ' negative' : ''}`}
                style={{ width: `${widthPercent(magnitude, largest)}%` }} />
            </span>
            <span className={`${PREFIX}-bar-value amount`}>{item.total} {item.currency}</span>
          </button>
        );
      })}
    </div>
  );
}

function ExactTable({ rows, caption }) {
  return (
    <>
      <p className={`${PREFIX}-table-hint`}>On narrow screens, scroll the exact totals table horizontally to read every amount.</p>
      <div className={`${PREFIX}-table-wrap`} role="region" aria-label="Exact company totals table" tabIndex="0" onKeyDown={scrollTable}>
        <table className={`${PREFIX}-table`}>
          <caption className="visually-hidden">{caption}</caption>
          <thead><tr>
            <th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th>
            <th scope="col">Source</th><th scope="col">Exact amount</th><th scope="col">Lines</th>
          </tr></thead>
          <tbody>{rows.map((item) => (
            <tr key={keyOf(item)}>
              <td>{item.company_code}</td>
              <td>{basisLabel(item.basis)}</td>
              <td>{item.currency}</td>
              <td>{originLabel(item.origin)}</td>
              <td className="amount">{item.total}</td>
              <td className="amount">{item.lines}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function AppliedScope({ view }) {
  const companies = view.companies === 'all' ? 'All accessible companies' : view.companies.split(',').join(', ');
  const dates = view.from && view.to ? `${view.from} to ${view.to} (inclusive)` : 'All posting dates';
  return (
    <section className={`${PREFIX}-scope panel`} aria-label="Applied scope">
      <p><strong>Applied company scope:</strong> {companies}</p>
      <p><strong>Applied invoice posting-date range:</strong> {dates}</p>
      <p className={`${PREFIX}-scope-basis`}>The date range applies to invoice posting date.</p>
    </section>
  );
}

function Page({ view }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState('');
  const [chosenKey, setChosenKey] = useState('');
  const [tab, setTab] = useState('overview');

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    readSummary(view, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(failure);
    });
    return () => controller.abort();
  }, [view, reload]);

  const refresh = () => setReload((value) => value + 1);
  const totals = data && Array.isArray(data.totals) ? data.totals : [];
  const combos = combosOf(totals);
  const combo = combos.find((entry) => entry.key === selection) ?? combos[0] ?? null;
  const currencies = [...new Set(totals.map((item) => item.currency))];
  const chosen = combo ? combo.rows.find((item) => keyOf(item) === chosenKey) ?? null : null;
  const covered = data?.covered_from && data?.covered_to ? `${data.covered_from} to ${data.covered_to}` : 'unavailable';
  const version = data?.version === null || data?.version === undefined ? 'unknown' : data.version;
  const showEurNote = totals.length > 0 && (currencies.length > 1 || currencies.includes('EUR'));

  const stateBlock = (
    <>
      {error?.code === 'SourceNotPublished' ? <UnpublishedStatus /> : error && (
        <p role="alert" className={`${PREFIX}-error`}>
          {`Invoiced by company could not be loaded: ${error.message}. `}
          <button type="button" onClick={refresh}>Refresh report</button>
        </p>
      )}
      {!data && !error && <p role="status" className={`${PREFIX}-status`}>Loading invoiced by company…</p>}
      {data && (
        <>
          <p className={`${PREFIX}-meta`}>
            Data version {version} · Published coverage: {covered} · Selected posting dates:{' '}
            {view.from && view.to ? `${view.from} to ${view.to}` : 'none selected'}
          </p>
          {data.not_published?.length > 0 && (
            <p role="note" className={`${PREFIX}-hint`}>Not loaded yet for: {data.not_published.join(', ')}.</p>
          )}
          {data.readiness === 'partial' && (
            <p role="status" className={`${PREFIX}-partial`}>
              Partial: the data covers {covered}, and you asked for {view.from && view.to ? `${view.from} to ${view.to}` : 'all posting dates'}.
              The totals below are for the covered dates only.
            </p>
          )}
          {data.readiness === 'wrong-period' && (
            <p role="status">No data for these dates. The data covers {covered}.</p>
          )}
          {data.readiness === 'no-data' && <p role="status">No invoices in this selection.</p>}
          {totals.length === 0 && data.readiness !== 'wrong-period' && data.readiness !== 'no-data' && (
            <p role="status">No invoiced totals were returned for this selection. Amounts are unknown, not zero.</p>
          )}
        </>
      )}
    </>
  );

  const headline = combo ? (
    <div className="txt">
      <span className="big">{basisLabel(combo.basis)} · {combo.currency}</span>
      <span className="cap">One basis and currency at a time. PO and No PO bars stay separate; no company or cross-currency total is shown.</span>
    </div>
  ) : null;

  const overview = (
    <>
      <h2>Basis and currency totals</h2>
      {stateBlock}
      {combo && (
        <>
          <div className={`chips ${PREFIX}-chips`} role="group" aria-label="Basis and currency">
            {combos.map((entry) => (
              <button type="button" key={entry.key}
                className={`chip${entry === combo ? ' active' : ''}`}
                aria-pressed={entry === combo}
                aria-label={`${basisLabel(entry.basis)} · ${entry.currency}: Show ${basisLabel(entry.basis)} basis in ${entry.currency}`}
                onClick={() => { setSelection(entry.key); setChosenKey(''); }}>
                {basisLabel(entry.basis)} · {entry.currency}
              </button>
            ))}
          </div>
          <CompanyBars combo={combo} chosenKey={chosenKey} onChoose={setChosenKey} />
          {chosen && (
            <p role="status" className={`${PREFIX}-detail`}>
              Selected bar: {chosen.company_code} · {originLabel(chosen.origin)} · {basisLabel(chosen.basis)} basis · {chosen.currency}
              {' '}— exact amount {chosen.total} {chosen.currency} · {chosen.lines} lines (as returned).
            </p>
          )}
          <ExactTable rows={combo.rows}
            caption="Exact invoiced amounts and line counts by company, basis, currency and source, for the selected basis and currency" />
          {showEurNote && (
            <p role="note" className={`${PREFIX}-eur-note`}>
              EUR group view: Coming later. There is no group total in EUR or any other currency;
              each basis and currency stays separate.
            </p>
          )}
        </>
      )}
    </>
  );

  const rowsPanel = (
    <section aria-label="Rows">
      <h2>Rows</h2>
      {stateBlock}
      {data && (
        <>
          <p className={`${PREFIX}-row-count`}>Showing {totals.length} summary row(s) from the published summary.</p>
          {totals.length > 0 && (
            <ExactTable rows={totals}
              caption="Exact invoiced amounts and line counts by company, basis, currency and source, for every returned basis and currency" />
          )}
        </>
      )}
    </section>
  );

  const exportsPanel = (
    <section aria-label="Exports">
      <h2>Exports</h2>
      {stateBlock}
      <p role="note" className={`${PREFIX}-exports-note`}>
        The Invoiced summary service declares no export function for these company totals, so there is no file to
        download here. Export invoice lines instead from the <a href="#/report/invoiced">Invoiced report</a>&#39;s
        Exports tab (Lines export).
      </p>
    </section>
  );

  const footNote = data ? (
    <>
      <span>Source: Invoiced summary (invoiced/summary)</span>
      <span>Data version {version}</span>
      <span>Published coverage: {covered}</span>
      <span>Read only · subject to reconciliation</span>
    </>
  ) : null;

  const calculation = [
    ...calculationLines(INVOICED_BY_COMPANY_NOTES),
    ...(data ? [{
      label: 'Data version',
      text: covered !== 'unavailable'
        ? `Data version ${version}, covering ${covered}.`
        : `Data version ${version}; published coverage is unavailable.`,
    }] : []),
  ];

  return (
    <div className={PREFIX}>
      <style>{styles}</style>
      <ReportFrame
        ariaLabel="Invoiced by company report"
        eyebrow="Group finance / report"
        definition={INVOICED_BY_COMPANY_NOTES.definition}
        calculation={calculation}
        scopeBar={<AppliedScope view={view} />}
        headline={headline}
        tab={tab}
        onTabChange={setTab}
        overview={overview}
        rows={rowsPanel}
        exports={exportsPanel}
        footNote={footNote}
      />
    </div>
  );
}

export default { id: 'invoiced-by-company', title: 'Invoiced by company', order: 122, area: 'group-finance', kind: 'report', Page };
