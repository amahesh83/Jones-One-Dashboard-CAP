// The business-area dashboards in group currency EUR (decision 37). Every amount, total and state is read from
// the server's EUR contracts (srv/eur-types.cds); nothing is converted, added or averaged in the browser. The
// browser only formats and orders server-returned rows for display.
import { createContext, useContext, useMemo, useState } from 'react';
import { datedText } from './date-format.js';
import { createAreaFormat } from './area-company-first.js';
import { MIGRATED, MIGRATED_NOTE, bucketLabel } from './age-bucket.js';
import {
  EUR_NOTHING_PUBLISHED, EurFigure, eurGroupAmount, eurReason, eurRefused, usedTypes, eurTableStyles,
} from './eur-figures.jsx';
import { EurLabelLine, EurSwitch, eurPartStyles } from './eur-parts.jsx';
import { IncompleteOriginEurControl, OriginEurTable } from './incomplete-origin-eur.jsx';
import { EUR_SUM_NOTE, eurLabel, eurRateTypeChanged } from './eur-view.js';
import SortByControl from './sort-control.jsx';
import { sortRecords } from './sort-utils.js';
import { failureMessageFor } from './service-state.js';
import { originText, useDataOrigin } from './data-origin.js';
import { monthLabel } from './home-drill.js';
import { SUPPLIER_CLASS_ORIGIN_NOTE } from './report-notes.js';
import { REPORT_DEFINITIONS } from './library.jsx';
import {
  EUR_COMPANY_SORTS, EUR_DPC_SORTS, areaEurMeasures, barWidthsFor, dpcAllFigure,
  eurCompanyRows, eurFiguresOfResult, isSeveralCompanies, rankDpcCompanies, rankEurCompanies, sortEurBuckets,
} from './area-eur.js';

const EurFormatContext = createContext(null);
const useEurFormat = () => useContext(EurFormatContext);

const valueText = (value) => (value === undefined || value === null ? '—' : String(value));
const joinLabel = (...parts) => parts.filter(Boolean).join(' · ');
const originTextOf = (origin) => (origin === 'NON_PO' ? 'No PO' : origin === 'PO' ? 'With a PO' : valueText(origin));

function CountValue({ value }) {
  const { format } = useEurFormat();
  const result = format.countResult(value);
  if (!result.ok) return <span className="area-missing">—</span>;
  return <span className="area-count" title={result.fullText}>{result.text}</span>;
}

function scrollTableWithKeyboard(event) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  event.currentTarget.scrollLeft += event.key === 'ArrowRight'
    ? Math.round(event.currentTarget.clientWidth * 0.8) : -Math.round(event.currentTarget.clientWidth * 0.8);
}

function panelFootnote(meta, asOfLabel = 'Loaded', source = null) {
  if (!meta) return '';
  const parts = [
    source,
    meta.version === null || meta.version === undefined ? 'No data version returned' : `Data version ${meta.version}`,
    meta.coveredFrom && meta.coveredTo ? `Coverage ${datedText(meta.coveredFrom)} to ${datedText(meta.coveredTo)}` : null,
    meta.asOf ? `${asOfLabel} ${meta.asOf}` : null,
    meta.readiness === 'partial' ? 'Partial coverage for the selected dates' : null,
    meta.note,
  ].filter(Boolean);
  return datedText(parts.join(' · '));
}

function EurHow({ definitionId, how = null }) {
  const definition = definitionId ? REPORT_DEFINITIONS[definitionId] : null;
  if (!definition && !how) return null;
  return (
    <details className="area-how">
      <summary>How this is calculated</summary>
      {definition && <p>{definition}</p>}
      {how && <p>{how}</p>}
    </details>
  );
}

function errorKind(error) {
  if (error?.code === 'SourceNotPublished' || error?.status === 424) return 'not-published';
  if (error?.code === 'VersionChanged' || error?.status === 409) return 'version-changed';
  if (error?.status === 404) return 'unavailable';
  return 'error';
}

// Loading, refused and failed states of one EUR read. A refusal never shows a company-currency amount as EUR.
function EurStatus({ result, label, onRetry }) {
  if (!result) return <p role="status" className="area-state">Loading {label.toLowerCase()}…</p>;
  if (result.status === 'ready') {
    return <p role="status" className="area-state">The service returned no EUR figures for this selection.</p>;
  }
  if (result.status !== 'error') return null;
  const error = result.error;
  if (eurRefused(error)) {
    return (
      <p role="status" className="area-state">
        <strong>{eurReason(error)}</strong> No figure is shown in Group EUR. Choose Company currency to see the figures of this area.
      </p>
    );
  }
  const kind = errorKind(error);
  if (kind === 'not-published') {
    return <p className="area-state"><strong>— Not published yet.</strong> Missing publication is not an empty result and does not mean zero.</p>;
  }
  if (kind === 'unavailable') {
    return <p className="area-state"><strong>— Not available yet.</strong> This figure needs a summary that is not published yet.</p>;
  }
  if (kind === 'version-changed') {
    return (
      <p role="alert" className="area-state area-state-error">The data version changed while this panel was loading, so its previous values are withheld.
        <button type="button" className="area-mini-btn" onClick={onRetry}>Refresh</button></p>
    );
  }
  return (
    <p role="alert" className="area-state area-state-error">
      {failureMessageFor(error, label, 'the service could not be loaded')}{' '}
      <button type="button" className="area-mini-btn" onClick={onRetry}>Retry</button>
    </p>
  );
}

function EurNotice({ item }) {
  return (
    <div className="area-panel area-notice" role="group" aria-label={`${item.title}: Unavailable`}>
      <div className="area-panel-head">
        <h2>{item.title}</h2>
        <span className="area-badge warn">Unavailable</span>
      </div>
      {item.reason && <p>{item.reason}</p>}
    </div>
  );
}

// A server-returned EUR amount with its state and count of lines without a rate. Missing is never zero.
function EurAmt({ value, state, missingLines = 0 }) {
  const { preferences } = useEurFormat();
  return eurGroupAmount({
    eur_status: state ?? 'ready', amount_eur: value ?? null, lines_without_rate: missingLines ?? 0,
  }, preferences);
}

function EurBars({ bars, onNavigate, reportId, reportTitle }) {
  const widths = barWidthsFor(bars.map((bar) => bar.rawValue));
  return (
    <div className="area-chart-bars" role="group" aria-label={`${reportTitle} chart`}>
      {bars.map((bar, index) => (
        <button type="button" className="area-bar-row" key={`${bar.label}|${index}`}
          onClick={() => onNavigate?.(reportId)}
          title={bar.accessible || undefined}
          aria-label={`${bar.label}: ${bar.accessible || bar.value}. Open the ${reportTitle} report.`}>
          <span className="area-bar-label">{bar.label}</span>
          <span className="area-bar-track" aria-hidden="true">
            <span className={`area-bar-fill${String(bar.rawValue).startsWith('-') ? ' negative' : ''}`}
              style={{ width: `${widths[index]}%` }} />
          </span>
          <span className="area-bar-value">{' '}{bar.value}</span>
        </button>
      ))}
    </div>
  );
}

function companyBars(rows, format) {
  return rows.map((row) => {
    const amount = format.amountResult(row.total, { iso: 'EUR', mixed: true });
    const known = amount.ok && row.state !== 'none' && row.total !== null && row.total !== undefined;
    const note = row.state === 'incomplete' || row.state === 'none' ? 'Incomplete' : '';
    return {
      label: row.company_code,
      rawValue: known ? row.total : '—',
      value: known ? `${amount.text}${note ? ` · ${note}` : ''}` : (note ? `— · ${note}` : '—'),
      accessible: known ? `${amount.accessibleText ?? amount.text}${note ? `, ${note}` : ''}` : (note || 'No value returned'),
    };
  });
}

// One measure in EUR: the server total over the chosen companies with its state, rate label and sum note, and
// the companies ranked by their server-returned EUR amount.
function EurMeasurePanel({
  label, reportId, result, several, onRetry, onNavigate, reportTitle, definitionId = reportId,
}) {
  const { format, preferences } = useEurFormat();
  const [sort, setSort] = useState({ field: 'total', direction: 'desc' });
  const eur = eurFiguresOfResult(result);
  const meta = result?.payload?.meta ?? {};
  const notPublished = meta.notPublished ?? result?.payload?.data?.not_published ?? [];
  const rows = eur ? rankEurCompanies(eurCompanyRows(eur), sort) : [];
  const bars = companyBars(rows, format);
  return (
    <section className="area-panel area-eur-measure" aria-label={`${label} in EUR`}>
      <div className="area-panel-head">
        <div>
          <h2>{label} · Group EUR</h2>
          {eur && <p className="area-panel-sub">Server total over the chosen companies, with each company’s figure. Companies can be ranked by amount.</p>}
        </div>
      </div>
      {!eur ? (
        <EurStatus result={result} label={label} onRetry={onRetry} />
      ) : (
        <>
          <p className="area-eur-figure"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
          <EurLabelLine reportId={reportId} rateType={eur.rate_type} usedTypes={usedTypes(eur)} postingDateLines={eur.posting_date_lines} />
          {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
          {notPublished.length > 0 && <p className="eur-label">Not published, so not in these figures: {notPublished.join(', ')}.</p>}
          {rows.length > 0 && (
            <>
              <SortByControl idPrefix={`area-eur-${reportId}`} label={`Sort ${label} companies`}
                options={EUR_COMPANY_SORTS} value={sort} onChange={setSort} />
              {bars.length > 0 && <EurBars bars={bars} reportId={reportId} reportTitle={reportTitle} onNavigate={onNavigate} />}
              <div className="area-table-wrap" role="region" aria-label={`${label} in EUR by company`} tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">{label} in EUR by company as the server returned it</caption>
                  <thead><tr><th scope="col">Company</th><th scope="col" className="amount">EUR amount</th><th scope="col" className="amount">Lines</th></tr></thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.company_code}>
                        <th scope="row">{valueText(row.company_code)}</th>
                        <td className="amount"><EurFigure eur={eur} cell={row} company={row.company_code} preferences={preferences} /></td>
                        <td className="amount"><CountValue value={row.lines} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {rows.length === 0 && <p className="area-state">— No company rows were returned for this selection. Absence is not zero.</p>}
          <p className="area-footnote">{panelFootnote(meta, 'Loaded', meta.source ?? null)}</p>
          <EurHow definitionId={definitionId} />
        </>
      )}
      {onNavigate && reportTitle && (
        <button type="button" className="area-link-btn" onClick={() => onNavigate(reportId)}
          aria-label={`Open report — the ${reportTitle} report`}>Open report <span aria-hidden="true">›</span></button>
      )}
    </section>
  );
}

// The scope band's Group EUR part: the one switch, rate labels with date rules, and the sum note.
export function AreaEurScope({
  areaId, view, results, groupEur, onGroupEurChange, refused, rateChanged,
}) {
  const measures = groupEur ? areaEurMeasures(areaId, results) : [];
  const several = isSeveralCompanies(view);
  const firstRateType = measures[0]?.eur?.rate_type ?? null;
  return (
    <div className="area-scope-eur">
      <style>{eurPartStyles}</style>
      <EurSwitch value={groupEur ? 'eur' : 'company'} available={!refused}
        reason={refused ? eurReason(refused) : undefined} label="Group EUR choice"
        onChange={(next) => onGroupEurChange?.(next === 'eur')} />
      {groupEur && !refused && (
        <p className="eur-label"><strong>Group EUR applied</strong> · server-converted totals and rows</p>
      )}
      {groupEur && refused && (
        <p className="eur-label">No figure is shown in Group EUR. Choose Company currency to see the figures of this area.</p>
      )}
      {groupEur && !refused && measures.map((measure) => {
        const text = eurLabel({
          reportId: measure.reportId, rateType: measure.eur.rate_type,
          usedTypes: usedTypes(measure.eur), postingDateLines: measure.eur.posting_date_lines,
        });
        return text ? <p className="eur-label" key={measure.call}><strong>{measure.label}:</strong> {text}</p> : null;
      })}
      {groupEur && !refused && several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
      {groupEur && rateChanged && firstRateType && <p role="status" className="eur-label">{eurRateTypeChanged(firstRateType)}</p>}
    </div>
  );
}

// --- Procurement -------------------------------------------------------------------------------

function ProcurementEur({ area, results, view, reports, onNavigate, onRetry }) {
  const { format, preferences } = useEurFormat();
  const several = isSeveralCompanies(view);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const counts = results['po-counts-companies'];
  const ageing = results['commitment-ageing'];
  const countRows = counts?.status === 'ready' && Array.isArray(counts.payload.rows) ? counts.payload.rows : [];
  const summary = ageing?.status === 'ready' ? ageing.payload.summary : null;
  const eur = eurFiguresOfResult(ageing);
  const bandTotals = Array.isArray(summary?.band_totals) ? summary.band_totals : [];
  const over90 = bandTotals.filter((row) => {
    const match = /^(\d+)\+$/.exec(String(row.bucket ?? ''));
    return match ? BigInt(match[1]) > 90n : false;
  });
  const groups = ageing?.status === 'ready' && Array.isArray(ageing.payload.rows) ? ageing.payload.rows : [];
  const monthly = area.unavailable?.find((item) => item.title === 'Monthly PO activity');
  const statusMix = area.unavailable?.find((item) => item.title === 'PO status mix');
  return (
    <>
      <section className="area-cards" aria-label="Procurement indicators">
        <article className="area-card area-card-primary" aria-label="Orders placed">
          <div className="area-card-head"><span>Orders placed</span></div>
          {counts?.status === 'ready' ? (countRows.length > 0 ? (
            <ul className="area-card-list">{countRows.map((row) => (
              <li key={row.company_code}>
                <b><CountValue value={row.po_headers} /> orders</b>
                <span>{row.company_code} · <CountValue value={row.po_lines} /> lines{row.date_from && row.date_to ? ` · coverage ${datedText(row.date_from)} to ${datedText(row.date_to)}` : ''}</span>
              </li>
            ))}</ul>
          ) : <p className="area-state">— No PO count rows were returned.</p>) : <EurStatus result={counts} label="Orders placed" onRetry={onRetry} />}
          <span className="area-card-small">Counts only, no amounts · published coverage dates shown; dashboard dates do not filter this read.</span>
        </article>
        <article className="area-card" aria-label="Still open">
          <div className="area-card-head"><span>Still open</span></div>
          <span className="area-card-big" aria-hidden="true">—</span>
          <p className="area-state">Open-order counts are not published. Their value is in the Open Commitment report.</p>
        </article>
        <article className="area-card" aria-label="Overdue orders">
          <div className="area-card-head"><span>Overdue orders</span></div>
          <span className="area-card-big" aria-hidden="true">—</span>
          <p className="area-state">No published overdue-order count. Delivery dates are not published; published lifecycle statuses stay independent in PO Overview.</p>
        </article>
        <article className="area-card" aria-label="Over 90 days">
          <div className="area-card-head"><span>Over 90 days</span></div>
          {ageing?.status === 'error' ? <EurStatus result={ageing} label="Over 90 days" onRetry={onRetry} />
            : ageing?.status === 'ready' ? (over90.length > 0 ? (
              <ul className="area-card-list">{over90.map((row) => (
                <li key={row.bucket}>
                  <b><CountValue value={row.lines} /> lines</b>
                  <span>{bucketLabel(row.bucket)} · <EurAmt value={row.total} state={row.state} missingLines={row.lines_without_rate} /></span>
                </li>
              ))}</ul>
            ) : <p className="area-state">— No 91+ age bucket rows were returned.</p>) : <p role="status" className="area-state">Loading over 90 days…</p>}
          <span className="area-card-small">{ageing?.status === 'ready' && ageing.payload.meta?.asOf ? `Business-date snapshot ${datedText(ageing.payload.meta.asOf)} · ` : ''}Published 91+ bucket from PO document date, not a missed delivery date.</span>
        </article>
      </section>

      <section className="area-panel" aria-label="PO counts by company">
        <div className="area-panel-head"><div><h2>PO counts by company</h2>
          <p className="area-panel-sub">Counts only, no amounts. Counts stay as published; Group EUR changes amounts, not counts.</p></div></div>
        {counts?.status === 'ready' ? (countRows.length > 0 ? (
          <div className="area-table-wrap" role="region" aria-label="PO counts by company table" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
            <table className="area-table">
              <caption className="area-sr">PO counts by company as returned</caption>
              <thead><tr><th scope="col">Company</th><th scope="col" className="amount">PO headers</th><th scope="col" className="amount">PO lines</th><th scope="col">Currency</th><th scope="col">Coverage</th></tr></thead>
              <tbody>{countRows.map((row) => (
                <tr key={row.company_code}>
                  <th scope="row">{valueText(row.company_code)}</th>
                  <td className="amount"><CountValue value={row.po_headers} /></td>
                  <td className="amount"><CountValue value={row.po_lines} /></td>
                  <td>{valueText(row.currency)}</td>
                  <td>{row.date_from && row.date_to ? `${datedText(row.date_from)} to ${datedText(row.date_to)}` : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="area-state">— No PO count rows were returned.</p>) : <EurStatus result={counts} label="PO counts" onRetry={onRetry} />}
      </section>

      <div className="area-figure-grid">
        <EurMeasurePanel label="Committed" reportId="committed" result={results['committed-summary']} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('committed', 'Committed')} />
        <EurMeasurePanel label="Open commitment" reportId="open-commitment" result={results['open-commitment-summary']} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('open-commitment', 'Open Commitment')} />
      </div>

      <div className="area-charts">
        <EurNotice item={{ title: monthly?.title ?? 'Monthly PO activity', reason: monthly?.reason ?? 'No monthly purchase-order series is published.' }} />
        <EurNotice item={{ title: statusMix?.title ?? 'PO status mix', reason: statusMix?.reason ?? 'No mutually exclusive PO status measure is published.' }} />
      </div>

      <section className="area-panel" aria-label="Open commitments by age in EUR">
        <div className="area-panel-head">
          <div>
            <h2>Open commitments by age · Group EUR</h2>
            <p className="area-panel-sub">Published commitment-ageing groups converted by the server at the rate of the key date. Open the Commitment Ageing report for EUR line lists; the company-currency line drawer is not shown in Group EUR.</p>
          </div>
        </div>
        {!eur ? <EurStatus result={ageing} label="Open commitments by age" onRetry={onRetry} /> : (
          <>
            <p className="area-eur-figure"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
            <EurLabelLine reportId="commitment-ageing" rateType={eur.rate_type} usedTypes={usedTypes(eur)} postingDateLines={eur.posting_date_lines} />
            {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            <p className="area-ageing-note">Age is whole days from the PO document date to the published business date snapshot; an old PO is not inherently overdue and this is not a missed delivery date. Buckets are added up by the server in EUR and stay separate by age band. The published buckets end at 91+, so 91–180 and 181+ paths are not published.</p>
            {bandTotals.length > 0 && (
              <div className="area-table-wrap" role="region" aria-label="Age band totals in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">Open commitment age band totals in EUR over the chosen companies</caption>
                  <thead><tr><th scope="col">Bucket</th><th scope="col" className="amount">Open commitment</th><th scope="col" className="amount">Lines</th></tr></thead>
                  <tbody>{bandTotals.map((row) => (
                    <tr key={row.bucket}>
                      <th scope="row">{valueText(row.bucket)}</th>
                      <td className="amount"><EurAmt value={row.total} state={row.state} missingLines={row.lines_without_rate} /></td>
                      <td className="amount"><CountValue value={row.lines} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {groups.length > 0 ? (
              <div className="area-table-wrap" role="region" aria-label="Commitment ageing groups in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">Published commitment-ageing groups in EUR by company, category and bucket as returned</caption>
                  <thead><tr><th scope="col">Company</th><th scope="col">Category</th><th scope="col">Bucket</th><th scope="col" className="amount">Open commitment</th><th scope="col" className="amount">Lines</th></tr></thead>
                  <tbody>{groups.map((row, index) => (
                    <tr key={`${row.company_code}|${row.category}|${row.bucket}|${index}`}>
                      <th scope="row">{valueText(row.company_code)}</th>
                      <td>{valueText(row.category)}</td>
                      <td>{valueText(row.bucket)}</td>
                      <td className="amount"><EurAmt value={row.amount_eur} state={row.eur_status} missingLines={row.lines_without_rate} /></td>
                      <td className="amount"><CountValue value={row.lines} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="area-state">— No commitment-ageing groups were returned for this selection.</p>}
            <p className="area-footnote">{panelFootnote(ageing.payload.meta, 'Business date', 'Source: published commitment ageing')}</p>
            <EurHow definitionId="commitment-ageing" />
            <button type="button" className="area-link-btn" onClick={() => onNavigate('commitment-ageing')}
              aria-label={`Open report — the ${titleFor('commitment-ageing', 'Commitment Ageing')} report`}>Open report <span aria-hidden="true">›</span></button>
          </>
        )}
      </section>
    </>
  );
}

// --- Finance & Payables ------------------------------------------------------------------------

function AgeingBucketsEur({ result, several, reportTitle, onNavigate, onRetry }) {
  const { preferences } = useEurFormat();
  const eur = eurFiguresOfResult(result);
  const rows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  return (
    <section className="area-panel area-supporting area-ageing" aria-label="Invoice ageing by bucket in EUR">
      <div className="area-ageing-head">
        <h3>Invoice ageing by bucket · Group EUR</h3>
        <button type="button" className="area-link-btn" onClick={() => onNavigate('payables-ageing')}
          aria-label={`Open ageing report — the ${reportTitle} report`}>Open ageing report <span aria-hidden="true">›</span></button>
      </div>
      {!eur ? <EurStatus result={result} label="Invoice ageing by bucket" onRetry={onRetry} /> : (
        <>
          <p className="area-eur-figure"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
          <EurLabelLine reportId="payables-ageing" rateType={eur.rate_type} usedTypes={usedTypes(eur)} postingDateLines={eur.posting_date_lines} />
          {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
          <p className="area-ageing-note">Invoice age — open since posting date. Each open item is converted to EUR by the server at the rate of the key date; buckets are added up by the server. Posting-date ageing only; due-date ageing is not available. Normal vendor items form the payable; standard SAP special G/L items are shown separately and are never treated as Jones down-payment chains (decisions 32 and 33).</p>
          {rows.length > 0 ? (
            <div className="area-table-wrap" role="region" aria-label="Invoice age bucket rows in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table area-ageing-table">
                <caption className="area-sr">Open supplier invoice age buckets in EUR by company, bucket and as-of date as returned</caption>
                <thead><tr><th scope="col">Company</th><th scope="col">Bucket</th><th scope="col" className="amount">Open amount</th><th scope="col">Age basis</th><th scope="col">As of</th><th scope="col" className="amount">Lines</th></tr></thead>
                <tbody>{rows.map((row) => (
                  <tr key={`${row.company_code}|${row.bucket}`}>
                    <th scope="row">{valueText(row.company_code)}</th>
                    <td>{bucketLabel(row.bucket)}{row.bucket === MIGRATED && <><br /><small>{MIGRATED_NOTE}</small></>}</td>
                    <td className="amount"><EurAmt value={row.amount_eur} state={row.eur_status} missingLines={row.lines_without_rate} /></td>
                    <td>{row.age_basis === 'posting_date' ? 'Invoice age · posting_date' : valueText(row.age_basis)}</td>
                    <td>{datedText(valueText(row.as_of))}</td>
                    <td className="amount"><CountValue value={row.line_count} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="area-state">— No age-bucket rows were returned for this selection.</p>}
          <p className="area-footnote">{panelFootnote(result.payload.meta, 'Loaded', 'Source: published payables ageing')}</p>
          <EurHow definitionId="payables-ageing" />
        </>
      )}
    </section>
  );
}

function FiscalEurSection({
  result, title, originFilter = null, reportId = 'fiscal-trend', reportTitle, onNavigate, onRetry, several, subtitle,
}) {
  const { format, preferences } = useEurFormat();
  const eur = eurFiguresOfResult(result);
  const meta = result?.payload?.meta ?? {};
  const allRows = result?.status === 'ready' && Array.isArray(result.payload.rows) ? result.payload.rows : [];
  const rows = originFilter ? allRows.filter((row) => row.origin === originFilter) : allRows;
  const latest = rows.map((row) => row.fiscal_year).filter(Boolean).sort().slice(-1)[0] ?? '';
  const chartRows = rows.filter((row) => row.fiscal_year === latest)
    .sort((a, b) => Number(a.fiscal_period) - Number(b.fiscal_period) || String(a.origin ?? '').localeCompare(String(b.origin ?? '')));
  const bars = chartRows.map((row) => {
    const amount = format.amountResult(row.total, { iso: 'EUR', mixed: true });
    const known = amount.ok && row.state !== 'none';
    const note = row.state === 'incomplete' || row.state === 'none' ? 'Incomplete' : '';
    const origin = originFilter ? '' : ` · ${originTextOf(row.origin)}`;
    const label = `${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}${origin}`;
    return {
      label,
      rawValue: known ? row.total : '—',
      value: known ? `${amount.text}${note ? ` · ${note}` : ''}` : (note ? `— · ${note}` : '—'),
      accessible: known ? `${amount.accessibleText ?? amount.text}${note ? `, ${note}` : ''}` : (note || 'No value returned'),
    };
  });
  const tableRows = [...rows].sort((a, b) => String(b.fiscal_year).localeCompare(String(a.fiscal_year))
    || Number(a.fiscal_period) - Number(b.fiscal_period)
    || String(a.origin ?? '').localeCompare(String(b.origin ?? '')));
  return (
    <section className="area-panel area-chart" aria-label={title}>
      <div className="area-panel-head">
        <div>
          <h2>{title} · Group EUR</h2>
          <p className="area-panel-sub">{subtitle}</p>
        </div>
      </div>
      {!eur ? <EurStatus result={result} label={title} onRetry={onRetry} /> : (
        <>
          <p className="area-eur-figure"><EurFigure eur={eur} cell={eur} preferences={preferences} /></p>
          <EurLabelLine reportId="fiscal-trend" rateType={eur.rate_type} usedTypes={usedTypes(eur)} postingDateLines={eur.posting_date_lines} />
          {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
          {(meta.notPublished ?? []).length > 0 && <p className="eur-label">Not published, so not in these figures: {meta.notPublished.join(', ')}.</p>}
          {bars.length > 0 && (
            <>
              <p className="area-chart-unit">{joinLabel('Group EUR', latest ? `fiscal year ${latest}` : null, originFilter === 'PO' ? 'PO-linked' : null, 'amount in EUR')}</p>
              <EurBars bars={bars} reportId={reportId} reportTitle={reportTitle} onNavigate={onNavigate} />
            </>
          )}
          {tableRows.length > 0 ? (
            <div className="area-table-wrap" role="region" aria-label={`${title} exact periods`} tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Exact fiscal-period totals in EUR as returned by the server</caption>
                <thead><tr><th scope="col">Period</th>{!originFilter && <th scope="col">Origin</th>}<th scope="col" className="amount">Total</th><th scope="col" className="amount">Lines</th></tr></thead>
                <tbody>{tableRows.map((row, index) => (
                  <tr key={`${row.fiscal_year}|${row.fiscal_period}|${row.origin}|${index}`}>
                    <th scope="row">{`${row.fiscal_year} / ${String(row.fiscal_period).padStart(2, '0')}`}{Number(row.fiscal_period) >= 13 ? ' (special period, no calendar date)' : ''}</th>
                    {!originFilter && <td>{originTextOf(row.origin)}</td>}
                    <td className="amount"><EurAmt value={row.total} state={row.state} missingLines={row.lines_without_rate} /></td>
                    <td className="amount"><CountValue value={row.lines} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="area-state">— No fiscal-period rows were returned for this selection. Absence is not zero.</p>}
          {tableRows.some((row) => Number(row.fiscal_period) >= 13) && <p className="area-chart-note">Special periods 13–16 have no calendar dates and are listed separately, never drawn as calendar months.</p>}
          <p className="area-footnote">{panelFootnote(meta, 'Loaded', 'Source: published fiscal periods')}</p>
          <EurHow definitionId="fiscal-trend" />
          <button type="button" className="area-link-btn" onClick={() => onNavigate(reportId)}
            aria-label={`Open report — the ${reportTitle} report`}>Open report <span aria-hidden="true">›</span></button>
        </>
      )}
    </section>
  );
}

function PayablesEur({
  area, results, view, reports, onNavigate, onRetry,
  groupEur = false, onGroupEurChange, eurProbe, eurRateType = null, eurRateChanged = false, numberPreferences,
}) {
  const { preferences } = useEurFormat();
  const several = isSeveralCompanies(view);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const invoiced = results['invoiced-summary'];
  const rows = invoiced?.status === 'ready' && Array.isArray(invoiced.payload.data?.totals) ? invoiced.payload.data.totals : [];
  const unresolved = results['incomplete-origin'];
  const unresolvedRows = unresolved?.status === 'ready' && Array.isArray(unresolved.payload.rows) ? unresolved.payload.rows : [];
  const missing = unresolvedRows.filter((row) => typeof row.missing_origins === 'string' && row.missing_origins.trim() !== '');
  const probeError = eurProbe?.error?.code === 'SourceNotPublished' ? EUR_NOTHING_PUBLISHED : eurProbe?.error ?? null;
  const unresolvedEurRefusal = Boolean(unresolved?.status === 'error' && eurRefused(unresolved.error));
  const originRateType = eurRateType ?? eurProbe?.rateType ?? null;
  const timing = results['timing-coverage'];
  const timingRows = timing?.status === 'ready' && Array.isArray(timing.payload.rows) ? timing.payload.rows : [];
  return (
    <>
      <div className="area-charts-grid two">
        <EurMeasurePanel label="Invoiced" reportId="invoiced" result={invoiced} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('invoiced', 'Invoiced')} />
        <section className="area-panel" aria-label="Invoiced by origin in EUR">
          <div className="area-panel-head">
            <div>
              <h2>Invoiced by origin · Group EUR</h2>
              <p className="area-panel-sub">Server rows by company and origin, converted at the translation date of each document. Origins stay separate; a row with lines without a rate is not a total.</p>
            </div>
          </div>
          {invoiced?.status !== 'ready' ? <EurStatus result={invoiced} label="Invoice origin" onRetry={onRetry} /> : rows.length > 0 ? (
            <div className="area-table-wrap" role="region" aria-label="Invoiced origin rows in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Invoiced totals in EUR by company and origin as returned</caption>
                <thead><tr><th scope="col">Company</th><th scope="col">Origin</th><th scope="col" className="amount">EUR amount</th><th scope="col" className="amount">Lines</th></tr></thead>
                <tbody>{rows.map((row, index) => (
                  <tr key={`${row.company_code}|${row.origin}|${index}`}>
                    <th scope="row">{valueText(row.company_code)}</th>
                    <td>{originTextOf(row.origin)}</td>
                    <td className="amount"><EurAmt value={row.total} state={row.state} missingLines={row.lines_without_rate} /></td>
                    <td className="amount"><CountValue value={row.lines} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="area-state">— No Invoiced rows were returned for this selection. Absence is not zero.</p>}
          <p className="area-footnote">{panelFootnote(invoiced?.payload?.meta, 'Loaded', 'Source: published invoices')}</p>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('invoiced')}
            aria-label={`Open report — the ${titleFor('invoiced', 'Invoiced')} report`}>Open report <span aria-hidden="true">›</span></button>
        </section>
      </div>

      <section className="area-panel" aria-label="Invoice origin">
        <div className="area-panel-head">
          <div>
            <h2>Origin unresolved</h2>
            <p className="area-panel-sub">Incomplete-origin groups in EUR where a required origin is absent; no amount is shown as zero and no percentage is derived in the browser.</p>
          </div>
        </div>
        <div className="area-origin-group">
          <p className="area-origin-group-title">Origin unresolved</p>
          <IncompleteOriginEurControl groupEur={groupEur} onGroupEurChange={onGroupEurChange}
            available={Boolean(eurProbe?.ready)} loading={Boolean(eurProbe?.loading)}
            error={unresolvedEurRefusal ? unresolved.error : probeError} rateType={originRateType}
            rateChanged={eurRateChanged} showBack={groupEur && Boolean(unresolved?.error)} />
          {groupEur && unresolvedEurRefusal ? (
            <p role="status" className="area-state">
              <strong>{eurReason(unresolved.error)}.</strong> No figure is shown in Group EUR. Choose Company
              currency to see the incomplete-origin groups of this check.
            </p>
          ) : unresolved?.status === 'ready' ? (
            missing.length > 0 ? (
              <>
                <OriginEurTable rows={missing} preferences={numberPreferences} />
                <button type="button" className="area-link-btn" onClick={() => onNavigate('needs')}>
                  Review unresolved origins in Action centre <span aria-hidden="true">›</span>
                </button>
              </>
            ) : <p className="area-state">No unresolved origin groups were returned for this scope.</p>
          ) : (
            <EurStatus result={unresolved} label="Unresolved origins" onRetry={onRetry} />
          )}
          <p className="area-ageing-note">Group EUR incomplete-origin groups come from the server, which converts and adds the lines; a missing origin and a line without a rate are never shown as zero or a rate of one. Each row is one company that lacks a required origin. Incomplete-origin evidence is reviewed in the Action centre; no separate unresolved-origin report route is published.</p>
        </div>
      </section>

      <div className="area-charts-grid two">
        <EurMeasurePanel label="Paid" reportId="paid" result={results['paid-summary']} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('paid', 'Paid')} />
        <section className="area-panel fact" aria-label="Payment controls">
          <div className="area-panel-head">
            <div>
              <h2>Payment controls</h2>
              <p className="area-panel-sub">Paid uses the published payment event month; ageing and timing are as-of snapshots with their own returned dates.</p>
            </div>
          </div>
          <div className="area-stat-list">
            <div className="area-stat-row">
              <span className="area-stat-label"><strong>Outstanding payable balance</strong><br />Not available as one combined balance. Open supplier invoices are published by posting-date age bucket in Payables Ageing; no invoice minus payment liability is inferred here.</span>
            </div>
            <div className="area-stat-row">
              <span className="area-stat-label"><strong>Ageing balances</strong><br />Invoice age · open since posting date — open supplier invoices by posting-date age bucket (as-of snapshot)</span>
              <button type="button" className="area-link-btn" onClick={() => onNavigate('payables-ageing')}
                aria-label={`Open report — the ${titleFor('payables-ageing', 'Payables Ageing')} report`}>Open report <span aria-hidden="true">›</span></button>
            </div>
            <div className="area-stat-row">
              <span className="area-stat-label"><strong>Processing time</strong><br />Invoice lag with unscored ambiguous invoices counted separately</span>
              <button type="button" className="area-link-btn" onClick={() => onNavigate('invoice-timing')}
                aria-label={`Open report — the ${titleFor('invoice-timing', 'Invoice Timing')} report`}>Open report <span aria-hidden="true">›</span></button>
            </div>
          </div>
        </section>
      </div>

      <FiscalEurSection result={results['fiscal-periods']} title="PO invoice trend" originFilter="PO" reportId="fiscal-trend"
        reportTitle={titleFor('fiscal-trend', 'Fiscal Trend')} onNavigate={onNavigate} onRetry={onRetry} several={several}
        subtitle="Group EUR over the chosen companies · PO-linked origins only (all origins stay in Invoiced by origin above) · company fiscal periods, not calendar months." />

      <div className="area-charts-grid two">
        <AgeingBucketsEur result={results['ageing-buckets']} several={several}
          reportTitle={titleFor('payables-ageing', 'Payables Ageing')} onNavigate={onNavigate} onRetry={onRetry} />
        <section className="area-panel area-supporting" aria-label="Invoice timing coverage">
          <h3>Invoice timing coverage</h3>
          {timing?.status !== 'ready' ? <EurStatus result={timing} label="Invoice timing coverage" onRetry={onRetry} /> : timingRows.length > 0 ? (
            <div className="area-table-wrap" role="region" aria-label="Invoice timing coverage table" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
              <table className="area-table">
                <caption className="area-sr">Invoice timing coverage by company as returned</caption>
                <thead><tr><th scope="col">Company</th><th scope="col" className="amount">Source invoices</th><th scope="col" className="amount">Date-pair rows</th><th scope="col" className="amount">Ambiguous (unscored)</th></tr></thead>
                <tbody>{timingRows.map((row) => (
                  <tr key={row.company_code}>
                    <th scope="row">{valueText(row.company_code)}</th>
                    <td className="amount"><CountValue value={row.source_invoice_count} /></td>
                    <td className="amount"><CountValue value={row.pair_rows} /></td>
                    <td className="amount"><CountValue value={row.ambiguous_invoices} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="area-state">— No timing coverage rows were returned.</p>}
          <p className="area-footnote">{panelFootnote(timing?.payload?.meta, 'As of', 'Source: published invoice timing')}</p>
        </section>
      </div>
    </>
  );
}

// --- Projects & Margins ------------------------------------------------------------------------

function ProjectsEur({ area, results, reports, onNavigate, onRetry, view }) {
  const { preferences } = useEurFormat();
  const several = isSeveralCompanies(view);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const result = results['dpc-groups'];
  const eur = eurFiguresOfResult(result);
  const figures = result?.status === 'ready' && Array.isArray(result.payload.figures) ? result.payload.figures : [];
  const all = dpcAllFigure(figures);
  const [sort, setSort] = useState({ field: 'certified_period', direction: 'desc' });
  const companyRows = rankDpcCompanies(figures, sort);
  const coverageRows = result?.status === 'ready' && Array.isArray(result.payload.coverageRows) ? result.payload.coverageRows : [];
  const margin = area.unavailable?.find((item) => item.title === 'Project margin forecast');
  const review = area.unavailable?.find((item) => item.title === 'Projects to review');
  const fields = [
    { field: 'certified_period', label: 'Certified this period' },
    { field: 'certified_running_total', label: 'Certified running total (separate from period measures)' },
    { field: 'still_to_pay', label: 'Still to pay' },
    { field: 'retention_held', label: 'Retention held' },
  ];
  return (
    <>
      <div className="area-charts">
        <EurNotice item={{ title: margin?.title ?? 'Project margin forecast', reason: margin?.reason ?? 'Project forecast margin is not published.' }} />
        <EurNotice item={{ title: review?.title ?? 'Projects to review', reason: review?.reason ?? 'Project margin review measures are not published.' }} />
      </div>
      <section className="area-panel" aria-label="Subcontract payments in EUR">
        <div className="area-panel-head">
          <div>
            <h2>Subcontract payments · Group EUR</h2>
            <p className="area-panel-sub">Down payment chain figures converted by the server at the period end. Paid is posted money, shown separately from chain requests. No project margin or forecast is drawn.</p>
          </div>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('dpc-chain-list')}
            aria-label={`View chains — the ${titleFor('dpc-chain-list', 'Down Payment Chain List')} report`}>View chains <span aria-hidden="true">›</span></button>
        </div>
        {!eur ? <EurStatus result={result} label="Down payment chains" onRetry={onRetry} /> : (
          <>
            <EurLabelLine reportId="down-payment-summary" rateType={eur.rate_type} usedTypes={usedTypes(eur)} postingDateLines={eur.posting_date_lines} />
            {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
            {(result.payload.meta?.notPublished ?? []).length > 0 && <p className="eur-label">Not published, so not in these figures: {result.payload.meta.notPublished.join(', ')}.</p>}
            <div className="area-figure-grid">
              {fields.map(({ field, label }) => (
                <div className="area-panel area-figure" role="group" aria-label={`${label} in EUR`} key={field}>
                  <p className="area-figure-label">{label}</p>
                  <p className="area-eur-figure"><EurFigure eur={eur} cell={{ state: all?.state ?? 'none', total: all?.[field] ?? null }} preferences={preferences} /></p>
                </div>
              ))}
            </div>
            <h3>Companies ranked by EUR amount</h3>
            {companyRows.length > 0 ? (
              <>
                <SortByControl idPrefix="area-eur-dpc" label="Sort down payment chain companies"
                  options={EUR_DPC_SORTS} value={sort} onChange={setSort} />
                <div className="area-table-wrap" role="region" aria-label="Down payment chain figures in EUR by company" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                  <table className="area-table">
                    <caption className="area-sr">Down payment chain figures in EUR by company as returned</caption>
                    <thead><tr><th scope="col">Company</th><th scope="col" className="amount">Certified this period</th><th scope="col" className="amount">Certified running total</th><th scope="col" className="amount">Still to pay</th><th scope="col" className="amount">Retention held</th><th scope="col" className="amount">Paid</th></tr></thead>
                    <tbody>{companyRows.map((row) => (
                      <tr key={row.company_code}>
                        <th scope="row">{valueText(row.company_code)}</th>
                        {['certified_period', 'certified_running_total', 'still_to_pay', 'retention_held', 'paid'].map((field) => (
                          <td className="amount" key={field}><EurAmt value={row[field]} state={row.state} missingLines={row.lines_without_rate} /></td>
                        ))}
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            ) : <p className="area-state">— No company figures were returned for this selection.</p>}
            {coverageRows.length > 0 && (
              <>
                <h3 className="area-subhead">FY2025 activity coverage</h3>
                <div className="area-table-wrap" role="region" aria-label="Down payment chains coverage" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                  <table className="area-table">
                    <caption className="area-sr">Down Payment Chains FY2025 activity source coverage: period and running-total windows by company</caption>
                    <thead><tr><th scope="col">Company</th><th scope="col">Period from</th><th scope="col">Period through</th><th scope="col">Running from</th><th scope="col">Running through</th><th scope="col">Chains</th><th scope="col">Documents</th><th scope="col">Segments</th></tr></thead>
                    <tbody>{coverageRows.map((row) => (
                      <tr key={row.company_code}>
                        <th scope="row">{valueText(row.company_code)}</th>
                        <td>{datedText(valueText(row.period_from))}</td><td>{datedText(valueText(row.period_through))}</td>
                        <td>{datedText(valueText(row.running_from))}</td><td>{datedText(valueText(row.running_through))}</td>
                        <td className="amount"><CountValue value={row.chain_rows} /></td><td className="amount"><CountValue value={row.document_rows} /></td><td className="amount"><CountValue value={row.segment_rows} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
            <p className="area-footnote">{panelFootnote(result.payload.meta, 'Loaded', 'Source: published down payment chains')}</p>
            <EurHow definitionId="down-payment-summary" />
            <button type="button" className="area-link-btn" onClick={() => onNavigate('down-payment-summary')}
              aria-label={`Open report — the ${titleFor('down-payment-summary', 'Down Payment Chains')} report`}>Open report <span aria-hidden="true">›</span></button>
          </>
        )}
      </section>
    </>
  );
}

// --- Suppliers ---------------------------------------------------------------------------------

const SUPPLIER_CLASSES = [
  ['CREDITOR', 'Creditor'], ['SUBCONTRACTOR', 'Subcontractor'], ['INTERNAL_EMPLOYEE', 'Internal employee'],
  ['INTERCOMPANY', 'Intercompany'], ['PROVISIONAL_OTHER', 'Provisional other'], ['UNCLASSIFIED', 'Unclassified'],
];
const SUPPLIER_PO_SORT_OPTIONS = [
  { field: 'po_count', direction: 'desc', label: 'PO count: highest first' },
  { field: 'vendor_code', direction: 'asc', label: 'Supplier code: A–Z' },
  { field: 'company_code', direction: 'asc', label: 'Company: A–Z' },
];
const SUPPLIER_PO_SORT_TYPES = { po_count: 'integer', vendor_code: 'text', company_code: 'text', currency: 'text' };

function SuppliersEur({ area, results, reports, onNavigate, onRetry, view }) {
  const { format } = useEurFormat();
  const several = isSeveralCompanies(view);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const spendResult = results['supplier-spend'];
  const poResult = results['po-counts-vendors'];
  const eur = eurFiguresOfResult(spendResult);
  const groups = spendResult?.status === 'ready' && Array.isArray(spendResult.payload.data?.groups) ? spendResult.payload.data.groups : [];
  const [classSort, setClassSort] = useState({ field: 'sortAmount', direction: 'desc' });
  const [poSort, setPoSort] = useState({ field: 'po_count', direction: 'desc' });
  const poRows = poResult?.status === 'ready' && Array.isArray(poResult.payload.rows) ? poResult.payload.rows : [];
  const sortedPoRows = sortRecords(poRows, poSort, SUPPLIER_PO_SORT_TYPES, ['company_code', 'vendor_code', 'currency']);
  const poCurrencies = [...new Set(sortedPoRows.map((row) => row.currency).filter(Boolean))];
  const poCurrency = poCurrencies.includes('EUR') ? 'EUR' : (poCurrencies[0] ?? '');
  const poShown = sortedPoRows.filter((row) => row.currency === poCurrency);
  const poBars = poShown.map((row) => {
    const result = format.countResult(row.po_count);
    const label = joinLabel(row.company_code, row.vendor_code);
    const shown = result.ok ? result.text : '—';
    const accessible = result.ok ? (result.accessibleText ?? result.text) : 'No value returned';
    return { label, rawValue: result.ok ? String(row.po_count) : '—', value: `${shown} POs`, accessible: `${accessible} POs` };
  });
  const topReason = area.unavailable?.find((item) => item.title === 'Top three suppliers and concentration');
  const profileReason = area.unavailable?.find((item) => item.title === 'Supplier profile');
  return (
    <>
      <div className="area-charts-grid two">
        <EurMeasurePanel label="Invoiced by supplier class" reportId="supplier-classes" result={spendResult} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('supplier-classes', 'Spend by supplier class')} />
        <section className="area-panel" aria-label="Spend by supplier class in EUR">
          <div className="area-panel-head">
            <div>
              <h2>Spend by supplier class · Group EUR</h2>
              <p className="area-panel-sub">Server rows by company and supplier class, converted at the translation date of each document. A class with lines without a rate has no amount, never zero; a class with no lines shows 0.00.</p>
            </div>
          </div>
          {!eur ? <EurStatus result={spendResult} label="Spend by supplier class" onRetry={onRetry} /> : groups.length === 0 ? (
            <p className="area-state">— No supplier-class groups were returned for this selection.</p>
          ) : (
            <>
              <SortByControl idPrefix="area-eur-classes" label="Sort supplier classes by" options={[
                { field: 'sortAmount', direction: 'desc', label: 'Amount: highest first' },
                { field: 'sortAmount', direction: 'asc', label: 'Amount: lowest first' },
                { field: 'bucket', direction: 'asc', label: 'Class: A–Z' },
              ]} value={classSort} onChange={setClassSort} />
              {groups.map((group) => {
                const buckets = SUPPLIER_CLASSES.map(([bucket, label]) => {
                  const entry = (group.buckets ?? []).find((candidate) => candidate.bucket === bucket);
                  const missing = Number(entry?.lines_without_rate) || 0;
                  const amount = entry ? entry.amount : null;
                  return {
                    bucket, label, amount, lines_without_rate: missing,
                    state: missing ? (amount === null || amount === undefined ? 'none' : 'incomplete') : 'ready',
                  };
                });
                const ordered = sortEurBuckets(buckets, classSort);
                return (
                  <div className="area-origin-group" key={group.company_code}>
                    <p className="area-origin-group-title">{joinLabel(group.company_code, 'Group EUR')}</p>
                    <div className="area-table-wrap" role="region" aria-label={`Supplier classes in EUR for ${group.company_code}`} tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                      <table className="area-table">
                        <caption className="area-sr">Supplier classes in EUR for {group.company_code} as returned</caption>
                        <thead><tr><th scope="col">Supplier class</th><th scope="col" className="amount">EUR amount</th></tr></thead>
                        <tbody>{ordered.map((entry) => (
                          <tr key={entry.bucket}>
                            <th scope="row">{entry.label}</th>
                            <td className="amount"><EurAmt value={entry.amount} state={entry.state} missingLines={entry.lines_without_rate} /></td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </>
          )}
          <p className="area-footnote">{panelFootnote(spendResult?.payload?.meta, 'Loaded', 'Source: published invoices by supplier class')}</p>
          <EurHow definitionId="supplier-classes" />
        </section>
      </div>
      <p className="area-chart-note">{SUPPLIER_CLASS_ORIGIN_NOTE}</p>
      <div className="area-charts">
        <section className="area-panel area-chart" aria-label="PO count by supplier">
          <div className="area-panel-head">
            <div>
              <h2>PO count by supplier</h2>
              <p className="area-panel-sub">Counts only, no amounts; Group EUR changes amounts, not counts.</p>
            </div>
          </div>
          {poResult?.status !== 'ready' ? <EurStatus result={poResult} label="PO count by supplier" onRetry={onRetry} /> : poShown.length > 0 ? (
            <>
              <p className="area-chart-unit">{poCurrency ? `PO count (not spend) · ${poCurrency}` : 'PO count (not spend)'}</p>
              <SortByControl idPrefix="suppliers-po-chart" label="Sort supplier PO chart by"
                options={SUPPLIER_PO_SORT_OPTIONS} value={poSort} onChange={setPoSort} />
              <EurBars bars={poBars} reportId="supplier-po-counts"
                reportTitle={titleFor('supplier-po-counts', 'Suppliers by PO count')} onNavigate={onNavigate} />
              {poRows.some((row) => row.currency !== poCurrency) && <p className="area-chart-note">Only {poCurrency} is charted here; the other currencies are in the report.</p>}
            </>
          ) : <p className="area-state">— No supplier PO count rows were returned for this selection.</p>}
          <p className="area-footnote">{panelFootnote(poResult?.payload?.meta, 'Loaded', 'Source: published PO counts')}</p>
        </section>
        <section className="area-panel fact" role="group" aria-label="Top three suppliers: Unavailable">
          <div className="area-panel-head"><h2>Top three suppliers</h2><span className="area-badge warn">Unavailable</span></div>
          <p className="area-panel-desc">{topReason?.reason ?? 'Ranked supplier-spend and supplier-concentration measures are not published.'}</p>
          <p className="area-panel-desc">{profileReason?.reason ?? 'A supplier profile needs an authorised stable supplier identity and a combined supplier service.'}</p>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('supplier-classes')}
            aria-label={`Open report — the ${titleFor('supplier-classes', 'Spend by supplier class')} report`}>Open report <span aria-hidden="true">›</span></button>
        </section>
      </div>
    </>
  );
}

// --- Group finance -----------------------------------------------------------------------------

function GroupFinanceEur({ area, results, view, reports, onNavigate, onRetry }) {
  const { format, preferences } = useEurFormat();
  const several = isSeveralCompanies(view);
  const titleFor = (id, fallback) => reports.find((report) => report.id === id)?.title ?? fallback;
  const invoiced = results['invoiced-summary'];
  const monthly = results['invoiced-monthly'];
  const monthlyEur = eurFiguresOfResult(monthly);
  const monthTotals = Array.isArray(monthlyEur?.months) ? monthlyEur.months : [];
  const monthlyRows = monthly?.status === 'ready' && Array.isArray(monthly.payload.data?.months) ? monthly.payload.data.months : [];
  const allocation = results['allocation-summary'];
  const allocationRows = allocation?.status === 'ready' && Array.isArray(allocation.payload.data?.totals) ? allocation.payload.data.totals : [];
  const coverage = results['allocation-coverage'];
  const coverageRows = coverage?.status === 'ready' && Array.isArray(coverage.payload.rows) ? coverage.payload.rows : [];
  const origin = useDataOrigin('allocation');
  const monthlyNote = area.unavailable?.find((item) => item.id === 'monthly-invoiced-average');
  const monthBars = monthTotals.slice().sort((a, b) => String(a.month).localeCompare(String(b.month))).map((row) => {
    const amount = format.amountResult(row.total, { iso: 'EUR', mixed: true });
    const known = amount.ok && row.state !== 'none';
    const note = row.state === 'incomplete' || row.state === 'none' ? 'Incomplete' : '';
    return {
      label: monthLabel(row.month),
      rawValue: known ? row.total : '—',
      value: known ? `${amount.text}${note ? ` · ${note}` : ''}` : (note ? `— · ${note}` : '—'),
      accessible: known ? `${amount.accessibleText ?? amount.text}${note ? `, ${note}` : ''}` : (note || 'No value returned'),
    };
  });
  const sortedMonthly = monthlyRows.slice().sort((a, b) => String(a.company_code).localeCompare(String(b.company_code))
    || String(a.month).localeCompare(String(b.month)));
  const coverageState = coverage?.status !== 'ready';
  return (
    <>
      <div className="area-charts-grid two">
        <EurMeasurePanel label="Invoiced" reportId="invoiced-by-company" result={invoiced} several={several}
          onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('invoiced-by-company', 'Invoiced by company')} />
        <section className="area-panel area-chart" aria-label="Invoiced by month in EUR">
          <div className="area-panel-head">
            <div>
              <h2>Invoiced by month · Group EUR</h2>
              <p className="area-panel-sub">Calendar month of the posting date, converted by the server at the translation date of each document. A month without invoices is not listed.</p>
            </div>
          </div>
          {!monthlyEur ? <EurStatus result={monthly} label="Invoiced by month" onRetry={onRetry} /> : (
            <>
              <EurLabelLine reportId="invoiced-by-company" rateType={monthlyEur.rate_type} usedTypes={usedTypes(monthlyEur)} postingDateLines={monthlyEur.posting_date_lines} />
              {several && <p className="eur-label">{EUR_SUM_NOTE}</p>}
              {monthBars.length > 0 && (
                <EurBars bars={monthBars} reportId="invoiced-by-company"
                  reportTitle={titleFor('invoiced-by-company', 'Invoiced by company')} onNavigate={onNavigate} />
              )}
              {sortedMonthly.length > 0 ? (
                <div className="area-table-wrap" role="region" aria-label="Invoiced by month rows in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                  <table className="area-table">
                    <caption className="area-sr">Invoiced calendar-month totals in EUR by company as returned</caption>
                    <thead><tr><th scope="col">Company</th><th scope="col">Month</th><th scope="col" className="amount">EUR amount</th><th scope="col" className="amount">Lines</th></tr></thead>
                    <tbody>{sortedMonthly.map((row, index) => (
                      <tr key={`${row.company_code}|${row.month}|${index}`}>
                        <th scope="row">{valueText(row.company_code)}</th>
                        <td>{monthLabel(row.month)}</td>
                        <td className="amount"><EurAmt value={row.total} state={row.state} missingLines={row.lines_without_rate} /></td>
                        <td className="amount"><CountValue value={row.lines} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : <p className="area-state">— No monthly Invoiced rows were returned for this selection.</p>}
              <p className="area-footnote">{panelFootnote(monthly.payload.meta, 'Loaded', 'Source: published invoices by month')}</p>
            </>
          )}
        </section>
      </div>

      <FiscalEurSection result={results['fiscal-periods']} title="Fiscal Trend by fiscal period" reportId="fiscal-trend"
        reportTitle={titleFor('fiscal-trend', 'Fiscal Trend')} onNavigate={onNavigate} onRetry={onRetry} several={several}
        subtitle="Columns are fiscal periods (periods 1–12 follow the company fiscal calendar; special periods 13–16 stay separate without dates). They are not labelled as calendar months. Fiscal Trend has its own data version and amount basis; its fiscal-period totals are never added to Invoiced figures." />

      <section className="area-panel area-allocation" aria-label="Live Allocation in EUR">
        <div className="area-panel-head">
          <div>
            <h2>Live Allocation · Group EUR</h2>
            <p className="area-panel-sub">Planned amounts shared across purchase order account assignments exactly once. {originText(origin, 'Synthetic calculation, not reconciled to SAP', 'Not reconciled to SAP', 'Not reconciled to SAP, and some of the data is synthetic')}; saved account scope documents are not applied by the service. Each share is converted to EUR by the server at its order date.</p>
          </div>
          <button type="button" className="area-link-btn" onClick={() => onNavigate('allocation')}
            aria-label={`Open report — the ${titleFor('allocation', 'Allocation')} report`}>Open report <span aria-hidden="true">›</span></button>
        </div>
        <div className="area-charts-grid two">
          <EurMeasurePanel label="Allocation" reportId="allocation" result={allocation} several={several}
            onRetry={onRetry} onNavigate={onNavigate} reportTitle={titleFor('allocation', 'Allocation')} />
          <div className="area-allocation-block">
            <h3>Summary totals by company</h3>
            {allocation?.status !== 'ready' ? <EurStatus result={allocation} label="Allocation summary totals" onRetry={onRetry} /> : allocationRows.length > 0 ? (
              <div className="area-table-wrap" role="region" aria-label="Allocation summary totals in EUR" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">Allocation summary totals in EUR by company as returned</caption>
                  <thead><tr><th scope="col">Company</th><th scope="col">Basis</th><th scope="col">Currency</th><th scope="col" className="amount">Source lines</th><th scope="col" className="amount">Allocated shares</th><th scope="col" className="amount">Unassigned lines</th><th scope="col" className="amount">Source total</th><th scope="col" className="amount">Allocated total</th></tr></thead>
                  <tbody>{allocationRows.map((row) => (
                    <tr key={`${row.company_code}|${row.basis}|${row.currency}`}>
                      <th scope="row">{valueText(row.company_code)}</th>
                      <td>{valueText(row.basis)}</td><td>{valueText(row.currency)}</td>
                      <td className="amount"><CountValue value={row.source_line_count} /></td>
                      <td className="amount"><CountValue value={row.allocated_share_count} /></td>
                      <td className="amount"><CountValue value={row.unassigned_line_count} /></td>
                      <td className="amount"><EurAmt value={row.source_total} state={row.state} missingLines={row.lines_without_rate} /></td>
                      <td className="amount"><EurAmt value={row.allocated_total} state={row.state} missingLines={row.lines_without_rate} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="area-state">— No Allocation totals were returned for this selection.</p>}
            <p className="area-footnote">{panelFootnote(allocation?.payload?.meta, 'Loaded', 'Source: published allocation')}</p>
            <h3>Coverage by company</h3>
            {coverageState ? <EurStatus result={coverage} label="Allocation coverage" onRetry={onRetry} /> : coverageRows.length > 0 ? (
              <div className="area-table-wrap" role="region" aria-label="Allocation coverage" tabIndex={0} onKeyDown={scrollTableWithKeyboard}>
                <table className="area-table">
                  <caption className="area-sr">Allocation coverage by company with source line and account row counts</caption>
                  <thead><tr><th scope="col">Company</th><th scope="col" className="amount">Source lines</th><th scope="col" className="amount">Account rows</th></tr></thead>
                  <tbody>{coverageRows.map((row) => (
                    <tr key={row.company_code}>
                      <th scope="row">{valueText(row.company_code)}</th>
                      <td className="amount"><CountValue value={row.source_line_count} /></td>
                      <td className="amount"><CountValue value={row.account_row_count} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="area-state">— No Allocation coverage rows were returned.</p>}
            <p className="area-footnote">{panelFootnote(coverage?.payload?.meta, 'Loaded', 'Source: published allocation coverage')}</p>
          </div>
        </div>
        {monthlyNote && (
          <div className="area-state"><span className="area-badge warn">Unavailable</span> {monthlyNote.reason}</div>
        )}
        <EurHow definitionId="allocation" />
      </section>
    </>
  );
}

export function AreaEurDashboard({
  area, results, view, reports, hasScope, onNavigate, onRetry, numberPreferences,
  groupEur = false, onGroupEurChange, eurProbe, eurRateType = null, eurRateChanged = false,
}) {
  const format = useMemo(() => createAreaFormat(numberPreferences), [numberPreferences]);
  const context = useMemo(() => ({ format, preferences: format.preferences }), [format]);
  if (!hasScope) return null;
  let dashboard = null;
  if (area.id === 'procurement') {
    dashboard = <ProcurementEur area={area} results={results} view={view} reports={reports} onNavigate={onNavigate} onRetry={onRetry} />;
  } else if (area.id === 'payables') {
    dashboard = (
      <PayablesEur area={area} results={results} view={view} reports={reports} onNavigate={onNavigate} onRetry={onRetry}
        groupEur={groupEur} onGroupEurChange={onGroupEurChange} eurProbe={eurProbe}
        eurRateType={eurRateType} eurRateChanged={eurRateChanged} numberPreferences={numberPreferences} />
    );
  } else if (area.id === 'projects') {
    dashboard = <ProjectsEur area={area} results={results} view={view} reports={reports} onNavigate={onNavigate} onRetry={onRetry} />;
  } else if (area.id === 'suppliers') {
    dashboard = <SuppliersEur area={area} results={results} view={view} reports={reports} onNavigate={onNavigate} onRetry={onRetry} />;
  } else if (area.id === 'group-finance') {
    dashboard = <GroupFinanceEur area={area} results={results} view={view} reports={reports} onNavigate={onNavigate} onRetry={onRetry} />;
  }
  return (
    <EurFormatContext.Provider value={context}>
      <style>{eurPartStyles}{eurTableStyles}</style>
      <div className="area-eur">{dashboard}</div>
    </EurFormatContext.Provider>
  );
}
